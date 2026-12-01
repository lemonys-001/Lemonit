/**
 * Built-in sound library, synthesized on demand.
 *
 * Every sound here is generated from maths at click time, so the app ships no
 * audio binaries, pulls nothing from the network, and carries no third-party
 * licence: the output is ours by construction. That is the honest scope — this
 * is a small, useful set of transitions, UI sounds and tempo-locked loops, not
 * a licensed music catalogue.
 *
 * Synthesis is pure (seeded PRNG, no Web Audio) so it can be unit-tested and
 * produces byte-identical output on every machine.
 */

export type SfxCategory = 'Transition' | 'Interface' | 'Impact' | 'Loop';

export interface SfxDef {
  id: string;
  name: string;
  category: SfxCategory;
  seconds: number;
  /** Loops are generated at the project tempo; one-shots ignore bpm. */
  tempoLocked?: boolean;
  hint: string;
}

export const SFX_LIBRARY: SfxDef[] = [
  { id: 'whoosh', name: 'Whoosh', category: 'Transition', seconds: 1.2, hint: 'Airy sweep for a cut or a wipe' },
  { id: 'riser', name: 'Riser', category: 'Transition', seconds: 2.5, hint: 'Builds tension into a reveal' },
  { id: 'swell', name: 'Reverse swell', category: 'Transition', seconds: 1.6, hint: 'Backwards cymbal into a title' },
  { id: 'impact', name: 'Impact', category: 'Impact', seconds: 1.6, hint: 'Low hit for a logo or a hard cut' },
  { id: 'bassdrop', name: 'Bass drop', category: 'Impact', seconds: 1.8, hint: 'Falling sub for a beat drop' },
  { id: 'glitch', name: 'Glitch stutter', category: 'Impact', seconds: 0.8, hint: 'Digital stutter for a jump cut' },
  { id: 'pop', name: 'Pop', category: 'Interface', seconds: 0.18, hint: 'Sticker or text appearing' },
  { id: 'click', name: 'Click', category: 'Interface', seconds: 0.06, hint: 'Metronome tick or UI tap' },
  { id: 'ding', name: 'Notification', category: 'Interface', seconds: 1.4, hint: 'Bell for a callout' },
  { id: 'shutter', name: 'Camera shutter', category: 'Interface', seconds: 0.3, hint: 'Photo or freeze-frame' },
  { id: 'typing', name: 'Typing', category: 'Interface', seconds: 1.1, hint: 'Keyboard for a text reveal' },
  { id: 'lofi', name: 'Lo-fi beat', category: 'Loop', seconds: 8, tempoLocked: true, hint: 'Soft kick, snare and hat' },
  { id: 'house', name: 'House beat', category: 'Loop', seconds: 8, tempoLocked: true, hint: 'Four-on-the-floor with bass' },
  { id: 'arp', name: 'Arpeggio', category: 'Loop', seconds: 8, tempoLocked: true, hint: 'Bright rising pattern' },
  { id: 'pad', name: 'Ambient pad', category: 'Loop', seconds: 8, hint: 'Slow chord bed for a voiceover' },
];

export function sfxById(id: string): SfxDef | undefined {
  return SFX_LIBRARY.find((s) => s.id === id);
}

/** Deterministic PRNG so a given sound is identical every time it is generated. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return (s / 4294967296) * 2 - 1;
  };
}

/** One-pole lowpass, used to shape noise without a Web Audio graph. */
function lowpass(input: Float32Array, cutoff: number, rate: number): Float32Array {
  const a = Math.exp((-2 * Math.PI * cutoff) / rate);
  const out = new Float32Array(input.length);
  let y = 0;
  for (let i = 0; i < input.length; i++) { y = a * y + (1 - a) * input[i]; out[i] = y; }
  return out;
}

function highpass(input: Float32Array, cutoff: number, rate: number): Float32Array {
  const lp = lowpass(input, cutoff, rate);
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[i] - lp[i];
  return out;
}

/** Resonant bandpass built from the two one-poles; enough for a whoosh. */
function bandpass(input: Float32Array, low: number, high: number, rate: number): Float32Array {
  return lowpass(highpass(input, low, rate), high, rate);
}

const env = (t: number, attack: number, decay: number) =>
  t < attack ? t / Math.max(1e-6, attack) : Math.exp(-(t - attack) / Math.max(1e-6, decay));

/** Add a decaying sine (optionally sweeping) into the buffer. */
function tone(out: Float32Array, rate: number, at: number, dur: number, f0: number, f1: number, amp: number, decay: number) {
  const start = Math.max(0, Math.round(at * rate));
  const n = Math.min(out.length - start, Math.round(dur * rate));
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const k = n > 1 ? i / (n - 1) : 0;
    const f = f0 + (f1 - f0) * k;
    phase += (2 * Math.PI * f) / rate;
    out[start + i] += Math.sin(phase) * amp * Math.exp(-t / decay);
  }
}

