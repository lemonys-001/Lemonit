/**
 * Pure geometry for the on-canvas crop / mask / transform boxes.
 *
 * Everything here works in normalized 0..1 coordinates so the same maths drives
 * the preview overlay, the export bake and the tests — no DOM, no React. The
 * crop box the user drags and the {l,t,r,b} insets the renderer consumes are two
 * views of one rectangle, and converting between them is where off-by-one and
 * inverted-axis bugs live, so it is all here and unit-tested.
 */

export interface Box { x: number; y: number; w: number; h: number }
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export type HitTarget = Handle | 'move';

export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Smallest box a drag may produce, as a fraction of the frame. */
export const MIN_BOX = 0.04;

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Crop insets -> the rectangle the user sees and drags. */
export function boxFromCrop(crop: { l: number; t: number; r: number; b: number }): Box {
  return {
    x: crop.l,
    y: crop.t,
    w: Math.max(0, 1 - crop.l - crop.r),
    h: Math.max(0, 1 - crop.t - crop.b),
  };
}

/** The dragged rectangle -> crop insets. Always sums to <= 1 per axis. */
export function cropFromBox(b: Box): { l: number; t: number; r: number; b: number } {
  const x = clamp01(b.x);
  const y = clamp01(b.y);
  const w = Math.max(0, Math.min(b.w, 1 - x));
  const h = Math.max(0, Math.min(b.h, 1 - y));
  return { l: x, t: y, r: 1 - x - w, b: 1 - y - h };
}

/** Keep a box inside the unit square without changing its size if possible. */
export function clampBox(b: Box, min = MIN_BOX): Box {
  const w = Math.max(min, Math.min(1, b.w));
  const h = Math.max(min, Math.min(1, b.h));
  return { x: Math.max(0, Math.min(1 - w, b.x)), y: Math.max(0, Math.min(1 - h, b.y)), w, h };
}

export function boxCenter(b: Box): [number, number] {
  return [b.x + b.w / 2, b.y + b.h / 2];
}

/** Anchor point of a handle, in normalized coordinates. */
export function handlePoint(b: Box, h: Handle): [number, number] {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const left = b.x, right = b.x + b.w, top = b.y, bottom = b.y + b.h;
  switch (h) {
    case 'nw': return [left, top];
    case 'n': return [cx, top];
    case 'ne': return [right, top];
    case 'e': return [right, cy];
    case 'se': return [right, bottom];
    case 's': return [cx, bottom];
    case 'sw': return [left, bottom];
    case 'w': return [left, cy];
  }
}

/**
 * Which part of the box is under the pointer. Corners win over edges, and the
 * interior is 'move'. `tol` is in the same normalized units as the box, so the
 * caller converts its pixel hit radius using the on-screen size — that is what
 * keeps a 24px mouse target and a 44px touch target equally grabbable.
 */
export function hitTest(b: Box, px: number, py: number, tol: number): HitTarget | null {
  // Corners first: an edge midpoint must not swallow a corner grab.
  const corners: Handle[] = ['nw', 'ne', 'se', 'sw'];
  for (const h of corners) {
    const [hx, hy] = handlePoint(b, h);
    if (Math.abs(px - hx) <= tol && Math.abs(py - hy) <= tol) return h;
  }
  const edges: Handle[] = ['n', 'e', 's', 'w'];
  for (const h of edges) {
    const [hx, hy] = handlePoint(b, h);
    const along = h === 'n' || h === 's' ? Math.abs(px - hx) <= b.w / 2 : Math.abs(py - hy) <= b.h / 2;
    const across = h === 'n' || h === 's' ? Math.abs(py - hy) <= tol : Math.abs(px - hx) <= tol;
    if (along && across) return h;
  }
  if (px >= b.x - tol && px <= b.x + b.w + tol && py >= b.y - tol && py <= b.y + b.h + tol) return 'move';
  return null;
}

export interface ResizeOpts {
  /** Lock w/h to this ratio (in frame units). Null = free. */
  aspect?: number | null;
  min?: number;
}

/**
 * Drag a handle (or the whole box) by a normalized delta.
 *
 * Edge drags move one side; corner drags move two. With an aspect lock the
 * dominant axis of the drag drives the other so the box never fights the
 * pointer. The result is always inside the unit square and at least `min` big.
 */
