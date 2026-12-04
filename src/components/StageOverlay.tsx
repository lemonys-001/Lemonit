/**
 * On-canvas manipulation layer, drawn over the preview.
 *
 * This is what replaces the old crop-by-slider UI: a real rectangle the user
 * grabs, with eight handles, an aspect lock and a dimmed offcut so it is obvious
 * what will be removed. The same component drives the mask box and the freehand
 * drawing surface, because all three need the identical screen<->frame mapping.
 *
 * All the maths lives in lib/geometry.ts so it can be tested without a DOM.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import {
  HANDLES, boxFromCrop, cropFromBox, clampBox, hitTest, resizeBox, fitAspect,
  clipFrameRect, CROP_RATIOS, unrotatePoint, type Box, type HitTarget,
} from '../lib/geometry';
import { appendPoint, makeStroke, simplify } from '../lib/drawing';
import { layerRows } from '../lib/layers';
import type { Clip } from '../types';
import {
  effectiveTransform, gizmoBoxFor, boxCenter, movePatch, scaleFromDrag, rotationFromDrag,
  GIZMO_SCALE_MIN, GIZMO_SCALE_MAX, type Transform,
} from '../lib/gizmo';
import { clamp } from '../lib/utils';
import { applyTransformPatch } from '../lib/transformActions';

const ZERO_CROP = { l: 0, t: 0, r: 0, b: 0 };

/** Pointer hit radius in CSS pixels: a real finger target, a precise mouse one. */
function hitRadius(): number {
  return window.matchMedia('(pointer: coarse)').matches ? 22 : 12;
}

