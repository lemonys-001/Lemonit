/**
 * AI / enhancement "bakes": process a clip into a NEW asset (non-destructive —
 * the original stays in the library) and optionally swap it into the timeline.
 *  - Stabilize: FFmpeg deshake
 *  - Enhance & upscale: Lanczos 2× + unsharp
 *  - Background removal: MODNet per-frame matting → transparent VP8 WebM
 *    (falls back to a green-screen MP4 + chroma key if alpha decode fails)
 */
import type { Asset, Clip } from '../types';
import { getFFmpeg, execFFmpeg, ffWrite, ffReadBlob, ffCleanup, ffmpegLogTail } from '../engine/ffmpeg';
import { getMediaBlob, getMediaURL } from '../engine/media';
import { putMedia } from '../db';
import { useStore } from '../state/store';
import { uid, clamp } from '../lib/utils';
import { aiClient } from './aiClient';
import { getVariant } from './models';
import { floatToWav } from './aiClient';

type Progress = (p: number, label?: string) => void;

async function registerAsset(blob: Blob, base: Asset, suffix: string, kind: Asset['kind'], mime: string): Promise<Asset> {
  const id = uid('asset');
  await putMedia(id, blob);
  const url = await getMediaURL(id);
  let width = base.width, height = base.height, duration = base.duration;
  if (kind === 'video') {
    const meta = await probe(url);
    width = meta.width; height = meta.height; duration = meta.duration;
  }
  const asset: Asset = {
    ...base, id, name: base.name.replace(/\.[^.]+$/, '') + suffix,
    kind, mime, size: blob.size, width, height, duration,
    hasAudio: kind === 'video' ? base.hasAudio : true,
    thumb: base.thumb, proxyOf: null, createdAt: Date.now(),
  };
  useStore.getState().addAsset(asset);
  return asset;
}

function probe(url: string): Promise<{ width: number; height: number; duration: number }> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('video');
    el.preload = 'metadata';
    const to = setTimeout(() => reject(new Error('Probe timed out')), 15000);
    el.onloadedmetadata = () => {
      clearTimeout(to);
      resolve({ width: el.videoWidth, height: el.videoHeight, duration: isFinite(el.duration) ? el.duration : 0 });
      el.removeAttribute('src'); el.load();
    };
    el.onerror = () => { clearTimeout(to); reject(new Error('Cannot decode result')); };
    el.src = url;
  });
}

export async function stabilizeClip(clip: Clip, asset: Asset, onProgress: Progress): Promise<Asset> {
  const ff = await getFFmpeg((p) => onProgress(0.2 + p * 0.7, 'Stabilizing'));
  const written: string[] = [];
  try {
    onProgress(0.05, 'Loading media');
    const blob = await getMediaBlob(asset.id);
    const inName = `stab_in_${asset.id}.mp4`;
    await ffWrite(ff, inName, blob); written.push(inName);
    const outName = `stab_out_${asset.id}.mp4`;
    const ret = await execFFmpeg(ff, ['-i', inName, '-vf', 'deshake=rx=16:ry=16:blocksize=8:contrast=125',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'copy', '-movflags', '+faststart', outName]);
    if (ret !== 0) throw new Error(`Stabilize failed.\n${ffmpegLogTail()}`);
    const out = await ffReadBlob(ff, outName, 'video/mp4'); written.push(outName);
    onProgress(0.95, 'Registering');
    const newAsset = await registerAsset(out, asset, ' (stabilized).mp4', 'video', 'video/mp4');
    useStore.getState().updateClip(clip.id, { assetId: newAsset.id });
    onProgress(1, 'Done');
    return newAsset;
  } finally {
    await ffCleanup(ff, written);
  }
}

