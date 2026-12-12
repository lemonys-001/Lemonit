/** Preview stage: WebGL canvas + transport controls. */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { player } from '../engine/player';
import { formatTime, projectDuration } from '../lib/utils';
import { IconPlay, IconPause, IconPrev, IconNext, IconFilm, IconFrame, IconRotate } from './Icons';
import { GpuError } from './GpuError';
import { StageOverlay } from './StageOverlay';
import { IconCrop, IconMask, IconBrush, IconTarget, IconKeyframe, IconAutoKey } from './Icons';
import { toggleTransformKeyframe } from '../lib/transformActions';
import { hasTransformKeyAt } from '../lib/keyframeNav';
import { markerLabel } from '../lib/markers';

const GUIDE_ORDER = ['none', 'thirds', 'safe', 'both'] as const;
const GUIDE_LABEL = { none: 'Guides off', thirds: 'Rule of thirds', safe: 'Title / action safe', both: 'Thirds + safe areas' } as const;

export function Preview() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const project = useStore((s) => s.project);
  const time = useStore((s) => s.time);
  const playing = useStore((s) => s.playing);
  const setTime = useStore((s) => s.setTime);
  const setPlaying = useStore((s) => s.setPlaying);
  const [fit, setFit] = useState({ w: 640, h: 360 });
  const gpuError = useStore((s) => s.ui.gpuError);
  const gpuRemount = useStore((s) => s.ui.gpuRemount);
  // Bumping this remounts the <canvas>, which is the only reliable way to get a
  // fresh GPU context after one has been lost or refused.
  const [canvasKey, setCanvasKey] = useState(0);
  const pickMode = useStore((s) => s.ui.pickMode);
  const assets = useStore((s) => s.assets);
  const stageTool = useStore((s) => s.ui.stageTool);
  const setUI = useStore((s) => s.setUI);
  const selection = useStore((s) => s.selection);
  const guides = useStore((s) => s.ui.guides);
  const loopPlayback = useStore((s) => s.ui.loopPlayback);
  const autoKey = useStore((s) => s.ui.autoKey);
  const selClip = project.tracks.flatMap((t) => t.clips).find((c) => c.id === selection[0]) ?? null;
  const selLocal = selClip ? Math.max(0, Math.min(selClip.duration, time - selClip.start)) : 0;
  const selInClip = !!selClip && time >= selClip.start && time <= selClip.start + selClip.duration;
  const selKeyed = !!selClip && selInClip && hasTransformKeyAt(selClip, selLocal);

  const onCanvasClick = (e: React.MouseEvent) => {
    if (!pickMode) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const cx = (e.clientX - rect.left) / rect.width;
    const cy = (e.clientY - rect.top) / rect.height;
    const clip = project.tracks.flatMap((t) => t.clips).find((c) => c.id === pickMode.clipId);
    const asset = clip?.assetId ? assets[clip.assetId] : null;
    if (!clip || !asset) return;
    const W = project.settings.width, H = project.settings.height;
    const cw = asset.width * (1 - clip.crop.l - clip.crop.r);
    const ch = asset.height * (1 - clip.crop.t - clip.crop.b);
    const srcAR = cw / ch, projAR = W / H;
    let fitW: number, fitH: number;
    if (srcAR > projAR) { fitW = W; fitH = W / srcAR; } else { fitH = H; fitW = H * srcAR; }
    fitW *= clip.scale; fitH *= clip.scale;
    const centerX = 0.5 + clip.x, centerY = 0.5 + clip.y;
    const left = centerX - fitW / (2 * W), top = centerY - fitH / (2 * H);
    let sx = (cx - left) / (fitW / W);
    let sy = (cy - top) / (fitH / H);
    sx = clip.crop.l + sx * (1 - clip.crop.l - clip.crop.r);
    sy = clip.crop.t + sy * (1 - clip.crop.t - clip.crop.b);
    if (clip.flipH) sx = 1 - sx;
    if (clip.flipV) sy = 1 - sy;
    window.dispatchEvent(new CustomEvent('lemonit-pick', { detail: { x: Math.max(0, Math.min(1, sx)), y: Math.max(0, Math.min(1, sy)) } }));
    useStore.getState().setUI({ pickMode: null });
  };

  const duration = projectDuration(project.tracks);
  const hasContent = project.tracks.some((t) => t.clips.length > 0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    player.attach(canvas);
    return () => player.detach();
  }, [canvasKey]);

  // The player asks for a fresh canvas after a transient GPU reset. Remounting
  // is the only reliable way to get a working context back.
  useEffect(() => {
    if (gpuRemount > 0) setCanvasKey((k) => k + 1);
  }, [gpuRemount]);

  // fit canvas into the stage
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const compute = () => {
      const rect = stage.getBoundingClientRect();
      // Read the stage's real padding instead of hard-coding 2x14px, so the
      // canvas fit follows the spacing scale (and the mobile override).
      const cs = getComputedStyle(stage);
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const availW = rect.width - padX;
      const availH = rect.height - padY;
      const ar = project.settings.width / project.settings.height;
      let w = availW, h = availW / ar;
      if (h > availH) { h = availH; w = availH * ar; }
      setFit({ w: Math.max(80, w), h: Math.max(60, h) });
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [project.settings.width, project.settings.height]);

  const togglePlay = () => {
    if (!playing && time >= duration - 0.01) setTime(0);
    setPlaying(!playing);
  };

  const fps = project.settings.fps;
  const step = (dir: number) => { setPlaying(false); setTime(Math.max(0, Math.min(duration, time + dir / fps))); };

  // Scrubber: click or drag to seek; markers render as ticks.
  const scrubRef = useRef<HTMLDivElement>(null);
  const scrubbing = useRef(false);
  const seekFromClientX = (clientX: number) => {
    const el = scrubRef.current;
    if (!el || duration <= 0) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    setTime(frac * duration);
  };
  const onScrubDown = (e: React.PointerEvent) => {
    scrubbing.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setPlaying(false);
    seekFromClientX(e.clientX);
  };
  const onScrubMove = (e: React.PointerEvent) => { if (scrubbing.current) seekFromClientX(e.clientX); };
  const onScrubUp = (e: React.PointerEvent) => { scrubbing.current = false; try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* ignore */ } };
  const playedPct = duration > 0 ? (time / duration) * 100 : 0;

  return (
    <div className="preview">
      <div className="preview-stage" ref={stageRef}>
        {/* `empty` swaps the raw project background for a theme surface so the
            empty-state copy has guaranteed contrast. The canvas stays mounted
            (visibility only) so the GPU context is never torn down. */}
        <div className={`preview-canvas-wrap ${!hasContent && !gpuError ? 'empty' : ''}`} ref={wrapRef} style={{ width: fit.w, height: fit.h, cursor: pickMode ? 'crosshair' : 'default' }} onClick={onCanvasClick}>
          <canvas key={canvasKey} ref={canvasRef} className="preview-canvas" style={{ width: '100%', height: '100%' }} />
          {hasContent && !gpuError && guides !== 'none' && (
            <div className="preview-guides" aria-hidden="true">
              {(guides === 'thirds' || guides === 'both') && (
                <>
                  <span className="guide-line v" style={{ left: '33.333%' }} />
                  <span className="guide-line v" style={{ left: '66.667%' }} />
                  <span className="guide-line h" style={{ top: '33.333%' }} />
                  <span className="guide-line h" style={{ top: '66.667%' }} />
                </>
              )}
              {(guides === 'safe' || guides === 'both') && (
                <>
                  <span className="guide-safe action" title="Action safe (90%)" />
                  <span className="guide-safe title-safe" title="Title safe (80%)" />
                </>
              )}
            </div>
          )}
          {hasContent && !gpuError && !pickMode && <StageOverlay width={fit.w} height={fit.h} />}
          {pickMode && <div className="badge" style={{ position: 'absolute', bottom: 8, left: '50%', transform: 'translateX(-50%)' }}>Click the object to track</div>}
          {!hasContent && !gpuError && (
            <div className="preview-empty">
              <IconFilm />
              <div>Import media to start editing</div>
              <div className="small faint">Drag files here or use the Edit tab</div>
            </div>
          )}
          {gpuError && <GpuError onRetry={() => setCanvasKey((k) => k + 1)} />}
        </div>
        <div className="preview-badge">
          <span className="badge">{project.settings.width}×{project.settings.height}</span>
          <span className="badge">{fps} fps</span>
        </div>
      </div>
      <div className="scrubber-row">
        <div
          className="scrubber"
          ref={scrubRef}
          role="slider"
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration * 100) / 100}
          aria-valuenow={Math.round(time * 100) / 100}
          tabIndex={0}
          onPointerDown={onScrubDown}
          onPointerMove={onScrubMove}
          onPointerUp={onScrubUp}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
            if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
            if (e.key === 'Home') { e.preventDefault(); setTime(0); }
            if (e.key === 'End') { e.preventDefault(); setTime(duration); }
          }}
        >
          <div className="scrubber-track" />
          <div className="scrubber-fill" style={{ width: `${playedPct}%` }} />
          {project.markers.map((m) => (
            <span key={m.t} className="scrubber-marker"
              style={{ left: `${duration > 0 ? (m.t / duration) * 100 : 0}%`, ...(m.color ? { background: m.color } : {}) }}
              title={markerLabel(m, (t) => formatTime(t, true, fps))} />
          ))}
          <div className="scrubber-handle" style={{ left: `${playedPct}%` }} />
        </div>
      </div>
      <div className="preview-controls">
        <button className="icon-btn" onClick={() => setTime(0)} title="Start (Home)" aria-label="Go to start"><IconPrev /></button>
        <button className="icon-btn" onClick={() => step(-1)} title="Previous frame (←)" aria-label="Previous frame"><IconPrev style={{ opacity: 0.6 }} /></button>
        <button className="play-btn" onClick={togglePlay} title="Play / Pause (Space)"
          aria-label={playing ? 'Pause' : 'Play'} aria-pressed={playing}>
          {playing ? <IconPause /> : <IconPlay />}
        </button>
        <button className="icon-btn" onClick={() => step(1)} title="Next frame (→)" aria-label="Next frame"><IconNext style={{ opacity: 0.6 }} /></button>
        <button className="icon-btn" onClick={() => { setPlaying(false); setTime(duration); }} title="End (End)" aria-label="Go to end"><IconNext /></button>
        <div className="time-display"><b>{formatTime(time, true, fps)}</b> / {formatTime(duration, true, fps)}</div>
        <div className="stage-tools" role="group" aria-label="Canvas tool">
          {([
            { id: 'select', label: 'Select', icon: <IconTarget /> },
            { id: 'crop', label: 'Crop', icon: <IconCrop /> },
            { id: 'mask', label: 'Mask', icon: <IconMask /> },
            { id: 'draw', label: 'Draw', icon: <IconBrush /> },
          ] as const).map((t) => (
            <button key={t.id} className={`icon-btn${stageTool === t.id ? ' active' : ''}`}
              disabled={t.id !== 'select' && t.id !== 'draw' && selection.length === 0}
              onClick={() => setUI({ stageTool: stageTool === t.id ? 'select' : t.id })}
              title={`${t.label} on the frame`} aria-label={`${t.label} tool`} aria-pressed={stageTool === t.id}>
              {t.icon}
            </button>
          ))}
        </div>
        <div className="stage-tools" role="group" aria-label="Keyframes">
          <button className={`icon-btn kf-toggle${selKeyed ? ' active' : ''}`}
            disabled={!selClip || !selInClip}
            onClick={() => selClip && toggleTransformKeyframe(selClip.id)}
            title={selKeyed ? 'Remove keyframe at the playhead (D)' : 'Keyframe position, size, rotation & opacity here (D)'}
            aria-label={selKeyed ? 'Remove keyframe at playhead' : 'Add keyframe at playhead'} aria-pressed={selKeyed}>
            <IconKeyframe />
          </button>
          <button className={`icon-btn${autoKey ? ' active' : ''}`}
            onClick={() => setUI({ autoKey: !autoKey })}
            title={autoKey ? 'Auto-key on: canvas edits record keyframes (Shift+D)' : 'Auto-key off: canvas edits change the whole clip (Shift+D)'}
            aria-label="Auto-key mode" aria-pressed={autoKey}>
            <IconAutoKey />
          </button>
        </div>
        <div className="stage-tools" role="group" aria-label="Preview options">
          <button className={`icon-btn${guides !== 'none' ? ' active' : ''}`}
            onClick={() => setUI({ guides: GUIDE_ORDER[(GUIDE_ORDER.indexOf(guides) + 1) % GUIDE_ORDER.length] })}
            title={`${GUIDE_LABEL[guides]} — click to cycle framing guides`} aria-label={`Framing guides: ${GUIDE_LABEL[guides]}`} aria-pressed={guides !== 'none'}>
            <IconFrame />
          </button>
          <button className={`icon-btn${loopPlayback ? ' active' : ''}`}
            onClick={() => setUI({ loopPlayback: !loopPlayback })}
            title={loopPlayback ? 'Loop playback on' : 'Loop playback off'} aria-label="Loop playback" aria-pressed={loopPlayback}>
            <IconRotate />
          </button>
        </div>
      </div>
    </div>
  );
}
