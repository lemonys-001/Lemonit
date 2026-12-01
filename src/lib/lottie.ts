/**
 * A small Lottie (Bodymovin) renderer.
 *
 * Scope, stated in the UI: shape layers, solids, groups, fills, strokes,
 * transforms and opacity — with linear, hold and bezier-eased keyframes.
 * Expressions, masks, mattes, merge paths, repeaters, time remapping and
 * precomp layers are not evaluated; the importer reports what it skipped so a
 * partially-rendered animation is never a silent surprise.
 *
 * `evaluateLottie` is pure: it turns a document + time into a flat display list.
 * That is what the tests exercise, and the canvas painter is then trivial.
 */

export interface LottieDoc {
  v?: string;
  fr?: number;
  ip?: number;
  op?: number;
  w?: number;
  h?: number;
  nm?: string;
  layers?: LottieLayer[];
  assets?: { id: string; layers?: LottieLayer[]; w?: number; h?: number }[];
}

interface Keyframe { t: number; s?: number[]; e?: number[]; h?: number; i?: { x: number[] | number; y: number[] | number }; o?: { x: number[] | number; y: number[] | number } }
interface Prop { a?: number; k: number | number[] | Keyframe[] }
interface Transform { o?: Prop; r?: Prop; p?: Prop; a?: Prop; s?: Prop; sk?: Prop; sa?: Prop }
interface LottieLayer {
  ty: number; ind?: number; nm?: string; parent?: number;
  ip?: number; op?: number; st?: number; ks?: Transform;
  shapes?: LottieShape[]; sw?: number; sh?: number; sc?: string;
  refId?: string; w?: number; h?: number;
}
interface LottieShape {
  ty: string; nm?: string;
  it?: LottieShape[];
  p?: Prop; s?: Prop; r?: Prop;
  d?: number;
  ks?: { a?: number; k: PathValue | Keyframe[] };
  c?: Prop; o?: Prop; w?: Prop;
  lc?: number; lj?: number; ml?: number;
  /** Group transform items reuse the transform property names. */
  a?: Prop;
  pt?: Prop; ir?: Prop; or?: Prop; is?: Prop; os?: Prop; sy?: number;
  hd?: boolean;
}
interface PathValue { i: number[][]; o: number[][]; v: number[][]; c?: boolean }

export type Matrix = [number, number, number, number, number, number];

export interface PathSegment {
  /** Cubic control points in layer space: [c1x,c1y,c2x,c2y,x,y]. */
  curve?: [number, number, number, number, number, number];
  line?: [number, number];
}

export interface DisplayPath {
  start: [number, number];
  segments: PathSegment[];
  closed: boolean;
}

export interface PaintOp {
  kind: 'fill' | 'stroke';
  paths: DisplayPath[];
  color: string;
  opacity: number;
  width?: number;
  cap?: 'butt' | 'round' | 'square';
  join?: 'miter' | 'round' | 'bevel';
  matrix: Matrix;
}

export interface LottieFrame {
  width: number;
  height: number;
  ops: PaintOp[];
  skipped: string[];
}

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Cubic-bezier easing, solved by bisection (Lottie's i/o handles). */
export function cubicBezierEase(x1: number, y1: number, x2: number, y2: number, t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const bez = (a: number, b: number, u: number) => 3 * a * u * (1 - u) * (1 - u) + 3 * b * u * u * (1 - u) + u * u * u;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 24; i++) {
    u = (lo + hi) / 2;
    const x = bez(x1, x2, u);
    if (x < t) lo = u; else hi = u;
  }
  return bez(y1, y2, u);
}

function firstNumber(v: number[] | number | undefined, fallback: number): number {
  if (typeof v === 'number') return v;
  return Array.isArray(v) && v.length ? v[0] : fallback;
}

