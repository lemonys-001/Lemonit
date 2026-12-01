/**
 * Auto-fix plans for awkward footage: variable frame rate, rotation metadata,
 * wide-gamut / HDR / log colour, and non-square pixels.
 *
 * Every plan is a pure description plus the FFmpeg arguments that carry it out,
 * so the same decision is shown to the user, written into the project file and
 * unit-tested without running an encoder.
 */
import {
  colorKindOf, isVariableFrameRate, targetFrameRate, type ColorKind, type LogFlavour, type MediaInfo,
} from './mediaInfo';

export interface NormalizeOptions {
  /** Conform VFR to a constant rate. */
  fixFrameRate: boolean;
  /** Bake rotation into the pixels and clear the tag. */
  fixRotation: boolean;
  /** Tone-map HDR / wide gamut down to Rec.709. */
  fixColor: boolean;
  /** Camera log curve to expand, when the user says the footage is log. */
  log: LogFlavour;
  /** Target constant frame rate; defaults to the file's base rate. */
  fps?: number;
  toneMap?: 'hable' | 'mobius' | 'reinhard' | 'clip';
}

export const DEFAULT_NORMALIZE: NormalizeOptions = {
  fixFrameRate: true, fixRotation: true, fixColor: true, log: 'none', toneMap: 'hable',
};

export interface NormalizePlan {
  needed: boolean;
  reasons: string[];
  /** Video filter chain, empty when no filtering is required. */
  vf: string[];
  /** Extra output arguments (rate control, metadata clearing). */
  args: string[];
  fps: number;
  color: ColorKind;
  rotation: number;
  summary: string;
}

/**
 * HDR10 / HLG → Rec.709. zscale does the colour math in linear light, tonemap
 * compresses the highlights, then zscale tags the result as Rec.709 so no
 * downstream player tries to tone-map it a second time.
 */
export function toneMapChain(kind: ColorKind, algo: NormalizeOptions['toneMap'] = 'hable'): string[] {
  if (kind !== 'hdr10' && kind !== 'hlg' && kind !== 'bt2020') return [];
  if (kind === 'bt2020') {
    // SDR inside a 2020 container: only the primaries/matrix need converting.
    return ['zscale=primaries=bt709:transfer=bt709:matrix=bt709:range=limited', 'format=yuv420p'];
  }
  // HLG is a relative, scene-referred curve; PQ is absolute. The nominal peak
  // used for the linear conversion differs, which is the whole reason HLG
  // looks washed out when treated as PQ.
  const npl = kind === 'hlg' ? 1000 : 100;
  return [
    `zscale=transfer=linear:npl=${npl}`,
    'format=gbrpf32le',
    'zscale=primaries=bt709',
    `tonemap=tonemap=${algo}:desat=0`,
    'zscale=transfer=bt709:matrix=bt709:range=limited',
    'format=yuv420p',
  ];
}

/** Rotation baked with transpose/vflip, so the output has no display matrix. */
export function rotationChain(deg: number): string[] {
  switch (((Math.round(deg) % 360) + 360) % 360) {
    case 90: return ['transpose=1'];
    case 180: return ['transpose=1', 'transpose=1'];
    case 270: return ['transpose=2'];
    default: return [];
  }
}

/** Non-square pixels (anamorphic, DV) become square. */
export function sarChain(sar?: string): string[] {
  if (!sar || sar === '1:1') return [];
  const [a, b] = sar.split(':').map(Number);
  if (!a || !b || a === b) return [];
  return [`scale=iw*${a}/${b}:ih`, 'setsar=1'];
}

