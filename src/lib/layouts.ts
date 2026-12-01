/**
 * Split-screen and picture-in-picture layouts.
 *
 * A layout is just arithmetic over the clip's existing transform and crop, so
 * applying one stays fully non-destructive and exports through the same GPU
 * path as a hand-positioned clip. No new render feature is involved.
 *
 * The trick that makes this exact: crop the source so its aspect matches the
 * cell's aspect, then scale by max(cellW, cellH). Because the renderer
 * contain-fits the cropped source, matching aspects make contain == cover, so
 * the clip fills its cell precisely with no spill and no mask needed.
 */
import type { Clip } from '../types';

export interface Cell { x: number; y: number; w: number; h: number } // fractions, origin top-left
export interface LayoutDef {
  id: string;
  name: string;
  /** How many clips the layout places. PiP layouts need 2. */
  count: number;
  hint: string;
  cells: Cell[];
}

const gap = 0.012; // small gutter so cells read as separate frames

export const LAYOUTS: LayoutDef[] = [
  {
    id: 'side', name: '2 side by side', count: 2, hint: 'Two clips, left and right',
    cells: [
      { x: 0, y: 0, w: 0.5 - gap / 2, h: 1 },
      { x: 0.5 + gap / 2, y: 0, w: 0.5 - gap / 2, h: 1 },
    ],
  },
  {
    id: 'stack', name: '2 stacked', count: 2, hint: 'Two clips, top and bottom',
    cells: [
      { x: 0, y: 0, w: 1, h: 0.5 - gap / 2 },
      { x: 0, y: 0.5 + gap / 2, w: 1, h: 0.5 - gap / 2 },
    ],
  },
  {
    id: 'grid4', name: '4 grid', count: 4, hint: 'Four equal quadrants',
    cells: [
      { x: 0, y: 0, w: 0.5 - gap / 2, h: 0.5 - gap / 2 },
      { x: 0.5 + gap / 2, y: 0, w: 0.5 - gap / 2, h: 0.5 - gap / 2 },
      { x: 0, y: 0.5 + gap / 2, w: 0.5 - gap / 2, h: 0.5 - gap / 2 },
      { x: 0.5 + gap / 2, y: 0.5 + gap / 2, w: 0.5 - gap / 2, h: 0.5 - gap / 2 },
    ],
  },
  {
    id: 'thirds', name: '3 columns', count: 3, hint: 'Three vertical strips',
    cells: [0, 1, 2].map((i) => ({ x: i / 3 + (i ? gap / 2 : 0), y: 0, w: 1 / 3 - gap / 2, h: 1 })),
  },
  {
    id: 'feature', name: '1 big + 2 small', count: 3, hint: 'Feature on the left, two stacked right',
    cells: [
      { x: 0, y: 0, w: 0.62 - gap / 2, h: 1 },
      { x: 0.62 + gap / 2, y: 0, w: 0.38 - gap / 2, h: 0.5 - gap / 2 },
      { x: 0.62 + gap / 2, y: 0.5 + gap / 2, w: 0.38 - gap / 2, h: 0.5 - gap / 2 },
    ],
  },
  {
    id: 'pip-br', name: 'PiP bottom right', count: 2, hint: 'Full frame plus a small overlay',
    cells: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.70, y: 0.68, w: 0.27, h: 0.27 }],
  },
  {
    id: 'pip-bl', name: 'PiP bottom left', count: 2, hint: 'Full frame plus a small overlay',
    cells: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.03, y: 0.68, w: 0.27, h: 0.27 }],
  },
  {
    id: 'pip-tr', name: 'PiP top right', count: 2, hint: 'Full frame plus a small overlay',
    cells: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.70, y: 0.05, w: 0.27, h: 0.27 }],
  },
  {
    id: 'pip-tl', name: 'PiP top left', count: 2, hint: 'Full frame plus a small overlay',
    cells: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.03, y: 0.05, w: 0.27, h: 0.27 }],
  },
];

export function layoutById(id: string): LayoutDef | undefined {
  return LAYOUTS.find((l) => l.id === id);
}

export interface LayoutPatch { x: number; y: number; scale: number; crop: { l: number; t: number; r: number; b: number } }

/**
 * Transform + crop that makes a source of `srcW`×`srcH` exactly fill `cell`
 * inside a `projW`×`projH` frame.
 *
 * clip.x/clip.y are half-frame offsets (the renderer doubles them into clip
 * space), so a cell centre at fraction u becomes x = u - 0.5.
 */
export function fitCell(cell: Cell, srcW: number, srcH: number, projW: number, projH: number): LayoutPatch {
  const sw = Math.max(1, srcW), sh = Math.max(1, srcH);
  const pw = Math.max(1, projW), ph = Math.max(1, projH);
  const projAspect = pw / ph;
  const cellW = Math.max(0.01, Math.min(1, cell.w));
  const cellH = Math.max(0.01, Math.min(1, cell.h));

  // Aspect the cropped source must have so contain-fit lands exactly on the cell.
  const wantAspect = (cellW / cellH) * projAspect;
  const srcAspect = sw / sh;
  const crop = { l: 0, t: 0, r: 0, b: 0 };
  if (srcAspect > wantAspect) {
    // Too wide: trim the sides, keeping the centre.
    const keep = wantAspect / srcAspect;
    crop.l = crop.r = (1 - keep) / 2;
  } else if (srcAspect < wantAspect) {
    const keep = srcAspect / wantAspect;
    crop.t = crop.b = (1 - keep) / 2;
  }

  return {
    x: round(cell.x + cellW / 2 - 0.5),
    y: round(cell.y + cellH / 2 - 0.5),
    // With matched aspects the fitted box is cellW × cellH at this scale.
    scale: round(Math.max(cellW, cellH)),
    crop: { l: round(crop.l), t: round(crop.t), r: round(crop.r), b: round(crop.b) },
  };
}

const round = (v: number) => Math.round(v * 10000) / 10000;

/**
 * The rendered box of a patched clip, in project fractions. Mirrors
 * Renderer.quadFor() so a test can prove the clip lands on its cell.
 */
export function renderedBox(patch: LayoutPatch, srcW: number, srcH: number, projW: number, projH: number): Cell {
  const cw = Math.max(1, srcW * (1 - patch.crop.l - patch.crop.r));
  const ch = Math.max(1, srcH * (1 - patch.crop.t - patch.crop.b));
  const projAspect = projW / projH;
  const srcAspect = cw / ch;
  let fitW: number, fitH: number;
  if (srcAspect > projAspect) { fitW = 1; fitH = projAspect / srcAspect; }
  else { fitH = 1; fitW = srcAspect / projAspect; }
  const w = fitW * patch.scale, h = fitH * patch.scale;
  return { x: patch.x + 0.5 - w / 2, y: patch.y + 0.5 - h / 2, w, h };
}

/** Clips a layout can be applied to: real media, not text or audio. */
export function layoutTargets(clips: Clip[]): Clip[] {
  return clips.filter((c) => !c.text);
}
