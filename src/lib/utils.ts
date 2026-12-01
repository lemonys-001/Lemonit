/** Small shared helpers. */

let uidCounter = 0;
export function uid(prefix = 'id'): string {
  uidCounter = (uidCounter + 1) % 0xffff;
  return `${prefix}_${Date.now().toString(36)}_${uidCounter.toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/**
 * Read a message out of anything that was thrown.
 *
 * Not everything rejects with an Error: @ffmpeg/ffmpeg's worker posts
 * `e.toString()`, so it rejects with a plain string. `(e as Error).message`
 * then yields `undefined`, which is how every export failure surfaced as
 * "Export failed: undefined" and hid the real cause.
 */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message || e.name || 'Unknown error';
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object') {
    const o = e as { message?: unknown; error?: unknown; name?: unknown };
    if (typeof o.message === 'string' && o.message) return o.message;
    if (typeof o.error === 'string' && o.error) return o.error;
    if (typeof o.name === 'string' && o.name) return o.name;
    try { return JSON.stringify(e); } catch { /* circular */ }
  }
  return String(e);
}

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const round = (v: number, digits = 3) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

export function formatTime(sec: number, withFrames = false, fps = 30): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const base = `${h > 0 ? h + ':' : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  if (!withFrames) return base;
  const f = Math.floor((sec % 1) * fps);
  return `${base}.${String(f).padStart(2, '0')}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatDuration(sec: number): string {
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

/** Parse "HH:MM:SS.mmm" / "MM:SS" / seconds into seconds. */
export function parseTime(str: string): number | null {
  const t = str.trim();
  if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t);
  const parts = t.split(':').map((p) => parseFloat(p));
  if (parts.some((p) => isNaN(p))) return null;
  let sec = 0;
  for (const p of parts) sec = sec * 60 + p;
  return sec;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => clamp(Math.round(v * 255), 0, 255).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/**
 * Save a rendered file. On web/desktop this is a normal browser download; in the
 * Android app the WebView has no download handler, so it is written to device
 * storage via the Filesystem plugin (see lib/nativeFile.ts).
 */
export function downloadBlob(blob: Blob, filename: string) {
  const native = !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
    .Capacitor?.isNativePlatform?.();
  if (native) {
    void import('./nativeFile').then((m) => m.saveBlobNative(blob, filename)).catch(() => undefined);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function debounce<T extends (...args: never[]) => void>(fn: T, ms: number): T {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return ((...args: never[]) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  }) as T;
}

export const isMobile = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 860);

export const isIOS = () =>
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

export function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

/** Evaluate keyframes at local time t (seconds from clip start). */
/** Map an easing name to a 0..1 progress curve. */
export function easeProgress(ease: string | undefined, t: number): number {
  switch (ease) {
    case 'ease':
    case 'easeInOut': return easeInOut(t);
    case 'easeIn': return t * t;
    case 'easeOut': return 1 - (1 - t) * (1 - t);
    case 'hold': return 0;          // stay on the previous value until the next key
    default: return t;              // linear
  }
}

export function evalKeyframes(
  kfs: { t: number; v: number; ease?: string }[] | undefined,
  t: number,
  fallback: number
): number {
  if (!kfs || kfs.length === 0) return fallback;
  if (t <= kfs[0].t) return kfs[0].v;
  if (t >= kfs[kfs.length - 1].t) return kfs[kfs.length - 1].v;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i], b = kfs[i + 1];
    if (t >= a.t && t <= b.t) {
      const raw = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
      return lerp(a.v, b.v, easeProgress(a.ease, raw));
    }
  }
  return fallback;
}

export function projectDuration(tracks: { clips: { start: number; duration: number }[] }[]): number {
  let end = 0;
  for (const tr of tracks) for (const c of tr.clips) end = Math.max(end, c.start + c.duration);
  return end;
}

/** Deep clone that works on plain JSON data (fast path). */
export function clone<T>(v: T): T {
  return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
}
