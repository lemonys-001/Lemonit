/** Photo preview stage: WebGL canvas driven by the shared compositor. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePhotoStore, useActiveEdit, useActivePhoto } from '../../state/photoStore';
import { getMediaURL } from '../../engine/media';
import { loadPhotoImage, makeOrientedCanvas, renderPhoto } from '../../engine/photoRender';
import { photoOutputSize } from '../../photo/edit';
import { defaultPhotoEdit } from '../../photo/types';
import { Renderer } from '../../engine/renderer';
import { IconPhoto, IconCompare } from '../Icons';

export function PhotoStage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const orientedRef = useRef<{ img: HTMLImageElement; rotation: number; canvas: HTMLCanvasElement; version: number } | null>(null);
  const activeId = usePhotoStore((s) => s.activeId);
  const compare = usePhotoStore((s) => s.compare);
  const setCompare = usePhotoStore((s) => s.setCompare);
  const meta = useActivePhoto();
  const edit = useActiveEdit();
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [stage, setStage] = useState({ w: 640, h: 480 });
  const [err, setErr] = useState<string | null>(null);

  const effectiveEdit = compare ? defaultPhotoEdit() : edit;
  const out = useMemo(() => (meta ? photoOutputSize(meta, effectiveEdit, 1) : { w: 4, h: 3 }), [meta, effectiveEdit]);
  const fit = useMemo(() => {
    const availW = stage.w - 28, availH = stage.h - 28;
    const ar = out.w / out.h;
    let w = availW, h = availW / ar;
    if (h > availH) { h = availH; w = availH * ar; }
    return { w: Math.max(60, w), h: Math.max(60, h) };
  }, [stage, out]);

  const ready = !!meta && !!img && !err;

  // create renderer once (canvas is always mounted below)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try { rendererRef.current = new Renderer(canvas, { alpha: true }); }
    catch { setErr('WebGL2 is required for the photo editor.'); }
    return () => { rendererRef.current?.dispose(); rendererRef.current = null; };
  }, []);

  // load active image
  useEffect(() => {
    let alive = true;
    setImg(null);
    setErr(null);
    if (!activeId) return;
    getMediaURL(activeId).then(loadPhotoImage).then((im) => { if (alive) setImg(im); }).catch((e) => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [activeId]);

  // observe stage size
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const compute = () => { const r = el.getBoundingClientRect(); setStage({ w: r.width, h: r.height }); };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // render
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || !img || !meta) return;
    let o = orientedRef.current;
    if (!o || o.img !== img || o.rotation !== effectiveEdit.rotation) {
      const canvas = makeOrientedCanvas(img, effectiveEdit.rotation);
      o = { img, rotation: effectiveEdit.rotation, canvas, version: (o?.version ?? 0) + 1 };
      orientedRef.current = o;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rw = Math.max(2, Math.round(fit.w * dpr));
    const rh = Math.max(2, Math.round(fit.h * dpr));
    void renderPhoto(renderer, o.canvas, o.canvas.width, o.canvas.height, effectiveEdit, rw, rh, {
      transparent: meta.hasAlpha, background: '#000000', sourceVersion: o.version,
    }).catch((e) => setErr((e as Error).message));
  }, [img, meta, effectiveEdit, fit]);

  return (
    <div className="photo-stage" ref={stageRef}>
      <div className={`photo-canvas-wrap ${meta?.hasAlpha ? 'checker' : ''}`} style={{ width: fit.w, height: fit.h, opacity: ready ? 1 : 0 }}>
        <canvas ref={canvasRef} className="photo-canvas" style={{ width: '100%', height: '100%' }} />
      </div>
      {(!meta || !img) && !err && (
        <div className="photo-empty">
          <IconPhoto />
          <div>{meta ? 'Loading photo…' : 'Import a photo to start editing'}</div>
          <div className="small faint">Use the Import button below or drag an image here</div>
        </div>
      )}
      {err && <div className="photo-empty"><div>{err}</div></div>}
      {ready && (
        <div className="photo-stage-badge">
          <span className="badge">{out.w}×{out.h}</span>
          <button
            className={`badge photo-compare ${compare ? 'active' : ''}`}
            onPointerDown={() => setCompare(true)}
            onPointerUp={() => setCompare(false)}
            onPointerLeave={() => setCompare(false)}
            title="Hold to see the original"
          >
            <IconCompare style={{ width: 13, height: 13 }} /> {compare ? 'Original' : 'Hold: original'}
          </button>
        </div>
      )}
    </div>
  );
}