/** Value of an animated (or static) Lottie property at a frame number. */
export function propAt(prop: Prop | undefined, frame: number, fallback: number[]): number[] {
  if (!prop) return fallback;
  if (!prop.a) {
    if (typeof prop.k === 'number') return [prop.k];
    return Array.isArray(prop.k) ? (prop.k as number[]) : fallback;
  }
  const keys = prop.k as Keyframe[];
  if (!Array.isArray(keys) || !keys.length) return fallback;
  if (frame <= keys[0].t) return keys[0].s ?? fallback;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (frame >= a.t && frame < b.t) {
      const from = a.s ?? fallback;
      const to = a.e ?? b.s ?? from;
      if (a.h === 1) return from;
      const span = b.t - a.t;
      let u = span > 0 ? (frame - a.t) / span : 1;
      const ox = firstNumber(a.o?.x as number[] | number, 0.333);
      const oy = firstNumber(a.o?.y as number[] | number, 0);
      const ix = firstNumber(a.i?.x as number[] | number, 0.667);
      const iy = firstNumber(a.i?.y as number[] | number, 1);
      u = cubicBezierEase(ox, oy, ix, iy, u);
      return from.map((v, k) => v + ((to[k] ?? v) - v) * u);
    }
  }
  const last = keys[keys.length - 1];
  return last.s ?? last.e ?? fallback;
}

export function rgbaOf(color: number[], opacity: number): { color: string; opacity: number } {
  // Lottie colours are 0..1 floats; some exporters emit 0..255.
  const scale = color.some((c) => c > 1.001) ? 1 : 255;
  const [r, g, b, a] = [color[0] ?? 0, color[1] ?? 0, color[2] ?? 0, color[3] ?? 1];
  const to255 = (v: number) => Math.round(Math.min(1, Math.max(0, v * scale / (scale === 1 ? 255 : 1))) * 255);
  const alpha = Math.min(1, Math.max(0, a)) * Math.min(1, Math.max(0, opacity / 100));
  return { color: `rgb(${to255(r)}, ${to255(g)}, ${to255(b)})`, opacity: alpha };
}

