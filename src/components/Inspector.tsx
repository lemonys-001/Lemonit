/** Contextual inspector for the selected clip. */
import { useEffect, useRef, useState } from 'react';
import { useStore, useSelectedClips } from '../state/store';
import { getMedia, putMedia } from '../db';
import { getMediaURL } from '../engine/media';
import type { Clip, KeyframeProp, CurvePoint, Ease } from '../types';
import { FILTER_PRESETS, defaultPerspective } from '../lib/defaults';
import { fontChoices } from '../lib/fonts';
import { setSelectedSpeed, reverseSelected, detachAudio, splitAtPlayhead, trimStartToPlayhead, trimEndToPlayhead, repeatSelected } from '../lib/actions';
import { fitPatch, fillPatch } from '../lib/frameFit';
import type { PerspectiveSettings } from '../types';

const CORNER_LABEL = { tl: 'Top left', tr: 'Top right', br: 'Bottom right', bl: 'Bottom left' } as const;

/** One-tap perspective looks, in the spirit of a traditional NLE. */
const PERSPECTIVE_PRESETS: { label: string; patch: Partial<PerspectiveSettings> }[] = [
  { label: 'Flat', patch: { tiltX: 0, tiltY: 0, pin: { tl: [0, 0], tr: [0, 0], br: [0, 0], bl: [0, 0] } } },
  { label: 'Tilt back', patch: { tiltX: 28, tiltY: 0 } },
  { label: 'Tilt left', patch: { tiltX: 0, tiltY: -30 } },
  { label: 'Tilt right', patch: { tiltX: 0, tiltY: 30 } },
  { label: 'Keystone', patch: { tiltX: 0, tiltY: 0, pin: { tl: [-0.14, 0], tr: [0.14, 0], br: [0, 0], bl: [0, 0] } } },
  { label: 'Skew', patch: { tiltX: 0, tiltY: 0, pin: { tl: [0.12, -0.06], tr: [0.12, 0.06], br: [-0.12, 0.06], bl: [-0.12, -0.06] } } },
];
import { clamp, formatTime } from '../lib/utils';
import { Slider, InspRow, Section, Segmented, ColorField, Toggle, Field } from './ui';
import { CROP_RATIOS, clampCrop } from '../lib/geometry';
import { MOTION_PRESETS, motionKeyframes } from '../lib/motion';
import { applyCropAspect } from './StageOverlay';
import { IconCrop, IconMask } from './Icons';
import { CurvesEditor } from './CurvesEditor';
import { IconSplit, IconCopy, IconTrash, IconMusic, IconKeyframe, IconFreeze, IconRotate } from './Icons';
import { freezeFrameAtPlayhead } from '../lib/actions';

