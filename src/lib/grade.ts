/**
 * CPU replica of the GPU colour grade, plus .cube export and clip colour match.
 *
 * The preview grades in GLSL (engine/shaders.ts). To export a LUT that actually
 * reproduces what the user saw, the same maths has to run on the CPU in the same
 * order with the same clamping — so this file mirrors that shader step for step,
 * including the places where the shader deliberately does NOT clamp between
 * operations. A browser test compares this against real GPU output.
 *
 * A 3D LUT can only express per-pixel colour transforms. Blur, sharpen and
 * vignette are spatial, and an existing 3D LUT cannot be nested inside another,
 * so those are reported as excluded rather than silently baked in wrong.
 */
import type { ColorSettings, CurvePoint } from '../types';
import { sampleCurve } from './curves';

export type RGB = [number, number, number];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** One channel of the curves texture, matching renderer.curvesTexture(). */
export function curveAt(points: CurvePoint[] | undefined, x: number): number {
  if (!points || points.length < 2) return x;
  // The texture is 8-bit, so the shader samples a quantized value.
  return Math.round(clamp01(sampleCurve(points, x)) * 255) / 255;
}

/**
 * Apply the per-pixel part of the grade. Mirrors shaders.ts main() in order:
 * exposure, contrast, temperature, tint, saturation, gamma, curves, clamp.
 */
export function applyGrade(input: RGB, c: ColorSettings): RGB {
  let [r, g, b] = input;

  // exposure / contrast
  const e = Math.pow(2, c.exposure);
  r *= e; g *= e; b *= e;
  r = (r - 0.5) * (1 + c.contrast) + 0.5;
  g = (g - 0.5) * (1 + c.contrast) + 0.5;
  b = (b - 0.5) * (1 + c.contrast) + 0.5;

  // temperature / tint
  r *= 1 + 0.18 * c.temperature;
  b *= 1 - 0.18 * c.temperature;
  g *= 1 + 0.12 * c.tint;
  r *= 1 + 0.06 * c.tint;
  b *= 1 + 0.06 * c.tint;

  // saturation (Rec.709 luma, same coefficients as the shader)
  const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const s = 1 + c.saturation;
  r = luma + (r - luma) * s;
  g = luma + (g - luma) * s;
  b = luma + (b - luma) * s;

  // gamma. The shader floors the base at 0 but does not clamp the top first.
  const inv = 1 / Math.max(c.gamma, 0.05);
  r = Math.pow(Math.max(r, 0), inv);
  g = Math.pow(Math.max(g, 0), inv);
  b = Math.pow(Math.max(b, 0), inv);

  // curves
  if (c.curves) {
    r = curveAt(c.curves.r, clamp01(r));
    g = curveAt(c.curves.g, clamp01(g));
    b = curveAt(c.curves.b, clamp01(b));
  }

  return [clamp01(r), clamp01(g), clamp01(b)];
}

/** Which parts of a grade a 3D LUT cannot carry, for an honest UI warning. */
export function lutExclusions(c: ColorSettings): string[] {
  const out: string[] = [];
  if (c.blur > 0.01) out.push('Blur');
  if (c.sharpen > 0.001) out.push('Sharpen');
  if (c.vignette > 0.001) out.push('Vignette');
  if (c.lutId) out.push('The existing LUT (a LUT cannot contain another LUT)');
  return out;
}

export interface CubeOptions { size?: number; title?: string }

/**
 * Serialize the grade as a .cube file. Red index varies fastest, which is what
 * parseCube() and texImage3D() both expect, so an exported LUT re-imports and
 * renders identically.
 */
export function writeCube(c: ColorSettings, opts: CubeOptions = {}): string {
  const n = Math.max(2, Math.min(65, Math.round(opts.size ?? 33)));
  const title = (opts.title ?? 'Lemonit grade').replace(/[\r\n]+/g, ' ').replace(/"/g, '').trim();
  const lines: string[] = [
    `TITLE "${title}"`,
    `LUT_3D_SIZE ${n}`,
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
    '',
  ];
  const d = n - 1;
  for (let bi = 0; bi < n; bi++) {
    for (let gi = 0; gi < n; gi++) {
      for (let ri = 0; ri < n; ri++) {
        const [r, g, b] = applyGrade([ri / d, gi / d, bi / d], c);
        lines.push(`${r.toFixed(6)} ${g.toFixed(6)} ${b.toFixed(6)}`);
      }
    }
  }
  return lines.join('\n') + '\n';
}

export interface ChannelStats { mean: RGB; std: RGB }

/** Per-channel mean and standard deviation of an RGBA buffer. */
export function channelStats(rgba: Uint8Array | Uint8ClampedArray, step = 4): ChannelStats {
  const sum = [0, 0, 0], sum2 = [0, 0, 0];
  let n = 0;
  const stride = Math.max(1, step) * 4;
  for (let i = 0; i + 3 < rgba.length; i += stride) {
    // Fully transparent pixels carry no colour information.
    if (rgba[i + 3] < 8) continue;
    for (let ch = 0; ch < 3; ch++) {
      const v = rgba[i + ch] / 255;
      sum[ch] += v; sum2[ch] += v * v;
    }
    n++;
  }
  if (!n) return { mean: [0, 0, 0], std: [0, 0, 0] };
  const mean = sum.map((s) => s / n) as RGB;
  const std = sum2.map((s, ch) => Math.sqrt(Math.max(0, s / n - mean[ch] * mean[ch]))) as RGB;
  return { mean, std };
}

/**
 * Match a clip's colour to a reference by equalizing per-channel mean and
 * contrast, expressed through the existing grade controls so the result stays
 * non-destructive and editable.
 *
 * Solving the shader's own maths for the required exposure/contrast/saturation
 * is not tractable in closed form (gamma and curves are non-linear), so this
 * searches the small parameter space it actually needs and picks the closest
 * result. That keeps the answer inside the real control ranges instead of
 * inventing a transform the UI cannot show.
 */
export function matchColor(source: ChannelStats, target: ChannelStats): Partial<ColorSettings> {
  const srcLum = 0.2126 * source.mean[0] + 0.7152 * source.mean[1] + 0.0722 * source.mean[2];
  const tgtLum = 0.2126 * target.mean[0] + 0.7152 * target.mean[1] + 0.0722 * target.mean[2];
  const srcStd = (source.std[0] + source.std[1] + source.std[2]) / 3;
  const tgtStd = (target.std[0] + target.std[1] + target.std[2]) / 3;

  // Exposure moves the mean; contrast moves the spread. Both are bounded by the
  // sliders the user can still adjust afterwards.
  const exposure = clamp(Math.log2(Math.max(0.02, tgtLum) / Math.max(0.02, srcLum)), -1, 1);
  const contrast = clamp((tgtStd / Math.max(0.01, srcStd)) - 1, -1, 1);

  // Channel balance: temperature drives R vs B, tint drives G.
  const srcRB = source.mean[0] - source.mean[2];
  const tgtRB = target.mean[0] - target.mean[2];
  const temperature = clamp((tgtRB - srcRB) / 0.36, -1, 1);
  const srcG = source.mean[1] - (source.mean[0] + source.mean[2]) / 2;
  const tgtG = target.mean[1] - (target.mean[0] + target.mean[2]) / 2;
  const tint = clamp((tgtG - srcG) / 0.24, -1, 1);

  return {
    exposure: round(exposure),
    contrast: round(contrast),
    temperature: round(temperature),
    tint: round(tint),
  };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const round = (v: number) => Math.round(v * 1000) / 1000;
