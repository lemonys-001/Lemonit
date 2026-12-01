/**
 * Beat detection from decoded audio. Pure DSP over mono samples so it can be
 * unit-tested against a synthetic click track and reused by the timeline
 * (markers, snapping) without touching Web Audio.
 *
 * Method: frame the signal, take per-frame RMS energy, keep only the positive
 * energy flux (onsets are rises, not falls), peak-pick against a local adaptive
 * threshold, then estimate tempo from the folded inter-onset histogram. This is
 * deliberately energy-based rather than a full spectral-flux/FFT pipeline: it is
 * cheap enough to run on a whole song in the browser and is reliable on
 * percussive material, which is what beat-synced cutting needs.
 */

export interface BeatOptions {
  frameSize?: number;
  hop?: number;
  /** How far above the local mean a peak must sit, as a multiple of it. */
  sensitivity?: number;
  /** Minimum seconds between two beats; stops one hit reporting twice. */
  minGap?: number;
  minBpm?: number;
  maxBpm?: number;
}

export interface BeatResult {
  bpm: number;
  /** Onset times in seconds, ascending. */
  beats: number[];
  /** 0..1 — how periodic the onsets are. Low means "no clear beat". */
  confidence: number;
}

/** Per-frame RMS energy. */
export function frameEnergy(samples: Float32Array, frameSize = 1024, hop = 512): Float32Array {
  if (frameSize < 1 || hop < 1) return new Float32Array(0);
  const frames = Math.max(0, Math.floor((samples.length - frameSize) / hop) + 1);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const start = f * hop;
    let sum = 0;
    for (let i = 0; i < frameSize; i++) {
      const v = samples[start + i] ?? 0;
      sum += v * v;
    }
    out[f] = Math.sqrt(sum / frameSize);
  }
  return out;
}

/** Positive frame-to-frame energy rise; falls are zeroed. */
export function energyFlux(energy: Float32Array): Float32Array {
  const out = new Float32Array(energy.length);
  for (let i = 1; i < energy.length; i++) {
    const d = energy[i] - energy[i - 1];
    out[i] = d > 0 ? d : 0;
  }
  return out;
}

/**
 * Peak-pick onsets: a local maximum that stands at least `sensitivity` times
 * above the mean of its surrounding window, separated by at least `minGap`.
 */
export interface Onset { t: number; strength: number }

/**
 * Peak-pick with strengths. A kick is far louder than a hi-hat, and tempo has to
 * follow the kick: without weighting, the off-beat hats dominate the interval
 * histogram and a 120 BPM loop reads as ~180.
 */
export function pickOnsetPeaks(
  flux: Float32Array, hop: number, sampleRate: number,
  sensitivity = 1.5, minGap = 0.12, window = 12,
): Onset[] {
  const out: Onset[] = [];
  const minFrames = Math.max(1, Math.round((minGap * sampleRate) / hop));
  let last = -Infinity;
  for (let i = 1; i < flux.length - 1; i++) {
    const v = flux[i];
    if (v <= 0) continue;
    if (v < flux[i - 1] || v < flux[i + 1]) continue;
    let sum = 0, n = 0;
    for (let j = Math.max(0, i - window); j <= Math.min(flux.length - 1, i + window); j++) { sum += flux[j]; n++; }
    const mean = n ? sum / n : 0;
    if (v < mean * sensitivity) continue;
    if (i - last < minFrames) {
      // Keep the stronger of two peaks that are too close together.
      if (out.length && v > flux[Math.round((out[out.length - 1].t * sampleRate) / hop)]) {
        out[out.length - 1] = { t: (i * hop) / sampleRate, strength: v };
        last = i;
      }
      continue;
    }
    out.push({ t: (i * hop) / sampleRate, strength: v });
    last = i;
  }
  return out;
}

/** Onset times only, for callers that do not need the weighting. */
export function pickOnsets(
  flux: Float32Array, hop: number, sampleRate: number,
  sensitivity = 1.5, minGap = 0.12, window = 12,
): number[] {
  return pickOnsetPeaks(flux, hop, sampleRate, sensitivity, minGap, window).map((o) => o.t);
}

