/**
 * Media import & asset runtime.
 * Blobs are persisted in IndexedDB; object URLs are created lazily and cached
 * for the lifetime of the session. Probing uses native <video>/<audio>/<img>
 * elements (fast, no wasm needed); waveforms are decoded once and cached.
 */
import { classifyFile } from '../lib/formats';
import type { Asset, AssetKind } from '../types';
import { uid, clamp, errorMessage } from '../lib/utils';
import { putMedia, getMedia, putPeaks, getPeaks, deleteMedia } from '../db';
import { useStore } from '../state/store';

const urlCache = new Map<string, string>();
const blobCache = new Map<string, Blob>();

export async function getMediaBlob(assetId: string): Promise<Blob> {
  const cached = blobCache.get(assetId);
  if (cached) return cached;
  const blob = await getMedia(assetId);
  if (!blob) throw new Error(`Media missing for asset ${assetId}`);
  blobCache.set(assetId, blob);
  return blob;
}

export async function getMediaURL(assetId: string): Promise<string> {
  const cached = urlCache.get(assetId);
  if (cached) return cached;
  const blob = await getMediaBlob(assetId);
  const url = URL.createObjectURL(blob);
  urlCache.set(assetId, url);
  return url;
}

export function peekMediaURL(assetId: string): string | undefined {
  return urlCache.get(assetId);
}

export function revokeAsset(assetId: string) {
  const url = urlCache.get(assetId);
  if (url) URL.revokeObjectURL(url);
  urlCache.delete(assetId);
  blobCache.delete(assetId);
}

/**
 * Classify through the shared format registry, so the picker's accept list and
 * the importer can never disagree about what is supported.
 */
function kindOfFile(file: File): AssetKind | null {
  const spec = classifyFile(file.name, file.type);
  if (!spec) return null;
  if (spec.group === 'lut') return 'lut';
  if (spec.group === 'video' || spec.group === 'audio' || spec.group === 'image') return spec.group;
  return null;
}

/**
 * Find the real duration of a media element whose container omits it.
 *
 * A WebM written by MediaRecorder — Chrome's recorder and Lemonit's own
 * "Record screen or camera" both produce one — has no Duration in its header,
 * so `el.duration` is permanently Infinity. Seeking past the end makes the
 * element scan the file and emit a real duration; that is the only reliable
 * way to import such a recording with a usable length. Falls back to 0 if the
 * element never reports one, so callers still get a bounded result.
 */
export function settleDuration(el: HTMLMediaElement, done: (seconds: number) => void): void {
  let finished = false;
  const finish = (seconds: number) => {
    if (finished) return;
    finished = true;
    el.ontimeupdate = null;
    done(seconds);
  };
  el.ontimeupdate = () => {
    if (isFinite(el.duration) && el.duration > 0) finish(el.duration);
  };
  el.currentTime = 1e101;
  // If the element cannot resolve it (some MP4 variants), don't hang the import.
  setTimeout(() => finish(isFinite(el.duration) && el.duration > 0 ? el.duration : 0), 4000);
}

/**
 * Does this video file actually contain an audio track?
 *
 * The old code assumed *every* non-image asset has audio. That is wrong in two
 * directions: a silent screen recording (Chrome's MediaRecorder writes a video
 * track and nothing else) was treated as having audio, and the FFmpeg fallback
 * graph then emitted `[n:a]` / `amix` references for a stream that does not
 * exist — the whole export died with "Stream specifier ':a' … matches no
 * streams". A video with no audio should simply contribute nothing.
 *
 * `mozHasAudio` (Firefox) and `webkitAudioDecodedByteCount` (WebKit) answer
 * directly. Chromium exposes neither, so fall back to asking the decoder: if
 * decodeAudioData rejects, there is no decodable audio in the container.
 */