export async function enhanceClip(clip: Clip, asset: Asset, onProgress: Progress): Promise<Asset> {
  const ff = await getFFmpeg((p) => onProgress(0.2 + p * 0.7, 'Enhancing'));
  const written: string[] = [];
  try {
    onProgress(0.05, 'Loading media');
    const blob = await getMediaBlob(asset.id);
    const inName = `enh_in_${asset.id}.mp4`;
    await ffWrite(ff, inName, blob); written.push(inName);
    const outName = `enh_out_${asset.id}.mp4`;
    const targetW = Math.min(3840, asset.width * 2);
    const targetH = Math.min(2160, asset.height * 2);
    const ret = await execFFmpeg(ff, ['-i', inName,
      '-vf', `scale=${targetW}:${targetH}:flags=lanczos,unsharp=5:5:0.8:5:5:0`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'copy', '-movflags', '+faststart', outName]);
    if (ret !== 0) throw new Error(`Enhance failed.\n${ffmpegLogTail()}`);
    const out = await ffReadBlob(ff, outName, 'video/mp4'); written.push(outName);
    onProgress(0.95, 'Registering');
    const newAsset = await registerAsset(out, asset, ' (enhanced).mp4', 'video', 'video/mp4');
    useStore.getState().updateClip(clip.id, { assetId: newAsset.id });
    onProgress(1, 'Done');
    return newAsset;
  } finally {
    await ffCleanup(ff, written);
  }
}

/** Extract a clip's audio as a WAV blob (for muxing into the baked result). */
async function clipAudioWav(asset: Asset): Promise<Uint8Array | null> {
  try {
    const blob = await getMediaBlob(asset.id);
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    const decoded = await ctx.decodeAudioData((await blob.arrayBuffer()).slice(0));
    await ctx.close();
    const { encodeWav } = await import('../engine/audioRender');
    return encodeWav(decoded);
  } catch {
    return null;
  }
}

