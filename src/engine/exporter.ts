/**
 * Export orchestrator.
 *  - WebCodecs fast path (Chrome/Edge/Safari/Firefox where supported):
 *    GPU compositor → VideoFrame → VideoEncoder + AudioEncoder → mp4/webm muxer.
 *  - FFmpeg.wasm fallback (everywhere): validated filter_complex graph,
 *    two-pass GIF, MP3. Audio is a Web-Audio-rendered WAV when decodable,
 *    otherwise an FFmpeg-side audio graph.
 */
import type { Asset, ExportSettings, Project } from '../types';
import { buildFFmpegGraph, extForAsset, inputsToWrite } from './exportGraph';
import { getFFmpeg, execFFmpeg, ffWrite, ffReadBlob, ffCleanup, terminateFFmpeg, ffmpegLogTail } from './ffmpeg';
import { renderTimelineAudio, clearAudioCache, type AudioRenderResult } from './audioRender';
import { ExportFrameSource } from './frameSource';
import { frameOps } from './composite';
import { Renderer } from './renderer';
import { TextRenderer } from './textRender';
import { DrawRenderer } from './drawRender';
import { getMediaBlob, getMediaURL } from './media';
import { RESOLUTIONS, ASPECT_PRESETS } from '../lib/defaults';
import { clamp, projectDuration } from '../lib/utils';
import { exportAudioOnly, exportOpus, exportPdf, exportSequence, exportStill } from './exportExtras';
import { exportFormat, type ExportFormatId } from '../lib/formats';
import { buildProvenance, provenanceLine } from '../lib/aiLabel';

// Canonical app version: the Vite define in the browser bundle, with a literal
// fallback for Node test bundles (where the define is absent). Keep the fallback
// in sync with package.json on release.
export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.7.1';

/** WebCodecs codec strings per container choice. */
export function webCodecsCodec(format: ExportFormatId): { container: 'mp4' | 'webm'; codec: string; muxer: 'avc' | 'V_VP8' | 'V_VP9' | 'V_AV1' } {
  switch (format) {
    case 'webm': return { container: 'webm', codec: 'vp8', muxer: 'V_VP8' };
    case 'webm-vp9': return { container: 'webm', codec: 'vp09.00.10.08', muxer: 'V_VP9' };
    case 'mp4-av1': return { container: 'mp4', codec: 'av01.0.04M.08', muxer: 'V_AV1' };
    default: return { container: 'mp4', codec: 'avc1.42003e', muxer: 'avc' };
  }
}

/** The format we fall back to when an engine cannot produce the chosen one. */
export function fallbackFormat(format: ExportFormatId): ExportFormatId {
  return format === 'mp4-av1' ? 'mp4' : format === 'webm-vp9' ? 'webm' : format;
}

export interface ExportRequest {
  project: Project;
  assets: Record<string, Asset>;
  settings: ExportSettings;
  rangeStart: number;
  duration: number;
  onProgress: (phase: string, p: number) => void;
  signal?: AbortSignal;
}

export interface ExportResult {
  blob: Blob;
  filename: string;
  engine: string;
  /** Non-fatal caveat about the produced file (e.g. it is silent). */
  warning?: string;
}

export function computeExportDims(project: Project, settings: ExportSettings): { width: number; height: number } {
  let ar = project.settings.width / project.settings.height;
  if (settings.preset !== 'source' && ASPECT_PRESETS[settings.preset]) {
    const p = ASPECT_PRESETS[settings.preset];
    ar = p.w / p.h;
  }
  if (settings.resolution === 'source') {
    const w = Math.round(project.settings.width / 2) * 2;
    const h = Math.round(project.settings.height / 2) * 2;
    return { width: w, height: h };
  }
  const short = RESOLUTIONS[settings.resolution]?.h ?? 1080;
  let w: number, h: number;
  if (ar >= 1) { h = short; w = Math.round((short * ar) / 2) * 2; }
  else { w = short; h = Math.round((short / ar) / 2) * 2; }
  return { width: clamp(w, 16, 7680), height: clamp(h, 16, 7680) };
}

export interface WebCodecsCaps {
  /** Video encoder config accepted at this size/bitrate/fps. */
  video: boolean;
  /** Audio encoder config accepted (AAC for MP4, Opus for WebM). */
  audio: boolean;
}

