/**
 * Background render queue.
 *
 * Exports run one at a time — two FFmpeg/WebCodecs pipelines at once exhaust
 * memory on a phone — but the user can line up several and keep editing while
 * they run. Each job takes a SNAPSHOT of the project and assets at enqueue
 * time, so later edits cannot change a render that is already queued. That is
 * the whole point of a queue: what you queued is what you get.
 *
 * The queue is deliberately in-memory. A persisted queue would resurrect
 * half-finished renders against media that may since have been deleted.
 */
import type { Asset, ExportSettings, Project } from '../types';
import { exportProject, type ExportResult } from '../engine/exporter';
import { uid, errorMessage } from './utils';

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface RenderJob {
  id: string;
  name: string;
  settings: ExportSettings;
  status: JobStatus;
  progress: number;
  phase: string;
  error: string | null;
  result: ExportResult | null;
  addedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** Snapshots — never mutated after enqueue. */
  project: Project;
  assets: Record<string, Asset>;
  rangeStart: number;
  duration: number;
}

export interface QueueSnapshot {
  jobs: RenderJob[];
  running: boolean;
}

type Listener = (s: QueueSnapshot) => void;

class RenderQueue {
  private jobs: RenderJob[] = [];
  private listeners = new Set<Listener>();
  private running = false;
  private abort: AbortController | null = null;
  /** Injected by the UI so the queue can be tested without a real exporter. */
  private runner: (job: RenderJob, onProgress: (phase: string, p: number) => void, signal: AbortSignal) => Promise<ExportResult> =
    (job, onProgress, signal) => exportProject({
      project: job.project, assets: job.assets, settings: job.settings,
      rangeStart: job.rangeStart, duration: job.duration, onProgress, signal,
    });

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.snapshot());
    return () => { this.listeners.delete(fn); };
  }

  snapshot(): QueueSnapshot {
    // Hand out copies so a consumer cannot mutate queue state directly.
    return { jobs: this.jobs.map((j) => ({ ...j })), running: this.running };
  }

  private emit() {
    const s = this.snapshot();
    for (const fn of this.listeners) fn(s);
  }

  private patch(id: string, patch: Partial<RenderJob>) {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));
    this.emit();
  }

  /** For tests: swap the exporter for a stub. */
  setRunner(fn: typeof this.runner) { this.runner = fn; }

  enqueue(input: {
    name: string; project: Project; assets: Record<string, Asset>;
    settings: ExportSettings; rangeStart: number; duration: number;
  }): string {
    const job: RenderJob = {
      id: uid('job'),
      name: input.name,
      settings: { ...input.settings },
      status: 'queued',
      progress: 0,
      phase: 'Waiting',
      error: null,
      result: null,
      addedAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      // Deep-ish snapshot: the project tree is replaced wholesale by the store
      // on every edit, so holding this reference is already a snapshot.
      project: input.project,
      assets: { ...input.assets },
      rangeStart: input.rangeStart,
      duration: input.duration,
    };
    this.jobs = [...this.jobs, job];
    this.emit();
    void this.pump();
    return job.id;
  }

  /** Run queued jobs in order until none are left. */
  private async pump(): Promise<void> {
    if (this.running) return;
    const next = this.jobs.find((j) => j.status === 'queued');
    if (!next) return;
    this.running = true;
    this.emit();
    this.patch(next.id, { status: 'running', startedAt: Date.now(), phase: 'Starting', progress: 0 });
    this.abort = new AbortController();
    try {
      const result = await this.runner(
        next,
        (phase, p) => this.patch(next.id, { phase, progress: Math.max(0, Math.min(1, p)) }),
        this.abort.signal,
      );
      // A cancel that landed mid-render must not be reported as success.
      const current = this.jobs.find((j) => j.id === next.id);
      if (current?.status === 'cancelled') {
        this.patch(next.id, { result: null, finishedAt: Date.now(), phase: 'Cancelled' });
      } else {
        this.patch(next.id, { status: 'done', progress: 1, phase: 'Done', result, finishedAt: Date.now() });
      }
    } catch (e) {
      const current = this.jobs.find((j) => j.id === next.id);
      if (current?.status === 'cancelled' || this.abort.signal.aborted) {
        this.patch(next.id, { phase: 'Cancelled', finishedAt: Date.now() });
      } else {
        this.patch(next.id, { status: 'failed', error: errorMessage(e), phase: 'Failed', finishedAt: Date.now() });
      }
    } finally {
      this.abort = null;
      this.running = false;
      this.emit();
      // Continue with the next job even if this one failed.
      void this.pump();
    }
  }

  cancel(id: string): void {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return;
    if (job.status === 'running') {
      this.patch(id, { status: 'cancelled', phase: 'Cancelling' });
      this.abort?.abort();
    } else if (job.status === 'queued') {
      this.patch(id, { status: 'cancelled', phase: 'Cancelled', finishedAt: Date.now() });
    }
  }

  retry(id: string): void {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || (job.status !== 'failed' && job.status !== 'cancelled')) return;
    this.patch(id, { status: 'queued', progress: 0, phase: 'Waiting', error: null, result: null, startedAt: null, finishedAt: null });
    void this.pump();
  }

  remove(id: string): void {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return;
    if (job.status === 'running') { this.cancel(id); return; }
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.emit();
  }

  clearFinished(): void {
    this.jobs = this.jobs.filter((j) => j.status === 'queued' || j.status === 'running');
    this.emit();
  }

  /** Counts for a badge, without exposing the whole queue. */
  counts() {
    return {
      queued: this.jobs.filter((j) => j.status === 'queued').length,
      running: this.jobs.filter((j) => j.status === 'running').length,
      done: this.jobs.filter((j) => j.status === 'done').length,
      failed: this.jobs.filter((j) => j.status === 'failed').length,
    };
  }
}

export const renderQueue = new RenderQueue();

/** Human label for a job's format and size, for the queue list. */
export function jobLabel(job: RenderJob): string {
  const s = job.settings;
  const bits = [s.format.toUpperCase()];
  if (s.format !== 'mp3' && s.format !== 'gif') bits.push(`${s.fps} fps`);
  bits.push(`${job.duration.toFixed(1)}s`);
  return bits.join(' · ');
}