export function resizeBox(start: Box, target: HitTarget, dx: number, dy: number, opts: ResizeOpts = {}): Box {
  const min = opts.min ?? MIN_BOX;
  if (target === 'move') {
    return clampBox({ ...start, x: start.x + dx, y: start.y + dy }, min);
  }

  let { x, y, w, h } = start;
  const right = x + w, bottom = y + h;
  const west = target === 'nw' || target === 'w' || target === 'sw';
  const east = target === 'ne' || target === 'e' || target === 'se';
  const north = target === 'nw' || target === 'n' || target === 'ne';
  const south = target === 'sw' || target === 's' || target === 'se';

  if (west) { const nx = Math.min(right - min, Math.max(0, x + dx)); w = right - nx; x = nx; }
  if (east) { w = Math.max(min, Math.min(1 - x, w + dx)); }
  if (north) { const ny = Math.min(bottom - min, Math.max(0, y + dy)); h = bottom - ny; y = ny; }
  if (south) { h = Math.max(min, Math.min(1 - y, h + dy)); }

  const aspect = opts.aspect;
  if (aspect && aspect > 0) {
    // Which axis the user is actually driving. A pure vertical edge drag has to
    // grow the width, and vice versa, or the lock would make the handle stick.
    const verticalOnly = target === 'n' || target === 's';
    const horizontalOnly = target === 'e' || target === 'w';
    const useHeight = verticalOnly || (!horizontalOnly && Math.abs(dy) > Math.abs(dx));
    if (useHeight) {
      const nw = h * aspect;
      if (west) x = right - nw;
      w = nw;
    } else {
      const nh = w / aspect;
      if (north) y = bottom - nh;
      h = nh;
    }
    // An aspect-locked box can overflow the frame; shrink it about the anchored
    // corner rather than letting clampBox silently change the ratio.
    const over = Math.max(w > 1 ? w : 0, h > 1 ? h : 0);
    if (over > 0) {
      const k = 1 / over;
      const nw = w * k, nh = h * k;
      if (west) x = right - nw;
      if (north) y = bottom - nh;
      w = nw; h = nh;
    }
    if (w < min || h < min) {
      const k = Math.max(min / w, min / h);
      const nw = w * k, nh = h * k;
      if (west) x = right - nw;
      if (north) y = bottom - nh;
      w = nw; h = nh;
    }
  }
  return clampBox({ x, y, w, h }, min);
}

/** Aspect presets offered by the crop UI, in frame units. */
export const CROP_RATIOS: { id: string; label: string; ratio: number | null }[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
];

/**
 * Largest box of `aspect` (w/h in frame units) centred in the current box.
 * Used by the ratio presets so choosing 1:1 keeps the user's framing centre.
 */
export function fitAspect(b: Box, aspect: number): Box {
  const [cx, cy] = boxCenter(b);
  let w = b.w, h = b.h;
  if (w / h > aspect) w = h * aspect; else h = w / aspect;
  return clampBox({ x: cx - w / 2, y: cy - h / 2, w, h });
}

/**
 * Where a clip actually lands on screen, as fractions of the project frame.
 * This is the contain-fit the GPU renderer does, reproduced in closed form so
 * the overlay box lines up with the pixels. Shared by the crop/mask overlay and
 * the chroma colour picker, which used to carry its own copy of this maths.
 */
export function clipFrameRect(
  srcW: number, srcH: number, projW: number, projH: number,
  clip: { scale: number; x: number; y: number; crop: { l: number; t: number; r: number; b: number } },
): Box {
  const cw = Math.max(1, srcW * (1 - clip.crop.l - clip.crop.r));
  const ch = Math.max(1, srcH * (1 - clip.crop.t - clip.crop.b));
  const srcAR = cw / ch, projAR = projW / projH;
  let fitW: number, fitH: number;
  if (srcAR > projAR) { fitW = projW; fitH = projW / srcAR; } else { fitH = projH; fitW = projH * srcAR; }
  fitW *= clip.scale; fitH *= clip.scale;
  const w = fitW / projW, h = fitH / projH;
  return { x: 0.5 + clip.x - w / 2, y: 0.5 + clip.y - h / 2, w, h };
}

/** Map a point in the unit square through a rotation about a centre. */
export function rotatePoint(px: number, py: number, cx: number, cy: number, deg: number): [number, number] {
  if (!deg) return [px, py];
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  const dx = px - cx, dy = py - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

/** Inverse of rotatePoint — screen point back into the box's own frame. */
export function unrotatePoint(px: number, py: number, cx: number, cy: number, deg: number): [number, number] {
  return rotatePoint(px, py, cx, cy, -deg);
}

/**
 * Keep numeric crop sliders from producing an inverted or empty rectangle.
 * Dragging the box already clamps; the sliders need the same guarantee so a
 * user typing 0.9 on both sides cannot make the clip disappear.
 */
export function clampCrop(c: { l: number; t: number; r: number; b: number }, min = MIN_BOX) {
  const l = clamp01(c.l), t = clamp01(c.t);
  const r = Math.max(0, Math.min(clamp01(c.r), 1 - l - min));
  const b = Math.max(0, Math.min(clamp01(c.b), 1 - t - min));
  return { l, t, r, b };
}
