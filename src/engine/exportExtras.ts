/**
 * Export targets that are not "encode a video with FFmpeg":
 *   - audio-only WAV (straight from the Web Audio mix, no re-encode)
 *   - audio-only FLAC / Ogg Vorbis / M4A (FFmpeg, audio graph only)
 *   - PNG / JPEG image sequences, zipped with a manifest
 *   - a single PNG still at the playhead
 *   - a PDF contact sheet / graphics hand-off, one page per frame
 *
 * Frames come from the same compositor the preview uses, so what you see is
 * what lands in the file.
 */
import type { Asset, ExportSettings, Project } from '../types';
import { zipSync, strToU8, type Zippable } from 'fflate';
import { ExportFrameSource } from './frameSource';
import { frameOps } from './composite';
import { Renderer } from './renderer';
import { clearAudioCache, renderTimelineAudio } from './audioRender';
import { execFFmpeg, ffCleanup, ffReadBlob, ffWrite, getFFmpeg, terminateFFmpeg } from './ffmpeg';
import { buildProvenance, labelImageBlob, provenanceSidecar, type Provenance } from '../lib/aiLabel';
import { errorMessage } from '../lib/utils';

export interface ExtrasRequest {
  project: Project;
  assets: Record<string, Asset>;
  settings: ExportSettings;
  rangeStart: number;
  duration: number;
  onProgress: (phase: string, p: number) => void;
  signal?: AbortSignal;
  appVersion: string;
}

/** 48 kHz stereo 16-bit silence, used when nothing is decodable. */
export function silentWav(duration: number, sampleRate = 48000): Uint8Array {
  const frames = Math.max(1, Math.round(duration * sampleRate));
  const bytes = new Uint8Array(44 + frames * 4);
  const view = new DataView(bytes.buffer);
  const str = (at: number, s: string) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); view.setUint32(4, 36 + frames * 4, true); str(8, 'WAVE');
  str(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 2, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true);
  str(36, 'data'); view.setUint32(40, frames * 4, true);
  return bytes;
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
}

/** Frames per second for still-image targets: sequences use the project rate,
 *  PDF/contact sheets sample far more sparsely so a long edit stays usable. */
export function stillRate(settings: ExportSettings, duration: number): { fps: number; maxFrames: number } {
  if (settings.format === 'pdf') return { fps: Math.min(2, settings.fps), maxFrames: 60 };
  const fps = settings.fps;
  // 4K PNG sequences are ~10 MB per frame; cap the count so a phone does not
  // run out of memory, and say so rather than silently truncating.
  return { fps, maxFrames: 1800 };
}

