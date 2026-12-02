/** High-level editing actions shared across the UI. */
import type { Asset, Clip } from '../types';
import { useStore } from '../state/store';
import { makeClip } from './defaults';
import { repeatClipsInTrack } from './repeat';
import { projectDuration, uid, clamp, errorMessage, formatTime } from './utils';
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
    useStore.getState().toast(`Freeze frame failed: ${errorMessage(e)}`, 'error');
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

/**
 * Trim the selected clips' IN point to the playhead, keeping the source frame
 * under the playhead fixed (the classic "trim start to playhead").
 */
export function trimStartToPlayhead(): void {
  const s = useStore.getState();
  const t = s.time;
  let n = 0;
  for (const id of s.selection) {
    const found = s.project.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
    if (!found) continue;
    const cut = t - found.start;
    if (cut <= 0.02 || cut >= found.duration - 0.05) continue;
    s.updateClip(id, {
      start: t,
      duration: found.duration - cut,
      in: found.in + cut * found.speed,
    });
    n++;
  }
  s.toast(
    n ? `Trimmed start of ${n} clip${n > 1 ? 's' : ''} — gap left behind. Press Q instead to ripple.`
      : 'Put the playhead inside a selected clip',
    n ? 'success' : 'info',
  );
}

/** Trim the selected clips' OUT point to the playhead. */
export function trimEndToPlayhead(): void {
  const s = useStore.getState();
  const t = s.time;
  let n = 0;
  for (const id of s.selection) {
    const found = s.project.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
    if (!found) continue;
    const keep = t - found.start;
    if (keep <= 0.05 || keep >= found.duration - 0.02) continue;
    s.updateClip(id, { duration: keep });
    n++;
  }
  s.toast(
    n ? `Trimmed end of ${n} clip${n > 1 ? 's' : ''} — gap left behind. Press W instead to ripple.`
      : 'Put the playhead inside a selected clip',
    n ? 'success' : 'info',
  );
}

/**
 * Slip: shift which part of the source is shown without moving the clip on the
 * timeline or changing its length. Traditional NLE slip edit.
 */
export function slipSelected(deltaSeconds: number): void {
  const s = useStore.getState();
  for (const id of s.selection) {
    const found = s.project.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
    if (!found || !found.assetId) continue;
    const asset = s.assets[found.assetId];
    if (!asset || asset.kind === 'image') continue;
    const maxIn = Math.max(0, asset.duration - found.duration * found.speed);
    s.updateClip(id, { in: clamp(found.in + deltaSeconds * found.speed, 0, maxIn) }, false);
  }
}

/** Razor every unlocked track at the playhead (not just the selected clip). */
export function razorAllTracks(): void {
  const s = useStore.getState();
  const t = s.time;
  const ids: string[] = [];
  for (const track of s.project.tracks) {
    if (track.locked) continue;
    const hit = track.clips.find((c) => t > c.start + 0.02 && t < c.start + c.duration - 0.02);
    if (hit) ids.push(hit.id);
  }
  if (!ids.length) { s.toast('No clip under the playhead to cut', 'info'); return; }
  s.select(ids);
  splitAtPlayhead();
}

/**
 * Ripple trim: trim to the playhead AND close the gap, so everything after the
 * cut slides left. Plain trim (I/O) leaves a hole; this is the traditional
 * Q / W pair.
 */
export function rippleTrimToPlayhead(side: 'start' | 'end'): void {
  const s = useStore.getState();
  const t = s.time;
  let n = 0;
  for (const id of s.selection) {
    const track = s.project.tracks.find((tr) => tr.clips.some((c) => c.id === id));
    const found = track?.clips.find((c) => c.id === id);
    if (!track || !found || track.locked) continue;
    if (side === 'start') {
      const cut = t - found.start;
      if (cut <= 0.02 || cut >= found.duration - 0.05) continue;
      s.updateClip(id, { start: t, duration: found.duration - cut, in: found.in + cut * found.speed }, false);
      // pull the clip and everything after it back to the old start
      s.rippleDeleteRange(track.id, found.start, t);
    } else {
      const keep = t - found.start;
      if (keep <= 0.05 || keep >= found.duration - 0.02) continue;
      const oldEnd = found.start + found.duration;
      s.updateClip(id, { duration: keep }, false);
      s.rippleDeleteRange(track.id, t, oldEnd);
    }
    n++;
  }
  s.toast(
    n ? `Ripple trimmed ${n} clip${n > 1 ? 's' : ''}` : 'Put the playhead inside a selected clip',
    n ? 'success' : 'info',
  );
}

/**
 * Slide: move a clip along its track while its neighbours absorb the change,
 * keeping the clip's own length and source frames intact. The clip slides into
 * the previous clip's tail and out of the next clip's head.
 */
export function slideSelected(deltaSeconds: number): void {
  const s = useStore.getState();
  for (const id of s.selection) {
    const track = s.project.tracks.find((tr) => tr.clips.some((c) => c.id === id));
    const clip = track?.clips.find((c) => c.id === id);
    if (!track || !clip || track.locked) continue;
    const sorted = [...track.clips].sort((a, b) => a.start - b.start);
    const i = sorted.findIndex((c) => c.id === id);
    const prev = sorted[i - 1];
    const next = sorted[i + 1];
    if (!prev || !next) continue;
    // neighbours must be touching, otherwise this is just a move
    if (Math.abs(prev.start + prev.duration - clip.start) > 0.05) continue;
    if (Math.abs(clip.start + clip.duration - next.start) > 0.05) continue;
    const maxLeft = -(clip.duration - 0.1);
    const maxRight = next.duration - 0.1;
    const d = clamp(deltaSeconds, Math.max(maxLeft, -(prev.duration - 0.1)), maxRight);
    if (Math.abs(d) < 1e-4) continue;
    s.updateClip(prev.id, { duration: prev.duration + d }, false);
    s.updateClip(next.id, { start: next.start + d, duration: next.duration - d, in: Math.max(0, next.in + d * next.speed) }, false);
    s.moveClip(id, clip.start + d, track.id, false, 'free');
  }
}

