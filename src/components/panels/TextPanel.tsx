/** Text tab: styled text presets, stickers, fonts. */
import { useStore } from '../../state/store';
import { defaultText, STICKER_SETS, FONT_OPTIONS } from '../../lib/defaults';
import type { TextStyle } from '../../types';
import { IconText, IconSticker } from '../Icons';

const PRESETS: { label: string; preview: string; style: Partial<TextStyle> }[] = [
  { label: 'Title', preview: 'Big Bold Title', style: { size: 0.13, weight: 800, color: '#ffffff', shadow: true, animation: 'pop' } },
  { label: 'Subtitle', preview: 'Clean subtitle', style: { size: 0.06, weight: 500, color: '#ffffff', bg: 'rgba(0,0,0,0.55)', shadow: false, animation: 'fade' } },
  { label: 'Caption', preview: 'Auto-style caption', style: { size: 0.055, weight: 700, color: '#ffe23d', stroke: '#000000', strokeWidth: 0.08, animation: 'rise' } },
  { label: 'Neon', preview: 'NEON GLOW', style: { size: 0.1, weight: 800, color: '#b8f135', stroke: '#0a3d00', strokeWidth: 0.05, shadow: true, animation: 'pop' } },
  { label: 'Typewriter', preview: 'typed out…', style: { size: 0.06, weight: 500, color: '#ffffff', font: 'Courier New', animation: 'typewriter', animDur: 0.4 } },
  { label: 'Lower third', preview: 'NAME · ROLE', style: { size: 0.05, weight: 700, color: '#ffffff', bg: 'rgba(245,217,10,0.9)', align: 'left', animation: 'slide' } },
];

export function TextPanel() {
  const addTextClip = useStore((s) => s.addTextClip);
  const setTab = useStore((s) => s.setTab);

  const add = (style: Partial<TextStyle>) => {
    addTextClip(style);
    useStore.getState().toast('Text added — edit it in the inspector', 'success');
  };

  return (
    <div>
      <div className="panel-section">
        <button className="btn primary block" onClick={() => add(defaultText())}><IconText style={{ width: 15, height: 15 }} /> Add text</button>
      </div>
      <div className="panel-section">
        <div className="panel-label">Styles</div>
        {PRESETS.map((p) => (
          <button key={p.label} type="button" className="text-preset" style={{ width: '100%' }}
            onClick={() => add(p.style)} aria-label={`Add ${p.label} text`}>
            <div style={{
              fontSize: 18, fontWeight: p.style.weight ?? 700, color: p.style.color ?? '#fff',
              fontFamily: p.style.font ?? 'Inter', background: p.style.bg ?? 'transparent',
              padding: '4px 8px', borderRadius: 6, display: 'inline-block',
              textShadow: p.style.shadow ? '0 2px 6px rgba(0,0,0,0.6)' : 'none',
              WebkitTextStroke: p.style.stroke ? `1px ${p.style.stroke}` : undefined,
            }}>{p.preview}</div>
            <div className="small faint" style={{ marginTop: 4 }}>{p.label}</div>
          </button>
        ))}
      </div>
      <div className="panel-section">
        <div className="panel-label"><IconSticker style={{ width: 13, height: 13, verticalAlign: -2 }} /> Stickers</div>
        {STICKER_SETS.map((set) => (
          <div key={set.label} style={{ marginBottom: 10 }}>
            <div className="small faint" style={{ margin: '4px 2px' }}>{set.label}</div>
            <div className="sticker-grid">
              {set.items.map((s, i) => (
                <button key={i} className="sticker-btn" aria-label={`Add ${s} sticker`} onClick={() => add({ content: s, size: 0.16, shadow: false, animation: 'pop', font: 'Inter' })}>{s}</button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="panel-section">
        <div className="panel-label">Fonts</div>
        <div className="small faint" style={{ marginBottom: 6 }}>Available in the text inspector:</div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
          {FONT_OPTIONS.map((f) => <span key={f} className="badge-pill" style={{ fontFamily: f }}>{f}</span>)}
        </div>
        <p className="small faint" style={{ marginTop: 8 }}>Tip: use the AI tab to auto-generate captions from speech.</p>
        <button className="btn sm ghost" onClick={() => setTab('ai')}>Go to AI captions →</button>
      </div>
    </div>
  );
}
