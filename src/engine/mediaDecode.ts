/**
 * Import-side decoding for formats the browser cannot read on its own.
 *
 * Every path returns a Blob the rest of the engine already understands (JPEG,
 * PNG, MP4 or WebM) plus an honest note about what was kept and what was not.
 * Nothing here uploads anything: FFmpeg is the self-hosted wasm core.
 */
import type { AssetKind } from '../types';
import type { FormatSpec } from '../lib/formats';
import { extractRawPreview, readPsdComposite } from '../lib/rawImage';
import { evaluateLottie, isLottie, lottieMeta, paintLottie, type LottieDoc } from '../lib/lottie';
import { sanitizeSvg } from '../lib/svgSafe';
import { gifFrameCount } from '../lib/imageBytes';
import { execFFmpeg, ffCleanup, ffReadBlob, ffWrite, getFFmpeg } from './ffmpeg';
import { parseMediaInfo, type MediaInfo } from '../lib/mediaInfo';
import { planNormalization, type NormalizeOptions, DEFAULT_NORMALIZE } from '../lib/normalize';
import { errorMessage } from '../lib/utils';

export interface DecodedMedia {
  blob: Blob;
  kind: AssetKind;
  width: number;
  height: number;
  duration: number;
  fps: number;
  hasAudio: boolean;
  /** Shown on the media card and stored in asset.origin. */
  note: string;
  /** Name for the stored (converted) file. */
  name: string;
  mime: string;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the decoded image'))), mime, quality);
  });
}

async function blobToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

/** FFmpeg one-shot helper with cleanup, used by every transcode path here. */
async function ffmpegConvert(
  input: Blob, inName: string, outName: string, args: string[], mime: string,
  onProgress?: (p: number) => void,
): Promise<Blob> {
  const ff = await getFFmpeg(onProgress);
  const written = [inName, outName];
  try {
    await ffWrite(ff, inName, input);
    const code = await execFFmpeg(ff, ['-i', inName, ...args, outName]);
    if (code !== 0) throw new Error(`FFmpeg could not convert this file (exit ${code}).`);
    return await ffReadBlob(ff, outName, mime);
  } finally {
    await ffCleanup(ff, written);
  }
}

/** Probe a file with the FFmpeg demuxer banner (the core has no ffprobe). */
export async function probeWithFFmpeg(blob: Blob, name: string): Promise<MediaInfo> {
  const ff = await getFFmpeg();
  const inName = `probe.${name.split('.').pop() || 'bin'}`;
  try {
    await ffWrite(ff, inName, blob);
    // -i with no output exits non-zero by design; the banner is on the log.
    const { ffmpegLogTail } = await import('./ffmpeg');
    await execFFmpeg(ff, ['-hide_banner', '-i', inName]);
    return parseMediaInfo(ffmpegLogTail());
  } finally {
    await ffCleanup(ff, [inName]);
  }
}

/** RAW: pull the camera's own full-size JPEG preview out of the container. */
export async function decodeRaw(file: File, spec: FormatSpec): Promise<DecodedMedia> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const preview = extractRawPreview(bytes, spec.ext);
  if (!preview) {
    throw new Error(`No embedded preview found in this ${spec.label}. Export a JPEG or TIFF from your RAW converter and import that.`);
  }
  return {
    blob: new Blob([preview.jpeg.slice().buffer as ArrayBuffer], { type: 'image/jpeg' }),
    kind: 'image', width: preview.width, height: preview.height, duration: 0, fps: 0, hasAudio: false,
    note: `${preview.maker} embedded preview (${preview.width}×${preview.height}). This is the camera's render, not a demosaic of the sensor data.`,
    name: file.name.replace(/\.[^.]+$/, '') + '.jpg',
    mime: 'image/jpeg',
  };
}

/** PSD: read the flattened composite Photoshop stores for compatibility. */
export async function decodePsd(file: File): Promise<DecodedMedia> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const img = readPsdComposite(bytes);
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  const pixels = new Uint8ClampedArray(img.rgba.length);
  pixels.set(img.rgba);
  ctx.putImageData(new ImageData(pixels, img.width, img.height), 0, 0);
  const blob = await canvasToBlob(canvas);
  return {
    blob, kind: 'image', width: img.width, height: img.height, duration: 0, fps: 0, hasAudio: false,
    note: `Flattened composite (${img.channels} channels, ${img.depth}-bit). Layers are not editable in Lemonit.`,
    name: file.name.replace(/\.[^.]+$/, '') + '.png',
    mime: 'image/png',
  };
}

