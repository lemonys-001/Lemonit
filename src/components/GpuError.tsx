/**
 * Shown in place of the preview when the GPU refuses a context or rejects a
 * shader. It reports the actual reason (driver message, GPU name) instead of a
 * dead end, and offers a retry that rebuilds the canvas from scratch.
 */
import { useState } from 'react';
import { useStore } from '../state/store';
import { IconChip } from './Icons';

export function GpuError({ onRetry }: { onRetry: () => void }) {
  const err = useStore((s) => s.ui.gpuError);
  const [showDetail, setShowDetail] = useState(false);
  if (!err) return null;

  return (
    <div className="gpu-error">
      <IconChip style={{ width: 22, height: 22, opacity: 0.8 }} />
      <div className="ge-title">Preview can’t start on this device</div>
      <div className="ge-msg">{err.message}</div>
      {err.detail && <div className="ge-detail">{err.detail}</div>}
      <div className="ge-actions">
        <button className="btn primary sm" onClick={onRetry}>Retry</button>
        {(err.gpu || err.detail) && (
          <button className="btn ghost sm" onClick={() => setShowDetail((v) => !v)}>
            {showDetail ? 'Hide details' : 'Technical details'}
          </button>
        )}
      </div>
      {showDetail && (
        <div className="ge-tech">
          {err.gpu && <div><b>GPU:</b> {err.gpu}</div>}
          <div><b>Browser:</b> {navigator.userAgent}</div>
          <div className="ge-hint">
            Editing, export and AI still work — only the live preview needs the GPU.
            If this keeps happening, send these details in a GitHub issue.
          </div>
        </div>
      )}
    </div>
  );
}