export function planNormalization(info: MediaInfo, opts: NormalizeOptions = DEFAULT_NORMALIZE): NormalizePlan {
  const reasons: string[] = [];
  const vf: string[] = [];
  const args: string[] = [];
  const color = colorKindOf(info);
  const rotation = info.rotation;
  const fps = opts.fps ?? targetFrameRate(info);
  const vfr = isVariableFrameRate(info);

  if (opts.fixRotation && rotation !== 0) {
    reasons.push(`Rotation metadata of ${rotation}° is baked into the pixels`);
    vf.push(...rotationChain(rotation));
    // -noautorotate stops FFmpeg applying the matrix a second time.
    args.push('-noautorotate', '-metadata:s:v:0', 'rotate=0');
  }

  if (opts.fixFrameRate && vfr) {
    reasons.push(`Variable frame rate conformed to ${fps} fps constant`);
    args.push('-r', String(fps), '-fps_mode', 'cfr');
  }

  if (opts.fixColor) {
    const chain = toneMapChain(color, opts.toneMap);
    if (chain.length) {
      reasons.push(color === 'bt2020'
        ? 'Rec.2020 colour converted to Rec.709'
        : `${color === 'hdr10' ? 'HDR10 (PQ)' : 'HLG'} tone-mapped to Rec.709`);
      vf.push(...chain);
    }
  }

  if (opts.log !== 'none') {
    const spec = logSpec(opts.log);
    reasons.push(`${spec.label} expanded to Rec.709${spec.approximate ? ' (approximate)' : ''}`);
    // A generated 3D LUT is the only way to expand a log curve with the filters
    // this build ships; lut3d is present in the core.
    vf.push('lut3d=log2rec709.cube');
  }

  const sar = sarChain(info.video?.sar);
  if (sar.length) {
    reasons.push(`Non-square pixels (${info.video?.sar}) converted to square`);
    vf.push(...sar);
  }

  if (vf.length && !vf.some((f) => f.startsWith('format='))) vf.push('format=yuv420p');

  return {
    needed: reasons.length > 0,
    reasons, vf, args, fps, color, rotation,
    summary: reasons.length ? reasons.join(' · ') : 'No correction needed',
  };
}

// ---------------------------------------------------------------------------
// Camera log curves
// ---------------------------------------------------------------------------

export interface LogSpec {
  id: LogFlavour;
  label: string;
  /**
   * Log segment: linear = (10^((code - b) / a) - d) / c
   * with `code` and `linear` both normalised 0..1.
   */
  a: number; b: number; c: number; d: number;
  /** Below this code value the curve is a straight line through the origin. */
  cut: number;
  /** Linear-segment slope: linear = (code - cutLinearOffset) / slope. */
  slope: number;
  cutOffset: number;
  /** True when the coefficients are a generic stand-in, not the vendor curve. */
  approximate: boolean;
  note: string;
}

const GENERIC_NOTE = 'Generic log expansion anchored to 18% grey. Use the camera maker\'s own LUT for colour-critical work.';
const EXACT_NOTE = 'Published vendor coefficients. Scene-linear output is then gamma-encoded to Rec.709.';

/** Generic fallback: 0.41 code = 18% grey, 0.9 code = 100% white. */
const GENERIC = { a: 0.24719, b: 0.385537, c: 5.555556, d: 0.052272, cut: 0.0928, slope: 15.19, cutOffset: 0.0, approximate: true, note: GENERIC_NOTE };

