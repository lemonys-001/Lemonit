/**
 * Photo rendering & export. Reuses the exact same WebGL2 compositor as the
 * video editor (grading, curves, 3D LUTs, crop, transforms) so a photo looks
 * identical in preview and export. A single image is drawn with `noBlend` so
 * cutout transparency is preserved straight into an alpha canvas.
 */
import type { Clip } from '../types';
import { makeClip } from '../lib/defaults';
import { Renderer } from './renderer';
import { getLut } from '../db-lut';
import { computeHistogram, type Histogram } from '../lib/histogram';
import { coverScale, croppedDims, orientedDims, photoOutputSize } from '../photo/edit';
import type { PhotoEdit, PhotoExportSettings, PhotoMeta, StepRotation } from '../photo/types';

/** Load + decode an image from a URL. */
export function loadPhotoImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    const to = setTimeout(() => reject(new Error('Image load timed out')), 20000);
    img.onload = () => { clearTimeout(to); resolve(img); };
    img.onerror = () => { clearTimeout(to); reject(new Error('Cannot decode this image')); };
    img.src = url;
  });
}

/** Bake the 90° step rotation into an offscreen canvas (swaps dims for odd steps). */
export function makeOrientedCanvas(img: HTMLImageElement, rotation: StepRotation): HTMLCanvasElement {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const { w, h } = orientedDims(iw, ih, rotation);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -iw / 2, -ih / 2, iw, ih);
  ctx.restore();
  return c;
}

/** Build a Clip describing the photo edit for the compositor. */
import { activeLocals, localColor, localMask } from '../photo/locals';

export function buildPhotoClip(edit: PhotoEdit, srcW: number, srcH: number): Clip {
  const c = croppedDims(srcW, srcH, edit.crop);
  return makeClip('photo', {
    assetId: null,
    name: 'photo',
    x: 0, y: 0,
    scale: coverScale(edit.straighten, c.w, c.h),
    rotation: edit.straighten,
    flipH: edit.flipH,
    flipV: edit.flipV,
    opacity: 1,
    blend: 'normal',
    crop: { ...edit.crop },
    color: { ...edit.color },
  });
}

async function ensureLut(renderer: Renderer, lutId: string | null): Promise<void> {
  if (!lutId) return;
  const lut = await getLut(lutId);
  if (lut) renderer.setLut(lutId, lut);
}

export interface RenderPhotoOpts {
  transparent?: boolean;   // clear to alpha 0 (for cutouts / PNG)
  background?: string;     // opaque clear color
  sourceVersion?: number;
}

/** Render a photo edit into an existing renderer's canvas at outW×outH. */
export async function renderPhoto(
  renderer: Renderer,
  source: TexImageSource,
  srcW: number,
  srcH: number,
  edit: PhotoEdit,
  outW: number,
  outH: number,
  opts: RenderPhotoOpts = {},
): Promise<void> {
  await ensureLut(renderer, edit.color.lutId);
  renderer.setSize(outW, outH);
  const transparent = opts.transparent ?? false;
  renderer.beginFrame(opts.background ?? '#000000', transparent ? 0 : 1);
  const clip = buildPhotoClip(edit, srcW, srcH);
  renderer.drawClip({
    source, srcW, srcH, clip, localTime: 0,
    noBlend: true, sourceVersion: opts.sourceVersion,
  }, 'scene');

  // Local adjustments: redraw the same photo with a different grade, masked so
  // it only composites inside the region. The mask drives alpha, so this is an
  // ordinary blend over the base — no new shader path, and export gets it free.
  for (const local of activeLocals(edit.locals)) {
    await ensureLut(renderer, edit.color.lutId);
    const lc: Clip = {
      ...clip,
      color: localColor(edit.color, local),
      mask: localMask(local),
      opacity: Math.max(0, Math.min(1, local.amount)),
    };
    renderer.drawClip({ source, srcW, srcH, clip: lc, localTime: 0, sourceVersion: opts.sourceVersion }, 'scene');
  }
  renderer.endFrame();
}

/** Render a photo edit to a fresh offscreen canvas (used for export). */
export async function renderPhotoToCanvas(
  img: HTMLImageElement, edit: PhotoEdit, outW: number, outH: number, transparent: boolean, background: string,
): Promise<HTMLCanvasElement> {
  const oriented = makeOrientedCanvas(img, edit.rotation);
  const canvas = document.createElement('canvas');
  const renderer = new Renderer(canvas, { alpha: true });
  try {
    await renderPhoto(renderer, oriented, oriented.width, oriented.height, edit, outW, outH, {
      transparent, background, sourceVersion: 1,
    });
  } finally {
    renderer.dispose();
  }
  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Export failed'))), mime, quality);
  });
}

/** Export the edited photo as a PNG / JPEG / WebP blob. */
export async function exportPhotoBlob(
  img: HTMLImageElement, meta: PhotoMeta, edit: PhotoEdit, settings: PhotoExportSettings,
): Promise<Blob> {
  const { w, h } = photoOutputSize(meta, edit, settings.scale);
  // JPEG has no alpha → flatten over the chosen background. PNG/WebP keep alpha
  // only when the source actually has it (a cutout).
  const keepAlpha = settings.format !== 'jpeg' && meta.hasAlpha;
  const canvas = await renderPhotoToCanvas(img, edit, w, h, keepAlpha, settings.background);
  const mime = settings.format === 'png' ? 'image/png' : settings.format === 'webp' ? 'image/webp' : 'image/jpeg';
  return canvasToBlob(canvas, mime, settings.quality);
}

/**
 * Histogram of the oriented + cropped photo at low resolution (fast). Used by
 * Auto-enhance. Samples the crop region only so framing affects the result.
 */
export function photoHistogram(img: HTMLImageElement, edit: PhotoEdit): Histogram {
  const oriented = makeOrientedCanvas(img, edit.rotation);
  const ow = oriented.width, oh = oriented.height;
  const c = croppedDims(ow, oh, edit.crop);
  const targetW = 256;
  const scale = Math.min(1, targetW / Math.max(1, c.w));
  const sw = Math.max(1, Math.round(c.w * scale));
  const sh = Math.max(1, Math.round(c.h * scale));
  const cv = document.createElement('canvas');
  cv.width = sw; cv.height = sh;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(
    oriented,
    edit.crop.l * ow, edit.crop.t * oh, c.w, c.h,
    0, 0, sw, sh,
  );
  const data = ctx.getImageData(0, 0, sw, sh).data;
  return computeHistogram(data);
}
