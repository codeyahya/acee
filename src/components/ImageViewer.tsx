import { useEffect, useRef, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { readImageData } from '../services/tauri';
import type { OpenFile } from '../types';

interface ImageViewerProps {
  file: OpenFile;
}

function getMimeType(path: string) {
  const extension = path.split('.').pop()?.toLowerCase();
  if (extension === 'svg') return 'image/svg+xml';
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'tif' || extension === 'tiff') return 'image/tiff';
  if (extension === 'ico') return 'image/vnd.microsoft.icon';
  return `image/${extension ?? 'png'}`;
}

export default function ImageViewer({ file }: ImageViewerProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [src, setSrc] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSrc('');
    setError(null);
    setDimensions({ width: 0, height: 0 });
    setZoom(null);
    void readImageData(file.path).then((data) => {
      if (!cancelled) setSrc(`data:${getMimeType(file.path)};base64,${data}`);
    }).catch((loadError: unknown) => {
      if (!cancelled) setError(String(loadError));
    });
    return () => { cancelled = true; };
  }, [file.path]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fitZoom = dimensions.width && dimensions.height && viewport.width && viewport.height
    ? Math.min((viewport.width - 48) / dimensions.width, (viewport.height - 48) / dimensions.height, 1)
    : 1;
  const scale = zoom ?? fitZoom;

  return (
    <section className="image-viewer" aria-label={`Image viewer for ${file.name}`}>
      <div className="image-viewer-toolbar">
        <span className="image-viewer-name" title={file.path}>{file.name}</span>
        {dimensions.width > 0 && <span className="image-viewer-dimensions">{dimensions.width} × {dimensions.height}</span>}
        <div className="image-viewer-zoom">
          <button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => setZoom(Math.max(0.1, scale / 1.25))}><ZoomOut size={15} /></button>
          <span>{Math.round(scale * 100)}%</span>
          <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => setZoom(Math.min(8, scale * 1.25))}><ZoomIn size={15} /></button>
          <button type="button" title="Fit image" aria-label="Fit image" onClick={() => setZoom(null)}><Maximize2 size={14} /></button>
        </div>
      </div>
      <div
        className={`image-viewer-viewport${scale > fitZoom + 0.01 ? ' zoomed' : ''}`}
        ref={viewportRef}
        onPointerDown={(event) => {
          if (scale <= fitZoom + 0.01 || event.button !== 0) return;
          const element = event.currentTarget;
          dragRef.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
          element.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag) return;
          event.currentTarget.scrollLeft = drag.left - (event.clientX - drag.x);
          event.currentTarget.scrollTop = drag.top - (event.clientY - drag.y);
        }}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerCancel={() => { dragRef.current = null; }}
      >
        {error ? (
          <div className="image-viewer-message" role="alert">Could not load image: {error}</div>
        ) : src ? (
          <img
            src={src}
            alt={file.name}
            draggable={false}
            style={{ width: dimensions.width ? `${dimensions.width * scale}px` : 'auto', height: dimensions.height ? `${dimensions.height * scale}px` : 'auto' }}
            onLoad={(event) => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            onError={() => setError('Unsupported or invalid image data.')}
          />
        ) : (
          <div className="image-viewer-message" role="status">Loading image…</div>
        )}
      </div>
    </section>
  );
}