export async function detectVideoAudio(url: string): Promise<boolean> {
  const el = document.createElement('video') as HTMLVideoElement & {
    mozHasAudio?: boolean; webkitAudioDecodedByteCount?: number; audioTracks?: { length: number };
  };
  el.preload = 'metadata';
  el.muted = true;
  const loaded = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 8000);
    el.onloadedmetadata = () => { clearTimeout(timer); resolve(true); };
    el.onerror = () => { clearTimeout(timer); resolve(false); };
    el.src = url;
  });
  if (!loaded) return false;
  if (typeof el.mozHasAudio === 'boolean') return el.mozHasAudio;
  if (typeof el.audioTracks?.length === 'number') return el.audioTracks.length > 0;
  // webkitAudioDecodedByteCount is only evidence *after* playback: Chromium
  // defines it from the start and reports 0 for a file it has not played yet,
  // which made every import answer "no audio" before reaching the container
  // check below (reproduced: an MP4 with an mp4a track imported as false).
  if (typeof el.webkitAudioDecodedByteCount === 'number' && el.webkitAudioDecodedByteCount > 0) return true;
  // Chromium exposes no audio-track API, and decodeAudioData cannot demux a
  // video container — it rejects on any MP4, so every imported video used to
  // claim it had no sound (reproduced: an MP4 with an mp4a track imported as
  // hasAudio:false, hiding the Audio inspector and the export audio path).
  // Ask the container instead: MP4 declares tracks in moov/trak/mdia/hdlr and
  // WebM in TrackEntry/CodecID. Read only the bytes needed to answer.
  try {
    const res = await fetch(url);
    const bytes = new Uint8Array(await res.arrayBuffer());
    return containerHasAudioTrack(bytes);
  } catch {
    return false;
  }
}

/**
 * Does this container declare an audio track? Reads the track table, not the
 * media data, so it is exact and cheap. Unknown containers answer false.
 */
export function containerHasAudioTrack(b: Uint8Array): boolean {
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  // ---- ISO BMFF (mp4/mov/m4a): walk top-level boxes to moov, then traks. ----
  if (b.length > 12 && ascii(4, 4) === 'ftyp') {
    const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    let pos = 0;
    while (pos + 8 <= b.length) {
      const size = u32(pos);
      const type = ascii(pos + 4, 4);
      if (type === 'moov') {
        // Inside moov, each trak carries exactly one hdlr; look for 'soun'.
        const end = size > 8 ? Math.min(b.length, pos + size) : b.length;
        for (let i = pos + 8; i + 12 <= end; i++) {
          if (b[i] === 0x68 && b[i + 1] === 0x64 && b[i + 2] === 0x6C && b[i + 3] === 0x72) {
            // hdlr: 4 size, 4 type, 1 version, 3 flags, 4 pre_defined, 4 handler_type
            if (ascii(i + 12, 4) === 'soun') return true;
          }
        }
        return false;
      }
      if (size < 8) break; // malformed: stop rather than loop forever
      pos += size;
    }
    return false;
  }
  // ---- Matroska/WebM: CodecID strings start with A_ for audio. ----
  if (b.length > 4 && b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) {
    const needle = [0x41, 0x5F]; // "A_"
    for (let i = 0; i + 1 < b.length; i++) {
      if (b[i] === needle[0] && b[i + 1] === needle[1]) {
        // Require a plausible codec id right after, e.g. A_OPUS / A_VORBIS / A_AAC.
        const id = ascii(i, 8).replace(/[^A-Z0-9_]/g, '');
        if (/^A_(OPUS|VORBIS|AAC|MPEG|AC3|PCM|FLAC|EAC3)/.test(id)) return true;
      }
    }
    return false;
  }
  return false;
}

/** Probe duration/dimensions with a media element. */

function probeVideo(url: string): Promise<{ duration: number; width: number; height: number; fps: number }> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('video');
    el.preload = 'metadata';
    el.muted = true;
    const timeout = setTimeout(() => { cleanup(); reject(new Error('Timed out reading video metadata')); }, 20000);
    const cleanup = () => { clearTimeout(timeout); el.removeAttribute('src'); el.load(); };
    el.onerror = () => { cleanup(); reject(new Error('This video format cannot be decoded by your browser')); };
    el.onloadedmetadata = () => {
      const width = el.videoWidth || 1280;
      const height = el.videoHeight || 720;
      const duration = isFinite(el.duration) ? el.duration : 0;
      // A WebM written by MediaRecorder (Chrome's recorder, and Lemonit's own
      // "Record screen or camera") has no Duration in its header: the element
      // reports Infinity for ever. The spec-blessed way to find the real
      // duration is to seek past the end and wait for the updated value, which
      // is the only way to import such a file with a usable length.
      if (!isFinite(el.duration)) {
        settleDuration(el, (real) => {
          cleanup();
          resolve({ duration: real, width, height, fps: 30 });
        });
        return;
      }
      // Try to measure fps via requestVideoFrameCallback (Chromium/Safari).
      const rvfc = (el as HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number }).requestVideoFrameCallback;
      if (rvfc && duration > 0) {
        let last = -1;
        let deltas: number[] = [];
        let count = 0;
        const done = () => {
          cleanup();
          let fps = 30;
          if (deltas.length >= 2) {
            deltas.sort((a, b) => a - b);
            const med = deltas[Math.floor(deltas.length / 2)];
            if (med > 0.001) fps = clamp(Math.round(1 / med), 1, 120);
          }
          resolve({ duration, width, height, fps });
        };
        const tick = (_now: number, meta: { mediaTime: number }) => {
          if (last >= 0) deltas.push(meta.mediaTime - last);
          last = meta.mediaTime;
          if (++count >= 6) { el.pause(); done(); return; }
          rvfc.call(el, tick);
        };
        el.currentTime = Math.min(0.5, duration / 4);
        el.play().then(() => rvfc.call(el, tick)).catch(() => done());
        setTimeout(() => { if (count < 6) { el.pause(); done(); } }, 2500);
      } else {
        cleanup();
        resolve({ duration, width, height, fps: 30 });
      }
    };
    el.src = url;
  });
}

