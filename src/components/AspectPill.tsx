/**
 * VN-style centred aspect-ratio pill for the top bar. Shows the current
 * project shape (e.g. "16:9") and opens a small menu of presets. The same
 * presets live in the Edit panel; this is the always-visible shortcut VN puts
 * dead-centre in its toolbar.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../state/store';
import { ASPECT_PRESETS } from '../lib/defaults';
import { IconFrame } from './Icons';

function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a || 1; }

/** Human ratio label for the current canvas, falling back to a reduced fraction. */
export function ratioLabel(w: number, h: number): string {
  for (const [id, p] of Object.entries(ASPECT_PRESETS)) {
    if (p.w / p.h === w / h) return id;
  }
  const g = gcd(w, h);
  return `${w / g}:${h / g}`;
}

export function AspectPill() {
  const project = useStore((s) => s.project);
  const setSettings = useStore((s) => s.setSettings);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { width, height } = project.settings;
  const label = ratioLabel(width, height);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('pointerdown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="aspect-pill-wrap hide-mobile" ref={ref}>
      <button
        className="aspect-pill"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Project shape ${label} — change aspect ratio`}
        title="Project shape"
      >
        <IconFrame style={{ width: 15, height: 15 }} />
        <span>{label}</span>
        <span className="aspect-caret" aria-hidden>▾</span>
      </button>
      {open && createPortal(
        <div className="ctx-menu aspect-menu" role="menu" ref={menuRef}>
          {Object.entries(ASPECT_PRESETS).map(([id, p]) => {
            const active = p.w / p.h === width / height;
            return (
              <button
                key={id}
                role="menuitemradio"
                aria-checked={active}
                className={`ctx-item ${active ? 'active' : ''}`}
                onClick={() => { setSettings({ width: p.w, height: p.h }); setOpen(false); }}
              >
                <span className="aspect-ratio-id">{id}</span>
                <span className="small faint">{p.label.split('·')[1]?.trim() ?? `${p.w}×${p.h}`}</span>
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </div>
  );
}
