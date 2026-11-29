/** Client + high-level "clean audio" action for RNNoise suppression. */
import { getMediaBlob } from '../engine/media';
import { putMedia } from '../db';
import { useStore } from '../state/store';
import { uid } from '../lib/utils';
import { floatToWav } from './aiClient';
import type { Asset, Clip } from '../types';

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (v: { samples: Float32Array; sampleRate: number }) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }>();

function ensureWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./denoiseWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent) => {
      const { id, type, result, error, progress } = e.data;
      const p = pending.get(id);
      if (!p) return;
      if (type === 'progress') { p.onProgress?.(progress); return; }
      pending.delete(id);
      if (type === 'error') p.reject(new Error(error));
      else p.resolve(result);
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || 'Denoise worker crashed'));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

export function suppressNoise(samples: Float32Array, sampleRate: number, onProgress?: (p: number) => void): Promise<{ samples: Float32Array; sampleRate: number }> {
  const w = ensureWorker();
  const id = nextId++;
  const copy = samples.slice();
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    w.postMessage({ id, samples: copy, sampleRate }, [copy.buffer]);
  });
}

/** Decode a clip's audio, run RNNoise, store a cleaned WAV and swap the clip's asset. */
export async function cleanClipAudio(clip: Clip, asset: Asset, onProgress?: (p: number) => void): Promise<Asset> {
  const { addAsset, updateClip, toast } = useStore.getState();
  const blob = await getMediaBlob(asset.id);
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  const decoded = await ctx.decodeAudioData((await blob.arrayBuffer()).slice(0));
  await ctx.close();
  // mix to mono
  const mono = new Float32Array(decoded.length);
  for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
    const data = decoded.getChannelData(ch);
    for (let i = 0; i < mono.length; i++) mono[i] += data[i] / decoded.numberOfChannels;
  }
  const { samples, sampleRate } = await suppressNoise(mono, decoded.sampleRate, onProgress);
  const wav = floatToWav(samples, sampleRate);
  const id = uid('asset');
  await putMedia(id, wav);
  const cleaned: Asset = {
    ...asset, id, name: asset.name.replace(/\.[^.]+$/, '') + ' (cleaned).wav',
    mime: 'audio/wav', size: wav.size, kind: 'audio', hasAudio: true,
    width: 0, height: 0, thumb: null, proxyOf: null, createdAt: Date.now(),
  };
  addAsset(cleaned);
  updateClip(clip.id, { assetId: id });
  toast('Noise suppressed — cleaned audio added to the clip', 'success');
  return cleaned;
}
