/**
 * Export audio mixdown. Renders the full timeline audio with an
 * OfflineAudioContext (volume, keyframes, fades, EQ, speed, reverse) so the
 * exported audio matches the preview exactly. The resulting WAV is fed to
 * FFmpeg or the WebCodecs AudioEncoder. If the browser cannot decode a
 * source file, the exporter falls back to an FFmpeg-side audio graph.
 */
import { isAudible, duckRegions, duckGainAt, type Region } from '../lib/mix';
import { buildEnhanceChain } from '../lib/audioEnhance';
import type { Asset, Clip, Project, Track } from '../types';
import { getMediaBlob } from './media';
import { clamp, evalKeyframes, projectDuration } from '../lib/utils';

const SAMPLE_RATE = 48000;
const decodeCache = new Map<string, AudioBuffer>();
const reversedCache = new Map<string, AudioBuffer>();

export function clearAudioCache() {
  decodeCache.clear();
  reversedCache.clear();
}

async function decodeAsset(assetId: string, ctx: BaseAudioContext): Promise<AudioBuffer> {
  const cached = decodeCache.get(assetId);
  if (cached) return cached;
  const blob = await getMediaBlob(assetId);
  const buf = await blob.arrayBuffer();
  const decoded = await ctx.decodeAudioData(buf.slice(0));
  decodeCache.set(assetId, decoded);
  return decoded;
}

function reversedCopy(src: AudioBuffer, ctx: BaseAudioContext): AudioBuffer {
  const cached = reversedCache.get(srcId(src));
  if (cached) return cached;
  const out = ctx.createBuffer(src.numberOfChannels, src.length, src.sampleRate);
  for (let ch = 0; ch < src.numberOfChannels; ch++) {
    const a = src.getChannelData(ch);
    const b = out.getChannelData(ch);
    for (let i = 0; i < a.length; i++) b[i] = a[a.length - 1 - i];
  }
  reversedCache.set(srcId(src), out);
  return out;
}
const bufferIds = new WeakMap<AudioBuffer, string>();
let bufferIdCounter = 0;
function srcId(b: AudioBuffer): string {
  let id = bufferIds.get(b);
  if (!id) { id = `buf_${++bufferIdCounter}`; bufferIds.set(b, id); }
  return id;
}

export interface AudioRenderResult {
  buffer: AudioBuffer;
  wav: Uint8Array;
  usedFallback: false;
}

/** Returns null when a source cannot be decoded (caller uses FFmpeg fallback). */
export async function renderTimelineAudio(
  project: Project,
  assets: Record<string, Asset>,
  rangeStart: number,
  duration: number,
  onProgress?: (p: number) => void
): Promise<AudioRenderResult | null> {
  const clips: { clip: Clip; asset: Asset; track: Track }[] = [];
  for (const track of project.tracks) {
    if (!isAudible(track, project.tracks)) continue;
    for (const clip of track.clips) {
      const asset = clip.assetId ? assets[clip.assetId] : null;
      if (!asset || !asset.hasAudio || asset.kind === 'image') continue;
      if (clip.start + clip.duration <= rangeStart || clip.start >= rangeStart + duration) continue;
      clips.push({ clip, asset, track });
    }
  }
  if (!clips.length) return null;

  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(duration * SAMPLE_RATE)), SAMPLE_RATE);
  try {
    let done = 0;
    // Ducking is computed once per ducked track from the other tracks' spans.
    const duckDb = project.settings.duckDb ?? -12;
    const duckCache = new Map<string, Region[]>();
    for (const { clip, asset, track } of clips) {
      const decoded = await decodeAsset(asset.id, ctx);
      let buffer = decoded;
      if (clip.reversed) buffer = reversedCopy(decoded, ctx);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = clamp(clip.speed, 0.0625, 16);

      const gain = ctx.createGain();
      const low = ctx.createBiquadFilter();
      low.type = 'lowshelf'; low.frequency.value = 250; low.gain.value = clip.eq.low;
      const mid = ctx.createBiquadFilter();
      mid.type = 'peaking'; mid.frequency.value = 1200; mid.Q.value = 0.9; mid.gain.value = clip.eq.mid;
      const high = ctx.createBiquadFilter();
      high.type = 'highshelf'; high.frequency.value = 5000; high.gain.value = clip.eq.high;
      src.connect(low); low.connect(mid); mid.connect(high);
      // Cleanup runs on the same builder the preview uses, so the mixdown and
      // what the user monitored are the same signal.
      const enhance = buildEnhanceChain(ctx, clip.enhance);
      if (enhance) { high.connect(enhance.input); enhance.output.connect(gain); }
      else high.connect(gain);
      gain.connect(ctx.destination);

      const start = Math.max(0, clip.start - rangeStart);
      const offsetInClip = Math.max(0, rangeStart - clip.start);
      const playDur = Math.min(clip.duration - offsetInClip, duration - start);
      if (playDur <= 0) continue;

      // volume automation sampled at 20 Hz (keyframes + fades + ducking)
      let regions: Region[] = [];
      if (track.duck) {
        if (!duckCache.has(track.id)) duckCache.set(track.id, duckRegions(project.tracks, track.id));
        regions = duckCache.get(track.id)!;
      }
      const volAt = (lt: number) =>
        volumeAt(clip, lt) * (track.duck ? duckGainAt(regions, clip.start + lt, duckDb) : 1);
      const step = 0.05;
      gain.gain.setValueAtTime(volAt(offsetInClip), start);
      for (let lt = offsetInClip; lt <= offsetInClip + playDur; lt += step) {
        gain.gain.linearRampToValueAtTime(volAt(lt), start + (lt - offsetInClip));
      }
      gain.gain.linearRampToValueAtTime(volAt(offsetInClip + playDur), start + playDur);

      const sourceOffset = clip.reversed
        ? Math.max(0, buffer.duration - clip.in) + offsetInClip * clip.speed
        : clip.in + offsetInClip * clip.speed;
      src.start(start, clamp(sourceOffset, 0, Math.max(0, buffer.duration - 0.001)), playDur * clip.speed);
      done++;
      onProgress?.(done / clips.length * 0.5);
    }
    const buffer = await ctx.startRendering();
    onProgress?.(0.9);
    const wav = encodeWav(buffer);
    onProgress?.(1);
    return { buffer, wav, usedFallback: false };
  } catch (e) {
    console.warn('Web Audio mixdown failed, will use FFmpeg audio graph:', e);
    return null;
  }
}

function volumeAt(clip: Clip, local: number): number {
  let v = evalKeyframes(clip.keyframes.volume, local, clip.volume);
  if (clip.fadeIn > 0 && local < clip.fadeIn) v *= local / clip.fadeIn;
  if (clip.fadeOut > 0 && local > clip.duration - clip.fadeOut) {
    v *= Math.max(0, (clip.duration - local) / clip.fadeOut);
  }
  return clamp(v, 0, 2);
}

/** 16-bit PCM WAV encoder. */
export function encodeWav(buffer: AudioBuffer): Uint8Array {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const len = buffer.length;
  const bytes = 44 + len * numCh * 2;
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i); };
  writeStr(0, 'RIFF');
  view.setUint32(4, bytes - 8, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, len * numCh * 2, true);
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numCh; ch++) channels.push(buffer.getChannelData(ch));
  let off = 44;
  for (let i = 0; i < len; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const v = clamp(channels[ch][i], -1, 1);
      view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      off += 2;
    }
  }
  return out;
}

/** Total timeline duration helper re-exported for exporters. */
export { projectDuration };