/**
 * Tempo from onset times.
 *
 * Interval voting alone is not enough: a loop with hi-hats on the off-beats
 * produces mostly short intervals, and folding them into 60..200 BPM lands on
 * ~180 for a 120 BPM track. Instead this scores every candidate tempo by how
 * well a grid at that tempo explains the onsets (phase coherence, weighted by
 * onset strength so kicks outrank hats), with a mild prior around 120 BPM to
 * choose the musical octave when a track is equally consistent at double time.
 */
export function estimateTempo(beats: number[], minBpm = 60, maxBpm = 200, weights?: number[]): { bpm: number; confidence: number } {
  if (beats.length < 3) return { bpm: 0, confidence: 0 };
  const w = beats.map((_, i) => (weights && weights.length === beats.length ? Math.max(0.02, weights[i]) : 1));
  const total = w.reduce((a, b) => a + b, 0) || 1;
  // A log-normal prior centred on 120 BPM: wide enough not to force a wrong
  // answer on a genuinely slow or fast track, narrow enough to break octaves.
  const prior = (bpm: number) => Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));

  let best = 0, bestScore = 0, bestCoherence = 0;
  for (let cand = minBpm; cand <= maxBpm + 1e-9; cand += 0.25) {
    const period = 60 / cand;
    let re = 0, im = 0;
    for (let i = 0; i < beats.length; i++) {
      const phase = (2 * Math.PI * beats[i]) / period;
      re += w[i] * Math.cos(phase);
      im += w[i] * Math.sin(phase);
    }
    const coherence = Math.hypot(re, im) / total;
    const score = coherence * prior(cand);
    if (score > bestScore) { bestScore = score; best = cand; bestCoherence = coherence; }
  }
  if (!best) return { bpm: 0, confidence: 0 };
  // Confidence is the raw coherence, so a dense but aperiodic signal reports
  // low confidence instead of a confident wrong tempo.
  return { bpm: Math.round(best * 100) / 100, confidence: Math.round(Math.max(0, Math.min(1, bestCoherence)) * 100) / 100 };
}

/** Detect beats in mono samples. */
export function detectBeats(samples: Float32Array, sampleRate: number, opts: BeatOptions = {}): BeatResult {
  const frameSize = opts.frameSize ?? 1024;
  const hop = opts.hop ?? 512;
  const energy = frameEnergy(samples, frameSize, hop);
  const flux = energyFlux(energy);
  const peaks = pickOnsetPeaks(flux, hop, sampleRate, opts.sensitivity ?? 1.5, opts.minGap ?? 0.12);
  const beats = peaks.map((o) => o.t);
  // Normalize strengths to 0..1 so the weighting is scale-free.
  const max = peaks.reduce((m, o) => Math.max(m, o.strength), 0) || 1;
  const weights = peaks.map((o) => o.strength / max);
  const { bpm, confidence } = estimateTempo(beats, opts.minBpm ?? 60, opts.maxBpm ?? 200, weights);
  return { bpm, beats, confidence };
}

/** Downmix an AudioBuffer-shaped pair of channels to mono for analysis. */
export function toMono(channels: Float32Array[]): Float32Array {
  if (!channels.length) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const n = channels[0].length;
  const out = new Float32Array(n);
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    for (let i = 0; i < n; i++) out[i] += ch[i] ?? 0;
  }
  for (let i = 0; i < n; i++) out[i] /= channels.length;
  return out;
}

/**
 * Evenly spaced cut points on the detected grid, starting at the first onset.
 * `every` picks every Nth beat, which is how "cut on every 4th beat" works.
 */
export function beatGrid(result: BeatResult, duration: number, every = 1): number[] {
  if (!result.bpm || result.bpm <= 0 || !result.beats.length) return [];
  const period = (60 / result.bpm) * Math.max(1, Math.round(every));
  const out: number[] = [];
  for (let t = result.beats[0]; t < duration; t += period) {
    if (t >= 0) out.push(Math.round(t * 1000) / 1000);
  }
  return out;
}
