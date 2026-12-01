/**
 * Device capability, battery saver and thermal throttling.
 *
 * The editor already has a GPU fallback ladder; this adds the decisions that
 * keep a phone usable for a long session: a low-end mode that caps preview
 * resolution and disables expensive effects, a battery saver that reacts to the
 * Battery Status API, and a frame-time watchdog that backs off when the device
 * is clearly struggling (the only thermal signal a web page can actually see).
 *
 * Nothing here is telemetry: the numbers stay on the device.
 */

export type QualityTier = 'full' | 'balanced' | 'saver';

export interface DeviceProfile {
  mobile: boolean;
  cores: number;
  memoryGB: number;
  /** True when the device is likely to struggle with 1080p compositing. */
  lowEnd: boolean;
  reasons: string[];
}

export interface PowerState {
  supported: boolean;
  charging: boolean;
  level: number;
  /** Minutes to empty, when the browser reports it. */
  dischargingMinutes: number | null;
}

export interface PerformanceState {
  /** Rolling median frame time in ms. */
  frameMs: number;
  /** Fraction of frames in the last window that missed the target. */
  droppedRatio: number;
  /** Set once the watchdog has backed off. */
  throttled: boolean;
  reason: string;
}

export interface SafetyPrefs {
  lowEndMode: 'auto' | 'on' | 'off';
  batterySaver: boolean;
  thermalGuard: boolean;
  /** Below this battery fraction (and unplugged) the saver engages. */
  batteryThreshold: number;
  maxPreviewPixels: number;
}

export const DEFAULT_SAFETY_PREFS: SafetyPrefs = {
  lowEndMode: 'auto', batterySaver: true, thermalGuard: true,
  batteryThreshold: 0.25, maxPreviewPixels: 1920 * 1080,
};

const PREFS_KEY = 'lemonit-safety';

function clampPrefs(p: SafetyPrefs): SafetyPrefs {
  return {
    ...p,
    lowEndMode: p.lowEndMode === 'on' || p.lowEndMode === 'off' ? p.lowEndMode : 'auto',
    batteryThreshold: Math.min(1, Math.max(0.05, Number(p.batteryThreshold) || 0.25)),
    maxPreviewPixels: Math.max(320 * 180, Math.round(Number(p.maxPreviewPixels) || 1920 * 1080)),
  };
}

export function loadSafetyPrefs(): SafetyPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') as Partial<SafetyPrefs>;
    return clampPrefs({ ...DEFAULT_SAFETY_PREFS, ...raw });
  } catch { return { ...DEFAULT_SAFETY_PREFS }; }
}

export function saveSafetyPrefs(p: Partial<SafetyPrefs>): SafetyPrefs {
  const next = clampPrefs({ ...loadSafetyPrefs(), ...p });
  localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  return next;
}

export function detectDevice(): DeviceProfile {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency || 4;
  const memoryGB = nav.deviceMemory ?? 4;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || !!(typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches && window.innerWidth < 900);
  const reasons: string[] = [];
  if (cores <= 4) reasons.push(`${cores} CPU cores`);
  if (memoryGB <= 4) reasons.push(`${memoryGB} GB reported memory`);
  if (mobile) reasons.push('mobile device');
  const lowEnd = (cores <= 4 && memoryGB <= 4) || (mobile && memoryGB <= 3);
  return { mobile, cores, memoryGB, lowEnd, reasons };
}

interface BatteryLike extends EventTarget { charging: boolean; level: number; dischargingTime: number }

export async function readPower(): Promise<PowerState> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
  if (!nav.getBattery) return { supported: false, charging: true, level: 1, dischargingMinutes: null };
  try {
    const b = await nav.getBattery();
    return {
      supported: true, charging: b.charging, level: b.level,
      dischargingMinutes: Number.isFinite(b.dischargingTime) && b.dischargingTime > 0 ? Math.round(b.dischargingTime / 60) : null,
    };
  } catch {
    return { supported: false, charging: true, level: 1, dischargingMinutes: null };
  }
}

/** Subscribe to battery changes; returns an unsubscribe function. */
export async function watchPower(fn: (p: PowerState) => void): Promise<() => void> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
  if (!nav.getBattery) return () => {};
  try {
    const b = await nav.getBattery();
    const emit = () => {
      fn({
        supported: true, charging: b.charging, level: b.level,
        dischargingMinutes: Number.isFinite(b.dischargingTime) && b.dischargingTime > 0 ? Math.round(b.dischargingTime / 60) : null,
      });
    };
    emit();
    b.addEventListener('levelchange', emit);
    b.addEventListener('chargingchange', emit);
    return () => {
      b.removeEventListener('levelchange', emit);
      b.removeEventListener('chargingchange', emit);
    };
  } catch { return () => {}; }
}

