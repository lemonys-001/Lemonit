/** Reusable form & layout primitives. */
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { IconClose } from './Icons';
import { useStore } from '../state/store';

/**
 * Range slider. Takes an undo snapshot when the interaction STARTS (before
 * the value changes), so callers can update without history during the drag.
 * Pass history={false} for sliders that don't edit the project (e.g. export).
 */
export function Slider(props: {
  value: number; min: number; max: number; step?: number;
  onChange: (v: number) => void; onStart?: () => void; history?: boolean;
  format?: (v: number) => string;
}) {
  const { value, min, max, step = 0.01, onChange, onStart, history = true, format } = props;
  // Arm on interaction start; snapshot lazily on the FIRST actual change so a
  // click without movement never creates a no-op undo entry.
  const armed = useRef(false);
  const arm = () => { armed.current = true; };
  const handleChange = (v: number) => {
    if (armed.current) {
      armed.current = false;
      if (history) useStore.getState().beginHistory();
      onStart?.();
    }
    onChange(v);
  };
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="control" style={{ width: '100%' }}>
      <input
        className="slider" type="range" min={min} max={max} step={step} value={value}
        style={{ ['--fill' as string]: `${Math.max(0, Math.min(100, fill))}%` }}
        onChange={(e) => handleChange(parseFloat(e.target.value))}
        onPointerDown={arm}
        onKeyDown={(e) => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') arm(); }}
      />
      <span className="slider-value">{format ? format(value) : value.toFixed(2)}</span>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field"><label>{label}</label>{children}</div>;
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button" className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)}
      role="switch" aria-checked={on} aria-label={label} title={label}
    />
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Dialog behaviour shared by Modal and Sheet: move focus inside on mount,
 * keep Tab/Shift+Tab cycling within the dialog, close on Escape, and return
 * focus to whatever opened it on unmount.
 */
export function useDialog(ref: React.RefObject<HTMLElement>, onClose: () => void) {
  useEffect(() => {
    const root = ref.current;
    const opener = document.activeElement as HTMLElement | null;
    const pick = () => {
      if (!root) return [] as HTMLElement[];
      return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((el) => el.offsetParent !== null || el === document.activeElement);
    };
    const first = root?.querySelector<HTMLElement>('[data-autofocus]') ?? pick()[0];
    (first ?? root)?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
      if (e.key !== 'Tab') return;
      const items = pick();
      if (!items.length) { e.preventDefault(); return; }
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === edge || !root?.contains(active))) {
        e.preventDefault(); items[items.length - 1].focus();
      } else if (!e.shiftKey && (active === edge || !root?.contains(active))) {
        e.preventDefault(); items[0].focus();
      }
    };
    // Capture phase so the trap runs before the global shortcut handler.
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [ref, onClose]);
}

export function Segmented<T extends string>({ value, options, onChange }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="group">
      {options.map((o) => (
        <button
          key={o.value} type="button" className={value === o.value ? 'active' : ''}
          aria-pressed={value === o.value} onClick={() => onChange(o.value)}
        >{o.label}</button>
      ))}
    </div>
  );
}

export function ColorField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <input className="color-input" type="color" value={value} onChange={(e) => onChange(e.target.value)} />;
}

export function InspRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="insp-row"><label>{label}</label><div className="control">{children}</div></div>;
}

export function Section({ title, children, defaultOpen = true, extra }: {
  title: string; children: ReactNode; defaultOpen?: boolean; extra?: ReactNode;
}) {
  return (
    <details className="insp-section" open={defaultOpen}>
      <summary>{title}{extra}</summary>
      <div>{children}</div>
    </details>
  );
}

export function Modal({ title, onClose, children, footer, wide }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialog(ref, onClose);
  return (
    <div className="modal-overlay" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="modal-head">
          <h3 id={titleId}>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close dialog"><IconClose /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialog(ref, onClose);
  return (
    <div className="modal-overlay" style={{ alignItems: 'flex-end', padding: 0 }} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="sheet-handle" />
        <div className="sheet-head">
          <h3 id={titleId}>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close panel"><IconClose /></button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function EmptyHint({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return <div className="empty-hint">{icon}<div>{children}</div></div>;
}

export function ProgressBar({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div className="storage-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div style={{ width: `${pct}%` }} />
    </div>
  );
}
