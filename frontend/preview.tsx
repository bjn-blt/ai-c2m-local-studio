import {
  Component,
  lazy,
  Suspense,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from 'react';
import ImageViewer from './previews/ImageViewer';
import MediaViewer from './previews/MediaViewer';
import PreviewFrame, { type FrameCallbacks } from './previews/PreviewFrame';
export type { PreviewExport } from './previews/PreviewFrame';

const ModelViewer = lazy(() => import('./ModelViewer'));
const PdfViewer = lazy(() => import('./previews/PdfViewer'));

export type Artifact = {
  id: string;
  name: string;
  mime: string;
  extension: string;
  size: number;
  url: string;
  download_url?: string;
  engine: string;
  preview_capability?: string;
};
export type ViewerProps = { artifact: Artifact } & FrameCallbacks;
export type PreviewRegistration = {
  id: string;
  accepts: (mime: string, extension: string, artifact?: Artifact) => boolean;
  component: ComponentType<ViewerProps>;
};

// Viewers declare their supported formats. Engines never need to know which viewer is installed.
const viewers: PreviewRegistration[] = [
  {
    id: 'image',
    accepts: (mime, ext) =>
      mime.startsWith('image/') ||
      ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif', '.bmp'].includes(ext),
    component: ImageViewer,
  },
  {
    id: 'video',
    accepts: (mime, ext) =>
      mime.startsWith('video/') || ['.mp4', '.webm', '.mov', '.m4v', '.ogv'].includes(ext),
    component: ({ artifact }) => <MediaViewer artifact={artifact} kind="video" />,
  },
  {
    id: 'audio',
    accepts: (mime, ext) =>
      mime.startsWith('audio/') || ['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac'].includes(ext),
    component: ({ artifact }) => <MediaViewer artifact={artifact} kind="audio" />,
  },
  {
    id: 'document',
    accepts: (mime, ext) => mime === 'application/pdf' || ext === '.pdf',
    component: PdfViewer,
  },
  {
    id: 'model',
    accepts: (mime, ext) =>
      mime.startsWith('model/') || ['.stl', '.obj', '.glb', '.gltf'].includes(ext),
    component: ({ artifact }) => (
      <ModelViewer url={artifact.url} extension={artifact.extension} mime={artifact.mime} />
    ),
  },
  {
    id: 'interactive',
    accepts: (mime, ext) => mime === 'text/html' || ext === '.html' || ext === '.htm',
    component: ({ artifact, onExport, onRuntimeError }) => (
      <PreviewFrame url={artifact.url} onExport={onExport} onRuntimeError={onRuntimeError} />
    ),
  },
];
const builtInViewers = new Set(viewers);
let registryVersion = 0;
const registryListeners = new Set<() => void>();
function registryChanged() {
  registryVersion++;
  registryListeners.forEach((listener) => listener());
}
function subscribeRegistry(listener: () => void) {
  registryListeners.add(listener);
  return () => {
    registryListeners.delete(listener);
  };
}

/** Add a format viewer without changing Preview. Returns an unregister function. */
export function registerPreview(registration: PreviewRegistration): () => void {
  if (!registration.id || viewers.some((viewer) => viewer.id === registration.id))
    throw new Error(`Preview viewer already registered: ${registration.id}`);
  viewers.unshift(registration);
  registryChanged();
  return () => {
    const index = viewers.indexOf(registration);
    if (index >= 0) {
      viewers.splice(index, 1);
      registryChanged();
    }
  };
}

export function resolvePreview(
  mime: string,
  extension: string,
  artifact?: Artifact,
  readOnly = false,
): PreviewRegistration | undefined {
  return viewers.find((viewer) => {
    if (readOnly && (!builtInViewers.has(viewer) || viewer.id === 'interactive')) return false;
    // A recognized extension must not override the server's explicit signature rejection.
    if (artifact?.preview_capability === 'unknown' && builtInViewers.has(viewer)) return false;
    try {
      return viewer.accepts(
        mime.toLowerCase().split(';')[0].trim(),
        extension.toLowerCase(),
        artifact,
      );
    } catch {
      // One extension's matcher must not break the app or suppress working viewers.
      return false;
    }
  });
}

export function previewKind(mime: string, extension: string): string {
  return resolvePreview(mime, extension)?.id || 'unknown';
}

export function artifactDownloadUrl(url: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}download=true`;
}
function sizeLabel(size: number) {
  return size < 1024
    ? `${size} B`
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / 1024 / 1024).toFixed(1)} MB`;
}

class PreviewBoundary extends Component<
  { artifact: Artifact; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <div className="empty" role="alert">
          <strong>The preview could not be opened</strong>
          <span>Your artifact is available to export.</span>
          <a
            className="button"
            href={this.props.artifact.download_url || artifactDownloadUrl(this.props.artifact.url)}
            download={this.props.artifact.name}
          >
            Download artifact
          </a>
        </div>
      );
    return this.props.children;
  }
}

export function Preview({
  artifact,
  onExport,
  onRuntimeError,
  readOnly = false,
}: { artifact: Artifact | null; readOnly?: boolean } & FrameCallbacks) {
  useSyncExternalStore(
    subscribeRegistry,
    () => registryVersion,
    () => registryVersion,
  );
  if (!artifact)
    return (
      <div className="empty">
        <div className="empty-mark">◇</div>
        <strong>A space for your next idea</strong>
        <span>Run a project to preview its output here.</span>
      </div>
    );
  const registration = resolvePreview(artifact.mime, artifact.extension, artifact, readOnly);
  const Viewer = registration?.component;
  return (
    <div className="viewer">
      <div className="preview-tools">
        <div className="artifact-description">
          <strong title={artifact.name}>{artifact.name}</strong>
          <span>
            {artifact.extension.replace('.', '').toUpperCase()} · {sizeLabel(artifact.size)}
          </span>
        </div>
        <a
          className="button"
          href={artifact.download_url || artifactDownloadUrl(artifact.url)}
          download={artifact.name}
        >
          {readOnly ? 'Download file ↓' : 'Export ↓'}
        </a>
      </div>
      <div className={`preview-content preview-${registration?.id || 'unknown'}`}>
        {Viewer ? (
          <PreviewBoundary key={artifact.id} artifact={artifact}>
            <Suspense
              fallback={
                <div className="empty" role="status">
                  Loading preview…
                </div>
              }
            >
              <Viewer
                key={artifact.id}
                artifact={artifact}
                onExport={onExport}
                onRuntimeError={onRuntimeError}
              />
            </Suspense>
          </PreviewBoundary>
        ) : (
          <div className="empty">
            <div className="empty-mark">↧</div>
            <strong>
              {readOnly ? 'This file is available to download' : 'This format is ready to export'}
            </strong>
            <span>
              {artifact.name} · {artifact.mime}
              <br />A preview viewer is not available for this format.
            </span>
            <a
              className="button"
              href={artifact.download_url || artifactDownloadUrl(artifact.url)}
              download={artifact.name}
            >
              {readOnly ? 'Download file' : 'Download artifact'}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
