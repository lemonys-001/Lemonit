/**
 * Apply split-screen / PiP layouts and beat-synced cuts through the existing
 * store primitives, so the result is ordinary clips and ordinary keyframes.
 */
import { useStore } from '../state/store';
import { layoutById, fitCell, layoutTargets } from './layouts';
import { cutPoints, snapSpan, assignBeats, speedForBeats } from './beatSync';
import { scanClipBeats } from './beatActions';
import { detectSilence } from '../ai/vision';
import { keepRegions, keptDuration } from './beatSync';
import { errorMessage } from './utils';

/** Lay the selected clips out in a split screen or PiP arrangement. */
export function applyLayout(layoutId: string): number {
  const s = useStore.getState();
  const def = layoutById(layoutId);
  if (!def) { s.toast('Unknown layout', 'error'); return 0; }
  const selected = s.project.tracks.flatMap((t) => t.clips).filter((c) => s.selection.includes(c.id));
  const targets = layoutTargets(selected);
  if (targets.length < def.count) {
    s.toast(`Select ${def.count} clips for "${def.name}"`, 'info');
    return 0;
  }
  const { width, height } = s.project.settings;
  const used = targets.slice(0, def.count);
  for (let i = 0; i < used.length; i++) {
    const clip = used[i];
    const asset = clip.assetId ? s.assets[clip.assetId] : null;
    const srcW = asset?.width || width;
    const srcH = asset?.height || height;
    const patch = fitCell(def.cells[i], srcW, srcH, width, height);
    s.updateClip(clip.id, patch);
  }
  // A PiP overlay has to sit above the base clip; make sure the second clip is
  // on an overlay track so it is not hidden behind the first.
  if (def.id.startsWith('pip') && used.length === 2) {
    const base = s.project.tracks.find((t) => t.clips.some((c) => c.id === used[0].id));
    const over = s.project.tracks.find((t) => t.clips.some((c) => c.id === used[1].id));
    if (base && over && base.id === over.id) {
      s.toast('Tip: put the small clip on an overlay track so it draws on top', 'info');
    }
  }
  s.toast(`${def.name} applied to ${used.length} clips`, 'success');
  return used.length;
}

/** Reset transform and crop on the selected clips. */
export function clearLayout(): void {
  const s = useStore.getState();
  const ids = s.selection;
  if (!ids.length) { s.toast('Select clips first', 'info'); return; }
  for (const id of ids) {
    s.updateClip(id, { x: 0, y: 0, scale: 1, crop: { l: 0, t: 0, r: 0, b: 0 } });
  }
  s.toast('Layout cleared', 'success');
}

/** Split the selected clip on every Nth beat of its own audio. */
export async function cutOnBeats(clipId: string, every = 1): Promise<number> {
  const s = useStore.getState();
  const clip = s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  if (!clip) { s.toast('Select a clip first', 'info'); return 0; }
  const scan = await scanClipBeats(clipId);
  if (!scan || !scan.result.bpm) { s.toast('No clear beat found in that clip', 'info'); return 0; }
  const points = cutPoints(scan.result, { start: clip.start, duration: clip.duration }, every);
  if (!points.length) { s.toast('No beats fall inside that clip', 'info'); return 0; }
  // Split from the end backwards so earlier cut times stay valid.
  for (const t of [...points].reverse()) useStore.getState().splitAt(t, [clipId]);
  s.toast(`Cut into ${points.length + 1} pieces on the beat`, 'success');
  return points.length;
}

/** Snap every selected clip's in/out to whole beats of a reference clip. */
export async function snapSelectionToBeats(referenceId: string): Promise<number> {
  const s = useStore.getState();
  const scan = await scanClipBeats(referenceId);
  if (!scan || !scan.result.bpm) { s.toast('No clear beat in the reference clip', 'info'); return 0; }
  const ids = s.selection.filter((id) => id !== referenceId);
  if (!ids.length) { s.toast('Select the clips to snap (not the music)', 'info'); return 0; }
  const all = s.project.tracks.flatMap((t) => t.clips);
  let n = 0;
  for (const id of ids) {
    const clip = all.find((c) => c.id === id);
    if (!clip) continue;
    const span = snapSpan(scan.result, { start: clip.start, duration: clip.duration });
    s.updateClip(id, { start: span.start, duration: span.duration });
    n++;
  }
  s.toast(`Snapped ${n} clips to ${scan.result.bpm.toFixed(1)} BPM`, 'success');
  return n;
}

