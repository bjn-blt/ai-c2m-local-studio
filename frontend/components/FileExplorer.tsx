import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  File,
  FileCode2,
  Folder,
  MoreHorizontal,
  Search,
} from 'lucide-react';
import { buildFileTree, type ProjectFile, type ProjectFolder, type TreeNode } from '../files';

type Props = {
  files: ProjectFile[];
  folders: ProjectFolder[];
  active: string;
  entrypoint: string;
  dirty: (path: string) => boolean;
  disabled?: boolean;
  canSetEntrypoint: (path: string) => boolean;
  onOpen: (path: string) => void;
  onAction: (action: 'move' | 'delete' | 'entrypoint', path: string, directory: boolean) => void;
  downloadUrl: (file: ProjectFile) => string;
};
export default function FileExplorer({
  files,
  folders,
  active,
  entrypoint,
  dirty,
  disabled,
  canSetEntrypoint,
  onOpen,
  onAction,
  downloadUrl,
}: Props) {
  const [filter, setFilter] = useState(''),
    [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const query = filter.toLowerCase().trim();
  const matches = (node: TreeNode): boolean =>
    !query || node.path.toLowerCase().includes(query) || node.children.some(matches);
  const row = (node: TreeNode, depth: number) => {
    if (!matches(node)) return null;
    const expanded = !!query || !collapsed.has(node.path);
    return (
      <li key={node.path}>
        <div
          className={`file-row ${active === node.path ? 'selected' : ''}`}
          style={{ paddingLeft: 9 + depth * 13 }}
        >
          <button
            className="file"
            aria-label={
              node.directory ? `${expanded ? 'Collapse' : 'Expand'} folder ${node.path}` : node.path
            }
            title={node.path}
            aria-expanded={node.directory ? expanded : undefined}
            onClick={() => {
              if (!node.directory) onOpen(node.path);
              else
                setCollapsed((current) => {
                  const next = new Set(current);
                  if (next.has(node.path)) next.delete(node.path);
                  else next.add(node.path);
                  return next;
                });
            }}
          >
            {node.directory ? (
              <>
                {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                <Folder size={13} />
              </>
            ) : node.file?.kind === 'text' ? (
              <FileCode2 size={13} />
            ) : (
              <File size={13} />
            )}
            <span>{node.name}</span>
            {node.path === entrypoint && <small title="Engine entrypoint">ENTRY</small>}
            {dirty(node.path) && (
              <span className="file-dirty" aria-label="Unsaved changes">
                ●
              </span>
            )}
          </button>
          <details className="file-menu">
            <summary
              role="button"
              aria-label={`Actions for ${node.path}`}
              title={`Actions for ${node.path}`}
            >
              <MoreHorizontal size={13} />
            </summary>
            <div role="group" aria-label={`File actions ${node.path}`}>
              {!node.directory && node.file && (
                <a href={downloadUrl(node.file)} download={node.name}>
                  Download file
                </a>
              )}
              {!node.directory &&
                node.file?.kind === 'text' &&
                canSetEntrypoint(node.path) &&
                node.path !== entrypoint && (
                  <button
                    disabled={disabled}
                    onClick={(event) => {
                      event.currentTarget.closest('details')?.removeAttribute('open');
                      onAction('entrypoint', node.path, false);
                    }}
                  >
                    Set as entrypoint
                  </button>
                )}
              <button
                disabled={disabled}
                onClick={(event) => {
                  event.currentTarget.closest('details')?.removeAttribute('open');
                  onAction('move', node.path, node.directory);
                }}
              >
                Rename or move
              </button>
              <button
                disabled={
                  disabled ||
                  node.path === entrypoint ||
                  (node.directory && entrypoint.startsWith(node.path + '/'))
                }
                onClick={(event) => {
                  event.currentTarget.closest('details')?.removeAttribute('open');
                  onAction('delete', node.path, node.directory);
                }}
              >
                Delete {node.directory ? 'folder' : 'file'}
              </button>
            </div>
          </details>
        </div>
        {node.directory && expanded && (
          <ul>{node.children.map((child) => row(child, depth + 1))}</ul>
        )}
      </li>
    );
  };
  return (
    <div className="file-explorer">
      <label className="file-filter">
        <Search size={12} />
        <input
          aria-label="Filter project files"
          placeholder="Filter files…"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </label>
      <ul className="file-tree" aria-label="Project files">
        {buildFileTree(files, folders).map((node) => row(node, 0))}
      </ul>
      {!files.length && !folders.length && (
        <p className="file-explorer-empty">Import source files or assets, or create a file.</p>
      )}
      {query &&
        !files.some((item) => item.path.toLowerCase().includes(query)) &&
        !folders.some((item) => item.path.toLowerCase().includes(query)) && (
          <p className="file-explorer-empty">No matching paths.</p>
        )}
    </div>
  );
}
