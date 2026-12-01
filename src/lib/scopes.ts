/**
 * Video scopes: luma/RGB waveform and vectorscope, computed from the same RGBA
 * pixels the preview shows. Pure functions returning density grids, so they can
 * be unit-tested and drawn into any canvas without touching the GPU pipeline.
 *
 * Coefficients are Rec.709, matching the luma the colour shader uses, so a
 * waveform reading agrees with what the grade is actually operating on.
 */

export const LUMA_R = 0.2126, LUMA_G = 0.7152, LUMA_B = 0.0722;

export type WaveformChannel = 'luma' | 'r' | 'g' | 'b';

/** Rec.709 luma of an 8-bit RGB triple, normalized 0..1. */
export function luma(r: number, g: number, b: number): number {
  return (LUMA_R * r + LUMA_G * g + LUMA_B * b) / 255;
}

/** Rec.709 chroma difference pair, each roughly -0.5..0.5. */
export function chroma(r: number, g: number, b: number): [number, number] {
  const y = LUMA_R * r + LUMA_G * g + LUMA_B * b;
  return [(b - y) / 255 / 1.8556, (r - y) / 255 / 1.5748];
}

export interface Waveform {
  cols: number;
  bins: number;
  /** Row-major [bin * cols + col], normalized so the busiest cell is 1. */
  data: Float32Array;
  /** Fraction of sampled pixels above 0.98 / below 0.02, for clipping warnings. */
  clippedHigh: number;
  clippedLow: number;
}

/**
 * Waveform monitor: horizontal axis is image column, vertical axis is level.
 * Each pixel contributes to its own column, which is what makes a waveform
 * useful for spotting a blown highlight on one side of the frame.
 */
export function computeWaveform(
  rgba: Uint8Array | Uint8ClampedArray, width: number, height: number,
  channel: WaveformChannel = 'luma', cols = 256, bins = 128, maxSamples = 200000,
): Waveform {
  const data = new Float32Array(cols * bins);
  const total = width * height;
  const stride = Math.max(1, Math.floor(total / Math.max(1, maxSamples)));
  let peak = 0, high = 0, low = 0, n = 0;
  for (let p = 0; p < total; p += stride) {
    const i = p * 4;
    if (i + 3 >= rgba.length) break;
    if (rgba[i + 3] < 8) continue;
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    let v: number;
    switch (channel) {
      case 'r': v = r / 255; break;
      case 'g': v = g / 255; break;
      case 'b': v = b / 255; break;
      default: v = luma(r, g, b);
    }
    const x = p % width;
    const col = Math.min(cols - 1, Math.floor((x / width) * cols));
    const bin = Math.min(bins - 1, Math.max(0, Math.floor(v * bins)));
    // bins are stored bottom-up so bin 0 is black, matching a real scope.
    const idx = (bins - 1 - bin) * cols + col;
    data[idx] += 1;
    if (data[idx] > peak) peak = data[idx];
    if (v > 0.98) high++;
    if (v < 0.02) low++;
    n++;
  }
  if (peak > 0) for (let i = 0; i < data.length; i++) data[i] /= peak;
  return { cols, bins, data, clippedHigh: n ? high / n : 0, clippedLow: n ? low / n : 0 };
}

export interface Vectorscope {
  size: number;
  /** Row-major density, normalized to 1. Centre of the grid is neutral grey. */
  data: Float32Array;
  /** Mean saturation (chroma magnitude), 0..~0.7. */
  meanSaturation: number;
  /** Mean chroma angle in degrees, useful for spotting a colour cast. */
  meanAngle: number;
}

/**
 * Vectorscope: x is Cr (red direction), y is Cb (blue direction), with Cb
 * inverted for screen coordinates so blue plots upward. Neutral pixels land in
 * the centre; distance from centre is saturation.
 */
export function computeVectorscope(
  rgba: Uint8Array | Uint8ClampedArray, size = 256, maxSamples = 200000,
): Vectorscope {
  const data = new Float32Array(size * size);
  const total = Math.floor(rgba.length / 4);
  const stride = Math.max(1, Math.floor(total / Math.max(1, maxSamples)));
  let peak = 0, satSum = 0, sx = 0, sy = 0, n = 0;
  const half = size / 2;
  for (let p = 0; p < total; p += stride) {
    const i = p * 4;
    if (i + 3 >= rgba.length) break;
    if (rgba[i + 3] < 8) continue;
    const [cb, cr] = chroma(rgba[i], rgba[i + 1], rgba[i + 2]);
    // +/-0.5 maps to the full grid, so the graticule circle at 0.4 is visible.
    // Fully saturated primaries land exactly on +/-0.5, i.e. the grid edge.
    // Clamp instead of dropping them, or pure red/blue vanish from the scope.
    const x = Math.min(size - 1, Math.max(0, Math.round(half + cr * size)));
    const y = Math.min(size - 1, Math.max(0, Math.round(half - cb * size)));
    const idx = y * size + x;
    data[idx] += 1;
    if (data[idx] > peak) peak = data[idx];
    satSum += Math.hypot(cb, cr);
    sx += cr; sy += cb;
    n++;
  }
  if (peak > 0) for (let i = 0; i < data.length; i++) data[i] /= peak;
  const meanAngle = n ? (Math.atan2(sy / n, sx / n) * 180) / Math.PI : 0;
  return { size, data, meanSaturation: n ? satSum / n : 0, meanAngle };
}

/**
 * Paint a density grid into an RGBA buffer. Uses a perceptual ramp (dark ->
 * accent) rather than raw linear density, because scope traces are extremely
 * peaked and a linear map renders as a few invisible dots.
 */
export function paintDensity(
  grid: Float32Array, w: number, h: number, out: Uint8ClampedArray,
  color: [number, number, number] = [245, 217, 10], gamma = 0.45,
): void {
  for (let i = 0; i < w * h; i++) {
    const v = grid[i] ?? 0;
    const a = v > 0 ? Math.pow(Math.min(1, v), gamma) : 0;
    out[i * 4] = Math.round(color[0] * a);
    out[i * 4 + 1] = Math.round(color[1] * a);
    out[i * 4 + 2] = Math.round(color[2] * a);
    out[i * 4 + 3] = 255;
  }
}
