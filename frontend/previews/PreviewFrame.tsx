import { useEffect, useRef, useState } from 'react';

export type PreviewExport = { name: string; mime: string; data: string };
export type FrameCallbacks = {
  onExport?: (file: PreviewExport) => Promise<void>;
  onRuntimeError?: (message: string) => void;
};

export function previewExport(message: unknown): PreviewExport | null {
  if (!message || typeof message !== 'object') return null;
  const value = message as Record<string, unknown>;
  if (
    value.type !== 'studio-export' ||
    typeof value.name !== 'string' ||
    typeof value.mime !== 'string' ||
    typeof value.data !== 'string'
  )
    return null;
  if (
    !value.name.length ||
    value.name.length > 240 ||
    /[\\/]/.test(value.name) ||
    [...value.name].some((character) => character.charCodeAt(0) < 32)
  )
    return null;
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(value.mime) || value.mime.length > 150)
    return null;
  // A 64 MB file needs about 90 MB of base64. Bound and validate before decoding or sending it.
  if (
    !value.data.length ||
    value.data.length > 90_000_000 ||
    value.data.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(value.data)
  )
    return null;
  return { name: value.name, mime: value.mime, data: value.data };
}

export default function PreviewFrame({
  url,
  onExport,
  onRuntimeError,
}: FrameCallbacks & { url: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const busy = useRef(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const receive = async (event: MessageEvent) => {
      // A sandboxed document has an opaque origin; only the currently mounted frame can speak.
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const message = event.data;
      if (!message || typeof message !== 'object') return;
      if (message.type === 'studio-preview-error' && typeof message.message === 'string') {
        onRuntimeError?.(message.message.slice(0, 2000));
        return;
      }
      if (message.type !== 'studio-export' || !onExport || busy.current) return;
      const file = previewExport(message);
      if (!file) {
        setError('The preview sent an invalid or oversized export.');
        return;
      }
      busy.current = true;
      setError('');
      try {
        await onExport(file);
      } catch (reason) {
        setError(
          reason instanceof Error ? reason.message : 'The preview export could not be saved.',
        );
      } finally {
        busy.current = false;
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [onExport, onRuntimeError]);
  return (
    <div className="interactive-frame">
      <iframe
        ref={frame}
        className="interactive-preview"
        title="Interactive preview"
        sandbox="allow-scripts allow-downloads"
        src={url}
      />
      {error && (
        <div role="alert" className="frame-error">
          <span>{error}</span>
          <button aria-label="Dismiss preview error" onClick={() => setError('')}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}
