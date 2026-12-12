/**
 * Multi-track timeline: ruler, playhead, draggable/trimmable clips, snapping,
 * wheel/pinch zoom, drag-drop import, context menu. Pointer-events based so it
 * works with mouse and touch.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import type { Clip, Track } from '../types';
import { clamp, formatTime, projectDuration } from '../lib/utils';
import { keyTimes } from '../lib/keyframeNav';
import { resolveStart } from '../lib/overlap';
import { markerLabel, migrateMarkers } from '../lib/markers';
import { addAssetToTimeline, splitAtPlayhead } from '../lib/actions';
import { TRANSITIONS } from '../lib/defaults';
import { importFiles } from '../engine/media';
import { ensureWaveform } from '../engine/media';
import { getPeaks } from '../db';
import {
  IconSplit, IconTrash, IconRipple, IconCopy, IconZoomIn, IconZoomOut, IconMagnet,
  IconPlus, IconVolume, IconMute, IconEye, IconEyeOff, IconLock, IconUnlock, IconFilm,
  IconMusic, IconText, IconSticker,
} from './Icons';

/** VN-style track-kind glyph shown in the compact track head. */
const TRACK_ICON: Record<Track['kind'], React.ReactNode> = {
  video: <IconFilm />, overlay: <IconSticker />, text: <IconText />, audio: <IconMusic />,
};

const PAD = 200;

/**
 * Track-head width comes from CSS (--track-head-w) because it widens on coarse
 * pointers to fit 44px buttons. Hard-coding 92 here mis-aligned the playhead,
 * ruler ticks and drop indicator by 28px on phones.
 */
function readHeadWidth(): number {
  if (typeof window === 'undefined') return 92;
  const v = getComputedStyle(document.documentElement).getPropertyValue('--track-head-w').trim();
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 92;
}

function useHeadWidth(): number {
  const [w, setW] = useState(readHeadWidth);
  useEffect(() => {
    const update = () => setW(readHeadWidth());
    update();
    window.addEventListener('resize', update);
    const mq = window.matchMedia('(pointer: coarse)');
    mq.addEventListener('change', update);
    return () => { window.removeEventListener('resize', update); mq.removeEventListener('change', update); };
  }, []);
  return w;
}