/** What the WebCodecs path can actually do here — video and audio separately. */
export async function webCodecsCaps(
  format: ExportFormatId, width: number, height: number, bitrate: number, fps: number,
): Promise<WebCodecsCaps> {
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') return { video: false, audio: false };
  const vcodec = format === 'mp4' ? 'avc1.42003e' : 'vp8';
  const acodec = format === 'mp4' ? 'mp4a.40.2' : 'opus';
  const [v, a] = await Promise.all([
    VideoEncoder.isConfigSupported({ codec: vcodec, width, height, bitrate, framerate: fps })
      .then((r) => !!r.supported).catch(() => false),
    AudioEncoder.isConfigSupported({ codec: acodec, sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 })
      .then((r) => !!r.supported).catch(() => false),
  ]);
  return { video: v, audio: a };
}

/**
 * A bare boolean is what old callers used: "can this container encode *sound*?".
 * A video-only WebCodecs path is not a substitute for FFmpeg when the timeline
 * has audio, so the combined answer keeps that meaning.
 */
export async function webCodecsSupport(format: ExportFormatId, width: number, height: number, bitrate: number, fps: number): Promise<boolean> {
  const caps = await webCodecsCaps(format, width, height, bitrate, fps);
  return caps.video && caps.audio;
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
}

export async function exportProject(req: ExportRequest): Promise<ExportResult> {
  const { project, assets, settings, rangeStart, duration, onProgress, signal } = req;
  const { width, height } = computeExportDims(project, settings);
  const fps = settings.fps;
  const bitrate = Math.round(settings.bitrateMbps * 1_000_000);
  const baseName = project.name.replace(/[^\w\- ]+/g, '').trim() || 'lemonit-export';

  const hasAudioClips = project.tracks.some((t) => !t.muted && t.kind !== 'text' &&
    t.clips.some((c) => c.assetId && assets[c.assetId]?.hasAudio));

  const spec = exportFormat(settings.format);
  const extras = { project, assets, settings, rangeStart, duration, onProgress, signal, appVersion: APP_VERSION };

  // ---- audio-only: WAV straight from the mix, others through FFmpeg ----
  if (settings.format === 'mp3') {
    onProgress('Rendering audio', 0.05);
    const audio = await renderTimelineAudio(project, assets, rangeStart, duration, (p) => onProgress('Rendering audio', 0.05 + p * 0.4));
    const blob = await runFFmpegExport(req, { width, height }, audio, null);
    return { blob, filename: `${baseName}.mp3`, engine: 'FFmpeg.wasm' };
  }
  if (settings.format === 'opus') {
    const { blob, engine } = await exportOpus(extras);
    return { blob, filename: `${baseName}.webm`, engine };
  }
  if (settings.format === 'wav' || settings.format === 'flac' || settings.format === 'ogg' || settings.format === 'm4a') {
    const { blob, engine } = await exportAudioOnly(extras);
    return { blob, filename: `${baseName}.${spec?.ext ?? 'wav'}`, engine };
  }

  // ---- stills, sequences and PDF: straight from the compositor ----
  if (settings.format === 'png') {
    const blob = await exportStill(extras, { width, height });
    return { blob, filename: `${baseName}.png`, engine: 'Compositor (GPU)' };
  }
  if (settings.format === 'png-sequence' || settings.format === 'jpeg-sequence') {
    const blob = await exportSequence(extras, { width, height });
    return { blob, filename: `${baseName}-${settings.format === 'png-sequence' ? 'png' : 'jpeg'}-sequence.zip`, engine: 'Compositor (GPU)' };
  }
  if (settings.format === 'pdf') {
    const blob = await exportPdf(extras, { width, height });
    return { blob, filename: `${baseName}.pdf`, engine: 'Compositor (GPU)' };
  }

  // ---- choose engine ----
  const isVideoContainer = settings.format === 'mp4' || settings.format === 'webm'
    || settings.format === 'webm-vp9' || settings.format === 'mp4-av1';
  let useWebCodecs = false;
  // Set when the WebCodecs path runs but cannot carry sound, so the caller can
  // tell the user instead of calling a silent file a success.
  let silentNote: string | null = null;
  if (isVideoContainer) {
    if (settings.engine === 'webcodecs') {
      useWebCodecs = true;
      // Explicit choice wins, but say what will be missing.
      const caps = await webCodecsCaps(settings.format, width, height, bitrate, fps);
      if (hasAudioClips && !caps.audio) {
        silentNote = 'WebCodecs encoder has no audio support in this browser — the file is silent. Choose FFmpeg for sound.';
        onProgress('WebCodecs will export video only — no audio encoder', 0.05);
      }
    } else if (settings.engine === 'auto') {
      const caps = await webCodecsCaps(settings.format, width, height, bitrate, fps);
      // Video-only WebCodecs is a downgrade when there is audio to carry.
      useWebCodecs = caps.video && (caps.audio || !hasAudioClips);
      if (useWebCodecs && caps.video && !caps.audio) {
        silentNote = 'This browser has no WebCodecs audio encoder — the MP4 is silent. Choose FFmpeg for sound.';
      }
      if (!useWebCodecs && caps.video && !caps.audio && hasAudioClips) {
        onProgress('WebCodecs cannot encode audio here — using FFmpeg so the sound is kept', 0.06);
      }
    } else if (settings.format === 'mp4-av1' || settings.format === 'webm-vp9') {
      // These codecs only exist in WebCodecs for this build; say so instead of
      // silently producing a different codec than the user picked.
      onProgress('AV1/VP9 need WebCodecs; using FFmpeg fallback', 0.08);
    }
  }

  if (useWebCodecs && isVideoContainer) {
    try {
      onProgress('Preparing frames', 0.02);
      const caps = await webCodecsCaps(settings.format, width, height, bitrate, fps);
      const audio = hasAudioClips && caps.audio
        ? await renderTimelineAudio(project, assets, rangeStart, duration, (p) => onProgress('Rendering audio', 0.02 + p * 0.1))
        : null;
      if (hasAudioClips && !caps.audio) {
        silentNote ??= 'This browser has no WebCodecs audio encoder — the file is silent. Choose FFmpeg for sound.';
      }
      const blob = await runWebCodecsExport(req, { width, height }, audio);
      const container = webCodecsCodec(settings.format).container;
      return {
        blob,
        filename: `${baseName}.${container}`,
        engine: `WebCodecs (GPU) · ${webCodecsCodec(settings.format).codec}${silentNote ? ' · silent' : ''}`,
        warning: silentNote ?? undefined,
      };
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      console.warn('WebCodecs export failed, falling back to FFmpeg:', e);
      onProgress('Falling back to FFmpeg.wasm', 0.1);
    }
  }

  // ---- FFmpeg path ----
  onProgress('Rendering audio', 0.03);
  // The Web Audio mixdown is a convenience, not a requirement: the FFmpeg
  // graph can mix the source audio itself. It used to be allowed to reject —
  // a mono 44.1 kHz WAV is enough to provoke `decodeAudioData: Unable to
  // decode audio data` — and that rejection escaped this ternary, so the
  // graph was told `audioMode: 'fallback'` *while* the exporter walked the
  // `'wav'` branch and tried to write a mix.wav that never existed. The whole
  // export then died with "mix.wav: No such file or directory". Degrade
  // instead, and say so.
  let audio: AudioRenderResult | null = null;
  if (settings.format !== 'gif' && hasAudioClips) {
    try {
      audio = await renderTimelineAudio(project, assets, rangeStart, duration, (p) => onProgress('Rendering audio', 0.03 + p * 0.12));
    } catch (e) {
      console.warn('[lemonit] Web Audio mixdown failed, will use the FFmpeg audio graph:', e);
      onProgress('Mixing audio in FFmpeg', 0.15);
      audio = null;
    }
  }
  const blob = await runFFmpegExport(req, { width, height }, audio, null);
  const ext = exportFormat(fallbackFormat(settings.format))?.ext ?? 'mp4';
  const fellBack = fallbackFormat(settings.format) !== settings.format;
  return {
    blob, filename: `${baseName}.${ext}`,
    engine: fellBack ? `FFmpeg.wasm (fell back from ${settings.format})` : 'FFmpeg.wasm',
  };
}

