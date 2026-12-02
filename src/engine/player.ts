/**
 * Preview playback engine.
 * A single rAF loop advances the timeline clock, keeps one media element per
 * active clip in sync (with drift correction), routes audio through a Web
 * Audio graph (volume / fades / EQ) and composites every frame with the
 * WebGL renderer. Scrubbing seeks elements and re-renders on 'seeked'.
 */
import { isAudible, duckRegions, duckGainAt } from '../lib/mix';
import type { Clip, Project, Track } from '../types';
import { useStore } from '../state/store';
import { previewSize } from '../lib/deviceProfile';
import { Renderer, type DrawItem } from './renderer';
import { gpuProbe } from './gpu';
import { textRenderer } from './textRender';
import { drawRenderer } from './drawRender';
import { buildEnhanceChain, type EnhanceChain } from '../lib/audioEnhance';
import { getMediaURL, previewAssetId } from './media';
import { getLut } from '../db-lut';
import { clamp, evalKeyframes, projectDuration } from '../lib/utils';

const KIND_ORDER: Record<string, number> = { video: 0, overlay: 1, text: 2, audio: 3 };

interface ClipMedia {
  el: HTMLVideoElement | HTMLAudioElement;
  assetId: string;
  srcLoaded: boolean;
  lastUsed: number;
  audioNodes?: {
    src: MediaElementAudioSourceNode; gain: GainNode;
    low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode;
    /** Cleanup chain, rebuilt only when its settings actually change. */
    enhance?: EnhanceChain | null; enhanceKey?: string;
  };
  /** Set when the WebAudio graph could not be built, so EQ is unavailable. */
  audioGraphFailed?: boolean;
  audioGraphTries?: number;
  audioGraphNextTry?: number;
  reversedBuffer?: AudioBuffer;
  reversedSource?: AudioBufferSourceNode;
}

/** Silent GPU-loss recoveries allowed within RECOVERY_WINDOW. One free recovery
 *  covers the common transient reset; a GPU that drops it again straight away
 *  stops remounting and shows the error panel with a manual retry instead. */
const MAX_RECOVERIES = 1;
const RECOVERY_WINDOW = 30_000;
const recoveries: number[] = [];

export class Player {
  private renderer: Renderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private pool = new Map<string, ClipMedia>();
  private images = new Map<string, HTMLImageElement>();
  private audioCtx: AudioContext | null = null;
  private raf = 0;
  private lastTick = 0;
  private dirty = true;
  private disposed = false;
  private lutLoaded = new Set<string>();
  private unsubscribe: (() => void) | null = null;

  /**
   * Preview resolution follows the quality tier (low-end mode, battery saver,
   * thermal guard). Export always renders at full project resolution.
   */
  private applyPreviewSize() {
    const s = useStore.getState();
    const { width, height } = previewSize(
      s.project.settings.width, s.project.settings.height,
      s.safety.decision, s.safety.prefs.maxPreviewPixels,
    );
    this.renderer?.setSize(width, height);
    if (this.renderer) this.renderer.cheapEffects = s.safety.decision.cheapEffects;
    this.dirty = true;
  }
  private lastProject: Project | null = null;
  private seeking = new Set<string>();

