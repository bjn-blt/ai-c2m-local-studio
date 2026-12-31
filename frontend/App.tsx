import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Code2,
  Copy,
  FilePlus2,
  FolderPlus,
  FolderOpen,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Save,
  Settings2,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
  PanelLeft,
  PanelRight,
  List,
} from 'lucide-react';
import { Preview, registerPreview, type PreviewExport } from './preview';
import PluginViewer from './previews/PluginViewer';
import type { Artifact, Engine, Project, Job } from './types';
import PluginSettings from './components/PluginSettings';
import CommandPalette from './components/CommandPalette';
import Modal from './components/Modal';
import AIPanel from './AIPanel';
import FileExplorer from './components/FileExplorer';
import AssetViewer from './components/AssetViewer';
import ImportFiles from './components/ImportFiles';
import { languageForFile } from './fileLanguage';
import { useUnsavedChangesGuard } from './useUnsavedChangesGuard';
import {
  fileCandidates,
  droppedFiles,
  fileUrl,
  hasFilePreview,
  pathError,
  type ProjectFile,
  type ProjectTree,
  type ImportCandidate,
  type ImportWrite,
} from './files';
import './style.css';

const CodeEditor = React.lazy(() => import('./CodeEditor'));

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch('/api' + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Studio-Request': '1',
      ...init.headers,
    },
  });
  if (!response.ok) {
    let detail = response.statusText;
    try {
      detail = (await response.json()).detail || detail;
    } catch {
      /* plain error */
    }
    throw new Error(detail);
  }
  return response.json();
}

