/** Toast notifications + global busy progress bar. */
import { useStore } from '../state/store';
import { IconCheck, IconInfo, IconClose } from './Icons';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  const busy = useStore((s) => s.busy);
  return (
    <>
      {busy && (
        <div className="busy-bar" role="progressbar" aria-label={busy.label}
          aria-valuenow={Math.round(busy.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${busy.progress * 100}%` }} />
        </div>
      )}
      {/* Polite live region so import/export/error messages are announced.
          Progress toasts update often, so they are announced as status only. */}
      <div className="toasts" role="region" aria-label="Notifications" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === 'success' && <IconCheck style={{ width: 16, height: 16, color: 'var(--ok)' }} />}
            {t.kind === 'error' && <IconInfo style={{ width: 16, height: 16, color: 'var(--danger)' }} />}
            <span>{t.text}</span>
            {t.kind === 'progress' && t.progress !== undefined && (
              <div className="toast-bar"><div style={{ width: `${t.progress * 100}%` }} /></div>
            )}
            <button className="icon-btn" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}><IconClose style={{ width: 13, height: 13 }} /></button>
          </div>
        ))}
      </div>
    </>
  );
}