export function Inspector() {
  const selected = useSelectedClips();
  const clip = selected[0];
  const assets = useStore((s) => s.assets);
  const setUI = useStore((s) => s.setUI);
  const stageTool = useStore((s) => s.ui.stageTool);
  const cropAspect = useStore((s) => s.ui.cropAspect);
  const pro = useStore((s) => s.ui.skillLevel) === 'pro';
  const settings = useStore((s) => s.project.settings);
  if (!clip) return null;
  const asset = clip.assetId ? assets[clip.assetId] : null;
  const isMedia = !!asset && asset.kind !== 'image';
  // A clip whose IndexedDB blob is gone (cleared storage, another device, a
  // .lemonit opened without its media) used to render black frames silently.
  // The Settings tab had a bulk relink; this is the per-clip entry point that
  // sits where the user is looking.
  const missingRef = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!clip.assetId || !asset || asset.kind === 'lut') { setMissing(false); return () => { alive = false; }; }
    void getMedia(clip.assetId).then((b) => { if (alive) setMissing(!b || b.size === 0); }).catch(() => { if (alive) setMissing(true); });
    return () => { alive = false; };
  }, [clip.assetId, asset]);
  const isVideo = asset?.kind === 'video';
  // Audio has no frame, so Transform/Perspective/Color/Mask/Ken Burns cannot
  // do anything to it. Offering them made a WAV clip look editable in ways
  // that silently did nothing. Audio clips get the audio sections only.
  const isAudioOnly = asset?.kind === 'audio';
  const visual = !isAudioOnly && !clip.text;
  const update = (patch: Partial<Clip>, history = true) => useStore.getState().updateClip(clip.id, patch, history);
  const updateColor = (patch: Partial<Clip['color']>, history = true) => useStore.getState().updateClipColor(clip.id, patch, history);
  const updatePersp = (patch: Partial<PerspectiveSettings>, history = true) =>
    update({ perspective: { ...clip.perspective, ...patch } }, history);
  const updatePin = (corner: 'tl' | 'tr' | 'br' | 'bl', axis: 0 | 1, v: number) => {
    const next: [number, number] = [...clip.perspective.pin[corner]] as [number, number];
    next[axis] = v;
    updatePersp({ pin: { ...clip.perspective.pin, [corner]: next } }, false);
  };

  return (
    <aside className="inspector">
      <div className="inspector-head">
        <strong style={{ fontSize: 'var(--fs-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{clip.text ? 'Text' : clip.name}</strong>
        <button className="icon-btn" onClick={() => setUI({ inspectorOpen: false })} title="Hide inspector" aria-label="Hide inspector">✕</button>
      </div>
      <div className="inspector-body">
        {missing && (
          <div className="warn-box" role="alert" style={{ marginBottom: 8 }}>
            <b>Media missing</b>
            <p className="small" style={{ margin: '4px 0' }}>
              {asset ? `“${asset.name}” is not stored on this device.` : 'This clip has no media.'} Re-link the
              file and every clip using it is fixed at once.
            </p>
            <input ref={missingRef} type="file" hidden accept="video/*,audio/*,image/*"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file || !clip.assetId) return;
                await putMedia(clip.assetId, file);
                useStore.getState().updateAsset(clip.assetId, { size: file.size, mime: file.type || asset?.mime || '' });
                await getMediaURL(clip.assetId).catch(() => undefined);
                setMissing(false);
                useStore.getState().toast(`Re-linked ${file.name}`, 'success');
              }} />
            <button className="btn sm" onClick={() => missingRef.current?.click()}>Re-link file…</button>
          </div>
        )}
        {/* quick actions */}
        <div className="row" style={{ gap: 4, marginBottom: 8, flexWrap: 'wrap' }}>
          <button className="btn sm ghost" onClick={splitAtPlayhead} title="Split" aria-label="Split at playhead"><IconSplit style={{ width: 14, height: 14 }} /></button>
          <button className="btn sm ghost" onClick={() => useStore.getState().duplicateClips([clip.id])} title="Duplicate" aria-label="Duplicate clip"><IconCopy style={{ width: 14, height: 14 }} /></button>
          <button className="btn sm ghost" onClick={() => repeatSelected(2)} title="Repeat ×2 (loop)" aria-label="Repeat clip twice"><IconRotate style={{ width: 14, height: 14 }} /></button>
          {isVideo && <button className="btn sm ghost" onClick={() => void freezeFrameAtPlayhead()} title="Freeze frame" aria-label="Freeze frame"><IconFreeze style={{ width: 14, height: 14 }} /></button>}
          {isVideo && asset?.hasAudio && <button className="btn sm ghost" onClick={() => detachAudio(clip.id)} title="Detach audio" aria-label="Detach audio"><IconMusic style={{ width: 14, height: 14 }} /></button>}
          <button className="btn sm ghost danger" onClick={() => useStore.getState().removeClips([clip.id])} title="Delete" aria-label="Delete clip"><IconTrash style={{ width: 14, height: 14 }} /></button>
        </div>

        {/* Trim by number as well as by dragging: on a phone a short clip is
            narrower than two 44px handles, so the edge grips cannot be the
            only way to trim. */}
        <Section title="Trim" defaultOpen={false}>
          <InspRow label="Start">
            <Slider value={clip.start} min={0} max={Math.max(60, clip.start + 60)} step={1 / 30}
              onChange={(v) => useStore.getState().moveClip(clip.id, v, clip.trackId, false)}
              format={(v) => formatTime(v)} />
          </InspRow>
          <InspRow label="Duration">
            <Slider value={clip.duration} min={0.1} max={Math.max(60, clip.duration + 60)} step={1 / 30}
              onChange={(v) => update({ duration: Math.max(0.1, v) }, false)}
              format={(v) => formatTime(v)} />
          </InspRow>
          {isMedia && (
            <InspRow label="Source in">
              <Slider value={clip.in} min={0} max={Math.max(0.1, (asset?.duration ?? 1) - 0.1)} step={1 / 30}
                onChange={(v) => update({ in: clamp(v, 0, Math.max(0, (asset?.duration ?? 1) - 0.1)) }, false)}
                format={(v) => formatTime(v)} />
            </InspRow>
          )}
          <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
            <button className="btn sm" onClick={trimStartToPlayhead} title="Trim the clip's start to the playhead">Trim in</button>
            <button className="btn sm" onClick={trimEndToPlayhead} title="Trim the clip's end to the playhead">Trim out</button>
          </div>
        </Section>

        {/* text */}
        {clip.text && (
          <Section title="Text" defaultOpen>
            <Field label="Content">
              <textarea className="input" value={clip.text.content} rows={2} onChange={(e) => update({ text: { ...clip.text!, content: e.target.value }, name: e.target.value.slice(0, 24) })} />
            </Field>
            <InspRow label="Font">
              <select className="input" value={clip.text.font} onChange={(e) => update({ text: { ...clip.text!, font: e.target.value } })}>
                {fontChoices().map((f) => <option key={f.family} value={f.family}>{f.family}{f.imported ? ' (imported)' : ''}</option>)}
              </select>
            </InspRow>
            <InspRow label="Size"><Slider value={clip.text.size} min={0.02} max={0.3} onChange={(v) => update({ text: { ...clip.text!, size: v } }, false)} format={(v) => `${Math.round(v * 100)}`} /></InspRow>
            <InspRow label="Weight">
              <Segmented value={String(clip.text.weight)} onChange={(v) => update({ text: { ...clip.text!, weight: parseInt(v) } })}
                options={[{ value: '400', label: 'Regular' }, { value: '700', label: 'Bold' }, { value: '800', label: 'Heavy' }]} />
            </InspRow>
            <InspRow label="Color"><ColorField value={clip.text.color} onChange={(v) => update({ text: { ...clip.text!, color: v } })} /><Toggle on={clip.text.italic} onChange={(v) => update({ text: { ...clip.text!, italic: v } })} label="Italic" /></InspRow>
            <InspRow label="Gradient">
              <Toggle on={!!clip.text.gradient} onChange={(v) => update({ text: { ...clip.text!, gradient: v ? { from: clip.text!.color, to: '#f5d90a', angle: 90 } : null } })} />
              {clip.text.gradient && <ColorField value={clip.text.gradient.from} onChange={(v) => update({ text: { ...clip.text!, gradient: { ...clip.text!.gradient!, from: v } } })} />}
              {clip.text.gradient && <ColorField value={clip.text.gradient.to} onChange={(v) => update({ text: { ...clip.text!, gradient: { ...clip.text!.gradient!, to: v } } })} />}
            </InspRow>
            {clip.text.gradient && (
              <InspRow label="Angle"><Slider value={clip.text.gradient.angle} min={0} max={360} step={1} onChange={(v) => update({ text: { ...clip.text!, gradient: { ...clip.text!.gradient!, angle: v } } }, false)} format={(v) => `${Math.round(v)}°`} /></InspRow>
            )}
            <InspRow label="Letter spacing"><Slider value={clip.text.letterSpacing} min={-0.1} max={0.5} onChange={(v) => update({ text: { ...clip.text!, letterSpacing: v } }, false)} format={(v) => v.toFixed(2)} /></InspRow>
            <InspRow label="Right-to-left"><Toggle on={clip.text.rtl} onChange={(v) => update({ text: { ...clip.text!, rtl: v } })} label="RTL" /></InspRow>
            <InspRow label="Outline"><Toggle on={!!clip.text.stroke} onChange={(v) => update({ text: { ...clip.text!, stroke: v ? '#000000' : null } })} />{clip.text.stroke && <ColorField value={clip.text.stroke} onChange={(v) => update({ text: { ...clip.text!, stroke: v } })} />}</InspRow>
            <InspRow label="Background"><Toggle on={!!clip.text.bg} onChange={(v) => update({ text: { ...clip.text!, bg: v ? 'rgba(0,0,0,0.55)' : null } })} />{clip.text.bg && <ColorField value={clip.text.bg.startsWith('#') ? clip.text.bg : '#000000'} onChange={(v) => update({ text: { ...clip.text!, bg: v } })} />}</InspRow>
            <InspRow label="Align">
              <Segmented value={clip.text.align} onChange={(v) => update({ text: { ...clip.text!, align: v } })}
                options={[{ value: 'left', label: 'L' }, { value: 'center', label: 'C' }, { value: 'right', label: 'R' }]} />
            </InspRow>
            <InspRow label="Animation">
              <select className="input" value={clip.text.animation} onChange={(e) => update({ text: { ...clip.text!, animation: e.target.value as NonNullable<Clip['text']>['animation'] } })}>
                {['none', 'fade', 'rise', 'pop', 'typewriter', 'slide'].map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </InspRow>
            <InspRow label="Anim dur"><Slider value={clip.text.animDur} min={0.1} max={2} onChange={(v) => update({ text: { ...clip.text!, animDur: v } }, false)} format={(v) => `${v.toFixed(1)}s`} /></InspRow>
          </Section>
        )}

        {/* transform */}
        {visual && (
        <Section title="Transform" defaultOpen>
          <div className="panel-label" style={{ marginTop: 0 }}>Motion</div>
          <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
            {MOTION_PRESETS.map((m) => (
              <button key={m.id} className="chip" title={m.hint}
                onClick={() => update({ keyframes: motionKeyframes(clip, m.id) })}>{m.label}</button>
            ))}
          </div>
          {asset && !clip.text && (
            <InspRow label="Frame">
              <button className="chip" title="Letterbox inside the frame" onClick={() => update(fitPatch())}>Fit</button>
              <button className="chip" title="Scale to cover the frame (centre crop)" onClick={() => update(fillPatch(asset.width, asset.height, settings.width, settings.height, clip.crop))}>Fill</button>
            </InspRow>
          )}
          <InspRow label="Position X"><Slider value={clip.x} min={-1} max={1} onChange={(v) => update({ x: v }, false)} /></InspRow>
          <InspRow label="Position Y"><Slider value={clip.y} min={-1} max={1} onChange={(v) => update({ y: v }, false)} /></InspRow>
          <InspRow label="Scale"><Slider value={clip.scale} min={0.1} max={4} onChange={(v) => update({ scale: v }, false)} format={(v) => `${Math.round(v * 100)}%`} /></InspRow>
          <InspRow label="Rotate"><Slider value={clip.rotation} min={-180} max={180} step={1} onChange={(v) => update({ rotation: v }, false)} format={(v) => `${v}°`} /></InspRow>
          <InspRow label="Opacity"><Slider value={clip.opacity} min={0} max={1} onChange={(v) => update({ opacity: v }, false)} format={(v) => `${Math.round(v * 100)}%`} /></InspRow>
          <InspRow label="Flip"><Toggle on={clip.flipH} onChange={(v) => update({ flipH: v })} label="Flip H" /><Toggle on={clip.flipV} onChange={(v) => update({ flipV: v })} label="Flip V" /></InspRow>
          <InspRow label="Blend">
            <select className="input" value={clip.blend} onChange={(e) => update({ blend: e.target.value as Clip['blend'] })}>
              {['normal', 'screen', 'multiply', 'overlay', 'add', 'darken', 'lighten'].map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </InspRow>
          {!clip.text && !clip.draw && (
            <>
              {/* The box on the preview is the primary control; these sliders
                  remain for numeric nudging and for keyboard-only use. */}
              <button className={`btn block sm${stageTool === 'crop' ? ' active' : ''}`}
                onClick={() => setUI({ stageTool: stageTool === 'crop' ? 'select' : 'crop' })}>
                <IconCrop /> {stageTool === 'crop' ? 'Done cropping' : 'Drag the crop box on the preview'}
              </button>
              <InspRow label="Ratio">
                <select className="input" value={cropAspect} onChange={(e) => {
                  const id = e.target.value;
                  setUI({ cropAspect: id });
                  update({ crop: applyCropAspect(clip, id, asset?.width || 1920, asset?.height || 1080) });
                }}>
                  {CROP_RATIOS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </InspRow>
              <InspRow label="Crop L"><Slider value={clip.crop.l} min={0} max={0.95} onChange={(v) => update({ crop: clampCrop({ ...clip.crop, l: v }) }, false)} /></InspRow>
              <InspRow label="Crop R"><Slider value={clip.crop.r} min={0} max={0.95} onChange={(v) => update({ crop: clampCrop({ ...clip.crop, r: v }) }, false)} /></InspRow>
              <InspRow label="Crop T"><Slider value={clip.crop.t} min={0} max={0.95} onChange={(v) => update({ crop: clampCrop({ ...clip.crop, t: v }) }, false)} /></InspRow>
              <InspRow label="Crop B"><Slider value={clip.crop.b} min={0} max={0.95} onChange={(v) => update({ crop: clampCrop({ ...clip.crop, b: v }) }, false)} /></InspRow>
              <button className="btn block sm" onClick={() => update({ crop: { l: 0, t: 0, r: 0, b: 0 } })}>Reset crop</button>
            </>
          )}
        </Section>
        )}

        {/* perspective / corner pin */}
        {pro && visual && (
          <Section title="Perspective" defaultOpen={false}>
            <p className="small faint" style={{ margin: '4px 0 8px' }}>
              Tilt the clip in 3D, or pull its corners out of square. The
              compositor renders this, so exports match the preview.
            </p>
            <InspRow label="Tilt X"><Slider value={clip.perspective.tiltX} min={-60} max={60} step={1} onChange={(v) => updatePersp({ tiltX: v }, false)} format={(v) => `${v}°`} /></InspRow>
            <InspRow label="Tilt Y"><Slider value={clip.perspective.tiltY} min={-60} max={60} step={1} onChange={(v) => updatePersp({ tiltY: v }, false)} format={(v) => `${v}°`} /></InspRow>
            <InspRow label="Depth"><Slider value={clip.perspective.distance} min={0.8} max={6} step={0.1} onChange={(v) => updatePersp({ distance: v }, false)} format={(v) => v.toFixed(1)} /></InspRow>
            <div className="row" style={{ gap: 4, flexWrap: 'wrap', margin: '6px 0' }}>
              {PERSPECTIVE_PRESETS.map((pr) => (
                <button key={pr.label} className="chip" onClick={() => updatePersp(pr.patch)}>{pr.label}</button>
              ))}
            </div>
            <div className="small faint" style={{ margin: '8px 0 4px' }}>Corner pin</div>
            {(['tl', 'tr', 'br', 'bl'] as const).map((corner) => (
              <InspRow key={corner} label={CORNER_LABEL[corner]}>
                <Slider value={clip.perspective.pin[corner][0]} min={-0.6} max={0.6}
                  onChange={(v) => updatePin(corner, 0, v)} format={(v) => `x ${v.toFixed(2)}`} />
                <Slider value={clip.perspective.pin[corner][1]} min={-0.6} max={0.6}
                  onChange={(v) => updatePin(corner, 1, v)} format={(v) => `y ${v.toFixed(2)}`} />
              </InspRow>
            ))}
            <button className="btn sm ghost" onClick={() => updatePersp(defaultPerspective())}>Reset perspective</button>
          </Section>
        )}

        {/* speed */}
        {isMedia && (
          <Section title="Speed & time">
            <InspRow label="Speed"><Slider value={clip.speed} min={0.1} max={4} step={0.05} onChange={(v) => setSelectedSpeed(v, false)} format={(v) => `${v.toFixed(2)}×`} /></InspRow>
            <div className="row" style={{ gap: 4, flexWrap: 'wrap', margin: '6px 0' }}>
              {[0.5, 1, 1.5, 2, 4].map((sp) => <button key={sp} className={`chip ${clip.speed === sp ? 'active' : ''}`} onClick={() => setSelectedSpeed(sp)}>{sp}×</button>)}
            </div>
            <InspRow label="Reverse"><Toggle on={clip.reversed} onChange={() => reverseSelected()} /></InspRow>
          </Section>
        )}

        {/* color */}
        {visual && (
          <Section title="Color" defaultOpen={false}>
            <div className="row" style={{ flexWrap: 'wrap', gap: 4, marginBottom: 8 }}>
              {FILTER_PRESETS.slice(0, 6).map((f) => (
                <button key={f.id} className="chip" onClick={() => updateColor(f.color)}>{f.label}</button>
              ))}
            </div>
            <InspRow label="Exposure"><Slider value={clip.color.exposure} min={-1} max={1} onChange={(v) => updateColor({ exposure: v }, false)} /></InspRow>
            <InspRow label="Contrast"><Slider value={clip.color.contrast} min={-1} max={1} onChange={(v) => updateColor({ contrast: v }, false)} /></InspRow>
            <InspRow label="Saturation"><Slider value={clip.color.saturation} min={-1} max={1} onChange={(v) => updateColor({ saturation: v }, false)} /></InspRow>
            <InspRow label="Temperature"><Slider value={clip.color.temperature} min={-1} max={1} onChange={(v) => updateColor({ temperature: v }, false)} /></InspRow>
            <InspRow label="Tint"><Slider value={clip.color.tint} min={-1} max={1} onChange={(v) => updateColor({ tint: v }, false)} /></InspRow>
            <InspRow label="Gamma"><Slider value={clip.color.gamma} min={0.3} max={2.5} onChange={(v) => updateColor({ gamma: v }, false)} /></InspRow>
            <InspRow label="Vignette"><Slider value={clip.color.vignette} min={0} max={1} onChange={(v) => updateColor({ vignette: v }, false)} /></InspRow>
            <InspRow label="Blur"><Slider value={clip.color.blur} min={0} max={12} onChange={(v) => updateColor({ blur: v }, false)} /></InspRow>
            <InspRow label="Sharpen"><Slider value={clip.color.sharpen} min={0} max={1} onChange={(v) => updateColor({ sharpen: v }, false)} /></InspRow>
            <div className="panel-label" style={{ marginTop: 10 }}>Curves</div>
            <CurvesEditor clip={clip} />
          </Section>
        )}

        {/* chroma */}
        {pro && isVideo && (
          <Section title="Green screen / chroma key" defaultOpen={false}>
            <InspRow label="Enable"><Toggle on={clip.chroma.enabled} onChange={(v) => update({ chroma: { ...clip.chroma, enabled: v } })} /></InspRow>
            <InspRow label="Key color"><ColorField value={clip.chroma.color} onChange={(v) => update({ chroma: { ...clip.chroma, color: v } })} /></InspRow>
            <InspRow label="Similarity"><Slider value={clip.chroma.similarity} min={0.05} max={0.8} onChange={(v) => update({ chroma: { ...clip.chroma, similarity: v } }, false)} /></InspRow>
            <InspRow label="Smooth"><Slider value={clip.chroma.smooth} min={0} max={0.5} onChange={(v) => update({ chroma: { ...clip.chroma, smooth: v } }, false)} /></InspRow>
          </Section>
        )}

        {/* mask */}
        {pro && visual && (
          <Section title="Mask" defaultOpen={false}>
            <InspRow label="Enable"><Toggle on={clip.mask.enabled} onChange={(v) => update({ mask: { ...clip.mask, enabled: v } })} /></InspRow>
            <button className={`btn block sm${stageTool === 'mask' ? ' active' : ''}`}
              onClick={() => setUI({ stageTool: stageTool === 'mask' ? 'select' : 'mask' })}>
              <IconMask /> {stageTool === 'mask' ? 'Done placing mask' : 'Drag the mask on the preview'}
            </button>
            <InspRow label="Shape"><Segmented value={clip.mask.shape} onChange={(v) => update({ mask: { ...clip.mask, shape: v } })} options={[{ value: 'rect', label: 'Rect' }, { value: 'ellipse', label: 'Ellipse' }, { value: 'linear', label: 'Linear' }, { value: 'mirror', label: 'Mirror' }]} /></InspRow>
            <InspRow label="Rotation"><Slider value={clip.mask.rotation} min={-180} max={180} onChange={(v) => update({ mask: { ...clip.mask, rotation: v } }, false)} /></InspRow>
            <InspRow label="Width"><Slider value={clip.mask.w} min={0.05} max={1} onChange={(v) => update({ mask: { ...clip.mask, w: v } }, false)} /></InspRow>
            <InspRow label="Height"><Slider value={clip.mask.h} min={0.05} max={1} onChange={(v) => update({ mask: { ...clip.mask, h: v } }, false)} /></InspRow>
            <InspRow label="Feather"><Slider value={clip.mask.feather} min={0} max={0.5} onChange={(v) => update({ mask: { ...clip.mask, feather: v } }, false)} /></InspRow>
            <InspRow label="Position X"><Slider value={clip.mask.x} min={0} max={1} onChange={(v) => update({ mask: { ...clip.mask, x: v } }, false)} /></InspRow>
            <InspRow label="Position Y"><Slider value={clip.mask.y} min={0} max={1} onChange={(v) => update({ mask: { ...clip.mask, y: v } }, false)} /></InspRow>
            <InspRow label="Invert"><Toggle on={clip.mask.invert} onChange={(v) => update({ mask: { ...clip.mask, invert: v } })} /></InspRow>
          </Section>
        )}

        {/* audio — the only meaningful controls for a sound-only clip */}
        {(asset?.hasAudio || isAudioOnly) && (
          <Section title="Audio" defaultOpen={!!isAudioOnly}>
            <InspRow label="Volume"><Slider value={clip.volume} min={0} max={2} onChange={(v) => update({ volume: v }, false)} format={(v) => `${Math.round(v * 100)}%`} /></InspRow>
            <InspRow label="Fade in"><Slider value={clip.fadeIn} min={0} max={5} onChange={(v) => update({ fadeIn: v }, false)} format={(v) => `${v.toFixed(1)}s`} /></InspRow>
            <InspRow label="Fade out"><Slider value={clip.fadeOut} min={0} max={5} onChange={(v) => update({ fadeOut: v }, false)} format={(v) => `${v.toFixed(1)}s`} /></InspRow>
            <InspRow label="Bass"><Slider value={clip.eq.low} min={-12} max={12} step={0.5} onChange={(v) => update({ eq: { ...clip.eq, low: v } }, false)} /></InspRow>
            <InspRow label="Mid"><Slider value={clip.eq.mid} min={-12} max={12} step={0.5} onChange={(v) => update({ eq: { ...clip.eq, mid: v } }, false)} /></InspRow>
            <InspRow label="Treble"><Slider value={clip.eq.high} min={-12} max={12} step={0.5} onChange={(v) => update({ eq: { ...clip.eq, high: v } }, false)} /></InspRow>
          </Section>
        )}

        {/* keyframes */}
        {pro && <KeyframeSection clip={clip} audioOnly={!!isAudioOnly} />}
        {!pro && (
          <p className="small faint" style={{ margin: 'var(--sp-3) 0' }}>
            Switch to <b>Advanced</b> in the top bar for perspective, masks, chroma key and keyframes.
          </p>
        )}
      </div>
    </aside>
  );
}

function KeyframeSection({ clip, audioOnly = false }: { clip: Clip; audioOnly?: boolean }) {
  const time = useStore((s) => s.time);
  const setKeyframe = useStore((s) => s.setKeyframe);
  const removeKeyframe = useStore((s) => s.removeKeyframe);
  const local = clamp(time - clip.start, 0, clip.duration);
  // An audio clip has no position, scale or rotation to animate.
  const props: { prop: KeyframeProp; label: string; get: () => number }[] = audioOnly
    ? [{ prop: 'volume', label: 'Volume', get: () => clip.volume }]
    : [
        { prop: 'x', label: 'Position X', get: () => clip.x },
        { prop: 'y', label: 'Position Y', get: () => clip.y },
        { prop: 'scale', label: 'Scale', get: () => clip.scale },
        { prop: 'rotation', label: 'Rotation', get: () => clip.rotation },
        { prop: 'opacity', label: 'Opacity', get: () => clip.opacity },
        { prop: 'volume', label: 'Volume', get: () => clip.volume },
        { prop: 'tiltX', label: 'Tilt X', get: () => clip.perspective.tiltX },
        { prop: 'tiltY', label: 'Tilt Y', get: () => clip.perspective.tiltY },
      ];
  const EASES: { v: Ease; label: string }[] = [
    { v: 'linear', label: 'Linear' },
    { v: 'easeIn', label: 'Ease in' },
    { v: 'easeOut', label: 'Ease out' },
    { v: 'easeInOut', label: 'Ease both' },
    { v: 'hold', label: 'Hold' },
  ];
  const inClip = time >= clip.start && time <= clip.start + clip.duration;
  return (
    <Section title="Keyframes" defaultOpen={false}>
      <p className="small faint" style={{ margin: '4px 0 8px' }}>
        Move the playhead inside the clip, set a value above, then tap the diamond to keyframe it. {inClip ? `At ${local.toFixed(2)}s.` : 'Playhead is outside this clip.'}
      </p>
      {props.map(({ prop, label, get }) => {
        const kfs = clip.keyframes[prop] ?? [];
        return (
          <div key={prop} className="insp-row">
            <label>{label}</label>
            <div className="control" style={{ justifyContent: 'space-between' }}>
              <span className="small faint mono">{kfs.length} keys</span>
              {kfs.length > 0 && (
                /* Easing applies to each key's outgoing segment; the select
                   edits the first key so the common two-key case is one tap. */
                <select
                  className="input kf-ease"
                  value={kfs[0].ease === 'ease' ? 'easeInOut' : (kfs[0].ease ?? 'linear')}
                  onChange={(e) => useStore.getState().setKeyframeEase(clip.id, prop, kfs[0].t, e.target.value as Ease)}
                  aria-label={`${label} easing`}
                  title="How the first keyframe moves towards the next"
                >
                  {EASES.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
                </select>
              )}
              <div className="row" style={{ gap: 4 }}>
                {/* No inline size: the coarse-pointer rule must be able to
                    grow this to a 44px tap target. */}
                <button className="icon-btn kf-btn" disabled={!inClip}
                  onClick={() => setKeyframe(clip.id, prop, local, get())}
                  title="Add keyframe at playhead" aria-label={`Add ${label} keyframe at playhead`}>
                  <IconKeyframe style={{ width: 14, height: 14 }} />
                </button>
                {kfs.length > 0 && (
                  <button className="btn sm ghost" onClick={() => kfs.forEach((k) => removeKeyframe(clip.id, prop, k.t))}>Clear</button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </Section>
  );
}