/** SVG: sanitise, then rasterise at a sensible resolution. */
export async function decodeSvg(file: File, maxSize = 2048): Promise<DecodedMedia> {
  const text = await file.text();
  const clean = sanitizeSvg(text, maxSize);
  const scale = Math.min(4, Math.max(1, maxSize / Math.max(clean.width, clean.height)));
  const w = Math.max(1, Math.round(clean.width * scale));
  const h = Math.max(1, Math.round(clean.height * scale));
  const url = URL.createObjectURL(new Blob([clean.svg], { type: 'image/svg+xml' }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('This SVG could not be rasterised. Check that it is a valid, self-contained SVG.'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await canvasToBlob(canvas);
    const note = clean.removed.length
      ? `Rasterised at ${w}×${h}. Removed for safety: ${clean.removed.join(', ')}.`
      : `Rasterised at ${w}×${h}.`;
    return {
      blob, kind: 'image', width: w, height: h, duration: 0, fps: 0, hasAudio: false,
      note, name: file.name.replace(/\.[^.]+$/, '') + '.png', mime: 'image/png',
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** HEIC / HEIF / TIFF and other stills FFmpeg can read but the browser cannot. */
export async function decodeImageWithFFmpeg(file: File, spec: FormatSpec, onProgress?: (p: number) => void): Promise<DecodedMedia> {
  const outName = 'decoded.png';
  const blob = await ffmpegConvert(file, `in.${spec.ext}`, outName, ['-frames:v', '1', '-pix_fmt', 'rgba'], 'image/png', onProgress);
  const canvas = await blobToCanvas(blob);
  return {
    blob, kind: 'image', width: canvas.width, height: canvas.height, duration: 0, fps: 0, hasAudio: false,
    note: `Converted from ${spec.label} to PNG by the bundled FFmpeg.`,
    name: file.name.replace(/\.[^.]+$/, '') + '.png',
    mime: 'image/png',
  };
}

/**
 * Lottie: evaluate every frame with our own renderer and encode a WebM with
 * WebCodecs. Without WebCodecs we keep a PNG of the first frame and say so.
 */
export async function decodeLottie(file: File, onProgress?: (p: number) => void): Promise<DecodedMedia> {
  const text = await file.text();
  let doc: LottieDoc;
  try { doc = JSON.parse(text) as LottieDoc; } catch { throw new Error('This file is not valid JSON, so it cannot be a Lottie animation.'); }
  if (!isLottie(doc)) throw new Error('This JSON is not a Lottie animation (needs layers, fr and op). Import it as a project or a LUT instead.');
  const meta = lottieMeta(doc);
  const width = Math.min(1920, Math.max(16, Math.round(meta.width / 2) * 2));
  const height = Math.min(1920, Math.max(16, Math.round(meta.height / 2) * 2));
  const skipped = meta.skipped.length ? ` Not rendered: ${meta.skipped.join(', ')}.` : '';
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');

  const paint = (t: number) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const frame = evaluateLottie(doc, t);
    paintLottie(ctx, frame, Math.min(width / meta.width, height / meta.height));
  };

  if (typeof VideoEncoder === 'undefined') {
    paint(0);
    const blob = await canvasToBlob(canvas);
    return {
      blob, kind: 'image', width, height, duration: 0, fps: 0, hasAudio: false,
      note: `First frame only: this browser has no VideoEncoder, so the animation could not be encoded.${skipped}`,
      name: file.name.replace(/\.[^.]+$/, '') + '.png', mime: 'image/png',
    };
  }

  const fps = Math.min(60, Math.max(1, meta.fps));
  const totalFrames = Math.max(1, Math.min(1800, Math.round(meta.duration * fps)));
  const webm = await import('webm-muxer');
  const target = new webm.ArrayBufferTarget();
  interface MuxerLike { addVideoChunk(c: EncodedVideoChunk, m?: EncodedVideoChunkMetadata): void; finalize(): void }
  const MuxerCtor = webm.Muxer as unknown as new (o: Record<string, unknown>) => MuxerLike;
  const muxer = new MuxerCtor({ target, video: { codec: 'V_VP8', width, height, frameRate: fps }, firstTimestampBehavior: 'offset' });
  let err: Error | null = null;
  const encoder = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => { err = e; } });
  encoder.configure({ codec: 'vp8', width, height, bitrate: 4_000_000, framerate: fps });
  try {
    for (let i = 0; i < totalFrames; i++) {
      if (err) throw err;
      paint(i / fps);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i / fps) * 1e6), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: i % Math.round(fps * 2) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 8) {
        await new Promise<void>((r) => encoder.addEventListener('dequeue', () => r(), { once: true }));
      }
      onProgress?.((i + 1) / totalFrames);
    }
    await encoder.flush();
    if (err) throw err;
    muxer.finalize();
    return {
      blob: new Blob([(target as { buffer: ArrayBuffer }).buffer], { type: 'video/webm' }),
      kind: 'video', width, height, duration: totalFrames / fps, fps, hasAudio: false,
      note: `Lottie rendered to WebM at ${fps} fps (${totalFrames} frames).${skipped}`,
      name: file.name.replace(/\.[^.]+$/, '') + '.webm', mime: 'video/webm',
    };
  } finally {
    try { encoder.close(); } catch { /* noop */ }
  }
}

