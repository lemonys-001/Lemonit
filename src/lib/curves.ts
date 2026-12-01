/**
 * The one curve interpolation used everywhere: the GPU curve texture, the CPU
 * grade mirror, and both curve editors.
 *
 * This replaces a per-segment smoothstep, which had a real defect: smoothstep
 * between (0,0) and (1,1) is an S-curve, so simply enabling curves with the
 * default straight line silently added contrast. Monotone cubic Hermite
 * (Fritsch–Carlson) reproduces a straight line exactly, passes through every
 * control point, stays smooth with three or more points, and never overshoots
 * into a ringing halo the way an unclamped Catmull-Rom does.
 */
import type { CurvePoint } from '../types';

/** Sorted, de-duplicated copy of the control points. */
export function sortPoints(points: CurvePoint[]): CurvePoint[] {
  const pts = [...points].sort((a, b) => a.x - b.x);
  const out: CurvePoint[] = [];
  for (const p of pts) {
    // Two points at the same x would make a zero-width segment; keep the last.
    if (out.length && Math.abs(out[out.length - 1].x - p.x) < 1e-9) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

/**
 * Evaluate the curve at x. Fewer than two points is the identity. Values outside
 * the first/last control point hold that point's y, matching the editors.
 */
export function sampleCurve(points: CurvePoint[] | undefined, x: number): number {
  if (!points || points.length < 2) return x;
  const pts = sortPoints(points);
  const n = pts.length;
  if (n < 2) return x;
  if (x <= pts[0].x) return pts[0].y;
  if (x >= pts[n - 1].x) return pts[n - 1].y;

  // Secant slopes between consecutive points.
  const dx: number[] = [], slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const h = pts[i + 1].x - pts[i].x;
    dx.push(h);
    slope.push((pts[i + 1].y - pts[i].y) / (h || 1));
  }

  // Tangents: average of neighbouring secants, then limited so the segment
  // stays monotone. Collinear points give every tangent the same slope, which
  // is what makes a straight line come out straight.
  const m: number[] = new Array(n);
  m[0] = slope[0];
  m[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) m[i] = 0;
    else m[i] = (slope[i - 1] + slope[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / slope[i], b = m[i + 1] / slope[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * slope[i];
      m[i + 1] = t * b * slope[i];
    }
  }

  let i = 0;
  while (i < n - 2 && x > pts[i + 1].x) i++;
  const h = dx[i];
  const t = (x - pts[i].x) / (h || 1);
  const t2 = t * t, t3 = t2 * t;
  // Hermite basis.
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * pts[i].y + h10 * h * m[i] + h01 * pts[i + 1].y + h11 * h * m[i + 1];
}

/** The curve as a 256-entry 8-bit lookup, exactly what the GPU texture holds. */
export function curveTable(points: CurvePoint[] | undefined): Uint8Array {
  const out = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const y = sampleCurve(points, i / 255);
    out[i] = Math.max(0, Math.min(255, Math.round(y * 255)));
  }
  return out;
}