export function Timeline() {
  const project = useStore((s) => s.project);
  const zoom = useStore((s) => s.zoom);
  const setZoom = useStore((s) => s.setZoom);
  const time = useStore((s) => s.time);
  const setTime = useStore((s) => s.setTime);
  const selection = useStore((s) => s.selection);
  const snapEnabled = useStore((s) => s.ui.snapEnabled);
  const setUI = useStore((s) => s.setUI);
  const scrollRef = useRef<HTMLDivElement>(null);
  const HEAD_W = useHeadWidth();
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const [dropX, setDropX] = useState<number | null>(null);
  const duration = projectDuration(project.tracks);
  const innerWidth = Math.max(duration * zoom + PAD, 800);

  // ---- snapping helpers ----
  const snapPoints = useMemo(() => {
    const pts = [0, time, ...project.markers.map((m) => m.t)];
    for (const t of project.tracks) for (const c of t.clips) { pts.push(c.start, c.start + c.duration); }
    return pts;
  }, [project, time]);

  const snap = useCallback((value: number, ignoreId?: string): number => {
    if (!snapEnabled) return value;
    const threshold = 8 / zoom;
    let best = value, bestDist = threshold;
    for (const p of snapPoints) {
      const d = Math.abs(p - value);
      if (d < bestDist) { best = p; bestDist = d; }
    }
    return best;
  }, [snapEnabled, snapPoints, zoom]);

  // ---- wheel zoom ----
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const cursorX = e.clientX - rect.left + el.scrollLeft - HEAD_W;
        const cursorTime = cursorX / zoom;
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        const newZoom = clamp(zoom * factor, 6, 600);
        setZoom(newZoom);
        requestAnimationFrame(() => {
          el.scrollLeft = cursorTime * newZoom - (e.clientX - rect.left) + HEAD_W;
        });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, setZoom, HEAD_W]);

  // ---- pinch zoom ----
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const onPointerDownCapture = (e: React.PointerEvent) => {
    // track two-finger pinch on the scroll area
    if (e.pointerType === 'touch') {
      const el = scrollRef.current;
      if (!el) return;
      const touches = (e.nativeEvent as PointerEvent);
      void touches;
    }
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const pointers = new Map<number, { x: number }>();
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      pointers.set(e.pointerId, { x: e.clientX });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch.current = { dist: Math.abs(a.x - b.x), zoom: useStore.getState().zoom };
      }
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || !pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX });
      if (pointers.size === 2 && pinch.current) {
        const [a, b] = [...pointers.values()];
        const dist = Math.abs(a.x - b.x);
        const ratio = dist / (pinch.current.dist || 1);
        setZoom(clamp(pinch.current.zoom * ratio, 6, 600));
      }
    };
    const up = (e: PointerEvent) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch.current = null; };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
  }, [setZoom]);

  // ---- marquee multi-select ----
  // Drag on empty track space to rubber-band a selection. Clip drags stop
  // propagation, so this only starts on the background.
  // The box lives in the ref, not in render state: a fast flick can deliver
  // pointerdown/move/up before React re-renders, and reading state at pointerup
  // would then see a stale (null) box and drop the selection.
  const marqueeRef = useRef<{ x0: number; y0: number; additive: boolean; x: number; y: number; w: number; h: number } | null>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const onMarqueeStart = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const host = e.currentTarget as HTMLElement;
    const r = host.getBoundingClientRect();
    const x0 = e.clientX - r.left, y0 = e.clientY - r.top;
    marqueeRef.current = { x0, y0, additive: e.shiftKey, x: x0, y: y0, w: 0, h: 0 };
    setMarquee({ x: x0, y: y0, w: 0, h: 0 });
    try { host.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  };

  const onMarqueeMove = (e: React.PointerEvent) => {
    const m = marqueeRef.current;
    if (!m) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    m.x = Math.min(m.x0, x); m.y = Math.min(m.y0, y);
    m.w = Math.abs(x - m.x0); m.h = Math.abs(y - m.y0);
    setMarquee({ x: m.x, y: m.y, w: m.w, h: m.h });
  };

  const onMarqueeEnd = (e: React.PointerEvent) => {
    const m = marqueeRef.current;
    marqueeRef.current = null;
    const box = m ? { x: m.x, y: m.y, w: m.w, h: m.h } : null;
    setMarquee(null);
    try { (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
    if (!m || !box) return;
    // A click without a drag clears the selection, as in every NLE.
    if (box.w < 4 && box.h < 4) { if (!m.additive) useStore.getState().select([]); return; }
    const host = e.currentTarget as HTMLElement;
    const hostRect = host.getBoundingClientRect();
    const hits: string[] = [];
    for (const el of Array.from(host.querySelectorAll('.clip')) as HTMLElement[]) {
      const cr = el.getBoundingClientRect();
      const cx = cr.left - hostRect.left, cy = cr.top - hostRect.top;
      if (cx < box.x + box.w && cx + cr.width > box.x && cy < box.y + box.h && cy + cr.height > box.y) {
        const id = el.dataset.clipId;
        if (id) hits.push(id);
      }
    }
    useStore.getState().select(hits, m.additive);
  };

  // ---- ruler scrub ----
  const scrubbing = useRef(false);
  const rulerScrub = (e: React.PointerEvent) => {
    const el = scrollRef.current!;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left + el.scrollLeft - HEAD_W;
    setTime(clamp(x / zoom, 0, duration + 5));
  };

  // ---- file / asset drop ----
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    const el = scrollRef.current!;
    const rect = el.getBoundingClientRect();
    setDropX(e.clientX - rect.left + el.scrollLeft - HEAD_W);
  };
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDropX(null);
    const el = scrollRef.current!;
    const rect = el.getBoundingClientRect();
    const t = clamp((e.clientX - rect.left + el.scrollLeft - HEAD_W) / zoom, 0, duration + 60);
    const assetId = e.dataTransfer.getData('application/x-lemonit-asset');
    if (assetId) {
      const asset = useStore.getState().assets[assetId];
      if (asset) addAssetToTimeline(asset, t);
      return;
    }
    if (e.dataTransfer.files?.length) {
      const { added } = await importFiles(e.dataTransfer.files);
      for (const a of added) addAssetToTimeline(a);
    }
  };

  const fitZoom = () => {
    const el = scrollRef.current;
    if (!el || duration <= 0) return;
    setZoom(clamp((el.clientWidth - HEAD_W - 40) / duration, 6, 600));
    el.scrollLeft = 0;
  };

  const selClips = project.tracks.flatMap((t) => t.clips).filter((c) => selection.includes(c.id));

  return (
    <div className="timeline">
      <TimelineOverview scrollRef={scrollRef} tracks={project.tracks} zoom={zoom} headW={HEAD_W} duration={duration} />
      <div className="timeline-toolbar">
        <button className="icon-btn" onClick={splitAtPlayhead} title="Split at playhead (S)" aria-label="Split at playhead"><IconSplit /></button>
        <button className="icon-btn" disabled={!selection.length} onClick={() => useStore.getState().removeClips(selection)} title="Delete (Del)" aria-label="Delete selected clips"><IconTrash /></button>
        {/* Hidden below 860px: both live in the clip context menu and on
            Shift+Del / Ctrl+D, so the toolbar can stay one row. */}
        <button className="icon-btn tl-ripple" disabled={!selection.length} onClick={() => useStore.getState().removeClips(selection, true)} title="Ripple delete (Shift+Del)" aria-label="Ripple delete selected clips"><IconRipple /></button>
        <button className="icon-btn tl-dup" disabled={!selection.length} onClick={() => useStore.getState().duplicateClips(selection)} title="Duplicate (Ctrl+D)" aria-label="Duplicate selected clips"><IconCopy /></button>
        <div className="divider-v" />
        <button className={`icon-btn ${snapEnabled ? 'active' : ''}`} onClick={() => setUI({ snapEnabled: !snapEnabled })}
          title="Snapping" aria-label="Snapping" aria-pressed={snapEnabled}><IconMagnet /></button>
        <div className="spacer" />
        <span className="small faint mono tl-meta">{selClips.length ? `${selClips.length} selected` : formatTime(duration)}</span>
        <div className="divider-v" />
        <button className="icon-btn" onClick={() => setZoom(zoom / 1.3)} title="Zoom out (-)" aria-label="Zoom out"><IconZoomOut /></button>
        <button className="icon-btn" onClick={fitZoom} title="Fit timeline" aria-label="Fit timeline to width"><span className="small" style={{ fontWeight: 'var(--fw-strong)' }}>Fit</span></button>
        <button className="icon-btn" onClick={() => setZoom(zoom * 1.3)} title="Zoom in (+)" aria-label="Zoom in"><IconZoomIn /></button>
        <AddTrackButton />
      </div>

      <div
        className="timeline-scroll"
        ref={scrollRef}
        onPointerDownCapture={onPointerDownCapture}
        onDragOver={onDragOver}
        onDragLeave={() => setDropX(null)}
        onDrop={onDrop}
      >
        <div className="timeline-inner" style={{ width: innerWidth + HEAD_W }}>
          {/* ruler */}
          <div
            className="ruler"
            style={{ width: innerWidth + HEAD_W }}
            onPointerDown={(e) => { scrubbing.current = true; try { (e.target as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ } rulerScrub(e); }}
            onPointerMove={(e) => { if (scrubbing.current) rulerScrub(e); }}
            onPointerUp={() => { scrubbing.current = false; }}
          >
            <RulerTicks zoom={zoom} width={innerWidth} duration={duration} />
            {project.markers.map((m) => (
              <button
                key={m.t}
                className={`marker-flag${m.name ? ' named' : ''}`}
                style={{ left: HEAD_W + m.t * zoom, ...(m.color ? { background: m.color } : {}) }}
                title={`${markerLabel(m, (t) => formatTime(t))} — click to jump, right-click to remove`}
                aria-label={markerLabel(m, (t) => formatTime(t))}
                data-marker-t={m.t}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); useStore.getState().setTime(m.t); }}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); useStore.getState().removeMarker(m.t); }}
              />
            ))}
          </div>

          {/* tracks */}
          <div
            className="tracks"
            onPointerDown={onMarqueeStart}
            onPointerMove={onMarqueeMove}
            onPointerUp={onMarqueeEnd}
            onPointerCancel={onMarqueeEnd}
          >
            {project.tracks.map((track) => (
              <TrackRow key={track.id} track={track} zoom={zoom} snap={snap} setSnapLine={setSnapLine} />
            ))}
            {marquee && (
              <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} aria-hidden />
            )}
          </div>

          {/* playhead */}
          <div className="playhead" style={{ left: HEAD_W + time * zoom }}>
            <div
              className="playhead-handle"
              onPointerDown={(e) => { scrubbing.current = true; try { (e.target as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ } }}
              onPointerMove={(e) => { if (scrubbing.current) rulerScrub(e); }}
              onPointerUp={() => { scrubbing.current = false; }}
            />
          </div>
          {snapLine !== null && <div className="snap-line" style={{ left: HEAD_W + snapLine * zoom }} />}
          {dropX !== null && <div className="drop-indicator" style={{ left: HEAD_W + dropX }} />}
        </div>

        {/* Outside .timeline-inner: that element is >=800px wide, so a hint
            inside it centred at x~492 on a 390px phone and only "Drop" was
            visible. Here it centres in the scroll viewport instead. */}
        {project.tracks.every((t) => t.clips.length === 0) && (
          <div className="timeline-empty">
            {/* One block child: a flex container would split the sentence into
                anonymous items and defeat text-wrap. "Edit tab" is kept whole so
                a narrow timeline cannot orphan the word "tab" on its own line. */}
            <span className="te-copy">
              Drop media here, or import from the <span className="nowrap">Edit tab</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * VN-style overview strip: a miniature of the whole timeline with a draggable
 * viewport window. Click or drag to scroll the main timeline. Pure navigation —
 * it renders no `.clip` nodes, so selection/automation are unaffected.
 */
function TimelineOverview({ scrollRef, tracks, zoom, headW, duration }: {
  scrollRef: React.RefObject<HTMLDivElement>;
  tracks: Track[]; zoom: number; headW: number; duration: number;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ left: 0, width: 0, total: 1 });
  const [barW, setBarW] = useState(0);
  const dragging = useRef(false);

  useEffect(() => {
    const el = scrollRef.current, bar = barRef.current;
    if (!el || !bar) return;
    const update = () => {
      setView({ left: el.scrollLeft, width: el.clientWidth, total: Math.max(1, el.scrollWidth) });
      setBarW(bar.clientWidth);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el); ro.observe(bar);
    return () => { el.removeEventListener('scroll', update); ro.disconnect(); };
  }, [scrollRef, zoom, duration, headW, tracks]);

  // Always render the bar so its width can be measured; collapse it when the
  // project is empty. Returning null here would mean barRef never attaches and
  // barW could never become non-zero.
  const active = duration > 0 && barW > 0;
  const scale = barW / view.total;
  const winLeft = view.left * scale;
  const winW = Math.max(14, view.width * scale);

  const scrollTo = (clientX: number) => {
    const el = scrollRef.current, bar = barRef.current;
    if (!el || !bar) return;
    const rect = bar.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    el.scrollLeft = frac * view.total - el.clientWidth / 2;
  };

  return (
    <div
      className={`tl-overview ${active ? '' : 'empty'}`}
      ref={barRef}
      role="scrollbar"
      aria-label="Timeline overview"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(view.left / Math.max(1, zoom))}
      tabIndex={active ? 0 : -1}
      onPointerDown={(e) => { if (!active) return; dragging.current = true; try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ } scrollTo(e.clientX); }}
      onPointerMove={(e) => { if (dragging.current) scrollTo(e.clientX); }}
      onPointerUp={() => { dragging.current = false; }}
      onPointerCancel={() => { dragging.current = false; }}
      onKeyDown={(e) => {
        const el = scrollRef.current; if (!el || !active) return;
        if (e.key === 'ArrowLeft') { e.preventDefault(); el.scrollLeft -= 80; }
        if (e.key === 'ArrowRight') { e.preventDefault(); el.scrollLeft += 80; }
      }}
    >
      {active && (
        <>
          <div className="tl-ov-lanes" aria-hidden>
            {tracks.map((tr) => (
              <div className="tl-ov-lane" key={tr.id}>
                {tr.clips.map((c) => (
                  <span key={c.id} className={`tl-ov-clip ${tr.kind}`} style={{ left: (headW + c.start * zoom) * scale, width: Math.max(2, c.duration * zoom * scale) }} />
                ))}
              </div>
            ))}
          </div>
          <div className="tl-ov-window" style={{ left: winLeft, width: winW }} aria-hidden />
        </>
      )}
    </div>
  );
}

