/**
 * Lightweight on-device "smart" features that need no model download:
 *  - Scene detection (histogram differencing)
 *  - Silence removal (RMS gating)
 *  - Auto-reframe (motion + saliency subject tracking → position keyframes)
 *  - Object tracking (template matching → keyframes for text/stickers)
 * All run locally, sample frames at low resolution, and yield to the UI.
 */
import type { Asset, Clip } from '../types';
import { getMediaURL } from '../engine/media';
import { getMediaBlob } from '../engine/media';
import { clamp } from '../lib/utils';

const yieldFrame = () => new Promise<void>((r) => setTimeout(r, 0));

interface Sampler {
  el: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  seek: (t: number) => Promise<ImageData>;
  dispose: () => void;
}

async function makeSampler(url: string, w: number, h: number): Promise<Sampler> {
  const el = document.createElement('video');
  el.muted = true;
  el.playsInline = true;
  el.preload = 'auto';
  el.src = url;
  await new Promise<void>((res, rej) => {
    const to = setTimeout(() => rej(new Error('Video load timed out')), 20000);
    el.onloadeddata = () => { clearTimeout(to); res(); };
    el.onerror = () => { clearTimeout(to); rej(new Error('Cannot decode video')); };
  });
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const seek = (t: number) => new Promise<ImageData>((res) => {
    const to = setTimeout(() => { el.removeEventListener('seeked', on); ctx.drawImage(el, 0, 0, w, h); res(ctx.getImageData(0, 0, w, h)); }, 3000);
    const on = () => {
      clearTimeout(to);
      el.removeEventListener('seeked', on);
      requestAnimationFrame(() => { ctx.drawImage(el, 0, 0, w, h); res(ctx.getImageData(0, 0, w, h)); });
    };
    el.addEventListener('seeked', on);
    el.currentTime = clamp(t, 0, Math.max(0, el.duration - 0.05));
  });
  return { el, canvas, ctx, w, h, seek, dispose: () => { el.pause(); el.removeAttribute('src'); el.load(); } };
}