// ---------------------------------------------------------------------------
// WebCodecs path
// ---------------------------------------------------------------------------
async function runWebCodecsExport(req: ExportRequest, dims: { width: number; height: number }, audio: AudioRenderResult | null): Promise<Blob> {
  const { project, assets, settings, rangeStart, duration, onProgress, signal } = req;
  const { width, height } = dims;
  const fps = settings.fps;
  const bitrate = Math.round(settings.bitrateMbps * 1_000_000);
  const { container, codec: videoCodec, muxer: muxerCodec } = webCodecsCodec(settings.format);
  const isMp4 = container === 'mp4';

  const canvas = document.createElement('canvas');
  const renderer = new Renderer(canvas);
  renderer.setSize(width, height);
  const source = new ExportFrameSource();
  await source.prepare(project, assets, renderer);

  const totalFrames = Math.max(1, Math.round(duration * fps));
  const muxerMod = isMp4 ? await import('mp4-muxer') : await import('webm-muxer');
  const target = new muxerMod.ArrayBufferTarget();
  interface MuxerLike {
    addVideoChunk(c: EncodedVideoChunk, m?: EncodedVideoChunkMetadata): void;
    addAudioChunk(c: EncodedAudioChunk, m?: EncodedAudioChunkMetadata): void;
    finalize(): void;
  }
  const MuxerCtor = muxerMod.Muxer as unknown as new (o: Record<string, unknown>) => MuxerLike;
  const muxer: MuxerLike = new MuxerCtor({
    target,
    video: { codec: muxerCodec, width, height, frameRate: fps },
    audio: audio ? (isMp4 ? { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 } : { codec: 'A_OPUS', numberOfChannels: 2, sampleRate: 48000 }) : undefined,
    firstTimestampBehavior: 'offset',
    ...(isMp4 ? { fastStart: 'in-memory' } : {}),
  });

  let encodeError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { encodeError = e; },
  });
  videoEncoder.configure({
    codec: videoCodec,
    width, height, bitrate, framerate: fps,
    latencyMode: 'quality',
    ...(videoCodec.startsWith('avc1') ? { avc: { format: 'avc' } } : {}),
  } as VideoEncoderConfig);

  let audioEncoder: AudioEncoder | null = null;
  if (audio) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (e) => { encodeError = e; },
    });
    audioEncoder.configure({
      codec: isMp4 ? 'mp4a.40.2' : 'opus',
      sampleRate: 48000, numberOfChannels: 2, bitrate: 160000,
    });
    // feed audio in 1024-frame chunks (planar f32)
    const buf = audio.buffer;
    const chunkFrames = 1024;
    const l = buf.getChannelData(0);
    const r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l;
    for (let off = 0; off < buf.length; off += chunkFrames) {
      const count = Math.min(chunkFrames, buf.length - off);
      const data = new Float32Array(count * 2);
      data.set(l.subarray(off, off + count), 0);
      data.set(r.subarray(off, off + count), count);
      const ad = new AudioData({
        format: 'f32-planar', sampleRate: 48000, numberOfFrames: count, numberOfChannels: 2,
        timestamp: Math.round((off / 48000) * 1e6), data,
      });
      audioEncoder.encode(ad);
      ad.close();
    }
  }

  try {
    for (let i = 0; i < totalFrames; i++) {
      checkAbort(signal);
      if (encodeError) throw encodeError;
      const t = rangeStart + i / fps;
      const ops = frameOps(project, assets, t);
      await source.seekForOps(ops, assets);
      source.renderFrame(renderer, project, assets, t, ops);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i / fps) * 1e6), duration: Math.round(1e6 / fps) });
      videoEncoder.encode(frame, { keyFrame: i % Math.round(fps * 2) === 0 });
      frame.close();
      // backpressure
      while (videoEncoder.encodeQueueSize > 8) {
        await new Promise<void>((r) => videoEncoder.addEventListener('dequeue', () => r(), { once: true }));
      }
      onProgress('Encoding video', 0.15 + (i / totalFrames) * 0.8);
    }
    await videoEncoder.flush();
    if (audioEncoder) await audioEncoder.flush();
    if (encodeError) throw encodeError;
    muxer.finalize();
    const mime = isMp4 ? 'video/mp4' : 'video/webm';
    onProgress('Done', 1);
    return new Blob([(target as { buffer: ArrayBuffer }).buffer], { type: mime });
  } finally {
    try { videoEncoder.close(); } catch { /* noop */ }
    try { audioEncoder?.close(); } catch { /* noop */ }
    source.dispose();
    renderer.dispose();
    clearAudioCache();
  }
}

