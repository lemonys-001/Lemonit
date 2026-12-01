/**
 * Render queue list. Jobs run one at a time in the background; each holds a
 * snapshot of the project taken when it was queued, so continued editing does
 * not change a render that is already lined up.
 */
import { useEffect, useState } from 'react';
import { renderQueue, jobLabel, type RenderJob } from '../lib/renderQueue';
import { downloadBlob, formatBytes } from '../lib/utils';
import { IconDownload, IconTrash, IconExport } from './Icons';

export function RenderQueuePanel() {
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  useEffect(() => renderQueue.subscribe((s) => setJobs(s.jobs)), []);
  if (!jobs.length) return null;

  const finished = jobs.filter((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled').length;

  return (
    <div className="panel-section queue">
      <div className="panel-label"><IconExport style={{ width: 13, height: 13, verticalAlign: -2 }} /> Render queue</div>
      <p className="small faint">
        Jobs render one at a time so a phone does not run out of memory. Each one uses the
        project as it was when you queued it.
      </p>
      <div className="queue-list">
        {jobs.map((j) => (
          <div key={j.id} className={`queue-job ${j.status}`}>
            <div className="queue-head">
              <span className="queue-name" title={j.name}>{j.name}</span>
              <span className={`queue-status ${j.status}`}>{j.status}</span>
            </div>
            <div className="queue-meta small faint">{jobLabel(j)}</div>
            {j.status === 'running' && (
              <>
                <div className="storage-bar"><div style={{ width: `${j.progress * 100}%` }} /></div>
                <div className="small faint">{j.phase} · {Math.round(j.progress * 100)}%</div>
              </>
            )}
            {j.status === 'failed' && <div className="small queue-error">{j.error}</div>}
            {j.status === 'done' && j.result && (
              <div className="small faint">{formatBytes(j.result.blob.size)} · {j.result.engine}</div>
            )}
            <div className="queue-actions">
              {j.status === 'done' && j.result && (
                <button className="btn sm" onClick={() => downloadBlob(j.result!.blob, j.result!.filename)}>
                  <IconDownload /> Download
                </button>
              )}
              {(j.status === 'queued' || j.status === 'running') && (
                <button className="btn sm ghost" onClick={() => renderQueue.cancel(j.id)}>Cancel</button>
              )}
              {(j.status === 'failed' || j.status === 'cancelled') && (
                <button className="btn sm ghost" onClick={() => renderQueue.retry(j.id)}>Retry</button>
              )}
              {j.status !== 'running' && (
                <button className="icon-btn" aria-label={`Remove ${j.name} from the queue`} onClick={() => renderQueue.remove(j.id)}>
                  <IconTrash />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {finished > 0 && (
        <button className="btn sm ghost block" style={{ marginTop: 8 }} onClick={() => renderQueue.clearFinished()}>
          Clear finished ({finished})
        </button>
      )}
    </div>
  );
}