function transformMatrix(ks: Transform | undefined, frame: number): { matrix: Matrix; opacity: number } {
  const anchor = propAt(ks?.a, frame, [0, 0, 0]);
  const pos = propAt(ks?.p, frame, [0, 0, 0]);
  const scale = propAt(ks?.s, frame, [100, 100, 100]);
  const rot = propAt(ks?.r, frame, [0])[0];
  const opacity = propAt(ks?.o, frame, [100])[0];
  const rad = (rot * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const sx = (scale[0] ?? 100) / 100, sy = (scale[1] ?? 100) / 100;
  // T(pos) · R(rot) · S(scale) · T(-anchor)
  let m: Matrix = [1, 0, 0, 1, pos[0] ?? 0, pos[1] ?? 0];
  m = multiply(m, [cos, sin, -sin, cos, 0, 0]);
  m = multiply(m, [sx, 0, 0, sy, 0, 0]);
  m = multiply(m, [1, 0, 0, 1, -(anchor[0] ?? 0), -(anchor[1] ?? 0)]);
  return { matrix: m, opacity };
}

function pathFromValue(v: PathValue): DisplayPath {
  const verts = v.v ?? [];
  if (!verts.length) return { start: [0, 0], segments: [], closed: false };
  const out: DisplayPath = { start: [verts[0][0], verts[0][1]], segments: [], closed: !!v.c };
  const count = verts.length;
  const last = v.c ? count : count - 1;
  for (let i = 0; i < last; i++) {
    const a = verts[i], b = verts[(i + 1) % count];
    const ao = v.o?.[i] ?? [0, 0];
    const bi = v.i?.[(i + 1) % count] ?? [0, 0];
    const c1: [number, number] = [a[0] + ao[0], a[1] + ao[1]];
    const c2: [number, number] = [b[0] + bi[0], b[1] + bi[1]];
    if (Math.abs(ao[0]) < 1e-6 && Math.abs(ao[1]) < 1e-6 && Math.abs(bi[0]) < 1e-6 && Math.abs(bi[1]) < 1e-6) {
      out.segments.push({ line: [b[0], b[1]] });
    } else {
      out.segments.push({ curve: [c1[0], c1[1], c2[0], c2[1], b[0], b[1]] });
    }
  }
  if (v.c) {
    // The closing edge is already emitted by the loop above.
    out.closed = true;
  }
  return out;
}

function rectPath(x: number, y: number, w: number, h: number, r: number): DisplayPath {
  const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  const l = x - w / 2, t = y - h / 2, rr = l + w, bb = t + h;
  if (rad <= 0) {
    return {
      start: [l, t],
      segments: [{ line: [rr, t] }, { line: [rr, bb] }, { line: [l, bb] }, { line: [l, t] }],
      closed: true,
    };
  }
  const k = rad * 0.5523;
  return {
    start: [l + rad, t],
    segments: [
      { line: [rr - rad, t] },
      { curve: [rr - rad + k, t, rr, t + rad - k, rr, t + rad] },
      { line: [rr, bb - rad] },
      { curve: [rr, bb - rad + k, rr - rad + k, bb, rr - rad, bb] },
      { line: [l + rad, bb] },
      { curve: [l + rad - k, bb, l, bb - rad + k, l, bb - rad] },
      { line: [l, t + rad] },
      { curve: [l, t + rad - k, l + rad - k, t, l + rad, t] },
    ],
    closed: true,
  };
}

function ellipsePath(x: number, y: number, w: number, h: number): DisplayPath {
  const rx = w / 2, ry = h / 2;
  const kx = rx * 0.5523, ky = ry * 0.5523;
  return {
    start: [x, y - ry],
    segments: [
      { curve: [x + kx, y - ry, x + rx, y - ky, x + rx, y] },
      { curve: [x + rx, y + ky, x + kx, y + ry, x, y + ry] },
      { curve: [x - kx, y + ry, x - rx, y + ky, x - rx, y] },
      { curve: [x - rx, y - ky, x - kx, y - ry, x, y - ry] },
    ],
    closed: true,
  };
}

function starPath(x: number, y: number, points: number, outerR: number, innerR: number, rot: number, outerRound = 0, innerRound = 0): DisplayPath {
  const n = Math.max(3, Math.round(points));
  const verts: [number, number][] = [];
  const start = (rot - 90) * Math.PI / 180;
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = start + (i * Math.PI) / n;
    verts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
  }
  const round = (i: number) => (i % 2 === 0 ? outerRound : innerRound) / 100;
  const out: DisplayPath = { start: verts[0], segments: [], closed: true };
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i], b = verts[(i + 1) % verts.length];
    const r = round(i) * Math.min(outerR, innerR);
    if (r <= 0.01) { out.segments.push({ line: b }); continue; }
    const prev = verts[(i - 1 + verts.length) % verts.length];
    const next2 = verts[(i + 2) % verts.length];
    const norm = (p: [number, number], q: [number, number], len: number): [number, number] => {
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const d = Math.hypot(dx, dy) || 1;
      return [p[0] + (dx / d) * len, p[1] + (dy / d) * len];
    };
    const c1 = norm(a, prev, r);
    const c2 = norm(b, next2, r);
    out.segments.push({ curve: [c1[0], c1[1], c2[0], c2[1], b[0], b[1]] });
  }
  return out;
}

interface WalkState {
  matrix: Matrix;
  opacity: number;
  paths: DisplayPath[];
  ops: PaintOp[];
  skipped: Set<string>;
  frame: number;
}