/** Animated GIF → MP4 so every frame survives, instead of a single still. */
export async function decodeAnimatedGif(file: File, onProgress?: (p: number) => void): Promise<DecodedMedia> {
  const blob = await ffmpegConvert(file, 'in.gif', 'out.mp4',
    ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
    'video/mp4', onProgress);
  const meta = await probeVideoBlob(blob);
  return {
    blob, kind: 'video', width: meta.width, height: meta.height, duration: meta.duration, fps: meta.fps, hasAudio: false,
    note: 'Animated GIF converted to MP4 so every frame is kept. GIF has no audio.',
    name: file.name.replace(/\.[^.]+$/, '') + '.mp4', mime: 'video/mp4',
  };
}

export function isAnimatedGif(bytes: Uint8Array): boolean {
  return gifFrameCount(bytes) > 1;
}

/**
 * Containers the browser cannot play (MKV, AVI, ProRes, …). Remux when the
 * codecs are already browser-friendly, otherwise transcode to H.264.
 */
export async function decodeVideoWithFFmpeg(file: File, spec: FormatSpec, onProgress?: (p: number) => void): Promise<DecodedMedia> {
  const info = await probeWithFFmpeg(file, file.name);
  const browserCodec = /^(h264|vp8|vp9|av1)$/.test(info.video?.codec ?? '');
  const browserAudio = /^(aac|mp3|opus|vorbis|flac)$/.test(info.audio?.codec ?? '');
  const canRemux = browserCodec && (!info.audio || browserAudio) && !planNormalization(info).needed;
  const args = canRemux
    ? ['-c', 'copy', '-movflags', '+faststart']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      ...(info.audio ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']), '-movflags', '+faststart'];
  const blob = await ffmpegConvert(file, `in.${spec.ext}`, 'out.mp4', args, 'video/mp4', onProgress);
  const meta = await probeVideoBlob(blob);
  return {
    blob, kind: 'video', width: meta.width, height: meta.height, duration: meta.duration, fps: meta.fps,
    hasAudio: !!info.audio,
    note: canRemux
      ? `${spec.label} remuxed to MP4 without re-encoding (no quality loss).`
      : `${spec.label} transcoded to H.264 MP4 by the bundled FFmpeg.`,
    name: file.name.replace(/\.[^.]+$/, '') + '.mp4', mime: 'video/mp4',
  };
}

/** Duration/dimensions of an in-memory video blob. */
export function probeVideoBlob(blob: Blob): Promise<{ duration: number; width: number; height: number; fps: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const el = document.createElement('video');
    el.preload = 'metadata';
    el.muted = true;
    const done = (fn: () => void) => { URL.revokeObjectURL(url); fn(); };
    const timer = setTimeout(() => done(() => reject(new Error('Timed out reading the converted video'))), 20000);
    el.onerror = () => { clearTimeout(timer); done(() => reject(new Error('The converted video could not be read'))); };
    el.onloadedmetadata = () => {
      const finish = (duration: number) => {
        clearTimeout(timer);
        done(() => resolve({
          duration, width: el.videoWidth || 1280, height: el.videoHeight || 720, fps: 30,
        }));
      };
      if (isFinite(el.duration)) { finish(el.duration); return; }
      // MediaRecorder-style WebM: no header duration. Seek past the end to
      // make the element scan for it (see settleDuration in media.ts).
      el.ontimeupdate = () => {
        if (isFinite(el.duration) && el.duration > 0) { el.ontimeupdate = null; finish(el.duration); }
      };
      el.currentTime = 1e101;
      setTimeout(() => finish(isFinite(el.duration) && el.duration > 0 ? el.duration : 0), 4000);
    };
    el.src = url;
  });
}