export default function App() {
  const [engines, setEngines] = useState<Engine[]>([]),
    [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null),
    [files, setFiles] = useState<string[]>([]),
    [file, setFile] = useState('');
  const [fileTree, setFileTree] = useState<ProjectTree>({
    files: [],
    folders: [],
    limits: { max_file_bytes: 20971520, max_batch_bytes: 67108864, max_editor_bytes: 2000000 },
  });
  const [assetFile, setAssetFile] = useState<ProjectFile | null>(null);
  const [importCandidates, setImportCandidates] = useState<ImportCandidate[]>([]);
  const [fileTarget, setFileTarget] = useState<{
    path: string;
    directory: boolean;
    revision: string;
  } | null>(null);
  const [dropping, setDropping] = useState(false);
  const [code, setCode] = useState(''),
    [dirty, setDirty] = useState(false),
    [job, setJob] = useState<Job | null>(null),
    [artifact, setArtifact] = useState<Artifact | null>(null);
  const [history, setHistory] = useState<Job[]>([]),
    [aiOpen, setAiOpen] = useState(false);
  useUnsavedChangesGuard(dirty);
  const [modal, setModal] = useState<
      | 'new'
      | 'open'
      | 'settings'
      | 'newFile'
      | 'newFolder'
      | 'moveFile'
      | 'deleteFile'
      | 'importFiles'
      | 'rename'
      | 'duplicate'
      | 'engine'
      | 'trust'
      | null
    >(null),
    [name, setName] = useState('Untitled project'),
    [engine, setEngine] = useState('manim'),
    [actionName, setActionName] = useState('');
  const [entrypoint, setEntrypoint] = useState(''),
    [newTemplate, setNewTemplate] = useState(true),
    [format, setFormat] = useState(''),
    [mode, setMode] = useState('default');
  const [isolation, setIsolation] = useState<'native' | 'docker'>('native');
  const [autosave, setAutosave] = useState(localStorage.getItem('studio-autosave') !== 'false'),
    [autoPreview, setAutoPreview] = useState(false),
    [sessionTrust, setSessionTrust] = useState(''),
    [rememberTrust, setRememberTrust] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(true),
    [previewOpen, setPreviewOpen] = useState(true),
    [editorOpen, setEditorOpen] = useState(true),
    [palette, setPalette] = useState(false),
    [selectedSource, setSelectedSource] = useState('');
  const [tabs, setTabs] = useState<string[]>([]),
    [pluginErrors, setPluginErrors] = useState<{ path: string; error: string }[]>([]);
  const drafts = useRef<Record<string, { content: string; saved: string; revision?: string }>>({}),
    stream = useRef<EventSource | null>(null),
    archiveInput = useRef<HTMLInputElement>(null);
  const lastAuto = useRef('');
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const projectNavigation = useRef(0),
    draftGeneration = useRef(0),
    fileNavigation = useRef(0),
    modalAction = useRef(false),
    renderRequest = useRef(false);
  const [modalBusy, setModalBusy] = useState(false),
    [openingProject, setOpeningProject] = useState(false),
    [startingRender, setStartingRender] = useState(false);
  const [editorWidth, setEditorWidth] = useState(50),
    [consoleHeight, setConsoleHeight] = useState(140);
  const workPanel = useRef<HTMLElement>(null);
  const resizePanel = (event: React.PointerEvent, vertical = false) => {
    event.preventDefault();
    const bounds = workPanel.current?.getBoundingClientRect();
    const move = (pointer: PointerEvent) => {
      if (vertical)
        setConsoleHeight(
          Math.min(innerHeight * 0.6, Math.max(80, innerHeight - pointer.clientY - 27)),
        );
      else if (bounds)
        setEditorWidth(
          Math.min(80, Math.max(20, ((pointer.clientX - bounds.left) / bounds.width) * 100)),
        );
    };
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
  };
  const [previewPlugins, setPreviewPlugins] = useState<
    { id: string; url: string; mime_types: string[]; extensions: string[] }[]
  >([]);
  const currentEngine = engines.find((item) => item.id === project?.engine);
  const rendering = startingRender || (!!job && ['running', 'queued'].includes(job.status));
  const canRun =
    !!project &&
    !!(isolation === 'docker'
      ? currentEngine?.docker_status?.available
      : currentEngine?.available) &&
    currentEngine?.enabled !== false &&
    !rendering;
  const artifacts = history.flatMap((item) =>
    item.artifacts?.length ? item.artifacts : item.artifact ? [item.artifact] : [],
  );
  const [error, setError] = useState(''),
    [consoleOpen, setConsoleOpen] = useState(true);
  const activeProject = useRef<string | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const refresh = useCallback(async () => {
    const [e, p, viewers] = await Promise.all([
      api<{ engines: Engine[]; errors: { path: string; error: string }[] }>('/engines'),
      api<Project[]>('/projects'),
      api<{
        viewers: {
          id: string;
          url: string;
          mime_types: string[];
          extensions: string[];
        }[];
        errors: { path: string; error: string }[];
      }>('/preview-plugins'),
    ]);
    setEngines(e.engines);
    setPluginErrors([...e.errors, ...viewers.errors]);
    setPreviewPlugins(viewers.viewers);
    setProjects(
      p.sort((a, b) => (b.last_opened || b.created || 0) - (a.last_opened || a.created || 0)),
    );
  }, []);
  useEffect(() => {
    refresh().catch((e) => setError(String(e)));
  }, [refresh]);
  useEffect(() => {
    const remove = previewPlugins.map((item) =>
      registerPreview({
        id: 'plugin-' + item.id,
        accepts: (mime, extension) =>
          item.mime_types.includes(mime) || item.extensions.includes(extension),
        component: ({ artifact }) => <PluginViewer artifact={artifact} url={item.url} />,
      }),
    );
    return () => remove.forEach((unregister) => unregister());
  }, [previewPlugins]);
  useEffect(() => {
    if (!project || !format) return;
    api(`/projects/${project.id}/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ format, mode }),
    }).catch((err) => setError(String(err)));
  }, [project, format, mode]);
  const openProject = async (p: Project, discardApproved = false) => {
    const request = ++projectNavigation.current;
    setOpeningProject(true);
    try {
      await saveQueue.current.catch(() => {});
      if (
        !discardApproved &&
        Object.values(drafts.current).some((item) => item.content !== item.saved) &&
        !confirm('Discard unsaved edits?')
      )
        return;
      const generation = draftGeneration.current;
      const info = await api<Project>(`/projects/${p.id}`);
      const [tree, jobs] = await Promise.all([
        api<ProjectTree>(`/projects/${p.id}/file-tree`),
        api<Job[]>(`/projects/${p.id}/jobs`),
      ]);
      const entry = tree.files.find((item) => item.path === info.entrypoint);
      const contents =
        entry?.kind === 'asset'
          ? null
          : await api<{ content: string; revision: string }>(
              `/projects/${p.id}/file?path=${encodeURIComponent(info.entrypoint)}`,
            );
      if (request !== projectNavigation.current) return;
      if (generation !== draftGeneration.current)
        throw new Error(
          'Project navigation stopped because your source changed while loading. Save your changes and open the project again.',
        );
      stream.current?.close();
      ++fileNavigation.current;
      activeProject.current = p.id;
      drafts.current = contents
        ? {
            [info.entrypoint]: {
              content: contents.content,
              saved: contents.content,
              revision: contents.revision,
            },
          }
        : {};
      setProject(info);
      setProjects((current) => [info, ...current.filter((item) => item.id !== info.id)]);
      setSessionTrust(info.settings?.trusted_native ? p.id : '');
      setAutoPreview(false);
      setFormat(
        info.settings?.format ||
          engines.find((item) => item.id === info.engine)?.output_extension ||
          '',
      );
      setMode(info.settings?.mode || 'default');
      setIsolation('native');
      setTabs([info.entrypoint]);
      setFiles(tree.files.map((item) => item.path));
      setFileTree(tree);
      setAssetFile(contents ? null : entry || null);
      setFile(info.entrypoint);
      setCode(contents?.content || '');
      setDirty(false);
      setSelectedSource('');
      setHistory(jobs);
      setArtifact(jobs.find((item) => item.artifact)?.artifact || null);
      setJob(null);
      setError('');
      setModal(null);
    } finally {
      if (request === projectNavigation.current) setOpeningProject(false);
    }
  };
  const refreshFiles = async (projectId: string): Promise<ProjectTree> => {
    const tree = await api<ProjectTree>(`/projects/${projectId}/file-tree`);
    if (activeProject.current === projectId) {
      setFileTree(tree);
      setFiles(tree.files.map((item) => item.path));
    }
    return tree;
  };
  const openFile = async (path: string, asSource = false, items = fileTree.files) => {
    if (!project || activeProject.current !== project.id) return;
    const request = ++fileNavigation.current;
    const item = items.find((item) => item.path === path);
    const extension = item?.extension || '.' + path.split('.').pop();
    const engineSource = (
      currentEngine?.input_extensions || [currentEngine?.input_extension]
    ).includes(extension);
    if (
      item &&
      (item.kind === 'asset' ||
        (!asSource && !drafts.current[path] && hasFilePreview(item) && !engineSource))
    ) {
      setTabs((current) => (current.includes(path) ? current : [...current, path]));
      setFile(path);
      setAssetFile(item);
      setCode('');
      setSelectedSource('');
      return;
    }
    const result =
      drafts.current[path] ||
      (await api<{ content: string; revision: string }>(
        `/projects/${project.id}/file?path=${encodeURIComponent(path)}`,
      ));
    if (activeProject.current !== project.id || request !== fileNavigation.current) return;
    if (!drafts.current[path]) drafts.current[path] = { ...result, saved: result.content };
    setTabs((current) => (current.includes(path) ? current : [...current, path]));
    setFile(path);
    setAssetFile(null);
    setCode(result.content);
    setDirty(Object.values(drafts.current).some((item) => item.content !== item.saved));
    setSelectedSource('');
  };
  const edit = (value: string) => {
    if (assetFile) return;
    draftGeneration.current++;
    setCode(value);
    if (file) drafts.current[file] = { ...drafts.current[file], content: value };
    setDirty(Object.values(drafts.current).some((item) => item.content !== item.saved));
  };
  const closeTab = (path: string) => {
    if (
      drafts.current[path]?.content !== drafts.current[path]?.saved &&
      !confirm(`Discard changes in ${path}?`)
    )
      return;
    ++fileNavigation.current;
    delete drafts.current[path];
    setDirty(Object.values(drafts.current).some((item) => item.content !== item.saved));
    setTabs((current) => current.filter((item) => item !== path));
    if (file === path) {
      const other = tabs.filter((item) => item !== path).at(-1);
      if (other) void openFile(other);
      else {
        setFile('');
        setAssetFile(null);
        setCode('');
        setDirty(false);
      }
    }
  };
  const changedFiles = (value: Project) => {
    setProject(value);
    setSessionTrust('');
    setAutoPreview(false);
  };
  const ensureCleanFiles = (paths: string[]) => {
    const requested = new Set(paths.map((path) => path.toLowerCase()));
    const unsaved = Object.keys(drafts.current)
      .filter((path) => requested.has(path.toLowerCase()))
      .filter(
        (path) =>
          drafts.current[path] && drafts.current[path].content !== drafts.current[path].saved,
      );
    if (unsaved.length)
      throw new Error(
        `Save unsaved changes in ${unsaved.join(', ')} before changing project files.`,
      );
  };
  const importFiles = async (writes: ImportWrite[]) => {
    if (!project) return;
    const projectId = project.id;
    await saveQueue.current.catch(() => {});
    ensureCleanFiles(writes.map((item) => item.path));
    const value = await api<{ project: Project }>(`/projects/${projectId}/files/import`, {
      method: 'POST',
      body: JSON.stringify({ files: writes }),
    });
    if (activeProject.current !== projectId) return;
    changedFiles(value.project);
    for (const item of writes) delete drafts.current[item.path];
    const tree = await refreshFiles(projectId);
    if (activeProject.current !== projectId) return;
    if (writes.some((item) => item.path === file)) await openFile(file, false, tree.files);
    setModal(null);
    setImportCandidates([]);
  };
  const stageImports = async (candidates: ImportCandidate[]) => {
    if (!project || !candidates.length) return;
    if (rendering) throw new Error('Stop the active render before importing project files.');
    if (candidates.length > 50)
      throw new Error(
        'Choose at most 50 files per import. Import large folders in smaller batches.',
      );
    const projectId = project.id;
    await refreshFiles(projectId);
    if (activeProject.current !== projectId) return;
    setImportCandidates(candidates);
    setError('');
    setModal('importFiles');
  };
  const createFile = async (path: string) => {
    if (!project || !path.trim()) return;
    const projectId = project.id;
    if (pathError(path)) throw new Error(pathError(path));
    await importFiles([{ path, content_base64: '' }]);
    if (activeProject.current !== projectId) return;
    setModal(null);
    const tree = await refreshFiles(project.id);
    await openFile(path, true, tree.files);
  };
  const createFolder = async (path: string) => {
    if (!project) return;
    const projectId = project.id;
    const result = await api<{ project: Project }>(`/projects/${projectId}/folders`, {
      method: 'POST',
      body: JSON.stringify({ path }),
    });
    if (activeProject.current !== projectId) return;
    changedFiles(result.project);
    await refreshFiles(project.id);
    setModal(null);
  };
  const moveFile = async (to: string) => {
    if (!project || !fileTarget) return;
    const { path, directory } = fileTarget,
      projectId = project.id;
    await saveQueue.current.catch(() => {});
    const affected = (candidate: string) =>
      candidate === path || (directory && candidate.startsWith(path + '/'));
    ensureCleanFiles(Object.keys(drafts.current).filter(affected));
    const result = await api<{ project: Project }>(`/projects/${projectId}/files/move`, {
      method: 'POST',
      body: JSON.stringify({ path, to, expected_revision: fileTarget.revision }),
    });
    if (activeProject.current !== projectId) return;
    const remap = (candidate: string) =>
      affected(candidate) ? to + candidate.slice(path.length) : candidate;
    drafts.current = Object.fromEntries(
      Object.entries(drafts.current).map(([key, value]) => [remap(key), value]),
    );
    setTabs((current) => current.map(remap));
    changedFiles(result.project);
    const tree = await refreshFiles(projectId);
    if (activeProject.current !== projectId) return;
    if (affected(file)) await openFile(remap(file), false, tree.files);
    setModal(null);
  };
  const deleteFile = async () => {
    if (!project || !fileTarget) return;
    const { path, directory } = fileTarget,
      projectId = project.id;
    await saveQueue.current.catch(() => {});
    const affected = (candidate: string) =>
      candidate === path || (directory && candidate.startsWith(path + '/'));
    ensureCleanFiles(Object.keys(drafts.current).filter(affected));
    const result = await api<{ project: Project }>(`/projects/${projectId}/files/delete`, {
      method: 'POST',
      body: JSON.stringify({ path, expected_revision: fileTarget.revision }),
    });
    if (activeProject.current !== projectId) return;
    for (const candidate of Object.keys(drafts.current).filter(affected))
      delete drafts.current[candidate];
    const remaining = tabs.filter((candidate) => !affected(candidate));
    setTabs(remaining);
    changedFiles(result.project);
    const tree = await refreshFiles(projectId);
    if (activeProject.current !== projectId) return;
    if (affected(file)) {
      const next = remaining.at(-1);
      if (next) await openFile(next, false, tree.files);
      else {
        setFile('');
        setAssetFile(null);
        setCode('');
        setSelectedSource('');
      }
    }
    setDirty(Object.values(drafts.current).some((item) => item.content !== item.saved));
    setModal(null);
  };
  const setFileEntrypoint = async (path: string) => {
    if (!project) return;
    const projectId = project.id;
    await save();
    if (activeProject.current !== projectId) return;
    const result = await api<Project>(`/projects/${project.id}/engine`, {
      method: 'PUT',
      body: JSON.stringify({ engine: project.engine, entrypoint: path, create_template: false }),
    });
    if (activeProject.current !== projectId) return;
    changedFiles(result);
    await openFile(path, true);
  };
  const renameProject = async (name: string) => {
    if (!project || !name.trim()) return;
    const projectId = project.id,
      navigation = projectNavigation.current;
    const updated = await api<Project>(`/projects/${project.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    });
    if (activeProject.current !== projectId || projectNavigation.current !== navigation) return;
    setProject(updated);
    setModal(null);
    await refresh();
  };
  const createProject = async () => {
    if (!name.trim() || !engine) return;
    if (dirty && !confirm('Discard unsaved changes?')) return;
    const value = await api<Project>('/projects', {
      method: 'POST',
      body: JSON.stringify({ name, engine }),
    });
    await refresh();
    await openProject(value, true);
  };
  const duplicateProject = async (name: string) => {
    if (!project || !name.trim()) return;
    await save();
    const copy = await api<Project>(`/projects/${project.id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    await refresh();
    await openProject(copy);
  };
  const deleteProject = async () => {
    if (
      !project ||
      !confirm(
        `Permanently delete “${project.name}” and its project files and render history? This cannot be undone.`,
      )
    )
      return;
    const request = ++projectNavigation.current;
    const projectId = project.id;
    ++fileNavigation.current;
    await api(`/projects/${project.id}`, { method: 'DELETE' });
    if (activeProject.current !== projectId || request !== projectNavigation.current) {
      await refresh();
      return;
    }
    activeProject.current = null;
    stream.current?.close();
    drafts.current = {};
    setTabs([]);
    setSessionTrust('');
    setAutoPreview(false);
    setProject(null);
    setFile('');
    setFiles([]);
    setFileTree((current) => ({ ...current, files: [], folders: [] }));
    setAssetFile(null);
    setCode('');
    setDirty(false);
    setArtifact(null);
    setHistory([]);
    setJob(null);
    await refresh();
  };
  const save = useCallback(() => {
    const projectId = project?.id;
    const work = async () => {
      if (!projectId || activeProject.current !== projectId) return;
      for (const path of Object.keys(drafts.current)) {
        const item = drafts.current[path];
        if (!item || item.content === item.saved) continue;
        const content = item.content;
        const value = await api<{ revision: string }>(`/projects/${projectId}/file`, {
          method: 'PUT',
          body: JSON.stringify({ path, content, revision: item.revision }),
        });
        if (activeProject.current !== projectId) return;
        const size = new TextEncoder().encode(content).byteLength;
        setFileTree((current) => ({
          ...current,
          files: current.files.map((item) =>
            item.path === path ? { ...item, revision: value.revision, size } : item,
          ),
        }));
        setAssetFile((current) =>
          current?.path === path ? { ...current, revision: value.revision, size } : current,
        );
        if (drafts.current[path])
          drafts.current[path] = {
            ...drafts.current[path],
            saved: content,
            revision: value.revision,
          };
      }
      setDirty(Object.values(drafts.current).some((item) => item.content !== item.saved));
    };
    const next = saveQueue.current.then(work, work);
    saveQueue.current = next;
    return next;
  }, [project?.id]);
  useEffect(() => {
    localStorage.setItem('studio-autosave', String(autosave));
    if (!autosave || !dirty) return;
    const timer = setTimeout(() => void save().catch((err) => setError(String(err))), 900);
    return () => clearTimeout(timer);
  }, [autosave, dirty, code, save]);
  const execute = useCallback(
    async (force = true) => {
      if (!project || renderRequest.current) return;
      renderRequest.current = true;
      setStartingRender(true);
      try {
        setError('');
        await save();
        if (activeProject.current !== project.id) return;
        const result = await api<{ id: string }>(`/projects/${project.id}/render`, {
          method: 'POST',
          body: JSON.stringify({
            approved_native_execution: true,
            format: format || undefined,
            mode,
            force,
            isolation,
          }),
        });
        if (activeProject.current !== project.id) return;
        setJob({
          id: result.id,
          project_id: project.id,
          status: 'queued',
          log: '',
          artifact: null,
          created: Date.now() / 1000,
        });
        stream.current?.close();
        const events = new EventSource(`/api/jobs/${result.id}/events`);
        stream.current = events;
        events.onmessage = (event) => {
          const j = JSON.parse(event.data) as Job;
          if (activeProject.current !== project.id) {
            events.close();
            return;
          }
          setJob(j);
          if (j.status === 'succeeded' && j.artifact) setArtifact(j.artifact);
          if (['succeeded', 'failed', 'cancelled'].includes(j.status)) {
            events.close();
            api<Job[]>(`/projects/${project.id}/jobs`)
              .then((items) => {
                if (activeProject.current === project.id) setHistory(items);
              })
              .catch(() => setError('Could not refresh render history.'));
          }
        };
        events.onerror = () => {
          events.close();
          if (activeProject.current === project.id) setError('Lost connection to render status.');
        };
      } finally {
        renderRequest.current = false;
        setStartingRender(false);
      }
    },
    [project, save, format, mode, isolation],
  );
  const run = useCallback(async () => {
    if (!project || !canRun || renderRequest.current) return;
    if (sessionTrust !== project.id) {
      setRememberTrust(false);
      setModal('trust');
      return;
    }
    await execute();
  }, [project, sessionTrust, execute, canRun]);
  useEffect(() => {
    const key = JSON.stringify([project?.id, code, format, mode]);
    if (
      !autoPreview ||
      !!assetFile ||
      !currentEngine?.live_preview ||
      sessionTrust !== project?.id ||
      rendering ||
      lastAuto.current === key
    )
      return;
    const timer = setTimeout(() => {
      lastAuto.current = key;
      void execute(false).catch((err) => setError(String(err)));
    }, 1200);
    return () => clearTimeout(timer);
  }, [
    autoPreview,
    currentEngine?.live_preview,
    sessionTrust,
    project?.id,
    code,
    format,
    mode,
    execute,
    job,
    rendering,
    assetFile,
  ]);
  useEffect(() => () => stream.current?.close(), []);
  const exportMedia = async (value: PreviewExport) => {
    if (!project || !artifact) return;
    const projectId = project.id;
    const raw = atob(value.data);
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const exported = await api<Artifact>(
      `/jobs/${artifact.job_id || artifact.id}/exports?name=${encodeURIComponent(value.name)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes,
      },
    );
    if (activeProject.current !== projectId) return;
    const jobs = await api<Job[]>(`/projects/${projectId}/jobs`);
    if (activeProject.current !== projectId) return;
    setArtifact(exported);
    setHistory(jobs);
  };
  const runtimeError = async (message: string) => {
    setError(message);
    setConsoleOpen(true);
    if (artifact)
      await api(`/jobs/${artifact.job_id || artifact.id}/preview-error`, {
        method: 'POST',
        body: JSON.stringify({ message }),
      });
  };
  const aiApplied = async (paths?: string[]) => {
    setSessionTrust('');
    setAutoPreview(false);
    if (!project) return;
    const projectId = project.id,
      navigation = projectNavigation.current,
      generation = draftGeneration.current;
    const value = await api<Project>(`/projects/${project.id}/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ trusted_native: false }),
    });
    if (
      activeProject.current !== projectId ||
      projectNavigation.current !== navigation ||
      draftGeneration.current !== generation
    )
      return;
    setProject(value);
    if (paths) {
      const tree = await refreshFiles(project.id);
      if (
        activeProject.current !== projectId ||
        projectNavigation.current !== navigation ||
        draftGeneration.current !== generation
      )
        return;
      for (const path of paths) {
        const buffer = drafts.current[path];
        if (!buffer || buffer.content === buffer.saved) continue;
        const disk = await api<{ content: string }>(
          `/projects/${projectId}/file?path=${encodeURIComponent(path)}`,
        );
        if (
          activeProject.current !== projectId ||
          projectNavigation.current !== navigation ||
          draftGeneration.current !== generation
        )
          return;
        if (drafts.current[path]?.content !== disk.content)
          throw new Error(
            `Approved files were saved. Your newer unsaved draft in ${path} was preserved; save or reopen it when ready.`,
          );
      }
      for (const path of paths) delete drafts.current[path];
      const current = paths.includes(file) ? file : paths[0];
      if (current) await openFile(current, false, tree.files);
    }
  };
  const switchEngine = async () => {
    if (!project) return;
    await save();
    const value = await api<Project>(`/projects/${project.id}/engine`, {
      method: 'PUT',
      body: JSON.stringify({
        engine,
        entrypoint,
        create_template: newTemplate,
      }),
    });
    await openProject(value);
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || modal || palette) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save().catch((err) => setError(String(err)));
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        run().catch((err) => setError(String(err)));
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setModal('open');
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPalette((value) => !value);
      }
      if (e.key === 'Escape') {
        setModal(null);
        setPalette(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [save, run, modal, palette]);
  const action = (f: () => Promise<unknown>) => {
    const formAction = !!modal && !['open', 'settings'].includes(modal);
    if (formAction && modalAction.current) return;
    if (formAction) {
      modalAction.current = true;
      setModalBusy(true);
    }
    setError('');
    void f()
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        if (formAction) {
          modalAction.current = false;
          setModalBusy(false);
        }
      });
  };

  return (
    <div className="app">
      <header>
        <div className="brand">
          <img src="/favicon.svg" width="25" height="25" alt="" />
          <span>AI C2M Studio</span>
        </div>
        <div className="separator" />
        <div className="project-title">
          {project?.name || 'No project open'}
          {dirty && ' ●'}
        </div>
        <select
          className="engine-select"
          aria-label="Active engine"
          value={project?.engine || ''}
          disabled={!project || rendering}
          onChange={(e) => {
            const target = engines.find((item) => item.id === e.target.value)!;
            setEngine(target.id);
            const candidate = `main${target.input_extension}`;
            const tagged = `main-${target.id}${target.input_extension}`;
            const existing = [tagged, candidate].find(
              (path) =>
                files.includes(path) &&
                (path !== project?.entrypoint || project.engine === target.id),
            );
            setEntrypoint(existing || tagged);
            setNewTemplate(!existing);
            setModal('engine');
          }}
        >
          <option value="" disabled>
            Select engine
          </option>
          {engines.map((item) => (
            <option value={item.id} key={item.id}>
              {item.name}
              {item.available ? '' : ' · unavailable'}
            </option>
          ))}
        </select>
        <div className="spacer" />
        <button title="Open project" onClick={() => setModal('open')}>
          <FolderOpen size={16} />
        </button>
        <button
          title="New project"
          onClick={() => {
            setName('Untitled project');
            setModal('new');
          }}
        >
          <Plus size={16} />
        </button>
        <button title="Save all files" disabled={!project} onClick={() => action(save)}>
          <Save size={16} />
        </button>
        <div className="separator" />
        {currentEngine && Object.keys(currentEngine.formats).length > 1 && (
          <select
            aria-label="Output format"
            value={format || currentEngine.output_extension}
            onChange={(e) => setFormat(e.target.value)}
          >
            {Object.keys(currentEngine.formats).map((ext) => (
              <option key={ext}>{ext}</option>
            ))}
          </select>
        )}
        {currentEngine && currentEngine.modes.length > 1 && (
          <select
            aria-label="Render quality"
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            {currentEngine.modes.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        )}
        {currentEngine?.docker && (
          <select
            aria-label="Execution isolation"
            value={isolation}
            onChange={(event) => {
              setIsolation(event.target.value as 'native' | 'docker');
              setSessionTrust('');
              setAutoPreview(false);
            }}
          >
            <option value="native">Native</option>
            <option value="docker" disabled={!currentEngine.docker_status?.available}>
              Docker{currentEngine.docker_status?.available ? '' : ' · unavailable'}
            </option>
          </select>
        )}
        <button className="run" disabled={!canRun} onClick={() => action(run)}>
          <Play size={14} fill="currentColor" /> Run
        </button>
        <button
          title="Stop"
          disabled={!job || !['queued', 'running'].includes(job.status)}
          onClick={() =>
            action(async () => {
              await api(`/jobs/${job!.id}/cancel`, {
                method: 'POST',
                body: '{}',
              });
            })
          }
        >
          <Square size={15} />
        </button>
        <label className="auto-preview">
          <input
            type="checkbox"
            disabled={!currentEngine?.live_preview || sessionTrust !== project?.id}
            checked={autoPreview}
            onChange={(e) => setAutoPreview(e.target.checked)}
          />{' '}
          Auto
        </label>
        <button title="AI assistant" onClick={() => setAiOpen((open) => !open)}>
          <MessageSquare size={16} />
        </button>
        <button
          title="Engine settings"
          onClick={() =>
            action(async () => {
              setModal('settings');
              await refresh();
            })
          }
        >
          <Settings2 size={16} />
        </button>
      </header>
      <main>
        {explorerOpen && (
          <aside
            aria-label="File explorer"
            className={dropping ? 'drop-active' : ''}
            onDragOver={(event) => {
              if (project && event.dataTransfer.types.includes('Files')) {
                event.preventDefault();
                event.dataTransfer.dropEffect = 'copy';
                setDropping(true);
              }
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                setDropping(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDropping(false);
              if (project) {
                const transfer = event.dataTransfer;
                action(async () => stageImports(await droppedFiles(transfer)));
              }
            }}
          >
            <div className="panel-heading">
              EXPLORER
              <div className="explorer-actions">
                <button
                  title="New file"
                  disabled={!project || rendering}
                  onClick={() => {
                    setActionName('notes.txt');
                    setModal('newFile');
                  }}
                >
                  <FilePlus2 size={14} />
                </button>
                <button
                  title="New folder"
                  disabled={!project || rendering}
                  onClick={() => {
                    setActionName('assets');
                    setModal('newFolder');
                  }}
                >
                  <FolderPlus size={14} />
                </button>
                <button
                  title="Import file"
                  disabled={!project || rendering}
                  onClick={() => uploadInput.current?.click()}
                >
                  <Upload size={14} />
                </button>
                <button
                  title="Import folder"
                  disabled={!project || rendering}
                  onClick={() => folderInput.current?.click()}
                >
                  <FolderOpen size={14} />
                </button>
              </div>
            </div>
            <div className="project-label">{project?.name || 'No project'}</div>
            {project && (
              <div className="project-actions">
                <button
                  title="Rename project"
                  onClick={() => {
                    setActionName(project.name);
                    setModal('rename');
                  }}
                >
                  <Pencil size={13} />
                </button>
                <button
                  title="Duplicate project"
                  onClick={() => {
                    setActionName(`${project.name} copy`);
                    setModal('duplicate');
                  }}
                >
                  <Copy size={13} />
                </button>
                <a
                  title="Export project ZIP"
                  className="icon-button"
                  href={`/api/projects/${project.id}/archive`}
                  download
                  onClick={(event) => {
                    event.preventDefault();
                    const href = event.currentTarget.href;
                    action(async () => {
                      await save();
                      const download = document.createElement('a');
                      download.href = href;
                      download.download = 'studio-project.zip';
                      download.click();
                    });
                  }}
                >
                  <Upload size={13} />
                </a>
                <button title="Delete project" onClick={() => action(deleteProject)}>
                  <Trash2 size={13} />
                </button>
              </div>
            )}
            {project && (
              <FileExplorer
                key={project.id}
                files={fileTree.files}
                folders={fileTree.folders}
                active={file}
                entrypoint={project.entrypoint}
                dirty={(path) =>
                  !!drafts.current[path] &&
                  drafts.current[path].content !== drafts.current[path].saved
                }
                canSetEntrypoint={(path) =>
                  (currentEngine?.input_extensions || [currentEngine?.input_extension]).some(
                    (extension) => !!extension && path.toLowerCase().endsWith(extension),
                  )
                }
                onOpen={(path) => action(() => openFile(path))}
                onAction={(command, path, directory) => {
                  if (command === 'entrypoint') {
                    action(() => setFileEntrypoint(path));
                    return;
                  }
                  action(async () => {
                    const projectId = project.id;
                    await saveQueue.current.catch(() => {});
                    const tree = await refreshFiles(projectId);
                    if (activeProject.current !== projectId) return;
                    const target = (directory ? tree.folders : tree.files).find(
                      (item) => item.path === path,
                    );
                    if (!target) throw new Error('This file or folder no longer exists.');
                    setFileTarget({ path, directory, revision: target.revision });
                    setActionName(path);
                    setModal(command === 'move' ? 'moveFile' : 'deleteFile');
                  });
                }}
                downloadUrl={(item) => fileUrl(project.id, item, true)}
                disabled={rendering}
              />
            )}
            {project && (
              <div className="file-import-hint">
                Drop files or folders here · {fileTree.files.length}{' '}
                {fileTree.files.length === 1 ? 'file' : 'files'}
              </div>
            )}
            {currentEngine && (
              <details className="engine-file-guide">
                <summary>{currentEngine.name} files</summary>
                <p>
                  Entrypoint:{' '}
                  {(currentEngine.input_extensions || [currentEngine.input_extension]).join(', ')}
                </p>
                {currentEngine.file_guidance && <p>{currentEngine.file_guidance}</p>}
                {!!currentEngine.asset_extensions?.length && (
                  <p>Useful assets: {currentEngine.asset_extensions.join(', ')}</p>
                )}
              </details>
            )}
            <div className="aside-bottom">LOCAL WORKSPACE</div>
          </aside>
        )}
        <section className="work" ref={workPanel}>
          {editorOpen && (
            <div
              className="editor-pane"
              style={{ width: previewOpen ? `${editorWidth}%` : '100%' }}
            >
              <div className="tabs">
                {tabs.length ? (
                  tabs.map((path) => (
                    <div className={'tab ' + (file === path ? 'active-tab' : '')} key={path}>
                      <button onClick={() => action(() => openFile(path))}>
                        {path}
                        {drafts.current[path]?.content !== drafts.current[path]?.saved ? ' ●' : ''}
                      </button>
                      <button aria-label={`Close ${path}`} onClick={() => closeTab(path)}>
                        <X size={12} />
                      </button>
                    </div>
                  ))
                ) : (
                  <span>EDITOR</span>
                )}
              </div>
              {project && file && !assetFile && (
                <div className="file-context">
                  <span title={file}>{file}</span>
                  <small aria-label="Source language">
                    {languageForFile(file, currentEngine?.language || 'plaintext')}
                  </small>
                  {file === project.entrypoint && <small>Engine entrypoint</small>}
                  {fileTree.files.find((item) => item.path === file && hasFilePreview(item)) && (
                    <button
                      onClick={() => {
                        const item = fileTree.files.find((item) => item.path === file);
                        if (item) {
                          setAssetFile(item);
                          setSelectedSource('');
                        }
                      }}
                    >
                      Preview file
                    </button>
                  )}
                </div>
              )}
              <div className="editor">
                {project && file && assetFile ? (
                  <AssetViewer
                    projectId={project.id}
                    item={assetFile}
                    dirty={
                      !!drafts.current[file] &&
                      drafts.current[file].content !== drafts.current[file].saved
                    }
                    onEditSource={() => action(() => openFile(file, true))}
                  />
                ) : project && file ? (
                  <React.Suspense fallback={<div className="empty">Loading editor…</div>}>
                    <CodeEditor
                      path={project.id + '/' + file}
                      language={languageForFile(file, currentEngine?.language || 'plaintext')}
                      value={code}
                      onChange={edit}
                      onSelection={setSelectedSource}
                    />
                  </React.Suspense>
                ) : (
                  <div className="empty">
                    <Code2 size={28} />
                    <strong>Start with source code</strong>
                    <span>Choose an engine and create your first project.</span>
                    <button
                      className="primary"
                      onClick={() => {
                        setName('Untitled project');
                        setModal('new');
                      }}
                    >
                      Create project
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
          {previewOpen && editorOpen && (
            <div
              className="panel-divider"
              role="separator"
              aria-label="Resize editor and preview"
              aria-orientation="vertical"
              tabIndex={0}
              aria-valuenow={editorWidth}
              aria-valuemin={20}
              aria-valuemax={80}
              onPointerDown={(event) => resizePanel(event)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft') setEditorWidth((v) => Math.max(20, v - 2));
                if (event.key === 'ArrowRight') setEditorWidth((v) => Math.min(80, v + 2));
              }}
            />
          )}
          {previewOpen && (
            <div className="preview-pane">
              <div className="panel-heading">
                PREVIEW
                <span className={'status status-' + (job?.status || 'ready')}>
                  {job?.status || 'Ready'}
                </span>
              </div>
              {currentEngine &&
                !(isolation === 'docker'
                  ? currentEngine.docker_status?.available
                  : currentEngine.available) && (
                  <div className="dependency-note">
                    <strong>{currentEngine.name} is unavailable.</strong>
                    <span>
                      {isolation === 'docker'
                        ? currentEngine.docker_status?.detail
                        : currentEngine.installation}
                    </span>
                  </div>
                )}
              {artifacts.length > 0 && (
                <div className="history-bar">
                  <label htmlFor="render-history">History</label>
                  <select
                    id="render-history"
                    value={artifact?.id || ''}
                    onChange={(e) =>
                      setArtifact(artifacts.find((item) => item.id === e.target.value) || null)
                    }
                  >
                    {artifacts.map((item) => (
                      <option key={item.id} value={item.id}>
                        {new Date((item.created || 0) * 1000).toLocaleTimeString()} · {item.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <Preview
                artifact={artifact}
                onExport={exportMedia}
                onRuntimeError={(value) => action(() => runtimeError(value))}
              />
            </div>
          )}
        </section>
        {aiOpen && (
          <AIPanel
            context={
              project
                ? {
                    projectId: project.id,
                    file: assetFile ? '' : file,
                    source: assetFile ? '' : code,
                    selectedSource: assetFile ? '' : selectedSource,
                    engine: project.engine,
                    language: currentEngine?.language || '',
                    output: currentEngine?.output_mime || '',
                    log: job?.log || '',
                  }
                : null
            }
            onApply={(value) => {
              edit(value);
              action(() => aiApplied());
            }}
            onAppliedFiles={(paths) => aiApplied(paths)}
            beforeApplyFiles={async (paths) => {
              const unsaved = paths.filter(
                (path) =>
                  drafts.current[path] &&
                  drafts.current[path].content !== drafts.current[path].saved,
              );
              if (unsaved.length)
                throw new Error(
                  `Save unsaved changes in ${unsaved.join(', ')} before applying AI edits.`,
                );
            }}
            onClose={() => setAiOpen(false)}
          />
        )}
      </main>
      {consoleOpen && (
        <section className="console" style={{ height: consoleHeight }}>
          <div
            className="console-divider"
            role="separator"
            aria-label="Resize output console"
            aria-orientation="horizontal"
            onPointerDown={(event) => resizePanel(event, true)}
          />
          <div className="panel-heading">
            <span>
              <Terminal size={14} /> OUTPUT
            </span>
            <button aria-label="Hide output" onClick={() => setConsoleOpen(false)}>
              <X size={14} />
            </button>
          </div>
          <pre>
            {error ||
              job?.preview_error ||
              job?.log ||
              'Ready. Render logs and errors appear here.'}
          </pre>
        </section>
      )}
      <footer>
        <button title="Toggle explorer" onClick={() => setExplorerOpen((value) => !value)}>
          <PanelLeft size={13} />
        </button>
        <button title="Toggle editor" onClick={() => setEditorOpen((value) => !value)}>
          <Code2 size={13} />
        </button>
        <button title="Toggle preview" onClick={() => setPreviewOpen((value) => !value)}>
          <PanelRight size={13} />
        </button>
        <button onClick={() => setConsoleOpen((value) => !value)}>
          <Terminal size={13} /> Output
        </button>
        <span>{error ? 'Error' : job?.status || 'Ready'}</span>
        <div className="spacer" />
        <label>
          <input
            type="checkbox"
            checked={autosave}
            onChange={(e) => setAutosave(e.target.checked)}
          />{' '}
          Autosave
        </label>
        <button onClick={() => setPalette(true)}>
          <List size={13} /> Commands
        </button>
        <span>LOCAL</span>
      </footer>
      <input
        ref={uploadInput}
        hidden
        type="file"
        multiple
        aria-label="Import project files"
        onChange={(e) => {
          const selected = Array.from(e.target.files || []);
          e.target.value = '';
          if (selected.length) action(() => stageImports(fileCandidates(selected)));
        }}
      />
      <input
        ref={folderInput}
        hidden
        type="file"
        multiple
        {...{ webkitdirectory: '', directory: '' }}
        aria-label="Import project folder"
        onChange={(event) => {
          const selected = Array.from(event.target.files || []);
          event.target.value = '';
          if (selected.length) action(() => stageImports(fileCandidates(selected)));
        }}
      />
      <input
        ref={archiveInput}
        hidden
        type="file"
        accept=".zip"
        onChange={(e) => {
          const selected = e.target.files?.[0];
          e.target.value = '';
          if (selected)
            action(async () => {
              const value = await api<Project>('/projects/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/zip' },
                body: selected,
              });
              await refresh();
              await openProject(value);
            });
        }}
      />
      {palette && (
        <CommandPalette
          onClose={() => setPalette(false)}
          commands={[
            { label: 'New project', run: () => setModal('new') },
            {
              label: 'Open project',
              shortcut: 'Ctrl O',
              run: () => setModal('open'),
            },
            {
              label: 'Save all files',
              shortcut: 'Ctrl S',
              run: () => action(save),
              disabled: !project,
            },
            {
              label: 'Run project',
              shortcut: 'Ctrl Enter',
              run: () => action(run),
              disabled: !canRun,
            },
            { label: 'Toggle explorer', run: () => setExplorerOpen((v) => !v) },
            { label: 'Toggle editor', run: () => setEditorOpen((v) => !v) },
            { label: 'Toggle preview', run: () => setPreviewOpen((v) => !v) },
            { label: 'Toggle AI assistant', run: () => setAiOpen((v) => !v) },
            { label: 'Engines and plugins', run: () => setModal('settings') },
          ]}
        />
      )}
      {modal === 'importFiles' && project && (
        <ImportFiles
          candidates={importCandidates}
          tree={fileTree}
          onImport={importFiles}
          onClose={() => {
            setModal(null);
            setImportCandidates([]);
          }}
        />
      )}
      {modal && modal !== 'importFiles' && (
        <Modal
          key={modal}
          title={
            {
              new: 'New project',
              open: 'Open project',
              settings: 'Engines & plugins',
              newFile: 'New file',
              newFolder: 'New folder',
              moveFile: 'Rename or move',
              deleteFile: 'Delete project files',
              rename: 'Rename project',
              duplicate: 'Duplicate project',
              engine: 'Change engine',
              trust: 'Approve local execution',
            }[modal]
          }
          onClose={() => setModal(null)}
          wide={modal === 'settings'}
          busy={modalBusy || openingProject}
        >
          {error && (
            <p role="alert" className="dialog-error">
              {error}
            </p>
          )}
          {modal === 'new' && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                action(createProject);
              }}
            >
              <label>
                Project name
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                Rendering engine
                <select value={engine} onChange={(e) => setEngine(e.target.value)}>
                  {engines.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                      {item.available ? '' : ' · unavailable'}
                    </option>
                  ))}
                </select>
              </label>
              <p>{engines.find((item) => item.id === engine)?.installation}</p>
              <button
                className="primary"
                disabled={modalBusy || !name.trim() || !engine}
                type="submit"
              >
                Create project
              </button>
            </form>
          )}
          {['newFile', 'newFolder', 'moveFile', 'rename', 'duplicate'].includes(modal) && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                action(() =>
                  modal === 'newFile'
                    ? createFile(actionName)
                    : modal === 'newFolder'
                      ? createFolder(actionName)
                      : modal === 'moveFile'
                        ? moveFile(actionName)
                        : modal === 'rename'
                          ? renameProject(actionName)
                          : duplicateProject(actionName),
                );
              }}
            >
              <label>
                {modal === 'newFile'
                  ? 'Project-relative file path'
                  : modal === 'newFolder'
                    ? 'Project-relative folder path'
                    : modal === 'moveFile'
                      ? 'New project-relative path'
                      : 'Project name'}
                <input
                  autoFocus
                  value={actionName}
                  onChange={(e) => setActionName(e.target.value)}
                />
              </label>
              <button className="primary" disabled={modalBusy || !actionName.trim()} type="submit">
                {modal === 'newFile'
                  ? 'Create file'
                  : modal === 'newFolder'
                    ? 'Create folder'
                    : modal === 'moveFile'
                      ? 'Move'
                      : modal === 'rename'
                        ? 'Rename'
                        : 'Duplicate'}
              </button>
              {modal === 'moveFile' && (
                <p>
                  Move “{fileTarget?.path}” within this project. Existing destinations are
                  preserved. Save affected drafts before moving.
                </p>
              )}
              {modal === 'newFile' && (
                <p>
                  Use a path such as scenes/intro.tsx or assets/notes.txt. An existing file is never
                  replaced.
                </p>
              )}
            </form>
          )}
          {modal === 'deleteFile' && (
            <>
              <p>
                Permanently delete “{fileTarget?.path}”
                {fileTarget?.directory ? ' and everything inside it' : ''}? This cannot be undone.
                The engine entrypoint cannot be deleted.
              </p>
              <div className="dialog-actions">
                <button className="secondary" disabled={modalBusy} onClick={() => setModal(null)}>
                  Cancel
                </button>
                <button className="primary" disabled={modalBusy} onClick={() => action(deleteFile)}>
                  {modalBusy ? 'Deleting…' : 'Delete permanently'}
                </button>
              </div>
            </>
          )}
          {modal === 'open' && (
            <>
              <div className="dialog-actions">
                <span>Recent projects</span>
                <button className="secondary" onClick={() => archiveInput.current?.click()}>
                  Import project ZIP
                </button>
              </div>
              <div className="project-list">
                {projects.length ? (
                  projects.map((value) => (
                    <button key={value.id} onClick={() => action(() => openProject(value))}>
                      <FolderOpen size={16} />
                      <span>
                        {value.name}
                        <small>
                          {engines.find((item) => item.id === value.engine)?.name || value.engine}
                        </small>
                      </span>
                    </button>
                  ))
                ) : (
                  <p>No projects yet.</p>
                )}
              </div>
            </>
          )}
          {modal === 'settings' && (
            <PluginSettings engines={engines} errors={pluginErrors} onRefresh={refresh} />
          )}
          {modal === 'engine' && (
            <>
              <p>
                Choose the source entrypoint for {engines.find((item) => item.id === engine)?.name}.
                Existing files are preserved.
              </p>
              <label>
                Entrypoint
                <input value={entrypoint} onChange={(e) => setEntrypoint(e.target.value)} />
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={newTemplate}
                  onChange={(e) => setNewTemplate(e.target.checked)}
                />{' '}
                Create a starter in this new file
              </label>
              <button className="primary" onClick={() => action(switchEngine)}>
                Change engine
              </button>
            </>
          )}
          {modal === 'trust' && (
            <>
              <p>
                {isolation === 'docker'
                  ? 'This run uses the configured local Docker image with network access blocked and restricted mounts. Approve only images and code you trust.'
                  : 'This engine runs project code with your local user permissions. Approve only code and plugins you trust.'}
              </p>
              {isolation === 'native' && (
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={rememberTrust}
                    onChange={(e) => setRememberTrust(e.target.checked)}
                  />{' '}
                  Trust this project for future runs
                </label>
              )}
              <p>AI changes require approval again.</p>
              <div className="dialog-actions">
                <button className="secondary" onClick={() => setModal(null)}>
                  Cancel
                </button>
                <button
                  className="primary"
                  onClick={() =>
                    action(async () => {
                      if (!project) return;
                      if (rememberTrust && isolation === 'native') {
                        const value = await api<Project>(`/projects/${project.id}/settings`, {
                          method: 'PATCH',
                          body: JSON.stringify({ trusted_native: true }),
                        });
                        setProject(value);
                      }
                      setSessionTrust(project.id);
                      setModal(null);
                      await execute();
                    })
                  }
                >
                  Approve and run
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
