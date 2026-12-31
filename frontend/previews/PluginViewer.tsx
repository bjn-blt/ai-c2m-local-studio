import { useEffect, useRef, useState } from 'react';
import type { Artifact } from '../preview';

export default function PluginViewer({ artifact, url }: { artifact: Artifact; url: string }) {
  const frame = useRef<HTMLIFrameElement>(null),
    request = useRef<AbortController | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    setError('');
    return () => request.current?.abort();
  }, [artifact.id, artifact.url, url]);
  async function deliver() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const target = frame.current?.contentWindow;
    try {
      if (artifact.size > 32 * 1024 * 1024)
        throw new Error(
          'This viewer accepts files up to 32 MiB. Export the file to open it externally.',
        );
      const response = await fetch(artifact.url, { signal: controller.signal });
      if (!response.ok) throw new Error('Could not load the artifact');
      const buffer = await response.arrayBuffer();
      if (
        controller.signal.aborted ||
        request.current !== controller ||
        target !== frame.current?.contentWindow
      )
        return;
      if (buffer.byteLength > 32 * 1024 * 1024)
        throw new Error(
          'This viewer accepts files up to 32 MiB. Export the file to open it externally.',
        );
      target?.postMessage(
        { type: 'studio-artifact', api_version: 1, artifact: { ...artifact, buffer } },
        '*',
        [buffer],
      );
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(reason instanceof Error ? reason.message : String(reason));
    }
  }
  return error ? (
    <div className="empty" role="alert">
      {error}
      <button className="secondary" onClick={() => setError('')}>
        Retry preview
      </button>
    </div>
  ) : (
    <iframe
      ref={frame}
      title="Plugin preview"
      className="interactive-preview"
      sandbox="allow-scripts"
      src={url}
      onLoad={() => void deliver()}
    />
  );
}