/** Add a noise burst shaped by an envelope and a filter band. */
function noiseBurst(out: Float32Array, rate: number, at: number, dur: number, amp: number, seed: number, lo: number, hi: number, attack = 0.002, decay = 0.08) {
  const start = Math.max(0, Math.round(at * rate));
  const n = Math.min(out.length - start, Math.round(dur * rate));
  if (n <= 0) return;
  const r = rng(seed);
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = r();
  const shaped = bandpass(raw, lo, hi, rate);
  // The one-poles lose a lot of level; normalize so `amp` means something.
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(shaped[i]));
  const norm = peak > 1e-6 ? 1 / peak : 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    out[start + i] += shaped[i] * norm * amp * env(t, attack, decay);
  }
}

/** Soft clip so a sum of layers never wraps. */
function finish(out: Float32Array, gain = 0.9): Float32Array {
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const norm = peak > 1e-6 ? gain / peak : 1;
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * norm);
  return out;
}

/** Kick: a pitch-dropping sine plus a click transient. */
function kick(out: Float32Array, rate: number, at: number, amp = 1) {
  tone(out, rate, at, 0.32, 120, 45, amp, 0.09);
  noiseBurst(out, rate, at, 0.02, amp * 0.25, 99, 800, 6000, 0.001, 0.006);
}
function snare(out: Float32Array, rate: number, at: number, amp = 0.6) {
  noiseBurst(out, rate, at, 0.22, amp, 7, 900, 7000, 0.001, 0.055);
  tone(out, rate, at, 0.12, 210, 160, amp * 0.35, 0.04);
}
function hat(out: Float32Array, rate: number, at: number, amp = 0.3, dur = 0.05) {
  noiseBurst(out, rate, at, dur, amp, 21, 7000, 16000, 0.001, dur / 3);
}

/**
 * Render a library sound to mono float samples. `bpm` only affects tempo-locked
 * loops; everything else is fixed so a whoosh is always the same whoosh.
 */
