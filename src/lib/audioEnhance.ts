/**
 * Audio cleanup chain, shared verbatim by the live preview (engine/player.ts)
 * and the export mixdown (engine/audioRender.ts).
 *
 * Both paths build their graph from this one function against a BaseAudioContext
 * — an AudioContext for preview, an OfflineAudioContext for export — so what the
 * user hears while editing is what the file contains. Divergent preview/export
 * audio chains are exactly the class of bug the colour work kept running into.
 *
 * Scope, stated plainly: this is band-limiting cleanup plus voice shaping, not
 * spectral denoising. A true FFT denoiser (ffmpeg's afftdn) has no Web Audio
 * equivalent, so it cannot run in the preview; shipping it export-only would
 * make the two disagree. What is here removes rumble and hiss and lifts
 * intelligibility, and it is honest about being that.
 */

export interface AudioEnhanceSettings {
  /** 0 = off, 1 = strongest. Raises the rumble cut and lowers the hiss ceiling. */
  denoise: number;
  /** Presence lift + gentle level compression for spoken word. */
  voice: boolean;
}

export const DEFAULT_ENHANCE: AudioEnhanceSettings = { denoise: 0, voice: false };

export function enhanceActive(s: AudioEnhanceSettings | undefined): boolean {
  return !!s && (s.denoise > 0.001 || s.voice);
}

/** Rumble cutoff for a given amount, Hz. */
export function highpassFor(denoise: number, voice: boolean): number {
  const d = Math.max(0, Math.min(1, denoise));
  return Math.max(voice ? 100 : 0, 60 + d * 140);
}

/** Hiss ceiling for a given amount, Hz. Stays above 16 kHz until well engaged. */
export function lowpassFor(denoise: number): number {
  const d = Math.max(0, Math.min(1, denoise));
  return 20000 - d * 7000;
}

export interface EnhanceChain { input: AudioNode; output: AudioNode }

/**
 * Build the cleanup chain, or return null when nothing is engaged so callers can
 * wire straight through without allocating nodes.
 */
export function buildEnhanceChain(
  ctx: BaseAudioContext, s: AudioEnhanceSettings | undefined,
): EnhanceChain | null {
  if (!enhanceActive(s)) return null;
  const { denoise, voice } = s!;
  const nodes: AudioNode[] = [];

  const hpFreq = highpassFor(denoise, voice);
  if (hpFreq > 0) {
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = hpFreq;
    hp.Q.value = 0.707;
    nodes.push(hp);
  }

  if (denoise > 0.001) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = lowpassFor(denoise);
    lp.Q.value = 0.707;
    nodes.push(lp);
  }

  if (voice) {
    // De-mud, then lift the consonant band where intelligibility lives.
    const mud = ctx.createBiquadFilter();
    mud.type = 'peaking'; mud.frequency.value = 250; mud.Q.value = 1.0; mud.gain.value = -2;
    nodes.push(mud);
    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking'; presence.frequency.value = 3000; presence.Q.value = 0.8; presence.gain.value = 4;
    nodes.push(presence);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -22;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    nodes.push(comp);

    const makeup = ctx.createGain();
    makeup.gain.value = 1.2;
    nodes.push(makeup);
  }

  if (!nodes.length) return null;
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  return { input: nodes[0], output: nodes[nodes.length - 1] };
}