/** Give each selected clip the same beat-length, one after another. */
export async function spreadOnBeats(referenceId: string, every = 1): Promise<number> {
  const s = useStore.getState();
  const scan = await scanClipBeats(referenceId);
  if (!scan || !scan.result.bpm) { s.toast('No clear beat in the reference clip', 'info'); return 0; }
  const ids = s.selection.filter((id) => id !== referenceId);
  if (!ids.length) { s.toast('Select the clips to spread', 'info'); return 0; }
  const all = s.project.tracks.flatMap((t) => t.clips);
  const first = all.find((c) => c.id === ids[0]);
  const spans = assignBeats(scan.result, ids.length, first?.start ?? 0, every);
  for (let i = 0; i < ids.length; i++) {
    const clip = all.find((c) => c.id === ids[i]);
    if (!clip) continue;
    // Speed the clip so it exactly fills its beat slot instead of leaving a gap.
    const speed = speedForBeats(scan.result, clip.duration * (clip.speed || 1), every);
    s.updateClip(ids[i], { start: spans[i].start, duration: spans[i].duration, speed });
  }
  s.toast(`${ids.length} clips spread ${every} beat${every === 1 ? '' : 's'} apart`, 'success');
  return ids.length;
}

/**
 * Smart cut: remove the quiet gaps from a clip and close them up. Uses the
 * existing silence detector, then rebuilds the clip as a run of kept sections.
 */
export async function smartCut(clipId: string, thresholdDb = -38, padding = 0.06): Promise<number> {
  const s = useStore.getState();
  const clip = s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  if (!clip?.assetId) { s.toast('Select a clip with audio first', 'info'); return 0; }
  const asset = s.assets[clip.assetId];
  if (!asset?.hasAudio) { s.toast('That clip has no audio', 'info'); return 0; }
  s.setBusy({ label: 'Finding quiet gaps', progress: 0.2 });
  try {
    if (clip.reversed) { s.toast('Smart cut works on forward clips — turn off reverse first', 'info'); return 0; }
    // detectSilence already returns clip-local timeline seconds with padding
    // applied, so the only shift needed is the clip's own start.
    const regions = await detectSilence(
      asset, clip.in, clip.duration, clip.speed || 1,
      { thresholdDb, minSilence: 0.28, padding },
      (p) => s.setBusy({ label: 'Finding quiet gaps', progress: 0.2 + p * 0.6 }),
    );
    const mapped = regions.map((r) => ({ start: clip.start + r.start, end: clip.start + r.end }));
    const spans = keepRegions({ start: clip.start, duration: clip.duration }, mapped, 0);
    if (!spans.length) { s.toast('Nothing loud enough to keep', 'info'); return 0; }
    if (spans.length === 1 && Math.abs(spans[0].duration - clip.duration) < 0.05) {
      s.toast('No quiet gaps found', 'info'); return 0;
    }
    const saved = clip.duration - keptDuration(spans);
    // Cut at every boundary, then ripple-delete the unwanted pieces.
    const boundaries = new Set<number>();
    for (const sp of spans) {
      if (sp.start > clip.start + 0.02) boundaries.add(sp.start);
      const e = sp.start + sp.duration;
      if (e < clip.start + clip.duration - 0.02) boundaries.add(e);
    }
    for (const t of [...boundaries].sort((a, b) => b - a)) useStore.getState().splitAt(t, [clipId]);
    // After splitting, remove pieces whose centre is not inside a kept span.
    const after = useStore.getState().project.tracks.flatMap((t) => t.clips)
      .filter((c) => c.trackId === clip.trackId && c.start >= clip.start - 0.001 && c.start < clip.start + clip.duration + 0.001);
    const drop = after.filter((c) => {
      const mid = c.start + c.duration / 2;
      return !spans.some((sp) => mid >= sp.start && mid < sp.start + sp.duration);
    }).map((c) => c.id);
    if (drop.length) useStore.getState().removeClips(drop, true);
    s.toast(`Smart cut removed ${saved.toFixed(1)}s of silence`, 'success');
    return drop.length;
  } catch (e) {
    s.toast(errorMessage(e), 'error');
    return 0;
  } finally {
    s.setBusy(null);
  }
}