export function renderSfx(id: string, sampleRate = 48000, bpm = 100): Float32Array {
  const def = sfxById(id);
  if (!def) return new Float32Array(0);
  const rate = Math.max(8000, Math.min(96000, Math.round(sampleRate)));
  const beat = 60 / Math.max(40, Math.min(220, bpm));
  // Tempo-locked loops run 8 beats so they line up with the detected grid.
  const seconds = def.tempoLocked ? beat * 8 : def.seconds;
  const out = new Float32Array(Math.max(1, Math.round(seconds * rate)));

  switch (id) {
    case 'whoosh': {
      const r = rng(1234);
      const raw = new Float32Array(out.length);
      for (let i = 0; i < raw.length; i++) raw[i] = r();
      // Sweep the band upward then down by crossfading two filtered copies.
      const low = bandpass(raw, 200, 1200, rate);
      const high = bandpass(raw, 1500, 9000, rate);
      for (let i = 0; i < out.length; i++) {
        const t = i / out.length;
        const mix = Math.sin(Math.PI * t);
        const shape = Math.pow(Math.sin(Math.PI * t), 1.6);
        out[i] = (low[i] * (1 - mix) + high[i] * mix) * shape * 6;
      }
      break;
    }
    case 'riser': {
      const r = rng(555);
      const raw = new Float32Array(out.length);
      for (let i = 0; i < raw.length; i++) raw[i] = r();
      const band = bandpass(raw, 600, 9000, rate);
      for (let i = 0; i < out.length; i++) {
        const t = i / out.length;
        out[i] = band[i] * Math.pow(t, 2.2) * 8;
      }
      tone(out, rate, 0, seconds, 180, 1400, 0.25, seconds);
      break;
    }
    case 'swell': {
      const r = rng(31);
      const raw = new Float32Array(out.length);
      for (let i = 0; i < raw.length; i++) raw[i] = r();
      const band = bandpass(raw, 2000, 12000, rate);
      // Reverse envelope: silence growing into a hard stop.
      for (let i = 0; i < out.length; i++) {
        const t = i / out.length;
        out[i] = band[i] * Math.pow(t, 3) * 9;
      }
      break;
    }
    case 'impact':
      tone(out, rate, 0, 1.5, 90, 38, 1, 0.35);
      noiseBurst(out, rate, 0, 0.5, 0.7, 3, 60, 5000, 0.001, 0.12);
      tone(out, rate, 0, 0.6, 300, 120, 0.3, 0.1);
      break;
    case 'bassdrop':
      tone(out, rate, 0, 1.7, 140, 32, 1, 0.6);
      tone(out, rate, 0, 0.4, 700, 90, 0.25, 0.08);
      break;
    case 'glitch': {
      for (let i = 0; i < 9; i++) {
        const at = i * 0.085;
        noiseBurst(out, rate, at, 0.05, 0.8, 100 + i, 400 + i * 500, 9000, 0.001, 0.02);
        tone(out, rate, at, 0.04, 400 + i * 180, 300 + i * 120, 0.2, 0.015);
      }
      break;
    }
    case 'pop':
      tone(out, rate, 0, 0.16, 700, 220, 0.9, 0.035);
      noiseBurst(out, rate, 0, 0.03, 0.2, 5, 1000, 8000, 0.001, 0.008);
      break;
    case 'click':
      noiseBurst(out, rate, 0, 0.05, 0.9, 11, 2000, 12000, 0.0005, 0.006);
      break;
    case 'ding':
      tone(out, rate, 0, 1.3, 1046, 1046, 0.6, 0.35);
      tone(out, rate, 0.02, 1.2, 1568, 1568, 0.35, 0.28);
      tone(out, rate, 0.04, 0.9, 2093, 2093, 0.15, 0.18);
      break;
    case 'shutter':
      noiseBurst(out, rate, 0, 0.06, 0.9, 17, 1200, 9000, 0.0005, 0.012);
      noiseBurst(out, rate, 0.11, 0.09, 0.7, 23, 800, 7000, 0.0005, 0.02);
      break;
    case 'typing': {
      for (let i = 0; i < 7; i++) {
        noiseBurst(out, rate, i * 0.14 + (i % 3) * 0.012, 0.05, 0.6, 40 + i, 1500, 11000, 0.0005, 0.009);
      }
      break;
    }
    case 'lofi': {
      for (let b = 0; b < 8; b++) {
        const at = b * beat;
        if (b % 4 === 0 || b % 4 === 2) kick(out, rate, at, 0.9);
        if (b % 4 === 1 || b % 4 === 3) snare(out, rate, at, 0.45);
        hat(out, rate, at, 0.16, 0.04);
        hat(out, rate, at + beat / 2, 0.12, 0.03);
      }
      // A soft two-chord pad underneath.
      const chords = [[220, 261.6, 329.6], [196, 246.9, 293.7]];
      for (let c = 0; c < 2; c++) {
        for (const f of chords[c]) tone(out, rate, c * beat * 4, beat * 4, f, f, 0.12, beat * 2);
      }
      break;
    }
    case 'house': {
      for (let b = 0; b < 8; b++) {
        const at = b * beat;
        kick(out, rate, at, 1);
        hat(out, rate, at + beat / 2, 0.22, 0.045);
        if (b % 2 === 1) snare(out, rate, at, 0.3);
        tone(out, rate, at + beat * 0.25, beat * 0.5, 55, 55, 0.35, beat * 0.2);
      }
      break;
    }
    case 'arp': {
      const notes = [261.6, 329.6, 392, 523.3, 392, 329.6];
      for (let i = 0; i < 16; i++) {
        const f = notes[i % notes.length];
        tone(out, rate, i * (beat / 2), beat * 0.45, f, f, 0.4, beat * 0.16);
      }
      break;
    }
    case 'pad': {
      const chord = [130.8, 164.8, 196, 261.6];
      for (const f of chord) {
        tone(out, rate, 0, seconds, f, f, 0.22, seconds * 0.7);
        tone(out, rate, 0.15, seconds - 0.15, f * 1.005, f * 1.005, 0.14, seconds * 0.7);
      }
      // Gentle fade in/out so the loop can sit under speech.
      const fade = Math.round(rate * 0.8);
      for (let i = 0; i < fade && i < out.length; i++) {
        out[i] *= i / fade;
        out[out.length - 1 - i] *= i / fade;
      }
      break;
    }
    default:
      return new Float32Array(0);
  }
  return finish(out);
}

/** Encode mono float samples as a 16-bit PCM WAV. */
export function encodeMonoWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const view = new DataView(buf);
  const str = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  str(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  str(36, 'data');
  view.setUint32(40, bytes, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, Math.round(v * 32767), true);
    off += 2;
  }
  return new Uint8Array(buf);
}

/** Actual length of a generated sound at a given tempo, for the UI label. */
export function sfxDuration(id: string, bpm = 100): number {
  const def = sfxById(id);
  if (!def) return 0;
  return def.tempoLocked ? (60 / Math.max(40, Math.min(220, bpm))) * 8 : def.seconds;
}
