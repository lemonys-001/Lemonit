/**
 * Pure helpers for freehand drawing. No canvas here — the rasterizer lives in
 * engine/drawRender.ts. Keeping the stroke maths separate means the reveal
 * animation and the undo behaviour can be tested without a GPU.
 */
import type { DrawStroke, DrawSettings } from '../types';

let seq = 0;
const strokeId = () => `st${Date.now().toString(36)}${(seq++).toString(36)}`;

export function makeStroke(color: string, width: number, opacity = 1, erase = false): DrawStroke {
  return { id: strokeId(), points: [], color, width, opacity, erase };
}

/**
 * Append a point, skipping ones closer than `minDist` (normalized) to the last.
 * A pointer can fire hundreds of moves per second; without this a one-second
 * scribble would store thousands of near-identical points and bloat every
 * autosave. A single tap still records one point so dots work.
 */
export function appendPoint(points: number[], x: number, y: number, minDist = 0.002): number[] {
  const n = points.length;
  if (n >= 2) {
    const dx = x - points[n - 2], dy = y - points[n - 1];
    if (dx * dx + dy * dy < minDist * minDist) return points;
  }
  return [...points, x, y];
}

/** Total polyline length of one stroke, in normalized frame units. */
export function strokeLength(points: number[]): number {
  let total = 0;
  for (let i = 2; i < points.length; i += 2) {
    total += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
  }
  return total;
}

export function totalLength(strokes: DrawStroke[]): number {
  return strokes.reduce((n, s) => n + strokeLength(s.points), 0);
}

/** Perpendicular distance from p to the segment ab, for simplification. */
function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Ramer–Douglas–Peucker on a flat point array. Pointer input is noisy and
 * dense; this keeps the shape while cutting the stored point count hard, which
 * matters because strokes are serialized into every project save.
 */
export function simplify(points: number[], tol = 0.0015): number[] {
  const n = points.length / 2;
  if (n <= 2 || tol <= 0) return points;
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    let worst = -1, worstD = 0;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(points[i * 2], points[i * 2 + 1], points[a * 2], points[a * 2 + 1], points[b * 2], points[b * 2 + 1]);
      if (d > worstD) { worstD = d; worst = i; }
    }
    if (worstD > tol && worst > 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i * 2], points[i * 2 + 1]);
  return out;
}

/**
 * Strokes as they should look `progress` of the way through the reveal.
 * Ink is laid down in stroke order, so the last visible stroke is truncated
 * mid-segment rather than popping in whole.
 */
export function revealStrokes(strokes: DrawStroke[], progress: number): DrawStroke[] {
  if (progress >= 1) return strokes;
  if (progress <= 0) return [];
  const total = totalLength(strokes);
  if (total <= 0) return strokes;
  let budget = total * progress;
  const out: DrawStroke[] = [];
  for (const s of strokes) {
    const len = strokeLength(s.points);
    if (len <= budget) { out.push(s); budget -= len; continue; }
    // Partial stroke: walk segments until the budget runs out.
    const pts: number[] = [s.points[0], s.points[1]];
    let left = budget;
    let consumed = 0;
    for (let i = 2; i < s.points.length; i += 2) {
      const ax = s.points[i - 2], ay = s.points[i - 1];
      const bx = s.points[i], by = s.points[i + 1];
      const seg = Math.hypot(bx - ax, by - ay);
      if (seg <= left) { pts.push(bx, by); left -= seg; consumed += seg; }
      else {
        const t = seg > 0 ? left / seg : 0;
        pts.push(ax + (bx - ax) * t, ay + (by - ay) * t);
        consumed += left;
        break;
      }
    }
    // Only emit the partial stroke if the budget actually reached into it. At
    // an exact stroke boundary the walk consumes nothing, and pushing a
    // zero-length polyline would paint a stray dot where the next stroke starts.
    if (consumed > 1e-9) out.push({ ...s, points: pts });
    break;
  }
  return out;
}

/** Bounding box of all ink, normalized; null when nothing is drawn. */
export function inkBounds(strokes: DrawStroke[]): { x: number; y: number; w: number; h: number } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    for (let i = 0; i < s.points.length; i += 2) {
      minX = Math.min(minX, s.points[i]); maxX = Math.max(maxX, s.points[i]);
      minY = Math.min(minY, s.points[i + 1]); maxY = Math.max(maxY, s.points[i + 1]);
    }
  }
  if (!isFinite(minX)) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** A stable fingerprint of the ink, used as the raster cache key. */
export function drawKey(d: DrawSettings, progress: number): string {
  let h = 2166136261;
  const mix = (n: number) => { h ^= n; h = Math.imul(h, 16777619); };
  mix(Math.round(progress * 1000));
  for (const s of d.strokes) {
    mix(s.erase ? 1 : 0);
    mix(Math.round(s.width * 10000));
    mix(Math.round(s.opacity * 1000));
    for (let i = 0; i < s.color.length; i++) mix(s.color.charCodeAt(i));
    mix(s.points.length);
    for (const v of s.points) mix(Math.round(v * 10000));
  }
  return (h >>> 0).toString(36);
}

export const BRUSH_COLORS = ['#ffffff', '#f5d90a', '#ff5c6c', '#3ddc84', '#5b9dff', '#b8f135', '#ff9f43', '#000000'];
