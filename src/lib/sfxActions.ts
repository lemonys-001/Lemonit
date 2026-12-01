/**
 * Turn a synthesized library sound into a normal project asset, so it behaves
 * exactly like imported audio: it can be trimmed, faded, keyframed, mixed and
 * exported through the same paths.
 */
import type { Asset } from '../types';
import { useStore } from '../state/store';
import { putMedia } from '../db';
import { uid, errorMessage } from './utils';
import { renderSfx, encodeMonoWav, sfxById, sfxDuration } from './sfx';
import { addAssetToTimeline } from './actions';

const RATE = 48000;

/** Generate a sound, store it, and drop it on the timeline at the playhead. */
export async function addLibrarySound(id: string, bpm = 100): Promise<string | null> {
  const s = useStore.getState();
  const def = sfxById(id);
  if (!def) { s.toast('Unknown sound', 'error'); return null; }
  try {
    const samples = renderSfx(id, RATE, bpm);
    if (!samples.length) { s.toast('That sound could not be generated', 'error'); return null; }
    const wav = encodeMonoWav(samples, RATE);
    const blob = new Blob([wav as BlobPart], { type: 'audio/wav' });
    const assetId = uid('asset');
    await putMedia(assetId, blob);
    const asset: Asset = {
      id: assetId,
      name: def.tempoLocked ? `${def.name} ${Math.round(bpm)} BPM` : def.name,
      kind: 'audio',
      mime: 'audio/wav',
      size: blob.size,
      duration: sfxDuration(id, bpm),
      width: 0, height: 0, fps: 0,
      hasAudio: true,
      thumb: null,
      proxyOf: null,
      createdAt: Date.now(),
    };
    useStore.getState().addAsset(asset);
    const clipId = addAssetToTimeline(asset, useStore.getState().time);
    useStore.getState().toast(`${def.name} added at the playhead`, 'success');
    return clipId;
  } catch (e) {
    useStore.getState().toast(errorMessage(e), 'error');
    return null;
  }
}
