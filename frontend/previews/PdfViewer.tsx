import { useEffect, useRef, useState } from 'react';
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ViewerProps } from '../preview';

GlobalWorkerOptions.workerSrc = workerUrl;
const zoomLevels = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export default function PdfViewer({ artifact }: ViewerProps) {
  const viewport = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const actualScale = useRef(1);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [loadRevision, setLoadRevision] = useState(0);
  const [page, setPage] = useState(1),
    [zoom, setZoom] = useState<number | null>(null);
  const [width, setWidth] = useState(0),
    [error, setError] = useState(''),
    [rendering, setRendering] = useState(true);
  useEffect(() => {
    setDocument(null);
    setError('');
    setRendering(true);
    const task = getDocument({ url: artifact.url });
    let disposed = false;
    task.promise
      .then((pdf) => {
        if (!disposed) {
          setDocument(pdf);
          setPage(1);
        }
      })
      .catch((reason) => {
        if (!disposed) {
          setError(
            `Could not open this PDF: ${reason instanceof Error ? reason.message : String(reason)}`,
          );
          setRendering(false);
        }
      });
    return () => {
      disposed = true;
      void task.destroy();
    };
  }, [artifact.url, loadRevision]);
  useEffect(() => {
    if (!viewport.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!document || !canvas.current || !width) return;
    let disposed = false,
      renderTask: RenderTask | undefined;
    setRendering(true);
    setError('');
    document
      .getPage(page)
      .then((pdfPage) => {
        if (disposed || !canvas.current) return;
        const base = pdfPage.getViewport({ scale: 1 });
        // ResizeObserver supplies the content box, which already excludes viewport padding.
        const scale = zoom ?? Math.max(0.1, width / base.width);
        actualScale.current = scale;
        const view = pdfPage.getViewport({ scale });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const target = canvas.current;
        target.width = Math.floor(view.width * ratio);
        target.height = Math.floor(view.height * ratio);
        target.style.width = `${view.width}px`;
        target.style.height = `${view.height}px`;
        renderTask = pdfPage.render({
          canvas: target,
          viewport: view,
          transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
        });
        return renderTask.promise;
      })
      .then(() => {
        if (!disposed) setRendering(false);
      })
      .catch((reason) => {
        if (!disposed && reason?.name !== 'RenderingCancelledException') {
          setError(
            'This PDF page could not be rendered. Export the document to open it externally.',
          );
          setRendering(false);
        }
      });
    return () => {
      disposed = true;
      renderTask?.cancel();
    };
  }, [document, page, zoom, width]);
  return (
    <div className="pdf-viewer">
      <div className="viewer-toolbar">
        <div role="group" aria-label="PDF pages">
          <button
            aria-label="Previous page"
            disabled={!document || page <= 1}
            onClick={() => setPage((value) => value - 1)}
          >
            ←
          </button>
          <label className="pdf-page-label">
            Page{' '}
            <input
              aria-label="PDF page"
              type="number"
              min={1}
              max={document?.numPages || 1}
              value={page}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isInteger(value) && value >= 1 && value <= (document?.numPages || 1))
                  setPage(value);
              }}
            />
            <span>of {document?.numPages || '…'}</span>
          </label>
          <button
            aria-label="Next page"
            disabled={!document || page >= document.numPages}
            onClick={() => setPage((value) => value + 1)}
          >
            →
          </button>
        </div>
        <span className="spacer" />
        <button
          aria-label="Zoom PDF out"
          disabled={!document || (zoom ?? actualScale.current) <= zoomLevels[0]}
          onClick={() =>
            setZoom(
              (value) =>
                [...zoomLevels]
                  .reverse()
                  .find((level) => level < (value ?? actualScale.current) - 0.001) ?? 0.25,
            )
          }
        >
          −
        </button>
        <select
          aria-label="PDF zoom"
          value={zoom ?? 'fit'}
          onChange={(event) =>
            setZoom(event.target.value === 'fit' ? null : Number(event.target.value))
          }
        >
          <option value="fit">Fit width</option>
          {zoomLevels.map((value) => (
            <option key={value} value={value}>
              {Math.round(value * 100)}%
            </option>
          ))}
        </select>
        <button
          aria-label="Zoom PDF in"
          disabled={!document || (zoom ?? actualScale.current) >= zoomLevels[zoomLevels.length - 1]}
          onClick={() =>
            setZoom(
              (value) =>
                zoomLevels.find((level) => level > (value ?? actualScale.current) + 0.001) ?? 4,
            )
          }
        >
          +
        </button>
      </div>
      <div className="pdf-viewport" ref={viewport}>
        <canvas
          ref={canvas}
          aria-label={`PDF page ${page}`}
          className={rendering ? 'is-rendering' : ''}
          style={{ display: error || !document ? 'none' : undefined }}
        />
        {error ? (
          <div className="empty" role="alert">
            {error}
            <button className="secondary" onClick={() => setLoadRevision((value) => value + 1)}>
              Retry PDF
            </button>
          </div>
        ) : (
          <>
            {rendering && (
              <div className="preview-loading" role="status">
                Rendering page…
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