  attach(canvas: HTMLCanvasElement) {
    // StrictMode mounts effects twice (attach → detach → attach); make attach
    // idempotent and revive the loop after a detach.
    if (this.unsubscribe || this.raf) this.detach();
    this.disposed = false;
    this.canvas = canvas;
    try {
      this.renderer = new Renderer(canvas);
      // A lost context (tab backgrounded, memory pressure) must not leave the
      // preview permanently black: mark it dirty when the GPU comes back.
      this.renderer.onContextChange = (ok) => {
        this.dirty = true;
        const { setUI } = useStore.getState();
        if (ok) {
          if (this.lossTimer) { clearTimeout(this.lossTimer); this.lossTimer = null; }
          setUI({ gpuError: null });
          return;
        }
        // A GPU reset is usually transient, so recover silently instead of
        // interrupting the user. The budget lives at module scope and is NOT
        // reset by a remount: otherwise a GPU that loses the context again as
        // soon as it is rebuilt would remount forever and never explain itself.
        const now = Date.now();
        while (recoveries.length && now - recoveries[0] > RECOVERY_WINDOW) recoveries.shift();
        if (recoveries.length < MAX_RECOVERIES) {
          recoveries.push(now);
          if (this.lossTimer) clearTimeout(this.lossTimer);
          this.lossTimer = setTimeout(() => {
            this.lossTimer = null;
            if (this.disposed || !this.canvas) return;
            // The browser may already have handed the context back on its own.
            if (this.renderer && !this.renderer.lost) {
              useStore.getState().setUI({ gpuError: null });
              this.dirty = true;
              return;
            }
            // A lost context stays lost on the same <canvas>: getContext()
            // returns the identical dead object. Ask React for a new canvas,
            // which re-runs attach() and builds a clean Renderer.
            const { ui, setUI } = useStore.getState();
            setUI({ gpuError: null, gpuRemount: ui.gpuRemount + 1 });
            console.info('[lemonit] recovering the graphics context automatically');
          }, 700);
          return;
        }
        this.showContextLoss();
      };
      useStore.getState().setUI({ gpuError: null });
    } catch (e) {
      const err = e as Error & { detail?: string };
      console.error('[lemonit] renderer init failed', err);
      this.renderer = null;
      useStore.getState().setUI({ gpuError: {
        message: err.message || 'The preview could not start.',
        detail: err.detail ?? '',
        gpu: gpuProbe(),
      } });
      useStore.getState().toast('Preview unavailable — see the details in the preview area', 'error');
    }
    const { project } = useStore.getState();
    this.applyPreviewSize();
    this.unsubscribe = useStore.subscribe((s, prev) => {
      if (s.project !== prev.project || s.mediaVersion !== prev.mediaVersion || s.time !== prev.time) {
        this.dirty = true;
      }
      if (s.playing !== prev.playing) {
        if (s.playing) this.startPlayback();
        else this.pauseAll();
      }
      if (s.project.settings.width !== prev.project.settings.width ||
          s.project.settings.height !== prev.project.settings.height ||
          s.safety.decision !== prev.safety.decision) {
        this.applyPreviewSize();
      }
    });
    this.lastTick = performance.now();
    const loop = (now: number) => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - this.lastTick) / 1000);
      this.lastTick = now;
      const s = useStore.getState();
      if (s.playing) {
        const dur = projectDuration(s.project.tracks);
        // J/K/L shuttle: signed multiplier. Reverse scrubs frames rather than
        // playing media backwards (HTMLMediaElement cannot run in reverse).
        const rate = s.shuttle || 1;
        let t = s.time + dt * rate;
        if (t >= dur) {
          if (s.ui.loopPlayback && dur > 0 && rate > 0) {
            // Loop playback: wrap to the start and keep rolling. The audio
            // sync path re-seeks on the time jump, same as a manual scrub.
            t = t % dur;
          } else { t = dur; s.setPlaying(false); }
        }
        if (t <= 0 && rate < 0) {
          if (s.ui.loopPlayback && dur > 0) { t = dur + (t % dur); }
          else { t = 0; s.setPlaying(false); }
        }
        s.setTime(Math.max(0, t));
        this.dirty = true;
      }
      if (this.dirty && this.renderer) {
        this.dirty = false;
        this.renderAt(useStore.getState().time);
      } else if (this.captureWanted && this.onCapture && this.renderer && !this.rendering) {
        // A scope needs the CURRENT frame even while paused. Without this the
        // scopes would stay blank until the user pressed play, which is exactly
        // when they are least useful.
        this.renderAt(useStore.getState().time);
      }
      this.evict(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  detach() {
    this.disposed = true;
    if (this.lossTimer) { clearTimeout(this.lossTimer); this.lossTimer = null; }
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.pauseAll();
    for (const m of this.pool.values()) this.destroyMedia(m);
    this.pool.clear();
    this.renderer?.dispose();
    this.renderer = null;
  }

  private lossTimer: ReturnType<typeof setTimeout> | null = null;

  private showContextLoss() {
    useStore.getState().setUI({ gpuError: {
      message: 'The graphics context was lost.',
      detail: this.renderer?.error?.message ?? 'The GPU reset. Press Retry to rebuild the preview.',
      gpu: this.renderer?.info ?? '',
    } });
  }

  markDirty() { this.dirty = true; }

  private ensureAudioCtx(): AudioContext | null {
    if (!this.audioCtx) {
      try {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.audioCtx = new AC();
      } catch { return null; }
    }
    if (this.audioCtx.state === 'suspended') void this.audioCtx.resume();
    return this.audioCtx;
  }

  private async ensureMedia(clip: Clip): Promise<ClipMedia | null> {
    if (!clip.assetId) return null;
    const asset = useStore.getState().assets[clip.assetId];
    if (!asset || asset.kind === 'image' || asset.kind === 'lut') return null;
    const useId = previewAssetId(clip.assetId);
    let m = this.pool.get(clip.id);
    if (m && m.assetId !== useId) { this.destroyMedia(m); this.pool.delete(clip.id); m = undefined; }
    if (!m) {
      const el = asset.kind === 'video' ? document.createElement('video') : document.createElement('audio');
      if ('playsInline' in el) (el as HTMLVideoElement).playsInline = true;
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      m = { el, assetId: useId, srcLoaded: false, lastUsed: performance.now() };
      this.pool.set(clip.id, m);
      el.addEventListener('seeked', () => { this.seeking.delete(clip.id); this.dirty = true; });
      el.addEventListener('loadeddata', () => { this.dirty = true; });
      try {
        el.src = await getMediaURL(useId);
        m.srcLoaded = true;
      } catch { return null; }
    }
    m.lastUsed = performance.now();
    return m;
  }

  /**
   * Build the per-clip audio graph (3-band EQ + gain).
   *
   * This used to end in a bare `catch {}`. When createMediaElementSource fails
   * — an element already bound to a context, or a WebView that refuses it —
   * the clip silently fell back to `el.volume`, which has no EQ at all: the
   * user set Bass, pressed play, and heard unprocessed audio. Now the failure
   * is recorded, retried once with a fresh element, and reported.
   */
  /**
   * (Re)wire the cleanup chain between the EQ and the gain. The nodes are
   * rebuilt only when the settings change, because reconnecting a live graph
   * every frame would click.
   */
  private wireEnhance(m: ClipMedia, clip?: Clip) {
    const n = m.audioNodes;
    if (!n || !this.audioCtx) return;
    const settings = clip?.enhance;
    const key = settings ? `${settings.denoise.toFixed(3)}:${settings.voice ? 1 : 0}` : 'off';
    if (n.enhanceKey === key) return;
    try { n.high.disconnect(); } catch { /* already detached */ }
    if (n.enhance) {
      try { n.enhance.output.disconnect(); } catch { /* already detached */ }
    }
    n.enhance = buildEnhanceChain(this.audioCtx, settings);
    n.enhanceKey = key;
    if (n.enhance) { n.high.connect(n.enhance.input); n.enhance.output.connect(n.gain); }
    else n.high.connect(n.gain);
  }

  private connectAudio(m: ClipMedia) {
    if (m.audioNodes || !this.audioCtx) return;
    try {
      const src = this.audioCtx.createMediaElementSource(m.el);
      const gain = this.audioCtx.createGain();
      const low = this.audioCtx.createBiquadFilter();
      low.type = 'lowshelf'; low.frequency.value = 250;
      const mid = this.audioCtx.createBiquadFilter();
      mid.type = 'peaking'; mid.frequency.value = 1200; mid.Q.value = 0.9;
      const high = this.audioCtx.createBiquadFilter();
      high.type = 'highshelf'; high.frequency.value = 5000;
      src.connect(low); low.connect(mid); mid.connect(high);
      gain.connect(this.audioCtx.destination);
      m.audioNodes = { src, gain, low, mid, high };
      this.wireEnhance(m);
      m.audioGraphFailed = false;
    } catch (e) {
      m.audioGraphFailed = true;
      m.audioGraphTries = (m.audioGraphTries ?? 0) + 1;
      // Back off, and only give up (and tell the user) after a few attempts:
      // a WebView often refuses while the context is still suspended and
      // accepts a moment later, which must not raise a false alarm.
      m.audioGraphNextTry = performance.now() + 400 * m.audioGraphTries;
      if (m.audioGraphTries >= 4) {
        console.warn('[lemonit] clip audio graph unavailable; EQ inactive during playback', e);
        this.reportAudioGraphFailure();
      }
    }
  }

  /** Warn once per session, not on every frame. */
  private audioGraphWarned = false;

  /**
   * Frame capture for the scopes. Read back only when something asks for it —
   * readPixels stalls the pipeline, so doing it every frame would cost the
   * preview its frame rate.
   */
  private captureWanted = false;
  private rendering = false;
  onCapture: ((f: { width: number; height: number; data: Uint8Array }) => void) | null = null;
  requestCapture() { this.captureWanted = true; }
  private takeCapture() {
    if (!this.captureWanted || !this.onCapture) { this.captureWanted = false; return; }
    this.captureWanted = false;
    const f = this.renderer?.readFrame();
    if (f) this.onCapture(f);
  }
  private reportAudioGraphFailure() {
    if (this.audioGraphWarned) return;
    this.audioGraphWarned = true;
    useStore.getState().toast(
      'This device would not let Lemonit process clip audio, so Bass/Mid/Treble are not applied during playback. Exported files still include them.',
      'error',
    );
  }

  private destroyMedia(m: ClipMedia) {
    try {
      // Disconnect the graph too: leaving gain nodes wired to the destination
      // kept every evicted clip's chain alive for the life of the context.
      m.audioNodes?.src.disconnect();
      m.audioNodes?.low.disconnect();
      m.audioNodes?.mid.disconnect();
      m.audioNodes?.high.disconnect();
      if (m.audioNodes?.enhance) {
        try { m.audioNodes.enhance.input.disconnect(); m.audioNodes.enhance.output.disconnect(); } catch { /* gone */ }
      }
      m.audioNodes?.gain.disconnect();
      m.audioNodes = undefined;
      m.reversedSource?.stop();
      m.el.pause();
      m.el.removeAttribute('src');
      m.el.load();
    } catch { /* noop */ }
  }

  private evict(now: number) {
    for (const [id, m] of this.pool) {
      if (now - m.lastUsed > 8000) {
        this.destroyMedia(m);
        this.pool.delete(id);
      }
    }
  }

  private startPlayback() {
    this.ensureAudioCtx();
    const s = useStore.getState();
    const t = s.time;
    // schedule reversed-clip audio from decoded buffers
    for (const track of s.project.tracks) {
      if (!isAudible(track, s.project.tracks)) continue;
      for (const clip of track.clips) {
        if (clip.start <= t && t < clip.start + clip.duration && clip.reversed && clip.assetId) {
          void this.startReversedAudio(clip, t);
        }
      }
    }
  }

  private async startReversedAudio(clip: Clip, t: number) {
    const m = await this.ensureMedia(clip);
    if (!m || !this.audioCtx || !clip.assetId) return;
    const asset = useStore.getState().assets[clip.assetId];
    if (!asset?.hasAudio) return;
    try {
      if (!m.reversedBuffer) {
        const { getMediaBlob } = await import('./media');
        const blob = await getMediaBlob(m.assetId);
        const buf = await blob.arrayBuffer();
        const decoded = await this.audioCtx.decodeAudioData(buf.slice(0));
        // reverse all channels
        for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
          decoded.getChannelData(ch).reverse();
        }
        m.reversedBuffer = decoded;
      }
      const src = this.audioCtx.createBufferSource();
      src.buffer = m.reversedBuffer;
      src.playbackRate.value = clip.speed;
      const gain = this.audioCtx.createGain();
      gain.gain.value = clip.volume;
      src.connect(gain); gain.connect(this.audioCtx.destination);
      // reversed buffer position: totalDur - sourceTime
      const local = t - clip.start;
      const sourceTime = clip.in - local * clip.speed;
      const offset = Math.max(0, m.reversedBuffer.duration - sourceTime);
      src.start(0, offset, Math.max(0.01, (clip.duration - local) * clip.speed));
      m.reversedSource?.stop();
      m.reversedSource = src;
    } catch { /* audio decode unavailable; reversed clip plays silent */ }
  }

  private pauseAll() {
    for (const m of this.pool.values()) {
      m.el.pause();
      try { m.reversedSource?.stop(); } catch { /* noop */ }
      m.reversedSource = undefined;
    }
  }

  private sourceTimeOf(clip: Clip, t: number): number {
    const local = t - clip.start;
    return clip.reversed ? clip.in - local * clip.speed : clip.in + local * clip.speed;
  }

  private async imageFor(assetId: string): Promise<HTMLImageElement | null> {
    const cached = this.images.get(assetId);
    if (cached) return cached;
    const img = new Image();
    try {
      img.src = await getMediaURL(assetId);
      await img.decode();
      this.images.set(assetId, img);
      this.dirty = true;
      return img;
    } catch { return null; }
  }

  private loadLut(id: string) {
    if (this.lutLoaded.has(id) || !this.renderer) return;
    this.lutLoaded.add(id);
    void getLut(id).then((lut) => {
      if (lut && this.renderer) { this.renderer.setLut(id, lut); this.dirty = true; }
    });
  }

  /** Build draw items for all visible clips at time t, handling transitions. */
  private async renderAt(t: number) {
    const r = this.renderer;
    if (!r) return;
    this.rendering = true;
    try { await this.renderFrame(r, t); } finally { this.rendering = false; }
  }

  private async renderFrame(r: Renderer, t: number) {
    const s = useStore.getState();
    const { project } = s;
    const playing = s.playing;
    r.beginFrame(project.settings.background);

    const tracks = [...project.tracks]
      .filter((tr) => tr.kind !== 'audio' && !tr.hidden)
      .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);

    const active = new Set<string>();

    for (const track of tracks) {
      const clips = [...track.clips].sort((a, b) => a.start - b.start);
      // find transition pairs active at t
      const handled = new Set<string>();
      for (let i = 0; i < clips.length - 1; i++) {
        const A = clips[i], B = clips[i + 1];
        if (!A.transitionOut) continue;
        const boundary = A.start + A.duration;
        if (Math.abs(B.start - boundary) > 0.05) continue;
        const d = A.transitionOut.duration;
        if (t >= boundary - d / 2 && t < boundary + d / 2) {
          const progress = clamp((t - (boundary - d / 2)) / d, 0, 1);
          const ia = await this.itemFor(A, t, track, playing, active, true);
          const ib = await this.itemFor(B, t, track, playing, active, true);
          if (ia && ib) r.drawTransition(ia, ib, A.transitionOut.type, progress);
          else if (ia) r.drawClip(ia);
          else if (ib) r.drawClip(ib);
          handled.add(A.id); handled.add(B.id);
        }
      }
      for (const clip of clips) {
        if (handled.has(clip.id)) continue;
        if (t < clip.start || t >= clip.start + clip.duration) continue;
        const item = await this.itemFor(clip, t, track, playing, active, false);
        if (item) r.drawClip(item);
      }
    }

    // pause & mute elements that are no longer active
    for (const [id, m] of this.pool) {
      if (!active.has(id)) {
        if (!m.el.paused) m.el.pause();
        if (m.audioNodes) m.audioNodes.gain.gain.value = 0;
      }
    }
    r.endFrame();
    this.takeCapture();
  }

  private async itemFor(
    clip: Clip, t: number, track: Track, playing: boolean,
    active: Set<string>, isTransition: boolean
  ): Promise<DrawItem | null> {
    const s = useStore.getState();
    const asset = clip.assetId ? s.assets[clip.assetId] : null;
    const local = clamp(t - clip.start, 0, clip.duration);

    // While the crop or mask box is being dragged, show the WHOLE source frame
    // instead of the already-cropped/masked result. Otherwise the user would be
    // dragging a box over pixels that are already hidden, with no way to see
    // what they are about to crop back in. The overlay draws the dimmed offcut.
    if (s.ui.stageTool !== 'select' && s.ui.stageTool !== 'draw' && s.selection.includes(clip.id)) {
      if (s.ui.stageTool === 'crop') clip = { ...clip, crop: { l: 0, t: 0, r: 0, b: 0 } };
      else if (s.ui.stageTool === 'mask') clip = { ...clip, mask: { ...clip.mask, enabled: false } };
    }

    // text / sticker
    if (clip.text) {
      const tr = textRenderer.render(clip, s.project.settings.width, s.project.settings.height, local);
      const baseOpacity = evalKeyframes(clip.keyframes.opacity, local, clip.opacity);
      return {
        source: tr.canvas,
        srcW: s.project.settings.width,
        srcH: s.project.settings.height,
        clip,
        localTime: local,
        sourceVersion: tr.version,
        opacityOverride: baseOpacity * tr.opacity,
        transformOverride: {
          x: evalKeyframes(clip.keyframes.x, local, clip.x) + tr.dx,
          y: evalKeyframes(clip.keyframes.y, local, clip.y) + tr.dy,
          scale: evalKeyframes(clip.keyframes.scale, local, clip.scale) * tr.scale,
        },
      };
    }
    // freehand drawing: same project-sized RGBA canvas contract as text
    if (clip.draw) {
      const dr = drawRenderer.render(clip, s.project.settings.width, s.project.settings.height, local);
      return {
        source: dr.canvas,
        srcW: s.project.settings.width,
        srcH: s.project.settings.height,
        clip,
        localTime: local,
        sourceVersion: dr.version,
      };
    }
    if (!asset) return null;
    if (clip.color.lutId) this.loadLut(clip.color.lutId);

    // image
    if (asset.kind === 'image') {
      const img = await this.imageFor(clip.assetId!);
      if (!img) return null;
      return { source: img, srcW: img.naturalWidth, srcH: img.naturalHeight, clip, localTime: local };
    }

    // video / audio media element
    const m = await this.ensureMedia(clip);
    if (!m) return null;
    active.add(clip.id);
    const el = m.el;
    const sourceTime = this.sourceTimeOf(clip, isTransition ? t : t);
    const maxTime = Math.max(0, (el.duration || asset.duration || 1) - 0.03);
    const target = clamp(sourceTime, 0, maxTime);

    // audio graph
    if (this.audioCtx) this.connectAudio(m);
    const vol = this.clipVolume(clip, local, track);
    // Retry a failed graph once the context is running: some WebViews refuse
    // createMediaElementSource while the context is still suspended.
    if (!m.audioNodes && m.audioGraphFailed && this.audioCtx?.state === 'running' &&
        (m.audioGraphTries ?? 0) < 4 && performance.now() >= (m.audioGraphNextTry ?? 0)) {
      m.audioGraphFailed = false;
      this.connectAudio(m);
    }
    if (m.audioNodes) {
      m.audioNodes.gain.gain.value = clip.reversed ? 0 : vol;
      m.audioNodes.low.gain.value = clip.eq.low;
      m.audioNodes.mid.gain.value = clip.eq.mid;
      m.audioNodes.high.gain.value = clip.eq.high;
      this.wireEnhance(m, clip);
      // The element must not stay muted from an earlier track-mute: the graph
      // branch never touched el.muted, so unmuting a track left it silent.
      el.muted = false;
      el.volume = 1;
    } else {
      el.volume = clamp(clip.reversed ? 0 : vol, 0, 1);
      el.muted = track.muted || clip.reversed;
    }
    if (track.muted) el.muted = true;

    // Shuttle folds into the element rate. Reverse shuttle scrubs frames with
    // the elements paused, because media elements cannot play backwards.
    const shuttle = useStore.getState().shuttle || 1;
    const reverseShuttle = shuttle < 0;
    el.playbackRate = clamp(clip.speed * Math.abs(shuttle), 0.0625, 16);
    if (reverseShuttle) {
      if (!el.paused) el.pause();
      if (m.audioNodes) m.audioNodes.gain.gain.value = 0;
      el.muted = true;
      if (Math.abs(el.currentTime - target) > 0.02 && !this.seeking.has(clip.id)) {
        this.seeking.add(clip.id);
        el.currentTime = target;
        el.addEventListener('seeked', () => this.seeking.delete(clip.id), { once: true });
      }
    }
    if (playing && !clip.reversed && !reverseShuttle) {
      if (el.paused) void el.play().catch(() => undefined);
      if (Math.abs(el.currentTime - target) > 0.18 && !this.seeking.has(clip.id)) {
        this.seeking.add(clip.id);
        el.currentTime = target;
      }
    } else {
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - target) > 0.015 && !this.seeking.has(clip.id) && m.srcLoaded) {
        this.seeking.add(clip.id);
        try { el.currentTime = target; } catch { this.seeking.delete(clip.id); }
      }
    }

    if (asset.kind === 'audio') return null; // audio-only: no video layer
    const vEl = el as HTMLVideoElement;
    if (!vEl.videoWidth) return null;
    return { source: vEl, srcW: vEl.videoWidth, srcH: vEl.videoHeight, clip, localTime: local };
  }

  private clipVolume(clip: Clip, local: number, track: Track): number {
    const tracks = useStore.getState().project.tracks;
    if (!isAudible(track, tracks)) return 0;
    let v = evalKeyframes(clip.keyframes.volume, local, clip.volume);
    if (clip.fadeIn > 0 && local < clip.fadeIn) v *= local / clip.fadeIn;
    if (clip.fadeOut > 0 && local > clip.duration - clip.fadeOut) {
      v *= Math.max(0, (clip.duration - local) / clip.fadeOut);
    }
    if (track.duck) {
      const db = useStore.getState().project.settings.duckDb ?? -12;
      v *= duckGainAt(duckRegions(tracks, track.id), clip.start + local, db);
    }
    return clamp(v, 0, 2);
  }

  /** Force a synchronous re-render (used after edits while paused). */
  refresh() { this.dirty = true; }

  getRenderer() { return this.renderer; }
}

/** Singleton used by the preview component. */
export const player = new Player();
