/** Text tab: styled text presets, stickers, subtitles, fonts. */
import { useRef, useState } from 'react';
import { useStore } from '../../state/store';
import { defaultText, STICKER_SETS } from '../../lib/defaults';
import { FONT_ACCEPT, SUBTITLE_ACCEPT } from '../../lib/formats';
import { fontChoices, importFont, removeFont, listFonts } from '../../lib/fonts';
import { importSubtitleFile, exportSubtitleFile } from '../../lib/subtitleActions';
import { errorMessage } from '../../lib/utils';
import type { TextStyle } from '../../types';
import { IconText, IconSticker } from '../Icons';
import { PresetBar } from '../PresetBar';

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
  const subRef = useRef<HTMLInputElement>(null);
  const fontRef = useRef<HTMLInputElement>(null);
  const [fontVersion, setFontVersion] = useState(0);
  const fonts = fontChoices();
  void fontVersion;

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
        <div className="panel-label">My text presets</div>
        <PresetBar kind="text" />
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
        <div className="panel-label">Subtitles</div>
        <p className="small faint">Import SRT, WebVTT or ASS as editable text clips, or export the timeline's text as subtitles.</p>
        <input ref={subRef} type="file" hidden accept={SUBTITLE_ACCEPT} onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          void importSubtitleFile(f).catch((err) => useStore.getState().toast(errorMessage(err), 'error', 9000));
        }} />
        <button className="btn sm block" onClick={() => subRef.current?.click()}>Import subtitles…</button>
        <div className="seg" style={{ marginTop: 6 }}>
          {(['srt', 'vtt', 'ass'] as const).map((f) => (
            <button key={f} aria-label={`Export subtitles as ${f.toUpperCase()}`} onClick={() => {
              try {
                const n = exportSubtitleFile(f);
                useStore.getState().toast(`Exported ${n} cue${n === 1 ? '' : 's'} as ${f.toUpperCase()}`, 'success');
              } catch (err) { useStore.getState().toast(errorMessage(err), 'error'); }
            }}>{f.toUpperCase()}</button>
          ))}
        </div>
      </div>

      <div className="panel-section">
        <div className="panel-label">Fonts</div>
        <div className="small faint" style={{ marginBottom: 6 }}>Available in the text inspector:</div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
          {fonts.map((f) => (
            <span key={f.family} className="badge-pill" style={{ fontFamily: f.family }} title={f.imported ? 'Imported font' : 'Built-in'}>
              {f.family}{f.imported ? ' ★' : ''}
            </span>
          ))}
        </div>
        <input ref={fontRef} type="file" hidden accept={FONT_ACCEPT} multiple onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          void (async () => {
            for (const f of files) {
              try {
                const entry = await importFont(f);
                useStore.getState().toast(`Font "${entry.family}" added`, 'success');
              } catch (err) { useStore.getState().toast(errorMessage(err), 'error', 9000); }
            }
            setFontVersion((v) => v + 1);
          })();
        }} />
        <button className="btn sm block" style={{ marginTop: 8 }} onClick={() => fontRef.current?.click()}>Import a font (TTF/OTF/WOFF)…</button>
        {listFonts().map((f) => (
          <div key={f.id} className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
            <span className="small" style={{ fontFamily: f.family }}>{f.family} · {f.weight}</span>
            <button className="btn sm ghost" aria-label={`Remove font ${f.family}`}
              onClick={() => { void removeFont(f.id).then(() => setFontVersion((v) => v + 1)); }}>Remove</button>
          </div>
        ))}
        <p className="small faint" style={{ marginTop: 8 }}>Fonts stay on this device. Only import fonts you have the right to use.</p>
        <p className="small faint" style={{ marginTop: 8 }}>Tip: use the AI tab to auto-generate captions from speech.</p>
        <button className="btn sm ghost" onClick={() => setTab('ai')}>Go to AI captions →</button>
      </div>
    </div>
  );
}