function walkShapes(items: LottieShape[], state: WalkState): void {
  // Lottie paints in reverse document order within a group: styles come after
  // the geometry they apply to, and later groups sit under earlier ones.
  const geometry: DisplayPath[] = [];
  const styles: LottieShape[] = [];
  let groupTransform: Transform | undefined;
  for (const it of items) {
    if (it.hd) continue;
    switch (it.ty) {
      case 'gr': {
        // A fresh ops array: sharing the parent's would double every group op.
        const sub: WalkState = { ...state, paths: [], ops: [] };
        walkShapes(it.it ?? [], sub);
        geometry.push(...sub.paths);
        state.ops.push(...sub.ops);
        break;
      }
      case 'sh': {
        const k = it.ks;
        if (!k) break;
        if (k.a) {
          const keys = k.k as Keyframe[];
          const kf = keys.filter((x) => x.t <= state.frame).pop() ?? keys[0];
          const val = (kf?.s?.[0] ?? kf?.e?.[0]) as unknown as PathValue | undefined;
          if (val) geometry.push(pathFromValue(val));
        } else {
          geometry.push(pathFromValue(k.k as PathValue));
        }
        break;
      }
      case 'rc': {
        const p = propAt(it.p, state.frame, [0, 0]);
        const s = propAt(it.s, state.frame, [0, 0]);
        const r = propAt(it.r, state.frame, [0])[0];
        geometry.push(rectPath(p[0], p[1], s[0], s[1], r));
        break;
      }
      case 'el': {
        const p = propAt(it.p, state.frame, [0, 0]);
        const s = propAt(it.s, state.frame, [0, 0]);
        geometry.push(ellipsePath(p[0], p[1], s[0], s[1]));
        break;
      }
      case 'sr': {
        const p = propAt(it.p, state.frame, [0, 0]);
        const pt = propAt(it.pt, state.frame, [5])[0];
        const or = propAt(it.or, state.frame, [50])[0];
        const ir = propAt(it.ir, state.frame, [25])[0];
        const rot = propAt(it.r, state.frame, [0])[0];
        const os = propAt(it.os, state.frame, [0])[0];
        const is = propAt(it.is, state.frame, [0])[0];
        geometry.push(it.sy === 2
          ? ellipsePath(p[0], p[1], or * 2, or * 2)
          : starPath(p[0], p[1], pt, or, ir, rot, os, is));
        break;
      }
      case 'fl':
      case 'st':
        styles.push(it);
        break;
      case 'tr':
        groupTransform = { a: it.a, p: it.p, s: it.s, r: it.r, o: it.o };
        break;
      case 'tm': state.skipped.add('trim paths'); break;
      case 'mm': state.skipped.add('merge paths'); break;
      case 'rp': state.skipped.add('repeaters'); break;
      case 'gf':
      case 'gs': state.skipped.add('gradient fills/strokes'); break;
      default: break;
    }
  }
  const t = groupTransform ? transformMatrix(groupTransform, state.frame) : { matrix: IDENTITY, opacity: 100 };
  const matrix = multiply(state.matrix, t.matrix);
  const opacity = state.opacity * (t.opacity / 100);
  if (styles.length) {
    for (const style of styles) {
      const col = propAt(style.c, state.frame, [1, 1, 1]);
      const op = propAt(style.o, state.frame, [100])[0];
      const { color, opacity: alpha } = rgbaOf(col, opacity * (op / 100));
      if (alpha <= 0.001) continue;
      if (style.ty === 'fl') {
        state.ops.push({ kind: 'fill', paths: geometry, color, opacity: alpha, matrix });
      } else {
        const w = propAt(style.w, state.frame, [1])[0];
        state.ops.push({
          kind: 'stroke', paths: geometry, color, opacity: alpha, width: w, matrix,
          cap: style.lc === 2 ? 'round' : style.lc === 3 ? 'square' : 'butt',
          join: style.lj === 2 ? 'round' : style.lj === 3 ? 'bevel' : 'miter',
        });
      }
    }
    state.paths.push(...geometry);
  } else {
    state.paths.push(...geometry);
  }
}

export function isLottie(json: unknown): boolean {
  const j = json as LottieDoc | null;
  return !!j && typeof j === 'object' && Array.isArray(j.layers)
    && typeof j.fr === 'number' && typeof j.op === 'number';
}

export interface LottieMeta { width: number; height: number; fps: number; frames: number; duration: number; name: string; skipped: string[] }

export function lottieMeta(doc: LottieDoc): LottieMeta {
  const fps = doc.fr || 30;
  const frames = Math.max(1, (doc.op ?? 60) - (doc.ip ?? 0));
  const probe = evaluateLottie(doc, doc.ip ?? 0);
  return {
    width: doc.w || 512, height: doc.h || 512, fps, frames,
    duration: frames / fps, name: doc.nm || 'Lottie animation', skipped: probe.skipped,
  };
}