export const LOG_SPECS: Record<Exclude<LogFlavour, 'none'>, Omit<LogSpec, 'id'>> = {
  // linear = (10^((code - b) / a) - d) / c, from each vendor's published curve.
  slog3: {
    label: 'Sony S-Log3', a: 261.5 / 1023, b: 420 / 1023, c: 1 / 0.19, d: 0.01,
    cut: 171.2102946929 / 1023, slope: 1, cutOffset: 95 / 1023,
    approximate: false, note: EXACT_NOTE,
  },
  slog2: {
    label: 'Sony S-Log2', a: (0.432699 * 219) / 1023, b: (0.616596 * 219 + 90) / 1023,
    c: 1, d: 0.037584, cut: 90 / 1023, slope: 1, cutOffset: 90 / 1023,
    approximate: false, note: EXACT_NOTE,
  },
  vlog: {
    label: 'Panasonic V-Log', a: 0.241514, b: 0.598206, c: 1, d: 0.00873,
    cut: 0.181, slope: 1, cutOffset: 0.125, approximate: false, note: EXACT_NOTE,
  },
  clog: {
    label: 'Canon C-Log', a: 0.529136, b: 0, c: 10, d: 1,
    cut: 0, slope: 1, cutOffset: 0, approximate: false, note: EXACT_NOTE,
  },
  logc: {
    label: 'ARRI LogC EI 800', a: 0.24719, b: 0.385537, c: 5.555556, d: 0.052272,
    cut: 0.092809, slope: 1, cutOffset: 0.0, approximate: false, note: EXACT_NOTE,
  },
  clog2: { label: 'Canon C-Log2', ...GENERIC },
  clog3: { label: 'Canon C-Log3', ...GENERIC },
  bmdfilm: { label: 'Blackmagic Film Gen 5', ...GENERIC },
  nlog: { label: 'Nikon N-Log', ...GENERIC },
};

export function logSpec(flavour: LogFlavour): LogSpec {
  if (flavour === 'none') {
    return { id: 'none', label: 'No log curve', a: 1, b: 0, c: 1, d: 0, cut: 0, slope: 1, cutOffset: 0, approximate: false, note: '' };
  }
  return { id: flavour, ...LOG_SPECS[flavour] };
}

/** Decode one normalised code value to scene-linear reflectance. */
export function logToLinear(flavour: LogFlavour, code: number): number {
  if (flavour === 'none') return code;
  const s = logSpec(flavour);
  const v = Math.min(1, Math.max(0, code));
  if (v < s.cut) {
    // Straight toe segment, matched to the log segment at the cut point.
    const atCut = (Math.pow(10, (s.cut - s.b) / s.a) - s.d) / s.c;
    return s.slope > 0 ? atCut * ((v - s.cutOffset) / (s.cut - s.cutOffset || 1)) : v;
  }
  return (Math.pow(10, (v - s.b) / s.a) - s.d) / s.c;
}

/** Rec.709 OETF (the display encoding, not the pure 2.2 power curve). */
export function rec709Encode(linear: number): number {
  const v = Math.max(0, linear);
  return v < 0.018 ? 4.5 * v : 1.099 * Math.pow(v, 0.45) - 0.099;
}

/**
 * Log curves carry several stops above display white. Without a shoulder the
 * generated LUT would clip every highlight to flat white, so above the knee we
 * approach 1 asymptotically (derivative 1 at the knee, so no visible seam).
 */
export function shoulder(linear: number, knee = 0.8): number {
  if (linear <= knee) return Math.max(0, linear);
  const room = 1 - knee;
  return knee + room * (1 - Math.exp(-(linear - knee) / room));
}

/**
 * A .cube LUT that expands a log curve to Rec.709 and restores saturation.
 * Generated locally, CC0, no download: the app never fetches camera LUTs.
 */
export function logLut(flavour: LogFlavour, size = 33, saturation = 1.15): string {
  const s = logSpec(flavour);
  const lines: string[] = [
    `TITLE "Lemonit ${s.label} to Rec.709${s.approximate ? ' (approximate)' : ''}"`,
    `LUT_3D_SIZE ${size}`,
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
    '',
  ];
  const scale = size - 1;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const lin = [r, g, b].map((i) => logToLinear(flavour, i / scale));
        const luma = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
        const out = lin.map((v) => {
          const sat = luma + (v - luma) * saturation;
          return Math.min(1, Math.max(0, rec709Encode(shoulder(sat))));
        });
        lines.push(out.map((v) => v.toFixed(6)).join(' '));
      }
    }
  }
  return lines.join('\n') + '\n';
}

/** One-line description for the import report / media card tooltip. */
export function describeFixes(info: MediaInfo): string {
  const plan = planNormalization(info);
  return plan.summary;
}
