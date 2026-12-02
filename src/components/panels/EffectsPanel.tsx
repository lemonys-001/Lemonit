/** Effects tab: transitions, filter looks, LUTs. */
import { useRef, useState } from 'react';
import { LUT_ACCEPT } from '../../lib/formats';
import { useStore, useSelectedClips } from '../../state/store';
import { TRANSITIONS, FILTER_PRESETS, defaultColor } from '../../lib/defaults';
import { importFiles } from '../../engine/media';
import type { TransitionType, ColorSettings } from '../../types';
import { IconUpload, IconPalette } from '../Icons';
import { Slider, InspRow, EmptyHint, Section } from '../ui';
import { Scopes } from '../Scopes';
import { matchClipColor, exportClipLut } from '../../lib/grading';
import { lutExclusions } from '../../lib/grade';
import { IconWave, IconDownload, IconTarget } from '../Icons';
import { PresetBar } from '../PresetBar';

export function EffectsPanel() {
  const selected = useSelectedClips();
  const assets = useStore((s) => s.assets);
  const updateClip = useStore((s) => s.updateClip);
  const updateClipColor = useStore((s) => s.updateClipColor);
  const fileRef = useRef<HTMLInputElement>(null);
  const project = useStore((s) => s.project);
  const [refId, setRefId] = useState('');
  const [matching, setMatching] = useState(false);
  const clip = selected[0];
  const others = project.tracks.flatMap((t) => t.clips).filter((c) => c.id !== clip?.id && c.assetId);
  const luts = Object.values(assets).filter((a) => a.kind === 'lut');

  const applyTransition = (type: TransitionType) => {
    if (!clip) { useStore.getState().toast('Select a clip first', 'info'); return; }
    updateClip(clip.id, { transitionOut: { type, duration: 0.6 } });
  };

  return (
    <div>
      {!clip && <EmptyHint icon={<IconPalette />}>Select a clip to apply transitions and looks.</EmptyHint>}

      <div className="panel-section">
        <div className="panel-label">Transitions <span className="faint">(to next clip)</span></div>
        <div className="tool-grid">
          {TRANSITIONS.map((t) => (
            <button key={t.id} className={`tool-card ${clip?.transitionOut?.type === t.id ? 'active' : ''}`}
              style={clip?.transitionOut?.type === t.id ? { borderColor: 'var(--accent)' } : undefined}
              onClick={() => applyTransition(t.id)}>
              <span className="tc-label">{t.label}</span>
            </button>
          ))}
        </div>
        {clip?.transitionOut && (
          <div style={{ marginTop: 8 }}>
            <InspRow label="Duration">
              <Slider value={clip.transitionOut.duration} min={0.2} max={2} step={0.1}
                onChange={(v) => updateClip(clip.id, { transitionOut: { ...clip.transitionOut!, duration: v } }, false)}
                format={(v) => `${v.toFixed(1)}s`} />
            </InspRow>
            <button className="btn sm ghost" onClick={() => updateClip(clip.id, { transitionOut: null })}>Remove transition</button>
          </div>
        )}
      </div>

      <div className="panel-section">
        <div className="panel-label"><IconPalette style={{ width: 13, height: 13, verticalAlign: -2 }} /> Looks</div>
        <div className="filter-grid">
          {FILTER_PRESETS.map((f) => {
            const active = !!clip && matchesPreset(clip.color, f.color);
            return (
              <button key={f.id} type="button" className={`filter-swatch ${active ? 'active' : ''}`}
                aria-pressed={active} aria-label={`${f.label} look`}
                onClick={() => {
                  if (!clip) { useStore.getState().toast('Select a clip first', 'info'); return; }
                  updateClipColor(clip.id, { ...f.color, lutId: f.id === 'none' ? null : clip.color.lutId });
                }}>
                {/* The preset's own colour values applied to a reference strip,
                    not a decorative gradient unrelated to the effect. */}
                <span className="fs-img">
                  <span className="fs-ref" style={presetFilter(f.color)} />
                  {!!f.color.vignette && <span className="fs-vignette" style={{ opacity: f.color.vignette }} />}
                </span>
                <span className="fs-name">{f.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="panel-section">
        <div className="panel-label">My looks</div>
        <PresetBar kind="color" />
      </div>
      <div className="panel-section">
        <div className="panel-label">LUTs (.cube)</div>
        <button className="btn sm block" onClick={() => fileRef.current?.click()}><IconUpload style={{ width: 14, height: 14 }} /> Import .cube</button>
        <input ref={fileRef} type="file" accept={LUT_ACCEPT} hidden onChange={async (e) => {
          if (e.target.files) await importFiles(e.target.files);
          e.target.value = '';
        }} />
        {luts.length > 0 && (
          <div style={{ marginTop: 8 }}>
            {luts.map((l) => (
              <button key={l.id} className="ctx-item" style={{ width: '100%' }} onClick={() => {
                if (!clip) { useStore.getState().toast('Select a clip first', 'info'); return; }
                updateClipColor(clip.id, { lutId: l.id });
              }}>
                <IconPalette /> {l.name}
              </button>
            ))}
            {clip?.color.lutId && <button className="btn sm ghost" onClick={() => updateClipColor(clip.id, { lutId: null })}>Remove LUT</button>}
          </div>
        )}
        <p className="small faint" style={{ marginTop: 8 }}>Fine-tune exposure, curves, temperature and more in the inspector → Color.</p>
        {clip && (
          <>
            <button className="btn sm block" style={{ marginTop: 8 }} onClick={() => exportClipLut(clip)}>
              <IconDownload /> Export this grade as .cube
            </button>
            {lutExclusions(clip.color).length > 0 && (
              <p className="small faint" style={{ marginTop: 6 }}>
                A LUT stores per-pixel colour only. Left out: {lutExclusions(clip.color).join(', ')}.
              </p>
            )}
          </>
        )}
      </div>

      <div className="panel-section">
        <div className="panel-label"><IconTarget style={{ width: 13, height: 13, verticalAlign: -2 }} /> Match colour</div>
        {!clip ? (
          <p className="small faint">Select the clip you want to change.</p>
        ) : others.length === 0 ? (
          <p className="small faint">Add a second clip to use as the reference.</p>
        ) : (
          <>
            <InspRow label="Reference">
              <select className="input" value={refId} onChange={(e) => setRefId(e.target.value)}>
                <option value="">Choose a clip…</option>
                {others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </InspRow>
            <button className="btn sm block" disabled={!refId || matching} onClick={async () => {
              setMatching(true);
              try { await matchClipColor(clip.id, refId); } finally { setMatching(false); }
            }}>
              {matching ? 'Matching…' : `Match "${clip.name}" to reference`}
            </button>
            <p className="small faint" style={{ marginTop: 6 }}>
              Replaces this clip’s exposure, contrast, temperature and tint. Curves and LUTs are left alone.
            </p>
          </>
        )}
      </div>

      <div className="panel-section">
        <Section title="Scopes" defaultOpen={false} extra={<IconWave style={{ width: 14, height: 14 }} />}>
          <Scopes />
        </Section>
      </div>
    </div>
  );
}

/**
 * Reference colours a look has to handle: skin, sky, foliage, neutral, shadow.
 * The swatch runs the preset's actual ColorSettings over this strip so the
 * thumbnail reflects what the shader will do, instead of an arbitrary gradient.
 */
const REFERENCE = 'linear-gradient(90deg,#e8b48f 0 20%,#6fa8dc 20% 40%,#6aa84f 40% 60%,#9a9a9a 60% 80%,#3b3b3b 80% 100%)';

function presetFilter(c: Partial<ColorSettings>): React.CSSProperties {
  const sat = 1 + (c.saturation ?? 0);
  const con = 1 + (c.contrast ?? 0);
  // exposure is stops; gamma > 1 darkens midtones.
  const bri = Math.pow(2, c.exposure ?? 0) / (c.gamma ?? 1);
  const f = [`saturate(${sat.toFixed(2)})`, `contrast(${con.toFixed(2)})`, `brightness(${bri.toFixed(2)})`];
  if (c.blur) f.push(`blur(${(c.blur / 2).toFixed(2)}px)`);
  const style: React.CSSProperties = { backgroundImage: REFERENCE, filter: f.join(' ') };
  // Temperature/tint are a colour shift, approximated with a blend overlay.
  const t = c.temperature ?? 0, tint = c.tint ?? 0;
  if (t || tint) {
    style.backgroundColor = t > 0 ? '#ff8a2b' : t < 0 ? '#2b7bff' : tint > 0 ? '#ff2bd0' : '#2bff6a';
    style.backgroundBlendMode = 'soft-light';
    style.opacity = 1;
  }
  return style;
}

/** True when the clip's colour settings are exactly this preset. */
function matchesPreset(color: ColorSettings, preset: Partial<ColorSettings>): boolean {
  const keys: (keyof ColorSettings)[] = ['exposure', 'contrast', 'saturation', 'temperature', 'tint', 'gamma', 'vignette', 'blur'];
  const base = defaultColor();
  for (const k of keys) {
    const want = (preset[k] ?? base[k]) as number;
    if (Math.abs(((color[k] as number) ?? 0) - want) > 1e-6) return false;
  }
  return true;
}