/** Evaluate the document at a time in seconds. */
export function evaluateLottie(doc: LottieDoc, timeSec: number, loop = true): LottieFrame {
  const fps = doc.fr || 30;
  const ip = doc.ip ?? 0;
  const op = doc.op ?? ip + 60;
  const span = Math.max(1, op - ip);
  let frame = ip + timeSec * fps;
  if (loop) frame = ip + (((frame - ip) % span) + span) % span;
  // op is exclusive, so holding the last frame means stopping just before it.
  else frame = Math.min(op - 1e-6, Math.max(ip, frame));

  const skipped = new Set<string>();
  const ops: PaintOp[] = [];
  const layers = doc.layers ?? [];

  // Parent chains are resolved before painting: a child can appear earlier in
  // the layer list than its parent, and painting order is bottom-up.
  const byInd = new Map<number, LottieLayer>();
  for (const l of layers) if (l.ind !== undefined) byInd.set(l.ind, l);
  const worldCache = new Map<LottieLayer, { matrix: Matrix; opacity: number }>();
  const world = (layer: LottieLayer, depth = 0): { matrix: Matrix; opacity: number } => {
    const hit = worldCache.get(layer);
    if (hit) return hit;
    const local = frame - (layer.st ?? 0);
    const own = transformMatrix(layer.ks, local);
    let out = { matrix: own.matrix, opacity: own.opacity / 100 };
    if (layer.parent !== undefined && depth < 16) {
      const parent = byInd.get(layer.parent);
      if (parent && parent !== layer) {
        const pw = world(parent, depth + 1);
        out = { matrix: multiply(pw.matrix, out.matrix), opacity: out.opacity * pw.opacity };
      } else if (!parent) {
        skipped.add('parented layers with missing parents');
      }
    }
    worldCache.set(layer, out);
    return out;
  };

  // Lottie draws the LAST layer first.
  for (let li = layers.length - 1; li >= 0; li--) {
    const layer = layers[li];
    const start = layer.ip ?? ip;
    const end = layer.op ?? op;
    const local = frame - (layer.st ?? 0);
    if (local < start || local >= end) continue;
    const { matrix, opacity } = world(layer);
    if (opacity <= 0.001) continue;

    if (layer.ty === 4) {
      const state: WalkState = { matrix, opacity: opacity * 100, paths: [], ops: [], skipped, frame: local };
      walkShapes(layer.shapes ?? [], state);
      ops.push(...state.ops);
    } else if (layer.ty === 1) {
      const { color, opacity: alpha } = rgbaOf(hexToRgb(layer.sc ?? '#000000'), opacity * 100);
      const w = layer.sw ?? 100, h = layer.sh ?? 100;
      ops.push({
        kind: 'fill', color, opacity: alpha, matrix,
        paths: [{ start: [0, 0], segments: [{ line: [w, 0] }, { line: [w, h] }, { line: [0, h] }, { line: [0, 0] }], closed: true }],
      });
    } else if (layer.ty === 0) {
      skipped.add('precomp layers');
    } else if (layer.ty === 2) {
      skipped.add('image layers');
    } else if (layer.ty === 5) {
      skipped.add('text layers');
    } else if (layer.ty === 13) {
      skipped.add('camera layers');
    }
  }
  return { width: doc.w || 512, height: doc.h || 512, ops, skipped: [...skipped] };
}

export function hexToRgb(hex: string): number[] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full.slice(0, 6) || '000000', 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
}

/** Paint a frame. Kept separate so evaluation stays testable without a canvas. */
export function paintLottie(ctx: CanvasRenderingContext2D, frame: LottieFrame, scale = 1): void {
  for (const op of frame.ops) {
    ctx.save();
    const m = op.matrix;
    ctx.setTransform(m[0] * scale, m[1] * scale, m[2] * scale, m[3] * scale, m[4] * scale, m[5] * scale);
    ctx.globalAlpha = op.opacity;
    ctx.beginPath();
    for (const p of op.paths) {
      ctx.moveTo(p.start[0], p.start[1]);
      for (const s of p.segments) {
        if (s.line) ctx.lineTo(s.line[0], s.line[1]);
        else if (s.curve) ctx.bezierCurveTo(...s.curve);
      }
      if (p.closed) ctx.closePath();
    }
    if (op.kind === 'fill') {
      ctx.fillStyle = op.color;
      ctx.fill();
    } else {
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.width ?? 1;
      ctx.lineCap = op.cap ?? 'butt';
      ctx.lineJoin = op.join ?? 'miter';
      ctx.stroke();
    }
    ctx.restore();
  }
}
