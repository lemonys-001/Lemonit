/**
 * AI photo features. Background removal reuses the same MODNet matting worker
 * as the video tools; auto-enhance is a model-free histogram heuristic.
 * Everything runs on-device.
 */
import type { ColorSettings } from '../types';
import type { PhotoEdit } from '../photo/types';
import { aiClient } from './aiClient';
import { getVariant } from './models';
import { photoHistogram } from '../engine/photoRender';
import { autoColor } from '../lib/histogram';

type Progress = (p: number, label?: string) => void;

/** Suggest grading + a touch of sharpen from the photo's histogram. */
export function autoEnhanceColor(img: HTMLImageElement, edit: PhotoEdit): Partial<ColorSettings> {
  const h = photoHistogram(img, edit);
  return { ...autoColor(h), sharpen: 0.15 };
}

/**
 * Remove the background of a photo → a transparent PNG blob.
 * The model runs at ≤1024px; the resulting matte is upscaled and combined with
 * the full-resolution RGB (capped at 4096px) for a crisp cutout.
 */
export async function removePhotoBackground(
  img: HTMLImageElement, onProgress: Progress, signal?: AbortSignal,
): Promise<Blob> {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;

  // model input (≤1024 long edge)
  const mScale = Math.min(1, 1024 / Math.max(iw, ih));
  const mw = Math.max(2, Math.round(iw * mScale));
  const mh = Math.max(2, Math.round(ih * mScale));
  const mc = document.createElement('canvas');
  mc.width = mw; mc.height = mh;
  const mctx = mc.getContext('2d', { willReadFrequently: true })!;
  mctx.drawImage(img, 0, 0, mw, mh);
  const src = mctx.getImageData(0, 0, mw, mh);
  const rgba = new Uint8Array(src.data.buffer.slice(0));

  onProgress(0.08, 'loading matting model');
  const model = getVariant('modnet');
  const { alpha } = await aiClient.matte(rgba, mw, mh, model, (p) => onProgress(0.08 + p * 0.7, 'segmenting'));
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

  // upscale the matte to output resolution
  const oScale = Math.min(1, 4096 / Math.max(iw, ih));
  const ow = Math.max(2, Math.round(iw * oScale));
  const oh = Math.max(2, Math.round(ih * oScale));

  const alphaSmall = document.createElement('canvas');
  alphaSmall.width = mw; alphaSmall.height = mh;
  const asctx = alphaSmall.getContext('2d')!;
  const aImg = asctx.createImageData(mw, mh);
  for (let p = 0; p < alpha.length; p++) {
    aImg.data[p * 4] = alpha[p];
    aImg.data[p * 4 + 1] = alpha[p];
    aImg.data[p * 4 + 2] = alpha[p];
    aImg.data[p * 4 + 3] = 255;
  }
  asctx.putImageData(aImg, 0, 0);

  const alphaFull = document.createElement('canvas');
  alphaFull.width = ow; alphaFull.height = oh;
  const afctx = alphaFull.getContext('2d', { willReadFrequently: true })!;
  afctx.imageSmoothingEnabled = true;
  afctx.drawImage(alphaSmall, 0, 0, ow, oh);
  const aFull = afctx.getImageData(0, 0, ow, oh).data;

  // full-res RGB
  const out = document.createElement('canvas');
  out.width = ow; out.height = oh;
  const octx = out.getContext('2d', { willReadFrequently: true })!;
  octx.drawImage(img, 0, 0, ow, oh);
  const rgb = octx.getImageData(0, 0, ow, oh);
  for (let p = 0; p < ow * oh; p++) rgb.data[p * 4 + 3] = aFull[p * 4];
  octx.putImageData(rgb, 0, 0);

  onProgress(0.96, 'finishing');
  return new Promise<Blob>((resolve, reject) => {
    out.toBlob((b) => (b ? resolve(b) : reject(new Error('Cutout export failed'))), 'image/png');
  });
}
