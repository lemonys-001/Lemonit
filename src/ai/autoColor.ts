/**
 * "Auto color" for video clips: sample a representative frame, compute a
 * histogram, and apply gentle grading. Model-free, fast, on-device.
 */
import type { Asset, Clip } from '../types';
import { getMediaURL, grabVideoFrame } from '../engine/media';
import { computeHistogram, autoColor } from '../lib/histogram';
import { useStore } from '../state/store';
import { clamp } from '../lib/utils';

export async function autoColorClip(
  clip: Clip, asset: Asset, onProgress: (p: number, label?: string) => void,
): Promise<void> {
  onProgress(0.15, 'sampling frame');
  const url = await getMediaURL(asset.id);
  const mid = clip.reversed
    ? clip.in - (clip.duration * clip.speed) / 2
    : clip.in + (clip.duration * clip.speed) / 2;
  const { canvas } = await grabVideoFrame(url, clamp(mid, 0, Math.max(0, asset.duration - 0.05)));

  // downscale to 256px for a fast, stable histogram
  const scale = Math.min(1, 256 / Math.max(canvas.width, canvas.height));
  const sw = Math.max(1, Math.round(canvas.width * scale));
  const sh = Math.max(1, Math.round(canvas.height * scale));
  const small = document.createElement('canvas');
  small.width = sw; small.height = sh;
  const ctx = small.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(canvas, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;

  onProgress(0.7, 'analyzing');
  const color = autoColor(computeHistogram(data));
  useStore.getState().updateClipColor(clip.id, color);
  onProgress(1, 'done');
}