// ---------------------------------------------------------------------------
// Clipboard. Session-scoped: copying survives tab switches but not a reload,
// which matches how an NLE clipboard behaves.
// ---------------------------------------------------------------------------
let clipboard: { clip: Clip; trackKind: string }[] = [];

export function clipboardSize(): number {
  return clipboard.length;
}

export function copySelected(cut = false): void {
  const s = useStore.getState();
  if (!s.selection.length) { s.toast('Select a clip first', 'info'); return; }
  const picked: { clip: Clip; trackKind: string }[] = [];
  for (const tr of s.project.tracks) {
    for (const c of tr.clips) {
      if (s.selection.includes(c.id)) picked.push({ clip: structuredClone(c), trackKind: tr.kind });
    }
  }
  picked.sort((a, b) => a.clip.start - b.clip.start);
  clipboard = picked;
  if (cut) s.removeClips(s.selection, false);
  s.toast(`${cut ? 'Cut' : 'Copied'} ${picked.length} clip${picked.length > 1 ? 's' : ''}`, 'success');
}

/**
 * Paste at the playhead. Insert (default) pushes later clips right so nothing
 * is lost; overwrite drops the clips on top and cuts away what they cover.
 */
export function pasteAtPlayhead(overwrite = false): void {
  const s = useStore.getState();
  if (!clipboard.length) { s.toast('Clipboard is empty — copy a clip first', 'info'); return; }
  const base = clipboard[0].clip.start;
  const span = clipboard.reduce((m, e) => Math.max(m, e.clip.start + e.clip.duration), 0) - base;
  const at = s.time;
  const newIds: string[] = [];

  for (const entry of clipboard) {
    const state = useStore.getState();
    let track = state.project.tracks.find((t) => t.kind === entry.trackKind && !t.locked);
    if (!track) {
      const tid = state.addTrack(entry.trackKind as never);
      track = useStore.getState().project.tracks.find((t) => t.id === tid)!;
    }
    const start = at + (entry.clip.start - base);
    if (!overwrite) {
      // insert: shift everything from the playhead right by the pasted span
      useStore.getState().commit((p) => {
        const tr = p.tracks.find((x) => x.id === track!.id);
        if (!tr) return;
        for (const c of tr.clips) if (c.start >= at - 1e-3) c.start += span;
      });
    }
    const id = useStore.getState().addClip(track.id, {
      ...structuredClone(entry.clip),
      id: uid('clip'),
      trackId: track.id,
      start,
    });
    if (overwrite) useStore.getState().moveClip(id, start, track.id, false, 'overwrite');
    newIds.push(id);
  }
  useStore.getState().select(newIds);
  useStore.getState().toast(`Pasted ${newIds.length} clip${newIds.length > 1 ? 's' : ''} at ${formatTime(at)}`, 'success');
}

/** Jump to the previous / next marker. */
export function gotoMarker(dir: -1 | 1): void {
  const s = useStore.getState();
  const ms = [...s.project.markers].sort((a, b) => a - b);
  if (!ms.length) { s.toast('No markers yet — press Shift+M to add one', 'info'); return; }
  const next = dir > 0 ? ms.find((m) => m > s.time + 0.01) : [...ms].reverse().find((m) => m < s.time - 0.01);
  if (next === undefined) { s.toast(dir > 0 ? 'No marker after the playhead' : 'No marker before the playhead', 'info'); return; }
  s.setTime(next);
}

export function addMarkerAtPlayhead(): void {
  const s = useStore.getState();
  const t = Math.round(s.time * 1000) / 1000;
  if (s.project.markers.some((m) => Math.abs(m - t) < 0.01)) { s.removeMarker(t); s.toast('Marker removed', 'info'); return; }
  s.addMarker(t);
  s.toast(`Marker at ${formatTime(t)}`, 'success');
}

/** Solo the track that owns the first selected clip. */
export function soloSelectedTrack(): void {
  const s = useStore.getState();
  const sel = s.selection[0];
  const tr = s.project.tracks.find((t) => t.clips.some((c) => c.id === sel));
  if (!tr) { s.toast('Select a clip to solo its track', 'info'); return; }
  s.toggleTrack(tr.id, 'solo');
  s.toast(`${tr.name} ${useStore.getState().project.tracks.find((t) => t.id === tr.id)?.solo ? 'soloed' : 'unsoloed'}`, 'info');
}

export function selectAll(): void {
  const s = useStore.getState();
  s.select(s.project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
}

export function totalDuration(): number {
  return projectDuration(useStore.getState().project.tracks);
}

/**
 * Repeat (loop) the selected clips N more times back-to-back. Later clips on
 * the same track ripple right to make room, and the whole repeat is a single
 * undo step. The new copies become the selection.
 */
export function repeatSelected(times: number): void {
  const s = useStore.getState();
  const ids = s.selection;
  if (!ids.length) { s.toast('Select a clip to repeat', 'info'); return; }
  const newIds: string[] = [];
  s.commit((p) => {
    for (const track of p.tracks) {
      if (!track.clips.some((c) => ids.includes(c.id))) continue;
      const { clips, newIds: added } = repeatClipsInTrack(track, ids, times);
      track.clips = clips;
      newIds.push(...added);
    }
  });
  useStore.getState().select(newIds);
  const n = Math.max(1, Math.round(times));
  s.toast(`Repeated ${ids.length === 1 ? 'clip' : `${ids.length} clips`} ×${n}`, 'success');
}