function probeAudio(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('audio');
    el.preload = 'metadata';
    const timeout = setTimeout(() => { cleanup(); reject(new Error('Timed out reading audio metadata')); }, 20000);
    const cleanup = () => { clearTimeout(timeout); el.removeAttribute('src'); el.load(); };
    el.onerror = () => { cleanup(); reject(new Error('This audio format cannot be decoded by your browser')); };
    el.onloadedmetadata = () => {
      if (isFinite(el.duration)) { const d = el.duration; cleanup(); resolve(d); return; }
      settleDuration(el, (real) => { cleanup(); resolve(real); });
    };
    el.src = url;
  });
}

function probeImage(url: string): Promise<{ width: number; height: number; thumb: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timeout = setTimeout(() => reject(new Error('Timed out reading image')), 20000);
    img.onload = () => {
      clearTimeout(timeout);
      const thumb = drawThumb(img, img.naturalWidth, img.naturalHeight);
      resolve({ width: img.naturalWidth, height: img.naturalHeight, thumb });
    };
    img.onerror = () => { clearTimeout(timeout); reject(new Error('Cannot read this image')); };
    img.src = url;
  });
}

function drawThumb(source: CanvasImageSource, w: number, h: number): string {
  const tw = 160;
  const th = Math.max(1, Math.round((h / w) * tw));
  const c = document.createElement('canvas');
  c.width = tw; c.height = th;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(source, 0, 0, tw, th);
  return c.toDataURL('image/jpeg', 0.6);
}

/** Grab a thumbnail frame from a video at a given time. */
export function grabVideoFrame(url: string, time: number): Promise<{ thumb: string; canvas: HTMLCanvasElement }> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('video');
    el.preload = 'auto';
    el.muted = true;
    el.playsInline = true;
    const timeout = setTimeout(() => { cleanup(); reject(new Error('Frame grab timed out')); }, 15000);
    const cleanup = () => { clearTimeout(timeout); el.removeAttribute('src'); el.load(); };
    el.onerror = () => { cleanup(); reject(new Error('Cannot decode video frame')); };
    el.onloadeddata = () => { el.currentTime = clamp(time, 0, Math.max(0, (el.duration || 1) - 0.05)); };
    el.onseeked = () => {
      const canvas = document.createElement('canvas');
      canvas.width = el.videoWidth; canvas.height = el.videoHeight;
      canvas.getContext('2d')!.drawImage(el, 0, 0);
      const thumb = drawThumb(el, el.videoWidth, el.videoHeight);
      cleanup();
      resolve({ thumb, canvas });
    };
    el.src = url;
  });
}

/** Compute waveform peaks (max-abs per bucket) and cache them in IndexedDB. */
export async function ensureWaveform(asset: Asset): Promise<Float32Array | null> {
  if (asset.kind === 'image' || asset.kind === 'lut') return null;
  const cached = await getPeaks(asset.id);
  if (cached) return cached;
  if (asset.size > 250 * 1024 * 1024 || asset.duration > 1800) return null; // memory guard
  try {
    const blob = await getMediaBlob(asset.id);
    const buf = await blob.arrayBuffer();
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    const audio = await ctx.decodeAudioData(buf.slice(0));
    await ctx.close();
    const buckets = 1200;
    const peaks = new Float32Array(buckets);
    const ch = audio.getChannelData(0);
    const per = Math.max(1, Math.floor(ch.length / buckets));
    for (let i = 0; i < buckets; i++) {
      let max = 0;
      const start = i * per;
      const end = Math.min(ch.length, start + per);
      for (let j = start; j < end; j += 4) {
        const v = Math.abs(ch[j]);
        if (v > max) max = v;
      }
      peaks[i] = max;
    }
    await putPeaks(asset.id, peaks);
    return peaks;
  } catch {
    return null; // browser can't decode this audio; export falls back to FFmpeg
  }
}

