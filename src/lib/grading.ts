/**
 * Colour-grading actions: match one clip to another, and export the current
 * grade as a .cube LUT. Rendering for the match goes through ExportFrameSource
 * — the deterministic, seek-accurate path — rather than scraping the live
 * preview, so the result does not depend on where the playhead happens to be.
 */
import type { Clip } from '../types';
import { useStore } from '../state/store';
import { defaultColor } from './defaults';
import { channelStats, matchColor, writeCube, lutExclusions } from './grade';
import { downloadBlob, errorMessage } from './utils';
import { Renderer } from '../engine/renderer';
import { ExportFrameSource } from '../engine/frameSource';

/** Render one clip small and flat, and return its pixels. */
async function clipPixels(clip: Clip, neutral: boolean): Promise<Uint8Array | null> {
  const s = useStore.getState();
  const W = 320, H = 180;
  const canvas = document.createElement('canvas');
  // alpha:true so the letterbox around a non-16:9 clip stays transparent and is
  // excluded from the statistics instead of dragging the mean toward black.
  const renderer = new Renderer(canvas, { alpha: true });
  renderer.setSize(W, H);
  const source = new ExportFrameSource();
  const project = {
    ...s.project,
    settings: { ...s.project.settings, width: W, height: H, background: '#000000' },
  };
  const target: Clip = neutral ? { ...clip, color: defaultColor() } : clip;
  try {
    await source.prepare(project, s.assets, renderer);
    source.renderSingle(renderer, project, s.assets, target, clip.start + clip.duration / 2);
    const frame = renderer.readFrame();
    return frame ? frame.data : null;
  } finally {
    source.dispose();
    renderer.dispose();
  }
}

/**
 * Match `sourceId`'s colour to `referenceId`. The source is measured with its
 * grade neutralized and the reference with its grade applied, so the returned
 * settings REPLACE the source's colour rather than stacking on top of it.
 */
export async function matchClipColor(sourceId: string, referenceId: string): Promise<boolean> {
  const s = useStore.getState();
  const all = s.project.tracks.flatMap((t) => t.clips);
  const src = all.find((c) => c.id === sourceId);
  const ref = all.find((c) => c.id === referenceId);
  if (!src || !ref) { s.toast('Pick two different clips to match', 'info'); return false; }
  if (src.id === ref.id) { s.toast('Choose a different reference clip', 'info'); return false; }
  s.setBusy({ label: 'Matching colour', progress: 0.2 });
  try {
    const a = await clipPixels(src, true);
    s.setBusy({ label: 'Matching colour', progress: 0.6 });
    const b = await clipPixels(ref, false);
    if (!a || !b) { s.toast('Could not read frames from those clips', 'error'); return false; }
    const patch = matchColor(channelStats(a), channelStats(b));
    s.updateClipColor(src.id, patch);
    s.toast(`Matched "${src.name}" to "${ref.name}"`, 'success');
    return true;
  } catch (e) {
    s.toast(errorMessage(e), 'error');
    return false;
  } finally {
    s.setBusy(null);
  }
}

/** Export a clip's grade as a .cube file, reporting what a LUT cannot carry. */
export function exportClipLut(clip: Clip, size = 33): void {
  const s = useStore.getState();
  try {
    const excluded = lutExclusions(clip.color);
    const text = writeCube(clip.color, { size, title: `${clip.name} grade` });
    const safe = clip.name.replace(/[^\w.-]+/g, '_').slice(0, 40) || 'grade';
    downloadBlob(new Blob([text], { type: 'text/plain' }), `${safe}.cube`);
    if (excluded.length) {
      s.toast(`Exported ${safe}.cube — not included: ${excluded.join(', ')}`, 'info');
    } else {
      s.toast(`Exported ${safe}.cube (${size}³)`, 'success');
    }
  } catch (e) {
    s.toast(errorMessage(e), 'error');
  }
}