function RulerTicks({ zoom, width, duration }: { zoom: number; width: number; duration: number }) {
  const headW = useHeadWidth();
  const ticks = useMemo(() => {
    // choose a "nice" step so labels are ~70px apart
    const target = 70 / zoom;
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const step = steps.find((s) => s >= target) ?? 600;
    const out: { t: number; major: boolean }[] = [];
    for (let t = 0; t <= duration + step; t += step) {
      out.push({ t, major: Math.round(t / step) % 5 === 0 });
    }
    return out;
  }, [zoom, duration]);
  return (
    <>
      {ticks.map((tick) => (
        <div key={tick.t} className={`ruler-tick ${tick.major ? 'major' : ''}`} style={{ left: headW + tick.t * zoom }}>
          {tick.major ? formatTime(tick.t) : ''}
        </div>
      ))}
    </>
  );
}

function AddTrackButton() {
  const [open, setOpen] = useState(false);
  const addTrack = useStore((s) => s.addTrack);
  return (
    <div className="tl-add" style={{ position: 'relative' }}>
      <button className="icon-btn" onClick={() => setOpen(!open)} title="Add track" aria-label="Add track" aria-expanded={open}><IconPlus /></button>
      {open && (
        <div className="ctx-menu" style={{ position: 'absolute', right: 0, top: 38 }}>
          {(['video', 'overlay', 'text', 'audio'] as const).map((k) => (
            <button key={k} className="ctx-item" onClick={() => { addTrack(k); setOpen(false); }}>
              <IconFilm /> {k[0].toUpperCase() + k.slice(1)} track
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Removing a track takes its clips with it — confirm and name the count. */
function askRemoveTrack(track: Track) {
  const n = track.clips.length;
  const remove = () => useStore.getState().removeTrack(track.id);
  if (n === 0) { remove(); return; }
  useStore.getState().askConfirm({
    title: 'Remove track?',
    body: `"${track.name}" and its ${n} clip${n === 1 ? '' : 's'} will be removed from the timeline. You can undo this with Ctrl+Z.`,
    confirmLabel: 'Remove track',
    danger: true,
    onConfirm: remove,
  });
}

function TrackRow({ track, zoom, snap, setSnapLine }: {
  track: Track; zoom: number;
  snap: (v: number, ignoreId?: string) => number;
  setSnapLine: (v: number | null) => void;
}) {
  const toggleTrack = useStore((s) => s.toggleTrack);
  const removeTrack = useStore((s) => s.removeTrack);
  const laneRef = useRef<HTMLDivElement>(null);

  return (
    <div className={`track ${track.kind} ${track.locked ? 'locked' : ''} ${track.hidden ? 'hidden-track' : ''}`}>
      <div className="track-head">
        <span className="tname" title={track.name}><span className="ticon" aria-hidden>{TRACK_ICON[track.kind]}</span>{track.name}</span>
        <div className="tbtns">
          {track.kind !== 'text' && (
            <button className={`icon-btn ${track.muted ? 'active' : ''}`} onClick={() => toggleTrack(track.id, 'muted')}
              title="Mute" aria-label={`${track.muted ? 'Unmute' : 'Mute'} ${track.name}`} aria-pressed={track.muted}>
              {track.muted ? <IconMute /> : <IconVolume />}
            </button>
          )}
          {track.kind !== 'audio' && (
            <button className={`icon-btn ${track.hidden ? 'active' : ''}`} onClick={() => toggleTrack(track.id, 'hidden')}
              title="Hide" aria-label={`${track.hidden ? 'Show' : 'Hide'} ${track.name}`} aria-pressed={track.hidden}>
              {track.hidden ? <IconEyeOff /> : <IconEye />}
            </button>
          )}
          <button className={`icon-btn ${track.locked ? 'active' : ''}`} onClick={() => toggleTrack(track.id, 'locked')}
            title="Lock" aria-label={`${track.locked ? 'Unlock' : 'Lock'} ${track.name}`} aria-pressed={track.locked}>
            {track.locked ? <IconLock /> : <IconUnlock />}
          </button>
          <button className="icon-btn" onClick={() => askRemoveTrack(track)} title="Remove track" aria-label={`Remove ${track.name}`}><IconTrash /></button>
        </div>
      </div>
      <div className="track-lane" ref={laneRef}>
        {track.clips.map((clip) => (
          <ClipView key={clip.id} clip={clip} track={track} zoom={zoom} snap={snap} setSnapLine={setSnapLine} laneRef={laneRef} />
        ))}
      </div>
    </div>
  );
}

/**
 * Keyframe diamonds on a clip: one per unique key time. Click jumps the
 * playhead to the key; drag retimes every property keyed there. The drag shows
 * a ghost and commits once on release, so the button never remounts mid-drag
 * and the whole retime is a single undo step.
 */
function KeyframeDiamonds({ clip, zoom, width }: { clip: Clip; zoom: number; width: number }) {
  const times = useMemo(() => keyTimes(clip).slice(0, 12), [clip]);
  const dragRef = useRef<{ i: number; t0: number; px: number; last: number; moved: boolean } | null>(null);
  const [ghost, setGhost] = useState<{ i: number; t: number } | null>(null);
  if (!times.length) return null;
  return (
    <>
      {times.map((t, i) => {
        const shown = ghost?.i === i ? ghost.t : t;
        return (
          <button
            key={i}
            className="kf-diamond"
            style={{ left: clamp(shown * zoom, 2, width - 8) }}
            title={`Keyframe at ${formatTime(t, true)} — drag to move, click to jump`}
            aria-label={`Keyframe at ${formatTime(t, true)}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              useStore.getState().select([clip.id]);
              try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ }
              dragRef.current = { i, t0: t, px: e.clientX, last: t, moved: false };
            }}
            onPointerMove={(e) => {
              const d = dragRef.current;
              if (!d || d.i !== i) return;
              const dx = e.clientX - d.px;
              if (!d.moved && Math.abs(dx) < 3) return;
              d.moved = true;
              d.last = clamp(d.t0 + dx / zoom, 0, clip.duration);
              setGhost({ i, t: d.last });
            }}
            onPointerUp={(e) => {
              const d = dragRef.current;
              dragRef.current = null;
              setGhost(null);
              try { (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); } catch { /* noop */ }
              if (!d) return;
              if (d.moved) useStore.getState().moveKeyframe(clip.id, d.t0, d.last, true);
              else { useStore.getState().setPlaying(false); useStore.getState().setTime(clip.start + d.t0); }
            }}
            onPointerCancel={() => { dragRef.current = null; setGhost(null); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault(); e.stopPropagation();
                useStore.getState().setPlaying(false);
                useStore.getState().setTime(clip.start + t);
              }
            }}
          />
        );
      })}
    </>
  );
}

function ClipView({ clip, track, zoom, snap, setSnapLine, laneRef }: {
  clip: Clip; track: Track; zoom: number;
  snap: (v: number, ignoreId?: string) => number;
  setSnapLine: (v: number | null) => void;
  laneRef: React.RefObject<HTMLDivElement>;
}) {
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const setUI = useStore((s) => s.setUI);
  const assets = useStore((s) => s.assets);
  const asset = clip.assetId ? assets[clip.assetId] : null;
  const selected = selection.includes(clip.id);
  const drag = useRef<{ mode: 'move' | 'left' | 'right'; startX: number; startY: number; origStart: number; origDur: number; origIn: number; moved: boolean; roll: boolean; neighbourId: string | null; neighbourStart: number; neighbourDur: number; neighbourIn: number } | null>(null);
  /** Where the pointer wants the clip, and whether that spot is taken. */
  const [drop, setDrop] = useState<{ left: number; width: number; blocked: boolean; overwrite: boolean } | null>(null);
  const longPress = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearLongPress = useCallback(() => {
    if (longPress.current !== null) { clearTimeout(longPress.current); longPress.current = null; }
  }, []);
  useEffect(() => clearLongPress, [clearLongPress]);
  const [wave, setWave] = useState<Float32Array | null>(null);
  const [dragging, setDragging] = useState(false);
  const [transOpen, setTransOpen] = useState(false);

  useEffect(() => {
    if (asset && (asset.kind === 'audio' || (asset.kind === 'video' && track.kind === 'audio'))) {
      let alive = true;
      void ensureWaveform(asset).then(() => getPeaks(asset.id)).then((p) => { if (alive && p) setWave(p); });
      return () => { alive = false; };
    }
  }, [asset, track.kind]);

  const left = clip.start * zoom;
  const width = Math.max(8, clip.duration * zoom);

  const onPointerDown = (e: React.PointerEvent, mode: 'move' | 'left' | 'right') => {
    if (track.locked) return;
    e.stopPropagation();
    try { (e.target as HTMLElement).setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    select([clip.id], e.shiftKey);
    useStore.getState().beginHistory();
    // Alt-drag on a trim handle is a roll edit: the cut point moves and the
    // neighbouring clip absorbs the difference, so the total length is kept.
    const roll = e.altKey && mode !== 'move';
    let neighbourId: string | null = null, neighbourStart = 0, neighbourDur = 0, neighbourIn = 0;
    if (roll) {
      const edge = mode === 'right' ? clip.start + clip.duration : clip.start;
      const nb = track.clips.find((c) => c.id !== clip.id && Math.abs((mode === 'right' ? c.start : c.start + c.duration) - edge) < 0.05);
      if (nb) { neighbourId = nb.id; neighbourStart = nb.start; neighbourDur = nb.duration; neighbourIn = nb.in; }
    }
    drag.current = { mode, startX: e.clientX, startY: e.clientY, origStart: clip.start, origDur: clip.duration, origIn: clip.in, moved: false, roll: roll && !!neighbourId, neighbourId, neighbourStart, neighbourDur, neighbourIn };
    setDragging(true);

    // Long-press opens the clip menu on touch. Ripple delete and Duplicate left
    // the mobile toolbar to keep it one row, and touch has no right-click, so
    // without this they would be unreachable on a phone.
    clearLongPress();
    if (e.pointerType === 'touch' && mode === 'move') {
      const { clientX: x, clientY: y } = e;
      longPress.current = setTimeout(() => {
        longPress.current = null;
        drag.current = null;
        setDragging(false);
        setSnapLine(null);
        setDrop(null);
        setUI({ contextMenu: { x, y, clipId: clip.id, viaTouch: true } });
      }, 500);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.startX) / zoom;
    if (Math.abs(e.clientX - d.startX) > 3 || Math.abs(e.clientY - d.startY) > 3) {
      d.moved = true;
      clearLongPress(); // a drag is not a long-press
    }
    const s = useStore.getState();
    const mediaDur = asset?.duration ?? Infinity;

    if (d.mode === 'move') {
      const newStart = Math.max(0, d.origStart + dx);
      // vertical track targeting via DOM order
      let targetTrack = track;
      const trackEls = Array.from(document.querySelectorAll('.track')) as HTMLElement[];
      for (const te of trackEls) {
        const r = te.getBoundingClientRect();
        if (e.clientY >= r.top && e.clientY <= r.bottom) {
          const idx = trackEls.indexOf(te);
          const t = s.project.tracks[idx];
          if (t && !t.locked && compatible(t.kind, track.kind, clip)) targetTrack = t;
          break;
        }
      }
      const snapped = snap(newStart, clip.id);
      if (snapped !== newStart) setSnapLine(snapped); else setSnapLine(null);
      // A track is one lane. Show where the pointer is asking to drop, and
      // whether that range is already taken, before the store clamps it.
      const others = targetTrack.clips.filter((c) => c.id !== clip.id);
      const refStart = targetTrack.id === track.id ? d.origStart : clip.start;
      const overwrite = e.shiftKey;
      const resolved = overwrite ? snapped : resolveStart(others, refStart, d.origDur, snapped, clip.duration);
      const blocked = !overwrite && Math.abs(resolved - snapped) > 0.005;
      setDrop({ left: snapped * zoom, width, blocked, overwrite });
      s.moveClip(clip.id, snapped, targetTrack.id, false, overwrite ? 'overwrite' : 'resolve');
    } else if (d.mode === 'left') {
      let delta = dx;
      const minDelta = -d.origStart; // start >= 0
      const maxDelta = d.origDur - 0.1;
      // source in bounds
      if (!clip.reversed && asset && asset.kind !== 'image') {
        delta = Math.max(delta, -d.origIn / clip.speed);
      }
      delta = clamp(delta, minDelta, maxDelta);
      let newStart = snap(d.origStart + delta, clip.id);
      delta = newStart - d.origStart;
      if (Math.abs(newStart - (d.origStart + dx)) > 0.001) setSnapLine(newStart); else setSnapLine(null);
      const newIn = d.origIn + delta * clip.speed;
      if (d.roll && d.neighbourId) {
        // Roll: give the neighbour exactly what this clip takes.
        const nbDelta = delta;
        const nbDur = d.neighbourDur + nbDelta;
        if (nbDur > 0.1) {
          s.updateClip(d.neighbourId, { duration: nbDur, in: Math.max(0, d.neighbourIn + nbDelta * clip.speed) }, false);
        } else return;
      } else {
        const prev = track.clips.filter((c) => c.id !== clip.id && c.start + c.duration <= d.origStart + 0.001);
        const limit = prev.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
        if (newStart < limit) return;
      }
      s.updateClip(clip.id, { start: newStart, duration: d.origDur - delta, in: Math.max(0, newIn) }, false);
    } else {
      let newDur = Math.max(0.1, d.origDur + dx);
      if (asset && asset.kind !== 'image' && !clip.reversed) {
        newDur = Math.min(newDur, (mediaDur - d.origIn) / clip.speed);
      }
      const endSnap = snap(d.origStart + newDur, clip.id);
      if (Math.abs(endSnap - (d.origStart + newDur)) < 8 / zoom) {
        newDur = endSnap - d.origStart;
        setSnapLine(endSnap);
      } else setSnapLine(null);
      if (d.roll && d.neighbourId) {
        const nbDelta = newDur - d.origDur;
        const nbDur = d.neighbourDur - nbDelta;
        if (nbDur > 0.1) {
          s.updateClip(d.neighbourId, { start: d.neighbourStart + nbDelta, duration: nbDur, in: Math.max(0, d.neighbourIn + nbDelta * clip.speed) }, false);
        } else return;
      } else {
        const next = track.clips.filter((c) => c.id !== clip.id && c.start >= d.origStart + d.origDur - 0.001);
        const limit = next.reduce((m, c) => Math.min(m, c.start), Infinity);
        if (d.origStart + newDur > limit) newDur = limit - d.origStart;
      }
      s.updateClip(clip.id, { duration: Math.max(0.1, newDur) }, false);
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    clearLongPress();
    if (drag.current && !drag.current.moved && drag.current.mode === 'move') {
      // simple click already selected
    }
    drag.current = null;
    setDragging(false);
    setSnapLine(null);
    setDrop(null);
    try { (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
  };

  const onPointerCancel = () => { clearLongPress(); };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    select([clip.id]);
    setUI({ contextMenu: { x: e.clientX, y: e.clientY, clipId: clip.id } });
  };

  const thumbs = asset?.thumb && track.kind !== 'audio' ? Math.max(1, Math.ceil(width / 90)) : 0;

  return (
    <>
    {drop && (
      <div
        className={`drop-ghost ${drop.blocked ? 'blocked' : ''} ${drop.overwrite ? 'overwrite' : ''}`}
        style={{ left: drop.left, width }}
        aria-hidden
      >
        <span className="dg-hint">
          {drop.overwrite ? 'Overwrite' : drop.blocked ? 'Taken — hold Shift to overwrite' : 'Drop here'}
        </span>
      </div>
    )}
    /* A clip is a *container* holding the trim handles and the transition
       button, so it cannot be role="button" — axe reports nested-interactive
       when a button contains buttons. It stays focusable, keeps its own keys,
       and announces as a group. */
    <div
      className={`clip ${track.kind} ${selected ? 'selected' : ''} ${dragging ? 'dragging' : ''}`}
      style={{ left, width }}
      data-clip-id={clip.id}
      role="group"
      tabIndex={0}
      aria-current={selected ? 'true' : undefined}
      aria-label={`${clip.name}, ${formatTime(clip.duration)}, on ${track.name}`}
      onPointerDown={(e) => onPointerDown(e, 'move')}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select([clip.id], e.shiftKey); }
        else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); useStore.getState().removeClips([clip.id], e.shiftKey); }
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          // Nudge the clip by one frame (Shift = 1s) instead of moving the playhead.
          e.preventDefault();
          const fps = useStore.getState().project.settings.fps;
          const step = (e.shiftKey ? 1 : 1 / fps) * (e.key === 'ArrowLeft' ? -1 : 1);
          useStore.getState().moveClip(clip.id, Math.max(0, clip.start + step), track.id);
        }
      }}
      title={clip.name}
    >
      <div className="clip-tag" style={{ background: clip.colorTag }} />
      {thumbs > 0 && asset?.thumb && (
        <div className="clip-thumbs">
          {Array.from({ length: thumbs }).map((_, i) => <img key={i} src={asset.thumb!} alt="" draggable={false} />)}
        </div>
      )}
      {wave && <Waveform peaks={wave} width={width} />}
      <div className="clip-body">
        <span className="clip-name">{clip.text ? clip.text.content.slice(0, 30) : clip.draw ? `${clip.name} (${clip.draw.strokes.length})` : clip.name}</span>
        <span className="clip-meta">
          {clip.speed !== 1 && `${clip.speed}× `}{clip.reversed && '↩ '}
          {formatTime(clip.duration)}
        </span>
      </div>
      {clip.transitionOut && <div className="transition-badge" title={`Transition: ${clip.transitionOut.type}`}>⇄</div>}
      <KeyframeDiamonds clip={clip} zoom={zoom} width={width} />
      {!track.locked && track.kind !== 'audio' && (
        <button
          className={`trans-handle ${clip.transitionOut ? 'set' : ''}`}
          title={clip.transitionOut ? `Transition: ${clip.transitionOut.type} — click to change` : 'Add a transition into the next clip'}
          aria-label={`Transition from ${clip.name}`}
          aria-expanded={transOpen}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); select([clip.id]); setTransOpen((v) => !v); }}
        >⇄</button>
      )}
      {transOpen && (
        <div className="trans-menu" role="menu" onPointerDown={(e) => e.stopPropagation()}>
          {TRANSITIONS.map((t) => (
            <button key={t.id} role="menuitem" className={`ctx-item ${clip.transitionOut?.type === t.id ? 'active' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                useStore.getState().updateClip(clip.id, { transitionOut: { type: t.id, duration: clip.transitionOut?.duration ?? 0.6 } });
                setTransOpen(false);
              }}>{t.label}</button>
          ))}
          <button role="menuitem" className="ctx-item" onClick={(e) => {
            e.stopPropagation();
            useStore.getState().updateClip(clip.id, { transitionOut: null });
            setTransOpen(false);
          }}>None</button>
        </div>
      )}
      {!track.locked && (
        <>
          <div className="trim-handle left" title="Drag to trim · Alt-drag to roll the cut" onPointerDown={(e) => onPointerDown(e, 'left')} onPointerMove={onPointerMove} onPointerUp={onPointerUp} />
          <div className="trim-handle right" title="Drag to trim · Alt-drag to roll the cut" onPointerDown={(e) => onPointerDown(e, 'right')} onPointerMove={onPointerMove} onPointerUp={onPointerUp} />
        </>
      )}
    </div>
    </>
  );
}

function compatible(targetKind: string, sourceKind: string, clip: Clip): boolean {
  if (clip.text) return targetKind === 'text';
  // Drawings are raster overlays; they belong on an overlay lane, not a text lane.
  if (clip.draw) return targetKind === 'overlay';
  if (targetKind === 'audio') return sourceKind === 'audio' || sourceKind === 'video';
  if (targetKind === 'text') return false;
  return targetKind === 'video' || targetKind === 'overlay';
}

function Waveform({ peaks, width }: { peaks: Float32Array; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const h = 44;
    c.width = Math.max(8, Math.floor(width));
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, h);
    // VN-style light lavender waveform over the purple audio lane.
    ctx.fillStyle = 'rgba(196, 181, 253, 0.9)';
    const n = peaks.length;
    for (let x = 0; x < c.width; x++) {
      const idx = Math.floor((x / c.width) * n);
      const v = peaks[idx] ?? 0;
      const bh = Math.max(1, v * h * 0.9);
      ctx.fillRect(x, (h - bh) / 2, 1, bh);
    }
  }, [peaks, width]);
  return <canvas ref={ref} className="waveform" style={{ width: '100%', height: '100%' }} />;
}