/** Parse a .cube LUT file. Returns size + normalized RGB data. */
export function parseCube(text: string): { size: number; data: Float32Array; title: string } | null {
  const lines = text.split(/\r?\n/);
  let size = 0;
  let title = 'LUT';
  const values: number[] = [];
  let min = [0, 0, 0], max = [1, 1, 1];
  let sawDomain = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const upper = line.toUpperCase();
    if (upper.startsWith('TITLE')) { title = line.slice(5).trim().replace(/"/g, '') || 'LUT'; continue; }
    if (upper.startsWith('LUT_3D_SIZE')) { size = parseInt(line.split(/\s+/)[1], 10); continue; }
    if (upper.startsWith('DOMAIN_MIN')) { min = line.split(/\s+/).slice(1).map(Number); sawDomain = true; continue; }
    if (upper.startsWith('DOMAIN_MAX')) { max = line.split(/\s+/).slice(1).map(Number); sawDomain = true; continue; }
    if (upper.startsWith('LUT_1D_SIZE')) return null; // 1D LUTs not supported
    const parts = line.split(/\s+/).map(Number);
    if (parts.length === 3 && parts.every((n) => isFinite(n))) values.push(...parts);
  }
  if (!size || values.length !== size * size * size * 3) return null;
  const data = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const c = i % 3;
    data[i] = sawDomain ? (values[i] - min[c]) / (max[c] - min[c] || 1) : values[i];
  }
  return { size, data, title };
}

export interface ImportResult { added: Asset[]; errors: string[]; notes: string[] }

/** Import one or more files into the project library. */
export async function importFiles(files: File[] | FileList): Promise<ImportResult> {
  const { addAsset, toast } = useStore.getState();
  const added: Asset[] = [];
  const errors: string[] = [];
  const notes: string[] = [];
  for (const file of Array.from(files)) {
    const spec = classifyFile(file.name, file.type);
    const kind = kindOfFile(file);
    if (!kind || !spec) {
      errors.push(`${file.name}: unsupported file type. See Help → Supported formats for the full list.`);
      continue;
    }
    const id = uid('asset');
    try {
      // Formats the browser cannot read are decoded first (RAW preview, PSD
      // composite, HEIC, SVG, Lottie, MKV/AVI/ProRes…). The note travels with
      // the asset so the user always knows what they are actually editing.
      let stored: Blob = file;
      let storedName = file.name;
      let storedMime = file.type || 'application/octet-stream';
      let effectiveKind: AssetKind = kind;
      let origin: Asset['origin'];
      let decodedDims: { width: number; height: number; duration: number; fps: number; hasAudio: boolean } | null = null;
      const { decodeIfNeeded } = await import('./mediaDecode');
      const decoded = await decodeIfNeeded(file, spec, (p) => {
        if (p > 0 && p < 1) useStore.getState().setBusy({ label: `Decoding ${file.name}`, progress: p });
      });
      useStore.getState().setBusy(null);
      if (decoded) {
        stored = decoded.blob;
        storedName = decoded.name;
        storedMime = decoded.mime;
        effectiveKind = decoded.kind;
        origin = { format: spec.ext, label: spec.label, note: decoded.note };
        decodedDims = { width: decoded.width, height: decoded.height, duration: decoded.duration, fps: decoded.fps, hasAudio: decoded.hasAudio };
        notes.push(`${file.name}: ${decoded.note}`);
      }
      await putMedia(id, stored);
      const url = await getMediaURL(id);
      let asset: Asset = {
        id, name: storedName, kind: effectiveKind, mime: storedMime,
        size: stored.size, duration: decodedDims?.duration ?? 0,
        width: decodedDims?.width ?? 0, height: decodedDims?.height ?? 0,
        fps: decodedDims?.fps || 30,
        // A video's audio is discovered below, from the file itself. Audio
        // assets obviously have audio; stills and LUTs never do.
        hasAudio: decodedDims ? decodedDims.hasAudio : effectiveKind === 'audio',
        thumb: null, proxyOf: null, createdAt: Date.now(), origin,
      };
      if (effectiveKind === 'video') {
        const meta = await probeVideo(url);
        asset = { ...asset, ...meta, ...(decodedDims ? { duration: decodedDims.duration || meta.duration } : {}) };
        // Never guess: ask the file. Decoded formats already told us.
        if (!decodedDims) {
          try { asset.hasAudio = await detectVideoAudio(url); }
          catch { asset.hasAudio = false; }
        }
        try {
          const { thumb } = await grabVideoFrame(url, Math.min(1, meta.duration * 0.1));
          asset.thumb = thumb;
        } catch { /* thumbnail is optional */ }
      } else if (effectiveKind === 'audio') {
        asset.duration = await probeAudio(url);
      } else if (effectiveKind === 'image') {
        const meta = await probeImage(url);
        asset = { ...asset, width: meta.width, height: meta.height, thumb: meta.thumb };
      } else if (effectiveKind === 'lut') {
        const text = await file.text();
        const cube = parseCube(text);
        if (!cube) throw new Error('Invalid .cube LUT file');
        const { putLut } = await import('../db-lut');
        await putLut(id, cube);
        asset.name = cube.title || file.name;
        asset.width = cube.size; asset.height = cube.size;
      }
      addAsset(asset);
      added.push(asset);
      // Waveform in the background (don't block import).
      if (effectiveKind === 'audio' || effectiveKind === 'video') void ensureWaveform(asset);
    } catch (e) {
      await deleteMedia(id);
      revokeAsset(id);
      errors.push(`${file.name}: ${errorMessage(e)}`);
    }
  }
  if (errors.length) toast(errors[0] + (errors.length > 1 ? ` (+${errors.length - 1} more)` : ''), 'error');
  // Conversion notes are information, not errors: show the first one so the
  // user knows a RAW is a preview or a Lottie lost its expressions.
  else if (notes.length) toast(notes[0] + (notes.length > 1 ? ` (+${notes.length - 1} more)` : ''), 'info', 9000);
  return { added, errors, notes };
}

