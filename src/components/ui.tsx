/** Reusable form & layout primitives. */
import { useEffect, useRef, type ReactNode } from 'react';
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
  return (
    <div className="control" style={{ width: '100%' }}>
      <input
        className="slider" type="range" min={min} max={max} step={step} value={value}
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
    <button className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)} aria-label={label} title={label} />
  );
}

export function Segmented<T extends string>({ value, options, onChange }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.value} className={value === o.value ? 'active' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><IconClose /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" style={{ alignItems: 'flex-end', padding: 0 }} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" ref={ref}>
        <div className="sheet-handle" />
        <div className="sheet-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><IconClose /></button>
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
  return <div className="storage-bar"><div style={{ width: `${Math.round(value * 100)}%` }} /></div>;
}
