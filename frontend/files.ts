export type ProjectFile = {
  path: string;
  size: number;
  kind: 'text' | 'asset';
  mime: string;
  extension: string;
  revision: string;
  content_url?: string;
  download_url?: string;
  preview_capability?: string;
};
export type ProjectFolder = { path: string; revision: string };
export type ProjectTree = {
  files: ProjectFile[];
  folders: ProjectFolder[];
  limits: { max_file_bytes: number; max_batch_bytes: number; max_editor_bytes: number };
};
export type ImportCandidate = { file: File; path: string };
export type ImportWrite = { path: string; content_base64: string; expected_revision?: string };
export type TreeNode = {
  path: string;
  name: string;
  directory: boolean;
  children: TreeNode[];
  file?: ProjectFile;
};

export function fileSize(size: number): string {
  return size < 1024
    ? `${size} B`
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / 1024 / 1024).toFixed(1)} MB`;
}
export function pathError(path: string): string {
  if (
    !path ||
    path.length > 500 ||
    /[\\:*?"<>|]/.test(path) ||
    [...path].some((c) => c.charCodeAt(0) < 32) ||
    path
      .split('/')
      .some(
        (part) =>
          !part ||
          part.startsWith('.') ||
          /[. ]$/.test(part) ||
          /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
      )
  )
    return 'Use a relative path without hidden folders, reserved names, invalid filename characters or parent traversal.';
  return '';
}
export function buildFileTree(files: ProjectFile[], folders: ProjectFolder[]): TreeNode[] {
  const root: TreeNode = { path: '', name: '', directory: true, children: [] };
  const nodes = new Map<string, TreeNode>([['', root]]);
  const folder = (path: string): TreeNode => {
    const existing = nodes.get(path);
    if (existing) return existing;
    const parts = path.split('/');
    const name = parts.pop()!;
    const parent = folder(parts.join('/'));
    const node: TreeNode = { path, name, directory: true, children: [] };
    nodes.set(path, node);
    parent.children.push(node);
    return node;
  };
  folders.forEach((item) => folder(item.path));
  files.forEach((item) => {
    const parts = item.path.split('/'),
      name = parts.pop()!;
    folder(parts.join('/')).children.push({
      path: item.path,
      name,
      directory: false,
      children: [],
      file: item,
    });
  });
  const sort = (node: TreeNode) => {
    node.children.sort(
      (a, b) =>
        Number(b.directory) - Number(a.directory) ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
    node.children.forEach(sort);
  };
  sort(root);
  return root.children;
}
export function hasFilePreview(file: ProjectFile): boolean {
  if (file.preview_capability === 'unknown' || file.mime === 'text/html') return false;
  return /^(?:image|audio|video|model)\//.test(file.mime) || file.mime === 'application/pdf';
}
export function fileUrl(projectId: string, item: ProjectFile, download = false): string {
  const url =
    (download ? item.download_url : item.content_url) ||
    `/api/projects/${projectId}/${download ? 'file-download' : 'file-content'}?path=${encodeURIComponent(item.path)}`;
  return download
    ? url
    : `${url}${url.includes('?') ? '&' : '?'}revision=${encodeURIComponent(item.revision)}`;
}
export function fileCandidates(files: File[]): ImportCandidate[] {
  return files.map((file) => ({ file, path: file.webkitRelativePath || file.name }));
}
export async function droppedFiles(transfer: DataTransfer): Promise<ImportCandidate[]> {
  const found: ImportCandidate[] = [];
  const visit = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (found.length >= 50) throw new Error('Import at most 50 files at a time.');
    const path = prefix + entry.name;
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject),
      );
      found.push({ file, path });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const entries = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        if (!entries.length) break;
        for (const child of entries) await visit(child, path + '/');
      }
    }
  };
  const entries = Array.from(transfer.items)
    .map((item) => item.webkitGetAsEntry?.())
    .filter((item): item is FileSystemEntry => !!item);
  if (!entries.length) return fileCandidates(Array.from(transfer.files));
  for (const entry of entries) await visit(entry, '');
  return found;
}
export async function base64File(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = '';
  for (let start = 0; start < bytes.length; start += 32768)
    text += String.fromCharCode(...bytes.subarray(start, start + 32768));
  return btoa(text);
}