/** Create a lightweight editing proxy (640px) for a large video. */
export async function createProxy(asset: Asset): Promise<Asset | null> {
  const { toast, addAsset } = useStore.getState();
  const toastId = toast(`Creating proxy for ${asset.name}…`, 'progress', 0);
  try {
    const { getFFmpeg } = await import('./ffmpeg');
    const ff = await getFFmpeg((p) => useStore.getState().updateToast(toastId, { progress: p * 0.9 }));
    const blob = await getMediaBlob(asset.id);
    const inputName = `proxy_in_${asset.id}`;
    await ff.writeFile(inputName, new Uint8Array(await blob.arrayBuffer()));
    const outName = `proxy_out_${asset.id}.mp4`;
    const ret = await ff.exec([
      '-i', inputName,
      '-vf', 'scale=640:-2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
      '-c:a', 'aac', '-b:a', '96k',
      '-movflags', '+faststart',
      outName,
    ]);
    if (ret !== 0) throw new Error('Proxy encode failed');
    const data = await ff.readFile(outName);
    await ff.deleteFile(inputName);
    await ff.deleteFile(outName);
    const proxyBlob = new Blob([data as unknown as BlobPart], { type: 'video/mp4' });
    const id = uid('asset');
    await putMedia(id, proxyBlob);
    const url = await getMediaURL(id);
    const meta = await probeVideo(url);
    const proxy: Asset = {
      ...asset, id, name: `${asset.name} (proxy)`, size: proxyBlob.size,
      width: meta.width, height: meta.height, proxyOf: asset.id, createdAt: Date.now(),
    };
    addAsset(proxy);
    useStore.getState().updateToast(toastId, { text: 'Proxy ready — previews now use the lightweight copy', kind: 'success', progress: 1 });
    setTimeout(() => useStore.getState().dismissToast(toastId), 3000);
    return proxy;
  } catch (e) {
    useStore.getState().updateToast(toastId, { text: `Proxy failed: ${errorMessage(e)}`, kind: 'error' });
    setTimeout(() => useStore.getState().dismissToast(toastId), 4000);
    return null;
  }
}

/** Resolve which asset the preview should use (proxy if available). */
export function previewAssetId(assetId: string): string {
  const assets = useStore.getState().assets;
  for (const a of Object.values(assets)) {
    if (a.proxyOf === assetId) return a.id;
  }
  return assetId;
}