export async function removeBackground(
  clip: Clip, asset: Asset, onProgress: Progress, signal?: AbortSignal
): Promise<Asset> {
  if (clip.duration > 25) {
    throw new Error('Background removal is limited to clips ≤ 25s (per-frame AI). Trim the clip first.');
  }
  const model = getVariant('modnet');
  const fps = Math.min(30, asset.fps || 24);
  const procW = Math.min(640, asset.width);
  const procH = Math.round((procW / asset.width) * asset.height / 2) * 2;
  const frames = Math.max(1, Math.ceil(clip.duration * fps));

  // frame sampler
  const url = await getMediaURL(asset.id);
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto'; video.src = url;
  await new Promise<void>((res, rej) => {
    const to = setTimeout(() => rej(new Error('Video load timed out')), 20000);
    video.onloadeddata = () => { clearTimeout(to); res(); };
    video.onerror = () => { clearTimeout(to); rej(new Error('Cannot decode video')); };
  });
  const canvas = document.createElement('canvas');
  canvas.width = procW; canvas.height = procH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = procW; outCanvas.height = procH;
  const outCtx = outCanvas.getContext('2d')!;

  const seek = (t: number) => new Promise<void>((res) => {
    const to = setTimeout(() => { video.removeEventListener('seeked', on); res(); }, 3000);
    const on = () => { clearTimeout(to); video.removeEventListener('seeked', on); requestAnimationFrame(() => res()); };
    video.addEventListener('seeked', on);
    video.currentTime = clamp(t, 0, Math.max(0, video.duration - 0.05));
  });

  const ff = await getFFmpeg();
  const written: string[] = [];
  const dir = `bg_${clip.id}`;
  let greenMode = false;
  try {
    try { await ff.createDir(dir); } catch { /* exists */ }
    onProgress(0.02, 'Loading matting model');
    for (let i = 0; i < frames; i++) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const local = i / fps;
      const sourceT = clip.reversed ? clip.in - local * clip.speed : clip.in + local * clip.speed;
      await seek(sourceT);
      ctx.drawImage(video, 0, 0, procW, procH);
      const img = ctx.getImageData(0, 0, procW, procH);
      const rgba = new Uint8Array(img.data.buffer.slice(0));
      const { alpha } = await aiClient.matte(rgba, procW, procH, model);
      // composite
      const out = outCtx.createImageData(procW, procH);
      for (let p = 0; p < alpha.length; p++) {
        const a = alpha[p] / 255;
        if (greenMode) {
          out.data[p * 4] = Math.round(img.data[p * 4] * a);
          out.data[p * 4 + 1] = Math.round(img.data[p * 4 + 1] * a + 255 * (1 - a));
          out.data[p * 4 + 2] = Math.round(img.data[p * 4 + 2] * a);
          out.data[p * 4 + 3] = 255;
        } else {
          out.data[p * 4] = img.data[p * 4];
          out.data[p * 4 + 1] = img.data[p * 4 + 1];
          out.data[p * 4 + 2] = img.data[p * 4 + 2];
          out.data[p * 4 + 3] = alpha[p];
        }
      }
      outCtx.putImageData(out, 0, 0);
      const blob = await new Promise<Blob>((r) => outCanvas.toBlob((b) => r(b!), 'image/png'));
      const name = `${dir}/${String(i).padStart(5, '0')}.png`;
      await ffWrite(ff, name, blob); written.push(name);
      onProgress(0.05 + (i / frames) * 0.6, `Removing background ${i + 1}/${frames}`);
    }

    // audio
    const wav = await clipAudioWav(asset);
    const audioArgs: string[] = [];
    if (wav) { await ffWrite(ff, 'bg_audio.wav', wav); written.push('bg_audio.wav'); audioArgs.push('-i', 'bg_audio.wav'); }

    onProgress(0.7, 'Encoding transparent video');
    const outName = `bg_out_${clip.id}.webm`;
    let ret = await execFFmpeg(ff, ['-framerate', String(fps), '-i', `${dir}/%05d.png`, ...audioArgs,
      '-c:v', 'libvpx', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-deadline', 'realtime', '-cpu-used', '8',
      ...(wav ? ['-c:a', 'libopus', '-b:a', '160k', '-shortest'] : ['-an']),
      '-y', outName]);
    let blob: Blob = new Blob([]);
    if (ret === 0) {
      blob = await ffReadBlob(ff, outName, 'video/webm'); written.push(outName);
      // verify the browser can decode alpha webm; otherwise fall back to green
      try {
        const testUrl = URL.createObjectURL(blob);
        await probe(testUrl);
        URL.revokeObjectURL(testUrl);
      } catch {
        greenMode = true;
      }
    } else {
      greenMode = true;
    }

    if (greenMode) {
      // re-composite frames over green and encode MP4 + chroma key
      onProgress(0.75, 'Falling back to green-screen bake');
      // (frames already written are transparent; re-bake green quickly from alpha is
      //  not stored — instead encode the transparent seq over a green background)
      const greenOut = `bg_green_${clip.id}.mp4`;
      const gret = await execFFmpeg(ff, ['-framerate', String(fps), '-i', `${dir}/%05d.png`,
        '-f', 'lavfi', '-i', `color=c=0x00FF00:s=${procW}x${procH}:r=${fps}`,
        ...audioArgs,
        '-filter_complex', `[0:v]format=rgba[fg];[1:v][fg]overlay=shortest=1:format=auto,format=yuv420p[v]`,
        '-map', '[v]', ...(wav ? ['-map', `${wav ? audioArgs.length : 0}:a`] : ['-an']),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
        ...(wav ? ['-c:a', 'aac', '-b:a', '160k', '-shortest'] : []),
        '-y', greenOut]);
      if (gret !== 0) throw new Error(`Background bake failed.\n${ffmpegLogTail()}`);
      blob = await ffReadBlob(ff, greenOut, 'video/mp4'); written.push(greenOut);
      const newAsset = await registerAsset(blob, asset, ' (cutout).mp4', 'video', 'video/mp4');
      useStore.getState().updateClip(clip.id, {
        assetId: newAsset.id,
        chroma: { enabled: true, color: '#00ff00', similarity: 0.3, smooth: 0.12 },
      });
      onProgress(1, 'Done');
      return newAsset;
    }

    const newAsset = await registerAsset(blob, asset, ' (cutout).webm', 'video', 'video/webm');
    useStore.getState().updateClip(clip.id, { assetId: newAsset.id });
    onProgress(1, 'Done');
    return newAsset;
  } finally {
    video.pause(); video.removeAttribute('src'); video.load();
    await ffCleanup(ff, written);
    try { await ff.deleteFile(dir); } catch { /* dir not empty or gone */ }
  }
}