/**
 * Auto-fix an existing video asset: VFR → CFR, bake rotation, tone-map HDR,
 * expand log, square the pixels. Returns a new blob and the plan that was run.
 */
export async function normalizeVideoBlob(
  blob: Blob, name: string, opts: NormalizeOptions = DEFAULT_NORMALIZE, onProgress?: (p: number) => void,
): Promise<{ blob: Blob; info: MediaInfo; plan: ReturnType<typeof planNormalization>; width: number; height: number; duration: number; fps: number }> {
  const info = await probeWithFFmpeg(blob, name);
  const plan = planNormalization(info, opts);
  if (!plan.needed) {
    const meta = await probeVideoBlob(blob);
    return { blob, info, plan, width: meta.width, height: meta.height, duration: meta.duration, fps: meta.fps };
  }
  const ff = await getFFmpeg(onProgress);
  const inName = `fix.${name.split('.').pop() || 'mp4'}`;
  const written = [inName, 'fixed.mp4'];
  try {
    await ffWrite(ff, inName, blob);
    const pre: string[] = [];
    if (plan.args.includes('-noautorotate')) pre.push('-noautorotate');
    const args = [...pre, '-i', inName];
    if (plan.vf.length) args.push('-vf', plan.vf.join(','));
    const rateArgs = plan.args.filter((a, i) => a !== '-noautorotate' && !(a === 'rotate=0') && plan.args[i - 1] !== '-metadata:s:v:0');
    args.push(...rateArgs);
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p');
    args.push(info.audio ? '-c:a' : '-an');
    if (info.audio) args.push('aac', '-b:a', '192k');
    args.push('-movflags', '+faststart', 'fixed.mp4');
    const code = await execFFmpeg(ff, args);
    if (code !== 0) throw new Error(`Auto-fix failed (FFmpeg exit ${code}). The original file is untouched.`);
    const out = await ffReadBlob(ff, 'fixed.mp4', 'video/mp4');
    const meta = await probeVideoBlob(out);
    return { blob: out, info, plan, width: meta.width, height: meta.height, duration: meta.duration, fps: meta.fps };
  } catch (e) {
    throw new Error(errorMessage(e));
  } finally {
    await ffCleanup(ff, written);
  }
}

/** Route one file to the right decoder. Returns null when the browser can read it. */
export async function decodeIfNeeded(file: File, spec: FormatSpec, onProgress?: (p: number) => void): Promise<DecodedMedia | null> {
  switch (spec.path) {
    case 'raw-preview': return decodeRaw(file, spec);
    case 'psd': return decodePsd(file);
    case 'lottie': return decodeLottie(file, onProgress);
    case 'image':
      if (spec.ext === 'svg') return decodeSvg(file);
      if (spec.ext === 'gif') {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (isAnimatedGif(bytes)) return decodeAnimatedGif(file, onProgress);
      }
      return null;
    case 'ffmpeg':
      if (spec.group === 'image') return decodeImageWithFFmpeg(file, spec, onProgress);
      if (spec.group === 'video') return decodeVideoWithFFmpeg(file, spec, onProgress);
      return null;
    default: return null;
  }
}