export async function renderStills(
  req: ExtrasRequest,
  dims: { width: number; height: number },
  mime: 'image/png' | 'image/jpeg',
): Promise<{ blobs: Blob[]; fps: number; truncated: boolean }> {
  const { project, assets, settings, rangeStart, duration, onProgress, signal } = req;
  const { width, height } = dims;
  const { fps, maxFrames } = stillRate(settings, duration);
  const wanted = Math.max(1, Math.round(duration * fps));
  const total = Math.min(wanted, maxFrames);
  const canvas = document.createElement('canvas');
  const renderer = new Renderer(canvas);
  renderer.setSize(width, height);
  const source = new ExportFrameSource();
  await source.prepare(project, assets, renderer);
  const blobs: Blob[] = [];
  try {
    for (let i = 0; i < total; i++) {
      checkAbort(signal);
      const t = rangeStart + i / fps;
      const ops = frameOps(project, assets, t);
      await source.seekForOps(ops, assets);
      source.renderFrame(renderer, project, assets, t, ops);
      // The compositor renders into a WebGL canvas; copy into a 2D canvas so
      // toBlob works even without preserveDrawingBuffer.
      const out = document.createElement('canvas');
      out.width = width; out.height = height;
      const ctx = out.getContext('2d');
      if (!ctx) throw new Error('Could not create a 2D canvas for image export');
      ctx.drawImage(canvas, 0, 0);
      const blob = await new Promise<Blob | null>((r) => out.toBlob(r, mime, settings.quality === 'high' ? 0.95 : settings.quality === 'medium' ? 0.85 : 0.7));
      if (!blob) throw new Error('The browser could not encode this frame');
      blobs.push(blob);
      onProgress('Rendering frames', (i + 1) / total);
      // Yield so the progress bar paints and memory can be reclaimed.
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    source.dispose();
    renderer.dispose();
  }
  return { blobs, fps, truncated: wanted > total };
}

export async function exportStill(req: ExtrasRequest, dims: { width: number; height: number }): Promise<Blob> {
  const single: ExtrasRequest = { ...req, duration: 1 / Math.max(1, req.settings.fps) };
  const { blobs } = await renderStills(single, dims, 'image/png');
  const provenance = buildProvenance(req.project, req.assets, req.appVersion);
  return labelImageBlob(blobs[0], provenance);
}

export async function exportSequence(req: ExtrasRequest, dims: { width: number; height: number }): Promise<Blob> {
  const jpeg = req.settings.format === 'jpeg-sequence';
  const { blobs, fps, truncated } = await renderStills(req, dims, jpeg ? 'image/jpeg' : 'image/png');
  const provenance = buildProvenance(req.project, req.assets, req.appVersion);
  const baseName = req.project.name.replace(/[^\w\- ]+/g, '').trim() || 'lemonit';
  const files: Zippable = {};
  const pad = String(blobs.length).length;
  for (let i = 0; i < blobs.length; i++) {
    const labelled = await labelImageBlob(blobs[i], provenance);
    files[`${baseName}_${String(i).padStart(pad, '0')}.${jpeg ? 'jpg' : 'png'}`] = new Uint8Array(await labelled.arrayBuffer());
    req.onProgress('Packing archive', 0.9 + (i / blobs.length) * 0.09);
  }
  const manifest = {
    generator: `Lemonit ${req.appVersion}`,
    project: req.project.name,
    width: dims.width, height: dims.height, fps,
    frames: blobs.length,
    duration: req.duration,
    rangeStart: req.rangeStart,
    naming: `${baseName}_${'#'.repeat(pad)}.${jpeg ? 'jpg' : 'png'}`,
    truncated,
    provenance,
    /** ffmpeg command that turns the sequence back into a video. */
    reassemble: `ffmpeg -framerate ${fps} -i ${baseName}_%0${pad}d.${jpeg ? 'jpg' : 'png'} -c:v libx264 -pix_fmt yuv420p out.mp4`,
  };
  // Stored uncompressed so the manifest is readable without inflating the zip.
  files['manifest.json'] = [strToU8(JSON.stringify(manifest, null, 2)), { level: 0 }];
  const zipped = zipSync(files, { level: jpeg ? 0 : 6 });
  return new Blob([zipped.slice().buffer as ArrayBuffer], { type: 'application/zip' });
}

// ---------------------------------------------------------------------------
// PDF writer — one image per page, no external dependency
// ---------------------------------------------------------------------------

export interface PdfPage { jpeg: Uint8Array; width: number; height: number }

/**
 * A minimal PDF 1.4 with DCTDecode (JPEG) image XObjects. Vector text is not
 * embedded: this is a graphics/storyboard hand-off, and rasterising keeps the
 * output identical to the preview instead of re-flowing fonts.
 */
export function buildPdf(pages: PdfPage[], meta: { title: string; producer: string }): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const obj = (n: number, body: string) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const count = pages.length;
  const catalogId = 1, pagesId = 2;
  const firstPageId = 3;
  const kids = pages.map((_, i) => `${firstPageId + i * 3} 0 R`).join(' ');
  obj(catalogId, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  obj(pagesId, `<< /Type /Pages /Count ${count} /Kids [${kids}] >>`);

  pages.forEach((page, i) => {
    const pageId = firstPageId + i * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    // Points: fit the image on a page of its own aspect at 72 dpi equivalent.
    const pw = Math.round(page.width * 0.75);
    const ph = Math.round(page.height * 0.75);
    obj(pageId, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    const stream = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`;
    obj(contentId, `<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
    offsets[imageId] = length;
    push(`${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`);
    push(page.jpeg);
    push('\nendstream\nendobj\n');
  });

  const infoId = firstPageId + count * 3;
  obj(infoId, `<< /Title (${meta.title.replace(/[()\\]/g, '')}) /Producer (${meta.producer.replace(/[()\\]/g, '')}) /Creator (Lemonit) >>`);
  const xrefAt = length;
  const total = infoId + 1;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) xref += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${total} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export async function exportPdf(req: ExtrasRequest, dims: { width: number; height: number }): Promise<Blob> {
  const { blobs } = await renderStills(req, dims, 'image/jpeg');
  const pages: PdfPage[] = blobs.map((b) => ({ jpeg: new Uint8Array(0), width: dims.width, height: dims.height }));
  for (let i = 0; i < blobs.length; i++) {
    pages[i].jpeg = new Uint8Array(await blobs[i].arrayBuffer());
    req.onProgress('Building PDF', 0.9 + (i / blobs.length) * 0.09);
  }
  const pdf = buildPdf(pages, { title: req.project.name, producer: `Lemonit ${req.appVersion}` });
  return new Blob([pdf.slice().buffer as ArrayBuffer], { type: 'application/pdf' });
}

// ---------------------------------------------------------------------------
// Audio-only
// ---------------------------------------------------------------------------

export async function exportAudioOnly(req: ExtrasRequest): Promise<{ blob: Blob; engine: string }> {
  const { project, assets, settings, rangeStart, duration, onProgress, signal } = req;
  onProgress('Rendering audio', 0.05);
  const audio = await renderTimelineAudio(project, assets, rangeStart, duration, (p) => onProgress('Rendering audio', 0.05 + p * 0.6));
  clearAudioCache();
  // A silent timeline (or one whose sources the browser cannot decode) still
  // exports a valid file of the right length instead of failing.
  const wavBytes = audio?.wav ?? silentWav(duration);
  const engineNote = audio ? '' : ' (silent: no decodable audio)';
  if (settings.format === 'wav') {
    onProgress('Done', 1);
    return { blob: new Blob([wavBytes.slice().buffer as ArrayBuffer], { type: 'audio/wav' }), engine: `Web Audio (lossless)${engineNote}` };
  }
  const ff = await getFFmpeg((p) => onProgress('Encoding audio', 0.7 + p * 0.28));
  const abort = () => terminateFFmpeg();
  signal?.addEventListener('abort', abort);
  const written = ['mix.wav'];
  try {
    await ffWrite(ff, 'mix.wav', wavBytes);
    const outName = settings.format === 'flac' ? 'out.flac' : settings.format === 'ogg' ? 'out.ogg' : 'out.m4a';
    const args = ['-i', 'mix.wav'];
    if (settings.format === 'flac') args.push('-c:a', 'flac', '-compression_level', settings.quality === 'high' ? '8' : '5');
    else if (settings.format === 'ogg') {
      // libvorbis, not libopus: this single-thread core's libopus wrapper faults
      // on the stereo 48 kHz mix (the same reason the WebM path uses Vorbis).
      args.push('-c:a', 'libvorbis', '-b:a', settings.quality === 'high' ? '256k' : settings.quality === 'medium' ? '160k' : '112k');
    } else args.push('-c:a', 'aac', '-b:a', settings.quality === 'high' ? '256k' : settings.quality === 'medium' ? '192k' : '128k');
    args.push('-t', String(duration), outName);
    checkAbort(signal);
    const code = await execFFmpeg(ff, args);
    if (code !== 0) throw new Error(`FFmpeg audio encode failed (code ${code})`);
    const mime = settings.format === 'flac' ? 'audio/flac' : settings.format === 'ogg' ? 'audio/ogg' : 'audio/mp4';
    const blob = await ffReadBlob(ff, outName, mime);
    written.push(outName);
    onProgress('Done', 1);
    return { blob, engine: `FFmpeg.wasm${engineNote}` };
  } catch (e) {
    throw new Error(errorMessage(e));
  } finally {
    signal?.removeEventListener('abort', abort);
    await ffCleanup(ff, written);
  }
}

/**
 * Opus in WebM, audio only, through WebCodecs. The bundled FFmpeg core's
 * libopus wrapper faults on our stereo 48 kHz mix, so the browser's own encoder
 * is the reliable path — and it is what the WebM video export already uses.
 */
export async function exportOpus(req: ExtrasRequest): Promise<{ blob: Blob; engine: string }> {
  const { project, assets, rangeStart, duration, onProgress, signal } = req;
  if (typeof AudioEncoder === 'undefined') throw new Error('This browser has no AudioEncoder, so Opus export is unavailable. Choose Ogg Vorbis or WAV.');
  onProgress('Rendering audio', 0.05);
  const audio = await renderTimelineAudio(project, assets, rangeStart, duration, (p) => onProgress('Rendering audio', 0.05 + p * 0.5));
  clearAudioCache();
  const sampleRate = 48000;
  const buffer = audio?.buffer ?? null;
  const totalFrames = Math.max(1, Math.round(duration * sampleRate));
  const webm = await import('webm-muxer');
  const target = new webm.ArrayBufferTarget();
  interface MuxerLike { addAudioChunk(c: EncodedAudioChunk, m?: EncodedAudioChunkMetadata): void; finalize(): void }
  const MuxerCtor = webm.Muxer as unknown as new (o: Record<string, unknown>) => MuxerLike;
  const muxer = new MuxerCtor({
    target, audio: { codec: 'A_OPUS', numberOfChannels: 2, sampleRate },
    firstTimestampBehavior: 'offset',
  });
  let err: Error | null = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => { err = e; },
  });
  const bitrate = req.settings.quality === 'high' ? 192000 : req.settings.quality === 'medium' ? 128000 : 96000;
  encoder.configure({ codec: 'opus', sampleRate, numberOfChannels: 2, bitrate });
  try {
    const chunkFrames = 960; // 20 ms at 48 kHz, Opus's native frame size
    const l = buffer?.getChannelData(0);
    const r = buffer && buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l;
    for (let off = 0; off < totalFrames; off += chunkFrames) {
      checkAbort(signal);
      if (err) throw err;
      const count = Math.min(chunkFrames, totalFrames - off);
      const data = new Float32Array(count * 2);
      if (l && r) {
        data.set(l.subarray(off, Math.min(off + count, l.length)), 0);
        data.set(r.subarray(off, Math.min(off + count, r.length)), count);
      }
      const ad = new AudioData({
        format: 'f32-planar', sampleRate, numberOfFrames: count, numberOfChannels: 2,
        timestamp: Math.round((off / sampleRate) * 1e6), data,
      });
      encoder.encode(ad);
      ad.close();
      if (off % (chunkFrames * 50) === 0) {
        onProgress('Encoding Opus', 0.55 + (off / totalFrames) * 0.4);
        await new Promise((r2) => setTimeout(r2, 0));
      }
    }
    await encoder.flush();
    if (err) throw err;
    muxer.finalize();
    onProgress('Done', 1);
    return {
      blob: new Blob([(target as { buffer: ArrayBuffer }).buffer], { type: 'audio/webm' }),
      engine: audio ? 'WebCodecs Opus' : 'WebCodecs Opus (silent: no decodable audio)',
    };
  } finally {
    try { encoder.close(); } catch { /* noop */ }
  }
}

/** Provenance sidecar for containers whose boxes we do not rewrite. */
export function sidecarFor(project: Project, assets: Record<string, Asset>, version: string, baseName: string): { name: string; data: Uint8Array } {
  const p: Provenance = buildProvenance(project, assets, version);
  return provenanceSidecar(p, baseName);
}