/**
 * Rolling frame-time watchdog. A web page cannot read a thermal sensor, so
 * sustained missed frames are the honest proxy: if the device cannot keep up
 * for several seconds it is either hot, throttled or busy, and backing off is
 * the right response either way.
 */
export class FrameWatchdog {
  private samples: number[] = [];
  private misses = 0;
  private total = 0;
  private consecutiveBadWindows = 0;
  readonly windowSize: number;
  readonly targetMs: number;
  throttled = false;
  reason = '';

  constructor(targetFps = 30, windowSize = 90) {
    this.targetMs = 1000 / Math.max(1, targetFps);
    this.windowSize = windowSize;
  }

  /** Feed one measured frame duration. Returns true when the tier changed. */
  sample(ms: number): boolean {
    if (!Number.isFinite(ms) || ms <= 0) return false;
    this.samples.push(ms);
    this.total++;
    // 1.6x the budget is a real miss, not jitter.
    if (ms > this.targetMs * 1.6) this.misses++;
    if (this.samples.length < this.windowSize) return false;
    const ratio = this.misses / this.samples.length;
    const sorted = this.samples.slice().sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const bad = ratio > 0.35 || median > this.targetMs * 1.8;
    this.consecutiveBadWindows = bad ? this.consecutiveBadWindows + 1 : 0;
    this.samples = [];
    this.misses = 0;
    const was = this.throttled;
    if (this.consecutiveBadWindows >= 2 && !this.throttled) {
      this.throttled = true;
      this.reason = `Preview kept missing frames (${Math.round(median)} ms median, ${Math.round(ratio * 100)}% late). Quality reduced to keep playback smooth.`;
    } else if (!bad && this.throttled && this.consecutiveBadWindows === 0) {
      // Recover only after a clearly good window.
      this.throttled = false;
      this.reason = '';
    }
    return was !== this.throttled;
  }

  state(): PerformanceState {
    const sorted = this.samples.slice().sort((a, b) => a - b);
    return {
      frameMs: sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0,
      droppedRatio: this.total ? this.misses / Math.max(1, this.samples.length) : 0,
      throttled: this.throttled,
      reason: this.reason,
    };
  }

  reset() {
    this.samples = []; this.misses = 0; this.total = 0;
    this.consecutiveBadWindows = 0; this.throttled = false; this.reason = '';
  }
}

export interface TierDecision {
  tier: QualityTier;
  /** Multiply the preview resolution by this. */
  scale: number;
  /** Skip blur/sharpen/vignette in the preview (still applied on export). */
  cheapEffects: boolean;
  targetFps: number;
  reasons: string[];
}

/** Combine prefs, device, battery and the watchdog into one decision. */
export function decideTier(
  prefs: SafetyPrefs, device: DeviceProfile, power: PowerState, perf: PerformanceState,
): TierDecision {
  const reasons: string[] = [];
  let tier: QualityTier = 'full';
  const lowEnd = prefs.lowEndMode === 'on' || (prefs.lowEndMode === 'auto' && device.lowEnd);
  if (lowEnd) {
    tier = 'balanced';
    reasons.push(prefs.lowEndMode === 'on' ? 'Low-end mode is on' : `Low-end device (${device.reasons.join(', ')})`);
  }
  if (prefs.batterySaver && power.supported && !power.charging && power.level <= prefs.batteryThreshold) {
    tier = 'saver';
    reasons.push(`Battery at ${Math.round(power.level * 100)}% and unplugged`);
  }
  if (prefs.thermalGuard && perf.throttled) {
    tier = 'saver';
    reasons.push(perf.reason || 'Sustained slow frames');
  }
  if (tier === 'saver') return { tier, scale: 0.5, cheapEffects: true, targetFps: 24, reasons };
  if (tier === 'balanced') return { tier, scale: 0.75, cheapEffects: false, targetFps: 30, reasons };
  return { tier, scale: 1, cheapEffects: false, targetFps: 30, reasons };
}

/** Preview dimensions for a tier, always even and never below 16 px. */
export function previewSize(width: number, height: number, decision: TierDecision, maxPixels: number): { width: number; height: number } {
  let scale = decision.scale;
  const pixels = width * height;
  if (pixels * scale * scale > maxPixels) scale = Math.sqrt(maxPixels / pixels);
  const w = Math.max(16, Math.round((width * scale) / 2) * 2);
  const h = Math.max(16, Math.round((height * scale) / 2) * 2);
  return { width: w, height: h };
}
