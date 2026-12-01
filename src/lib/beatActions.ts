/**
 * Beat-detection action: decode a clip's audio, find the tempo, and drop
 * timeline markers on the grid so cuts can snap to the music.
 */
import { useStore } from '../state/store';
import { detectBeats, toMono, beatGrid, type BeatResult } from './beats';
import { getMediaBlob } from '../engine/media';
import { errorMessage } from './utils';

/** Decode an asset to mono samples for analysis. */
async function monoFor(assetId: string): Promise<{ samples: Float32Array; rate: number } | null> {
  const blob = await getMediaBlob(assetId);
  const buf = await blob.arrayBuffer();
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC();
  try {
    const audio = await ctx.decodeAudioData(buf.slice(0));
    const chans: Float32Array[] = [];
    for (let c = 0; c < Math.min(2, audio.numberOfChannels); c++) chans.push(audio.getChannelData(c));
    return { samples: toMono(chans), rate: audio.sampleRate };
  } finally {
    await ctx.close();
  }
}

export interface BeatScan { result: BeatResult; clipStart: number; speed: number }

/** Analyse a clip and return its beats in TIMELINE seconds. */
export async function scanClipBeats(clipId: string): Promise<BeatScan | null> {
  const s = useStore.getState();
  const clip = s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  if (!clip?.assetId) { s.toast('Select a clip with audio first', 'info'); return null; }
  const asset = s.assets[clip.assetId];
  if (!asset?.hasAudio) { s.toast(`"${clip.name}" has no audio to analyse`, 'info'); return null; }
  // A long song decoded to float mono is ~10 MB per minute; cap the analysis so
  // a feature-length source cannot exhaust the tab.
  if (asset.duration > 900) { s.toast('Beat detection is limited to 15 minutes of audio', 'info'); return null; }
  s.setBusy({ label: 'Detecting beats', progress: 0.25 });
  try {
    const decoded = await monoFor(asset.id);
    if (!decoded) { s.toast('This browser could not decode that audio', 'error'); return null; }
    s.setBusy({ label: 'Detecting beats', progress: 0.7 });
    const result = detectBeats(decoded.samples, decoded.rate);
    // Source seconds -> timeline seconds, honouring trim, speed and reversal.
    const speed = clip.speed || 1;
    const toTimeline = (srcT: number) => {
      const rel = clip.reversed ? (clip.in - srcT) : (srcT - clip.in);
      return clip.start + rel / speed;
    };
    const beats = result.beats
      .map(toTimeline)
      .filter((t) => t >= clip.start - 0.001 && t <= clip.start + clip.duration + 0.001)
      .sort((a, b) => a - b);
    return { result: { ...result, beats }, clipStart: clip.start, speed };
  } catch (e) {
    s.toast(errorMessage(e), 'error');
    return null;
  } finally {
    s.setBusy(null);
  }
}

/** Scan a clip and add its beats as timeline markers. */
export async function markBeats(clipId: string, every = 1): Promise<number> {
  const s = useStore.getState();
  const scan = await scanClipBeats(clipId);
  if (!scan) return 0;
  const { result } = scan;
  if (!result.beats.length || !result.bpm) {
    s.toast('No clear beat found in that audio', 'info');
    return 0;
  }
  const clip = s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId)!;
  const grid = beatGrid(result, clip.start + clip.duration, every).filter((t) => t >= clip.start);
  const points = grid.length ? grid : result.beats;
  for (const t of points) useStore.getState().addMarker(Math.round(t * 1000) / 1000);
  s.toast(`${points.length} beat markers at ${result.bpm.toFixed(1)} BPM (${Math.round(result.confidence * 100)}% confidence)`, 'success');
  return points.length;
}
