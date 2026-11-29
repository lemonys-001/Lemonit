/** High-level editing actions shared across the UI. */
import type { Asset, Clip } from '../types';
import { useStore } from '../state/store';
import { makeClip } from './defaults';
import { projectDuration, uid, clamp } from './utils';
import { grabVideoFrame, getMediaURL } from '../engine/media';
import { putMedia } from '../db';

/** Append an asset to the appropriate track at the end (or at a given time). */
export function addAssetToTimeline(asset: Asset, at?: number): string | null {
  const s = useStore.getState();
  if (asset.kind === 'lut') { s.toast('Apply LUTs from the Effects tab on a selected clip', 'info'); return null; }
  const kind = asset.kind === 'audio' ? 'audio' : asset.kind === 'image' ? 'overlay' : 'video';
  let track = s.project.tracks.find((t) => t.kind === kind && !t.locked);
  if (!track) {
    const id = s.addTrack(kind);
    track = useStore.getState().project.tracks.find((t) => t.id === id)!;
  }
  const end = track.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
  const start = at ?? (kind === 'video' || kind === 'audio' ? end : s.time);
  const duration = asset.kind === 'image' ? 4 : Math.max(0.2, asset.duration);
  const clip = makeClip(track.id, {
    assetId: asset.id,
    name: asset.name,
    start,
    duration,
    in: 0,
    scale: kind === 'overlay' && asset.kind !== 'image' ? 0.4 : 1,
    colorTag: kind === 'audio' ? '#4dd0a6' : undefined,
  });
  const id = s.addClip(track.id, clip);
  s.select([id]);
  return id;
}

/** Split selected clips (or all under playhead) at the playhead. */
export function splitAtPlayhead() {
  const s = useStore.getState();
  const sel = s.selection;
  const under = s.project.tracks.flatMap((t) => t.clips).filter((c) => c.start < s.time && c.start + c.duration > s.time);
  const ids = sel.length ? sel.filter((id) => under.some((c) => c.id === id)) : under.map((c) => c.id);
  if (!ids.length) { s.toast('Place the playhead over a clip to split', 'info'); return; }
  s.splitAt(s.time, ids);
}

/** Insert a freeze frame at the playhead by extracting a still image asset. */
export async function freezeFrameAtPlayhead(): Promise<void> {
  const s = useStore.getState();
  const t = s.time;
  const clip = s.project.tracks.flatMap((tr) => tr.clips).find((c) => c.assetId && c.start <= t && t < c.start + c.duration);
  if (!clip || !clip.assetId) { s.toast('Place the playhead over a video clip', 'info'); return; }
  const asset = s.assets[clip.assetId];
  if (!asset || asset.kind !== 'video') { s.toast('Freeze frame works on video clips', 'info'); return; }
  const local = t - clip.start;
  const sourceTime = clip.reversed ? clip.in - local * clip.speed : clip.in + local * clip.speed;
  try {
    s.toast('Extracting frame…', 'info');
    const url = await getMediaURL(asset.id);
    const { canvas } = await grabVideoFrame(url, sourceTime);
    const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'));
    const id = uid('asset');
    await putMedia(id, blob);
    const still: Asset = {
      id, name: `${asset.name} — frame`, kind: 'image', mime: 'image/png', size: blob.size,
      duration: 0, width: canvas.width, height: canvas.height, fps: 0, hasAudio: false,
      thumb: null, proxyOf: null, createdAt: Date.now(),
    };
    useStore.getState().addAsset(still);
    // split the clip and insert the still
    useStore.getState().splitAt(t, [clip.id]);
    const track = useStore.getState().project.tracks.find((tr) => tr.id === clip.trackId)!;
    const stillClip = makeClip(track.id, { assetId: id, name: 'Freeze', start: t, duration: 2, in: 0 });
    // push later clips right
    useStore.getState().commit((p) => {
      const tr = p.tracks.find((x) => x.id === track.id)!;
      for (const c of tr.clips) if (c.start >= t - 0.001) c.start += 2;
      tr.clips.push(stillClip);
      tr.clips.sort((a, b) => a.start - b.start);
    });
    useStore.getState().select([stillClip.id]);
    useStore.getState().toast('Freeze frame inserted', 'success');
  } catch (e) {
    useStore.getState().toast(`Freeze frame failed: ${(e as Error).message}`, 'error');
  }
}

/** Detach a video clip's audio onto a new audio track. */
export function detachAudio(clipId: string): void {
  const s = useStore.getState();
  const clip = s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  if (!clip || !clip.assetId) return;
  const asset = s.assets[clip.assetId];
  if (!asset?.hasAudio) { s.toast('This clip has no audio', 'info'); return; }
  let audioTrack = s.project.tracks.find((t) => t.kind === 'audio');
  if (!audioTrack) { const id = s.addTrack('audio'); audioTrack = useStore.getState().project.tracks.find((t) => t.id === id)!; }
  const audioClip = makeClip(audioTrack.id, {
    assetId: clip.assetId, name: `${clip.name} (audio)`, start: clip.start, duration: clip.duration,
    in: clip.in, speed: clip.speed, reversed: clip.reversed, volume: clip.volume,
    fadeIn: clip.fadeIn, fadeOut: clip.fadeOut, eq: { ...clip.eq }, colorTag: '#4dd0a6',
  });
  s.commit((p) => {
    const src = p.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
    if (src) src.volume = 0;
    const tr = p.tracks.find((t) => t.id === audioTrack!.id)!;
    tr.clips.push(audioClip);
    tr.clips.sort((a, b) => a.start - b.start);
  });
  s.toast('Audio detached to a separate track', 'success');
}

/** Toggle reverse on selected clips, keeping timeline duration. */
export function reverseSelected(): void {
  const s = useStore.getState();
  for (const id of s.selection) {
    const clip = s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
    if (!clip || !clip.assetId) continue;
    const asset = s.assets[clip.assetId];
    if (!asset || asset.kind === 'image') continue;
    // in points to source time at clip start; when reversing, recompute so the
    // same source range plays backwards.
    const range = clip.duration * clip.speed;
    const newIn = clip.reversed ? Math.max(0, clip.in - range) : Math.min(asset.duration, clip.in + range);
    s.updateClip(id, { reversed: !clip.reversed, in: clamp(newIn, 0, asset.duration) });
  }
}

/** Set speed on selected clips, adjusting duration to preserve source range. */
export function setSelectedSpeed(speed: number, history = true): void {
  const s = useStore.getState();
  for (const id of s.selection) {
    const clip = s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
    if (!clip || !clip.assetId) continue;
    const asset = s.assets[clip.assetId];
    if (!asset || asset.kind === 'image') continue;
    const sourceRange = clip.duration * clip.speed;
    s.updateClip(id, { speed, duration: clamp(sourceRange / speed, 0.1, 3600) }, history);
  }
}

export function selectAll(): void {
  const s = useStore.getState();
  s.select(s.project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
}

export function totalDuration(): number {
  return projectDuration(useStore.getState().project.tracks);
}
