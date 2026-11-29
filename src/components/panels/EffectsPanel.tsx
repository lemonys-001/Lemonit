/** Effects tab: transitions, filter looks, LUTs. */
import { useRef } from 'react';
import { useStore, useSelectedClips } from '../../state/store';
import { TRANSITIONS, FILTER_PRESETS } from '../../lib/defaults';
import { importFiles } from '../../engine/media';
import type { TransitionType } from '../../types';
import { IconSparkles, IconUpload, IconPalette } from '../Icons';
import { Slider, InspRow, EmptyHint } from '../ui';

export function EffectsPanel() {
  const selected = useSelectedClips();
  const assets = useStore((s) => s.assets);
  const updateClip = useStore((s) => s.updateClip);
  const updateClipColor = useStore((s) => s.updateClipColor);
  const fileRef = useRef<HTMLInputElement>(null);
  const clip = selected[0];
  const luts = Object.values(assets).filter((a) => a.kind === 'lut');

  const applyTransition = (type: TransitionType) => {
    if (!clip) { useStore.getState().toast('Select a clip first', 'info'); return; }
    updateClip(clip.id, { transitionOut: { type, duration: 0.6 } });
  };

  return (
    <div>
      {!clip && <EmptyHint icon={<IconSparkles />}>Select a clip to apply transitions and looks.</EmptyHint>}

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
          {FILTER_PRESETS.map((f) => (
            <div key={f.id} className="filter-swatch" onClick={() => {
              if (!clip) { useStore.getState().toast('Select a clip first', 'info'); return; }
              updateClipColor(clip.id, { ...f.color, lutId: f.id === 'none' ? null : clip.color.lutId });
            }}>
              <div className="fs-img" style={{ background: swatchGradient(f.id) }} />
              <div className="fs-name">{f.label}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="panel-section">
        <div className="panel-label">LUTs (.cube)</div>
        <button className="btn sm block" onClick={() => fileRef.current?.click()}><IconUpload style={{ width: 14, height: 14 }} /> Import .cube</button>
        <input ref={fileRef} type="file" accept=".cube" hidden onChange={async (e) => {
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
      </div>
    </div>
  );
}

function swatchGradient(id: string): string {
  const map: Record<string, string> = {
    none: 'linear-gradient(135deg,#8899aa,#556677)',
    vivid: 'linear-gradient(135deg,#ff6b6b,#4ecdc4)',
    warm: 'linear-gradient(135deg,#ff9a56,#ff6b9d)',
    cool: 'linear-gradient(135deg,#56ccf2,#2f80ed)',
    mono: 'linear-gradient(135deg,#ddd,#555)',
    cinematic: 'linear-gradient(135deg,#2c3e50,#fd746c)',
    vintage: 'linear-gradient(135deg,#d4a574,#8b7355)',
    dreamy: 'linear-gradient(135deg,#ffecd2,#fcb69f)',
    noir: 'linear-gradient(135deg,#232526,#414345)',
    sunset: 'linear-gradient(135deg,#ff512f,#f09819)',
  };
  return map[id] ?? map.none;
}