// ---------------------------------------------------------------------------
// FFmpeg path
// ---------------------------------------------------------------------------
async function runFFmpegExport(req: ExportRequest, dims: { width: number; height: number }, audio: AudioRenderResult | null, _unused: null): Promise<Blob> {
  const { project, assets, settings, rangeStart, duration, onProgress, signal } = req;
  const { width, height } = dims;
  const fps = settings.fps;
  const written: string[] = [];
  let ff = await getFFmpeg((p) => onProgress('Encoding', 0.3 + p * 0.65));

  const abortHandler = () => terminateFFmpeg();
  signal?.addEventListener('abort', abortHandler);

  try {
    const audioMode: 'wav' | 'fallback' | 'none' =
      settings.format === 'gif' ? 'none' : audio ? 'wav' : 'fallback';
    const graph = buildFFmpegGraph({
      project, assets, width, height, fps, rangeStart, duration,
      format: settings.format, bitrateMbps: settings.bitrateMbps, quality: settings.quality,
      audioMode,
    });

    // ---- write media inputs ----
    //
    // Every graph input that points at an asset must be written, whatever its
    // `kind`. Stills used to be tagged `'image'` while this loop only handled
    // `'media'`, so a still on the timeline produced
    // "media_…png: No such file or directory" and the whole export died.
    onProgress('Loading media', 0.16);
    for (const inp of inputsToWrite(graph.inputs)) {
      checkAbort(signal);
      if (inp.assetId) {
        const asset = assets[inp.assetId];
        if (!asset) continue;
        if (asset.kind === 'lut') {
          const { getLut } = await import('../db-lut');
          const lut = await getLut(inp.assetId);
          if (lut) {
            const text = cubeText(lut);
            await ffWrite(ff, inp.name, new TextEncoder().encode(text));
            written.push(inp.name);
          }
          continue;
        }
        const blob = await getMediaBlob(inp.assetId);
        await ffWrite(ff, inp.name, blob);
        written.push(inp.name);
      } else if (inp.kind === 'audio' && inp.name === 'mix.wav' && audio) {
        await ffWrite(ff, 'mix.wav', audio.wav);
        written.push('mix.wav');
      }
    }

    // ---- render text / drawing PNGs ----
    if (graph.textClips.length) {
      onProgress('Rendering overlays', 0.2);
      const tr = new TextRenderer();
      const dr = new DrawRenderer();
      for (const { clip } of graph.textClips) {
        checkAbort(signal);
        // A static drawing is one still; an animated one is baked as a sequence
        // instead, so sampling the midpoint here is only for the static case.
        const result = clip.draw
          ? dr.render(clip, width, height, clip.draw.reveal > 0 ? clip.draw.reveal : clip.duration / 2)
          : tr.render(clip, width, height, clip.duration / 2);
        const blob = await new Promise<Blob>((r) => result.canvas.toBlob((b) => r(b!), 'image/png'));
        const name = `text_${clip.id}.png`;
        await ffWrite(ff, name, blob);
        written.push(name);
      }
      tr.invalidate();
      dr.invalidate();
    }

    // ---- bake complex clips to PNG sequences ----
    if (graph.bakeClips.length) {
      // Bakes are a full-frame RGBA PNG per frame; at 1080p that is ~8 MB of
      // decoded frame per output frame and the wasm heap cannot hold a long
      // sequence of them on top of the encoder. 960px wide is still crisp for
      // a title or a photo pan (they are rescaled into the 1080p graph anyway)
      // and keeps a 30s sequence inside the heap. Quoted to the user in the
      // export notes rather than silently.
      const bakeW = Math.min(width, 960);
      const bakeH = Math.round((bakeW / width) * height / 2) * 2;
      const bakeProject = { ...project, settings: { ...project.settings, width: bakeW, height: bakeH } };
      const canvas = document.createElement('canvas');
      // alpha:true is essential. A baked overlay/text clip is composited over
      // the base video, so its PNG sequence must keep transparency. With the
      // default opaque drawing buffer every baked title painted a black rectangle
      // over the whole frame and hid the video underneath.
      const renderer = new Renderer(canvas, { alpha: true });
      renderer.setSize(bakeW, bakeH);
      const source = new ExportFrameSource();
      await source.prepare(bakeProject, assets, renderer);
      try {
        for (const { clip } of graph.bakeClips) {
          checkAbort(signal);
          const dir = `bake_${clip.id}`;
          try { await ff.createDir(dir); } catch { /* exists */ }
          const frames = Math.max(1, Math.ceil(clip.duration * fps));
          for (let i = 0; i < frames; i++) {
            checkAbort(signal);
            const t = clip.start + i / fps;
            const ops = frameOps(bakeProject, assets, t);
            await source.seekForOps(ops, assets);
            source.renderSingle(renderer, bakeProject, assets, clip, t);
            const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'));
            const name = `${dir}/${String(i).padStart(5, '0')}.png`;
            await ffWrite(ff, name, blob);
            written.push(name);
            onProgress(`Baking ${clip.name}`, 0.2 + (i / frames) * 0.1);
          }
        }
      } finally {
        source.dispose();
        renderer.dispose();
      }
    }

    // ---- encode ----
    const inputArgs: string[] = [];
    for (const inp of graph.inputs) inputArgs.push(...inp.args);
    onProgress('Encoding', 0.3);

    if (graph.gif) {
      const g = graph.gif;
      const palArgs = [...inputArgs, '-filter_complex',
        graph.filterGraph + `;[${g.videoLabel}]fps=${g.fps},scale=${g.width}:-1:flags=lanczos,palettegen=max_colors=128[palout]`,
        '-map', '[palout]', '-y', 'palette.png'];
      let ret = await execFFmpeg(ff, palArgs);
      if (ret !== 0) throw new Error(`GIF palette pass failed.\n${ffmpegLogTail()}`);
      written.push('palette.png');
      checkAbort(signal);
      const palIdx = graph.inputs.length;
      const useArgs = [...inputArgs, '-i', 'palette.png', '-filter_complex',
        graph.filterGraph + `;[${g.videoLabel}]fps=${g.fps},scale=${g.width}:-1:flags=lanczos[gx];[gx][${palIdx}:v]paletteuse=dither=bayer:bayer_scale=4[gifout]`,
        '-map', '[gifout]', '-loop', '0', '-t', String(duration), '-y', 'output.gif'];
      ret = await execFFmpeg(ff, useArgs);
      if (ret !== 0) throw new Error(`GIF encode failed.\n${ffmpegLogTail()}`);
      const blob = await ffReadBlob(ff, 'output.gif', 'image/gif');
      written.push('output.gif');
      onProgress('Done', 1);
      return blob;
    }

    const ext = settings.format === 'webm' ? 'webm' : settings.format === 'mp3' ? 'mp3' : 'mp4';
    const outName = `output.${ext}`;
    const args = [...inputArgs];
    if (graph.filterGraph) args.push('-filter_complex', graph.filterGraph);
    args.push(...graph.outputArgs, '-y', outName);
    const ret = await execFFmpeg(ff, args);
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
    if (ret !== 0) throw new Error(`FFmpeg encode failed (code ${ret}).\n${ffmpegLogTail()}`);
    const mime = ext === 'webm' ? 'video/webm' : ext === 'mp3' ? 'audio/mpeg' : 'video/mp4';
    const blob = await ffReadBlob(ff, outName, mime);
    written.push(outName);
    onProgress('Done', 1);
    return blob;
  } finally {
    signal?.removeEventListener('abort', abortHandler);
    // free wasm FS memory (best effort; a terminated worker is already gone)
    try {
      const live = await getFFmpeg();
      if (live === ff) await ffCleanup(ff, written);
    } catch { /* worker terminated */ }
    clearAudioCache();
  }
}

/** Re-serialize a parsed .cube LUT for lut3d. */
function cubeText(lut: { size: number; data: Float32Array; title: string }): string {
  const lines = [`TITLE "${lut.title}"`, `LUT_3D_SIZE ${lut.size}`, ''];
  for (let i = 0; i < lut.data.length; i += 3) {
    lines.push(`${lut.data[i].toFixed(6)} ${lut.data[i + 1].toFixed(6)} ${lut.data[i + 2].toFixed(6)}`);
  }
  return lines.join('\n');
}

export { projectDuration, getMediaURL };
