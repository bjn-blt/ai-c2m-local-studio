import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { ViewerProps } from '../preview';

export default function ImageViewer({ artifact }: ViewerProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const host = viewport.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) =>
      setBounds({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const fitted =
    natural.width && natural.height
      ? Math.min((bounds.width - 48) / natural.width, (bounds.height - 48) / natural.height, 1)
      : 1;
  const scale = zoom ?? Math.max(0.01, fitted);
  const changeZoom = (value: number) => setZoom(Math.min(16, Math.max(0.05, value)));
  const reset = (value: number | null) => {
    setZoom(value);
    setOffset({ x: 0, y: 0 });
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current)
      setOffset({
        x: drag.current.originX + event.clientX - drag.current.x,
        y: drag.current.originY + event.clientY - drag.current.y,
      });
  };
  return (
    <div className="image-viewer">
      <div className="viewer-toolbar">
        <div role="group" aria-label="Image zoom">
          <button aria-label="Zoom out" onClick={() => changeZoom(scale / 1.25)}>
            −
          </button>
          <span className="zoom-label">{Math.round(scale * 100)}%</span>
          <button aria-label="Zoom in" onClick={() => changeZoom(scale * 1.25)}>
            +
          </button>
        </div>
        <button className={zoom === null ? 'active' : ''} onClick={() => reset(null)}>
          Fit
        </button>
        <button className={zoom === 1 ? 'active' : ''} onClick={() => reset(1)}>
          Original
        </button>
        <span className="viewer-hint">Drag to pan · scroll to zoom</span>
      </div>
      <div
        className="image-viewport"
        ref={viewport}
        onWheel={(event) => changeZoom(scale * (event.deltaY < 0 ? 1.1 : 1 / 1.1))}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            x: event.clientX,
            y: event.clientY,
            originX: offset.x,
            originY: offset.y,
          };
        }}
        onPointerMove={move}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onDoubleClick={() => reset(null)}
      >
        {failed ? (
          <div className="empty" role="alert">
            This image could not be loaded. Try exporting the original file.
          </div>
        ) : (
          <img
            src={artifact.url}
            alt={artifact.name}
            draggable={false}
            onError={() => setFailed(true)}
            onLoad={(event) =>
              setNatural({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }
            style={{
              width: natural.width ? natural.width * scale : undefined,
              height: natural.height ? natural.height * scale : undefined,
              transform: `translate(${offset.x}px, ${offset.y}px)`,
              visibility: natural.width ? 'visible' : 'hidden',
            }}
          />
        )}
        {!natural.width && !failed && (
          <div className="preview-loading" role="status">
            Loading image…
          </div>
        )}
      </div>
      {!!natural.width && (
        <div className="viewer-caption">
          {natural.width} × {natural.height} px
        </div>
      )}
    </div>
  );
}