export function StageOverlay({ width, height }: { width: number; height: number }) {
  const project = useStore((s) => s.project);
  const assets = useStore((s) => s.assets);
  const selection = useStore((s) => s.selection);
  const time = useStore((s) => s.time);
  const tool = useStore((s) => s.ui.stageTool);
  const cropAspect = useStore((s) => s.ui.cropAspect);
  const brush = useStore((s) => s.ui.brush);
  const updateClip = useStore((s) => s.updateClip);
  const setUI = useStore((s) => s.setUI);
  const rootRef = useRef<HTMLDivElement>(null);

  const clip: Clip | null = project.tracks.flatMap((t) => t.clips).find((c) => c.id === selection[0]) ?? null;
  const asset = clip?.assetId ? assets[clip.assetId] : null;
  const srcW = asset?.width || project.settings.width;
  const srcH = asset?.height || project.settings.height;

  // The frame rect the overlay maps into. In crop mode the player shows the
  // uncropped source, so the box must map against the uncropped rect too.
  const frameRect = (c: Clip): Box => {
    const a = c.assetId ? assets[c.assetId] : null;
    const w = a?.width || project.settings.width;
    const h = a?.height || project.settings.height;
    const useCrop = tool === 'crop' ? ZERO_CROP : c.crop;
    return clipFrameRect(w, h, project.settings.width, project.settings.height, { ...c, crop: useCrop });
  };

  /** The box being edited, in the coordinate space its settings use. */
  const activeBox = (): Box | null => {
    if (!clip) return null;
    if (tool === 'crop') return boxFromCrop(clip.crop);
    if (tool === 'mask') return { x: clip.mask.x, y: clip.mask.y, w: clip.mask.w, h: clip.mask.h };
    return null;
  };

  const box = activeBox();
  const fr = clip ? frameRect(clip) : null;
  const rotation = tool === 'mask' && clip ? clip.mask.rotation : 0;

  // ---- dragging the box -------------------------------------------------
  const dragRef = useRef<{ target: HitTarget; start: Box; px: number; py: number } | null>(null);
  const [live, setLive] = useState<Box | null>(null);

  const toFrame = useCallback((clientX: number, clientY: number): [number, number] => {
    const r = rootRef.current!.getBoundingClientRect();
    return [(clientX - r.left) / r.width, (clientY - r.top) / r.height];
  }, []);

  /** Frame point -> the box's own space (undo the clip fit and mask rotation). */
  const toBoxSpace = useCallback((fx: number, fy: number): [number, number] => {
    if (!fr) return [fx, fy];
    let bx = (fx - fr.x) / fr.w;
    let by = (fy - fr.y) / fr.h;
    if (rotation && box) {
      [bx, by] = unrotatePoint(bx, by, box.x + box.w / 2, box.y + box.h / 2, rotation);
    }
    return [bx, by];
  }, [fr, rotation, box]);

  const commitBox = useCallback((b: Box) => {
    if (!clip) return;
    if (tool === 'crop') updateClip(clip.id, { crop: cropFromBox(b) });
    else if (tool === 'mask') updateClip(clip.id, { mask: { ...clip.mask, x: b.x, y: b.y, w: b.w, h: b.h } });
  }, [clip, tool, updateClip]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (!clip || !fr) return;
    if (tool === 'draw') { startStroke(e); return; }
    if (tool === 'select') { pickLayer(e); return; }
    if (!box) return;
    const [fx, fy] = toFrame(e.clientX, e.clientY);
    const [bx, by] = toBoxSpace(fx, fy);
    const tol = hitRadius() / Math.max(1, fr.w * width);
    const target = hitTest(box, bx, by, tol);
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    dragRef.current = { target, start: box, px: fx, py: fy };
    setLive(box);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (tool === 'draw') { moveStroke(e); return; }
    const d = dragRef.current;
    if (!d || !fr) return;
    const [fx, fy] = toFrame(e.clientX, e.clientY);
    const dx = (fx - d.px) / fr.w;
    const dy = (fy - d.py) / fr.h;
    const ratio = CROP_RATIOS.find((r) => r.id === cropAspect)?.ratio ?? null;
    // The box is in NORMALIZED SOURCE units, but a ratio like 1:1 means square
    // in real pixels. Convert with the source's own shape, or a 1:1 crop of a
    // 16:9 clip comes out as a 16:9 rectangle.
    const aspect = tool === 'crop' && ratio ? ratio * (srcH / srcW) : null;
    const next = resizeBox(d.start, d.target, dx, dy, { aspect });
    setLive(next);
    commitBox(next);
  };

  const endDrag = (e: React.PointerEvent) => {
    if (tool === 'draw') { endStroke(e); return; }
    const d = dragRef.current;
    dragRef.current = null;
    try { (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
    if (d && live) commitBox(live);
    setLive(null);
  };

  // ---- click-to-select in select mode -----------------------------------
  const pickLayer = (e: React.PointerEvent) => {
    const [fx, fy] = toFrame(e.clientX, e.clientY);
    const rows = layerRows(project);
    for (const row of rows) {
      if (row.track.hidden || row.track.locked) continue;
      const r = frameRect(row.clip);
      if (fx >= r.x && fx <= r.x + r.w && fy >= r.y && fy <= r.y + r.h) {
        useStore.getState().select([row.clip.id], e.shiftKey);
        return;
      }
    }
    useStore.getState().select([]);
  };

  // ---- direct manipulation: move / scale / rotate gizmo ------------------
  // The selected layer gets a transform box right on the frame: drag the body
  // to move, a corner to resize, the top handle to rotate. Edits route through
  // applyTransformPatch so animated properties key at the playhead instead of
  // fighting the animation, and one drag is exactly one undo step.
  const gizmoRef = useRef<{
    mode: 'move' | 'scale' | 'rotate'; clipId: string;
    start: [number, number]; center: [number, number]; t0: Transform; moved: boolean;
  } | null>(null);
  const [readout, setReadout] = useState<string | null>(null);

  const gizmoLocal = clip ? Math.max(0, Math.min(clip.duration, time - clip.start)) : 0;
  const eff = clip ? effectiveTransform(clip, gizmoLocal) : null;
  const visual = !!clip && layerRows(project).some((r) => r.clip.id === clip.id);
  const gBox = clip && eff && visual
    ? gizmoBoxFor(clip, srcW, srcH, project.settings.width, project.settings.height, eff)
    : null;

  const gizmoText = (mode: 'move' | 'scale' | 'rotate', t: Transform): string =>
    mode === 'move' ? `X ${Math.round(t.x * 100)}% · Y ${Math.round(t.y * 100)}%`
      : mode === 'scale' ? `${Math.round(t.scale * 100)}%`
        : `${Math.round(t.rotation)}°`;

  const beginGizmo = (e: React.PointerEvent, mode: 'move' | 'scale' | 'rotate') => {
    if (!clip || !eff || !gBox) return;
    e.preventDefault();
    e.stopPropagation();
    try { rootRef.current?.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    gizmoRef.current = {
      mode, clipId: clip.id, start: toFrame(e.clientX, e.clientY),
      center: boxCenter(gBox), t0: eff, moved: false,
    };
    setReadout(gizmoText(mode, eff));
  };

  const moveGizmo = (e: React.PointerEvent) => {
    const g = gizmoRef.current;
    if (!g) return;
    const [fx, fy] = toFrame(e.clientX, e.clientY);
    let patch: Record<string, number>;
    if (g.mode === 'move') {
      let dx = fx - g.start[0];
      let dy = fy - g.start[1];
      // Shift locks to the dominant axis; Alt opts out of centre snapping.
      if (e.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
      patch = movePatch(g.t0, dx, dy, !e.altKey);
    } else if (g.mode === 'scale') {
      let scale = scaleFromDrag(g.t0.scale, g.center[0], g.center[1], g.start[0], g.start[1], fx, fy);
      if (e.shiftKey) scale = clamp(Math.round(scale * 4) / 4, GIZMO_SCALE_MIN, GIZMO_SCALE_MAX);
      patch = { scale };
    } else {
      patch = { rotation: rotationFromDrag(g.center[0], g.center[1], g.start[0], g.start[1], fx, fy, g.t0.rotation, e.shiftKey) };
    }
    if (!g.moved) {
      // Snapshot lazily on the first real change so a click never makes a
      // no-op undo entry — the same contract the inspector sliders follow.
      const t0 = g.t0 as unknown as Record<string, number>;
      if (!Object.entries(patch).some(([k, v]) => Math.abs(v - t0[k]) > 1e-6)) return;
      g.moved = true;
      useStore.getState().beginHistory();
    }
    applyTransformPatch(g.clipId, patch, false);
    setReadout(gizmoText(g.mode, { ...g.t0, ...patch }));
  };

  const endGizmo = (e: React.PointerEvent) => {
    if (!gizmoRef.current) return;
    gizmoRef.current = null;
    setReadout(null);
    try { rootRef.current?.releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
  };

  // ---- freehand drawing -------------------------------------------------
  const strokeRef = useRef<{ id: string; points: number[] } | null>(null);
  const [ink, setInk] = useState<number[]>([]);

  const startStroke = (e: React.PointerEvent) => {
    e.preventDefault();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ }
    const id = useStore.getState().addDrawClip();
    if (!id) return;
    const [fx, fy] = toFrame(e.clientX, e.clientY);
    strokeRef.current = { id, points: [fx, fy] };
    setInk([fx, fy]);
  };

  const moveStroke = (e: React.PointerEvent) => {
    const st = strokeRef.current;
    if (!st) return;
    const [fx, fy] = toFrame(e.clientX, e.clientY);
    st.points = appendPoint(st.points, fx, fy);
    setInk(st.points);
  };

  const endStroke = (e: React.PointerEvent) => {
    const st = strokeRef.current;
    strokeRef.current = null;
    try { (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
    setInk([]);
    if (!st || st.points.length < 2) return;
    const s = makeStroke(brush.color, brush.width, brush.opacity, brush.erase);
    s.points = simplify(st.points);
    useStore.getState().addStroke(st.id, s);
  };

  // Escape leaves whichever tool is active.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && tool !== 'select') setUI({ stageTool: 'select' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool, setUI]);

  if (tool === 'select') {
    // Clicks pick a layer; the selected layer shows a transform gizmo so it can
    // be moved, resized and rotated right on the frame — no panel required.
    const gx = gBox ? { x: gBox.x * width, y: gBox.y * height, w: gBox.w * width, h: gBox.h * height } : null;
    return (
      <div ref={rootRef} className="stage-overlay pick" onPointerDown={onPointerDown}
        onPointerMove={moveGizmo} onPointerUp={endGizmo} onPointerCancel={endGizmo}>
        {gx && eff && (
          <div className="gizmo-box" data-gizmo={clip!.id}
            style={{
              left: gx.x, top: gx.y, width: gx.w, height: gx.h,
              transform: eff.rotation ? `rotate(${eff.rotation}deg)` : undefined,
            }}
            onPointerDown={(e) => beginGizmo(e, 'move')}>
            {(['nw', 'ne', 'se', 'sw'] as const).map((h) => (
              <div key={h} className={`stage-handle gizmo-handle h-${h}`} data-handle={h}
                style={{ left: h.includes('w') ? '0%' : '100%', top: h.includes('n') ? '0%' : '100%' }}
                title="Drag to resize (Shift = quarter steps)"
                onPointerDown={(e) => beginGizmo(e, 'scale')} aria-hidden="true" />
            ))}
            <div className="gizmo-rot-stem" aria-hidden="true" />
            <div className="gizmo-rot" data-handle="rotate" title="Drag to rotate (Shift = 15° steps)"
              onPointerDown={(e) => beginGizmo(e, 'rotate')} aria-hidden="true" />
          </div>
        )}
        {readout && <div className="stage-readout gizmo-readout">{readout}</div>}
      </div>
    );
  }

  if (tool === 'draw') {
    const pts: string[] = [];
    for (let i = 0; i < ink.length; i += 2) pts.push(`${ink[i] * width},${ink[i + 1] * height}`);
    return (
      <div ref={rootRef} className="stage-overlay draw" onPointerDown={onPointerDown}
        onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <svg className="draw-live" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          {pts.length > 0 && (
            <polyline points={pts.join(' ')} fill="none"
              stroke={brush.erase ? 'rgba(255,255,255,0.45)' : brush.color}
              strokeOpacity={brush.erase ? 1 : brush.opacity}
              strokeWidth={Math.max(1, brush.width * height)} strokeLinecap="round" strokeLinejoin="round" />
          )}
        </svg>
        <div className="stage-hint">Draw on the frame · Esc to finish</div>
      </div>
    );
  }

  if (!clip || !box || !fr) {
    return (
      <div ref={rootRef} className="stage-overlay">
        <div className="stage-hint">Select a clip on the timeline first</div>
      </div>
    );
  }

  const shown = live ?? box;
  const px = { x: (fr.x + shown.x * fr.w) * width, y: (fr.y + shown.y * fr.h) * height, w: shown.w * fr.w * width, h: shown.h * fr.h * height };
  const isCrop = tool === 'crop';

  return (
    <div ref={rootRef} className={`stage-overlay ${tool}`} onPointerDown={onPointerDown}
      onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
      {/* dimmed offcut: four bands around the box, so what will be removed is
          visible rather than implied */}
      <svg className="stage-dim" width={width} height={height} aria-hidden="true">
        <defs>
          <mask id="stage-cut">
            <rect x="0" y="0" width={width} height={height} fill="white" />
            <rect x={px.x} y={px.y} width={px.w} height={px.h} fill="black"
              transform={rotation ? `rotate(${rotation} ${px.x + px.w / 2} ${px.y + px.h / 2})` : undefined} />
          </mask>
        </defs>
        <rect x="0" y="0" width={width} height={height} fill="rgba(0,0,0,0.55)" mask="url(#stage-cut)" />
      </svg>

      <div className="stage-box" style={{
        left: px.x, top: px.y, width: px.w, height: px.h,
        transform: rotation ? `rotate(${rotation}deg)` : undefined,
      }}>
        {/* rule-of-thirds guides, the framing aid every crop UI has */}
        <div className="stage-thirds" aria-hidden="true">
          <span /><span /><span /><span />
        </div>
        {HANDLES.map((h) => {
          const left = h.includes('w') ? 0 : h.includes('e') ? 100 : 50;
          const top = h.includes('n') ? 0 : h.includes('s') ? 100 : 50;
          return (
            <div key={h} className={`stage-handle h-${h}`} data-handle={h}
              style={{ left: `${left}%`, top: `${top}%` }} aria-hidden="true" />
          );
        })}
      </div>

      <div className="stage-readout">
        {isCrop ? 'Crop' : 'Mask'} {Math.round(shown.w * 100)}% × {Math.round(shown.h * 100)}%
        {rotation ? ` · ${Math.round(rotation)}°` : ''}
      </div>
      <div className="stage-hint">
        {isCrop ? 'Drag the box or its handles · Esc when done' : 'Drag to place the mask · Esc when done'}
      </div>
    </div>
  );
}

/**
 * Apply an aspect preset to a clip's crop, keeping the framing centre.
 * `srcW/srcH` are the source pixel dimensions: the preset is a pixel ratio, so
 * it has to be converted into the normalized box space the crop lives in.
 */
export function applyCropAspect(clip: Clip, ratioId: string, srcW: number, srcH: number): { l: number; t: number; r: number; b: number } {
  const ratio = CROP_RATIOS.find((r) => r.id === ratioId)?.ratio ?? null;
  const b = boxFromCrop(clip.crop);
  if (!ratio) return cropFromBox(clampBox(b));
  return cropFromBox(fitAspect(b, ratio * (srcH / Math.max(1, srcW))));
}
