/**
 * Pure image statistics + an "auto color" heuristic shared by the photo editor
 * and the video AI tools. No browser APIs — fully unit-testable in Node.
 */
import type { ColorSettings } from '../types';

export interface Histogram {
  r: Uint32Array;      // 256 bins
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  count: number;       // pixels sampled
  meanR: number;       // 0..1
  meanG: number;
  meanB: number;
  meanLuma: number;
  pLow: number;        // 1st percentile luma (0..1)
  pHigh: number;       // 99th percentile luma (0..1)
}

/** Build per-channel + luma histograms from RGBA bytes. */
export function computeHistogram(rgba: Uint8Array | Uint8ClampedArray, step = 1): Histogram {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);
  let count = 0;
  let sumR = 0, sumG = 0, sumB = 0, sumL = 0;
  const px = Math.max(1, Math.floor(step));
  for (let i = 0; i + 3 < rgba.length; i += 4 * px) {
    const R = rgba[i], G = rgba[i + 1], B = rgba[i + 2];
    const L = Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B);
    r[R]++; g[G]++; b[B]++; luma[L]++;
    sumR += R; sumG += G; sumB += B; sumL += L;
    count++;
  }
  count = Math.max(1, count);
  const percentile = (hist: Uint32Array, frac: number): number => {
    const target = count * frac;
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i / 255; }
    return 1;
  };
  return {
    r, g, b, luma, count,
    meanR: sumR / count / 255,
    meanG: sumG / count / 255,
    meanB: sumB / count / 255,
    meanLuma: sumL / count / 255,
    pLow: percentile(luma, 0.01),
    pHigh: percentile(luma, 0.99),
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Suggest gentle, safe grading parameters from a histogram:
 *  - exposure nudges the mean toward a pleasant mid-tone
 *  - contrast stretches a compressed tonal range
 *  - temperature counteracts a blue/orange cast
 *  - a small saturation pop
 * Values are intentionally modest so the result never looks over-processed.
 */
export function autoColor(h: Histogram): Partial<ColorSettings> {
  const exposure = clamp(Math.log2(0.46 / Math.max(h.meanLuma, 0.02)), -0.7, 0.7);
  const spread = h.pHigh - h.pLow;
  const contrast = spread < 0.05 ? 0 : clamp((0.72 - spread) * 0.5, 0, 0.3);
  const temperature = clamp((h.meanB - h.meanR) * 1.6, -0.35, 0.35);
  return {
    exposure: round3(exposure),
    contrast: round3(contrast),
    saturation: 0.08,
    temperature: round3(temperature),
    tint: 0,
    gamma: 1,
  };
}