function gray(data: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(data.length / 4);
  for (let i = 0; i < out.length; i++) {
    out[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Scene detection
// ---------------------------------------------------------------------------
export async function detectScenes(
  asset: Asset, threshold = 0.32, onProgress?: (p: number) => void
): Promise<number[]> {
  const url = await getMediaURL(asset.id);
  const W = 64, H = 36;
  const s = await makeSampler(url, W, H);
  const cuts: number[] = [];
  const fps = 4;
  const count = Math.max(2, Math.floor(asset.duration * fps));
  let prevHist: Float32Array | null = null;
  try {
    for (let i = 0; i < count; i++) {
      const t = (i / fps);
      const img = await s.seek(t);
      const hist = new Float32Array(48); // 16 bins x 3 channels
      for (let p = 0; p < img.data.length; p += 4) {
        hist[Math.min(15, img.data[p] >> 4)]++;
        hist[16 + Math.min(15, img.data[p + 1] >> 4)]++;
        hist[32 + Math.min(15, img.data[p + 2] >> 4)]++;
      }
      const total = W * H;
      for (let b = 0; b < 48; b++) hist[b] /= total;
      if (prevHist) {
        let diff = 0;
        for (let b = 0; b < 48; b++) diff += Math.abs(hist[b] - prevHist[b]);
        diff /= 2;
        if (diff > threshold && t > 0.3 && t < asset.duration - 0.3) {
          if (!cuts.length || t - cuts[cuts.length - 1] > 0.5) cuts.push(Math.round(t * 100) / 100);
        }
      }
      prevHist = hist;
      onProgress?.(i / count);
      if (i % 8 === 0) await yieldFrame();
    }
  } finally {
    s.dispose();
  }
  return cuts;
}

// ---------------------------------------------------------------------------
// Silence removal
// ---------------------------------------------------------------------------
export interface SilenceRegion { start: number; end: number }

export async function detectSilence(
  asset: Asset, clipIn: number, clipDuration: number, speed: number,
  opts: { thresholdDb?: number; minSilence?: number; padding?: number } = {},
  onProgress?: (p: number) => void
): Promise<SilenceRegion[]> {
  const thresholdDb = opts.thresholdDb ?? -38;
  const minSilence = opts.minSilence ?? 0.45;
  const padding = opts.padding ?? 0.12;
  const blob = await getMediaBlob(asset.id);
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  const decoded = await ctx.decodeAudioData((await blob.arrayBuffer()).slice(0));
  await ctx.close();
  const data = decoded.getChannelData(0);
  const rate = decoded.sampleRate;
  const win = Math.floor(rate * 0.05); // 50 ms
  const threshold = Math.pow(10, thresholdDb / 20);
  const sourceStart = clipIn;
  const sourceEnd = clipIn + clipDuration * speed;
  const regions: SilenceRegion[] = [];
  let silentStart = -1;
  const totalWin = Math.ceil(data.length / win);
  for (let w = 0; w < totalWin; w++) {
    const off = w * win;
    let sum = 0;
    const end = Math.min(data.length, off + win);
    for (let i = off; i < end; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / Math.max(1, end - off));
    const t = off / rate;
    const inRange = t >= sourceStart && t <= sourceEnd;
    if (inRange && rms < threshold) {
      if (silentStart < 0) silentStart = t;
    } else if (silentStart >= 0) {
      const dur = t - silentStart;
      if (dur >= minSilence) {
        // convert source time -> clip-local timeline seconds
        const a = (silentStart - sourceStart) / speed + padding;
        const b = (t - sourceStart) / speed - padding;
        if (b - a > 0.1) regions.push({ start: clamp(a, 0, clipDuration), end: clamp(b, 0, clipDuration) });
      }
      silentStart = -1;
    }
    if (w % 200 === 0) { onProgress?.(w / totalWin); await yieldFrame(); }
  }
  if (silentStart >= 0) {
    const t = data.length / rate;
    if (t - silentStart >= minSilence) {
      const a = (silentStart - sourceStart) / speed + padding;
      const b = (t - sourceStart) / speed - padding;
      if (b - a > 0.1) regions.push({ start: clamp(a, 0, clipDuration), end: clamp(b, 0, clipDuration) });
    }
  }
  return regions;
}

// ---------------------------------------------------------------------------
// Auto-reframe
// ---------------------------------------------------------------------------
export interface ReframeResult { scale: number; keyframes: { t: number; v: number; ease: 'linear' }[] }

export async function autoReframe(
  clip: Clip, asset: Asset, targetAR: number, onProgress?: (p: number) => void
): Promise<ReframeResult> {
  const url = await getMediaURL(asset.id);
  const W = 96, H = 54;
  const s = await makeSampler(url, W, H);
  const srcAR = asset.width / asset.height;
  // scale so the source fills the target height (room to pan horizontally)
  const scale = clamp(targetAR < srcAR ? srcAR / targetAR : 1, 1, 6);
  const fps = 3;
  const count = Math.max(2, Math.floor(clip.duration * fps));
  const keyframes: { t: number; v: number; ease: 'linear' }[] = [];
  let prev: Float32Array | null = null;
  let smoothed = 0.5;
  const maxPan = (scale - 1) / 2;
  try {
    for (let i = 0; i < count; i++) {
      const local = i / fps;
      const sourceT = clip.reversed ? clip.in - local * clip.speed : clip.in + local * clip.speed;
      const img = await s.seek(clamp(sourceT, 0, asset.duration - 0.05));
      const g = gray(img.data);
      // saliency = motion + horizontal edge energy
      let weightSum = 0, xSum = 0;
      for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
          const idx = y * W + x;
          const motion = prev ? Math.abs(g[idx] - prev[idx]) : 0;
          const edge = Math.abs(g[idx + 1] - g[idx - 1]) + Math.abs(g[idx + W] - g[idx - W]);
          const w = motion * 2 + edge * 0.5 + 1;
          weightSum += w;
          xSum += w * (x / W);
        }
      }
      const center = weightSum > 0 ? xSum / weightSum : 0.5;
      smoothed = smoothed * 0.7 + center * 0.3;
      const desired = clamp((0.5 - smoothed) * scale, -maxPan, maxPan);
      keyframes.push({ t: Math.round(local * 100) / 100, v: Math.round(desired * 1000) / 1000, ease: 'linear' });
      prev = g;
      onProgress?.(i / count);
      if (i % 6 === 0) await yieldFrame();
    }
  } finally {
    s.dispose();
  }
  // decimate to <= 40 keyframes
  const step = Math.max(1, Math.ceil(keyframes.length / 40));
  const decimated = keyframes.filter((_, i) => i % step === 0 || i === keyframes.length - 1);
  return { scale, keyframes: decimated };
}

// ---------------------------------------------------------------------------
// Object tracking (template matching)
// ---------------------------------------------------------------------------
export interface TrackPoint { t: number; x: number; y: number }

export async function trackObject(
  asset: Asset, startSourceTime: number, duration: number, speed: number, reversed: boolean,
  startX: number, startY: number, // normalized 0..1 in source
  onProgress?: (p: number) => void
): Promise<TrackPoint[]> {
  const url = await getMediaURL(asset.id);
  const W = 160, H = 90;
  const s = await makeSampler(url, W, H);
  const patchR = 7; // half patch size
  const searchR = 16;
  const fps = 5;
  const count = Math.max(2, Math.floor(duration * fps));
  const points: TrackPoint[] = [];
  let cx = Math.round(startX * W), cy = Math.round(startY * H);
  let template: Float32Array | null = null;
  const extract = (g: Float32Array, x: number, y: number): Float32Array => {
    const size = patchR * 2 + 1;
    const out = new Float32Array(size * size);
    for (let dy = -patchR; dy <= patchR; dy++) {
      for (let dx = -patchR; dx <= patchR; dx++) {
        const sx = clamp(x + dx, 0, W - 1), sy = clamp(y + dy, 0, H - 1);
        out[(dy + patchR) * size + (dx + patchR)] = g[sy * W + sx];
      }
    }
    return out;
  };
  try {
    for (let i = 0; i < count; i++) {
      const local = i / fps;
      const sourceT = reversed ? startSourceTime - local * speed : startSourceTime + local * speed;
      const img = await s.seek(clamp(sourceT, 0, asset.duration - 0.05));
      const g = gray(img.data);
      if (!template) {
        template = extract(g, cx, cy);
      } else {
        // search best SSD match in window
        let best = Infinity, bx = cx, by = cy;
        const size = patchR * 2 + 1;
        for (let dy = -searchR; dy <= searchR; dy += 2) {
          for (let dx = -searchR; dx <= searchR; dx += 2) {
            const nx = cx + dx, ny = cy + dy;
            if (nx < patchR || ny < patchR || nx >= W - patchR || ny >= H - patchR) continue;
            let ssd = 0;
            for (let py = 0; py < size; py++) {
              for (let px = 0; px < size; px++) {
                const d = g[(ny - patchR + py) * W + (nx - patchR + px)] - template[py * size + px];
                ssd += d * d;
              }
            }
            if (ssd < best) { best = ssd; bx = nx; by = ny; }
          }
        }
        cx = bx; cy = by;
        // slowly adapt template
        const fresh = extract(g, cx, cy);
        for (let k = 0; k < template.length; k++) template[k] = template[k] * 0.8 + fresh[k] * 0.2;
      }
      points.push({ t: Math.round(local * 100) / 100, x: cx / W, y: cy / H });
      onProgress?.(i / count);
      if (i % 5 === 0) await yieldFrame();
    }
  } finally {
    s.dispose();
  }
  return points;
}
