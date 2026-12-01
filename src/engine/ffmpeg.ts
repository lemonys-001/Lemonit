/**
 * FFmpeg.wasm singleton.
 * The runtime is fully self-hosted under /ffmpeg (copied from node_modules by
 * scripts/copy-ffmpeg.mjs) so exports work offline and without CDN access.
 * We use the single-thread core: it needs no Cross-Origin-Isolation headers
 * and runs in every modern browser, including iOS Safari.
 */
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { errorMessage } from '../lib/utils';

let instance: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;
let progressHandler: ((p: number) => void) | null = null;
let logBuffer: string[] = [];
const MAX_LOG = 400;

/** Absolute URL under the app base (works with base './' on any sub-path). */
export function appURL(path: string): string {
  return new URL(path, document.baseURI).href;
}

export function ffmpegLogTail(): string {
  return logBuffer.slice(-60).join('\n');
}

export async function getFFmpeg(onProgress?: (p: number) => void): Promise<FFmpeg> {
  progressHandler = onProgress ?? null;
  if (instance) return instance;
  if (!loadPromise) {
    loadPromise = (async () => {
      const ff = new FFmpeg();
      ff.on('log', ({ message }) => {
        logBuffer.push(message);
        if (logBuffer.length > MAX_LOG) logBuffer = logBuffer.slice(-MAX_LOG);
      });
      ff.on('progress', ({ progress }) => {
        if (progressHandler && isFinite(progress)) progressHandler(Math.min(1, Math.max(0, progress)));
      });
      try {
        await ff.load({
          classWorkerURL: appURL('ffmpeg/esm/worker.js'),
          coreURL: appURL('ffmpeg/core/ffmpeg-core.js'),
          wasmURL: appURL('ffmpeg/core/ffmpeg-core.wasm'),
        });
      } catch (e) {
        // ff.load rejects with a bare string from the worker, so surface the
        // real cause plus the log tail instead of "undefined".
        const tail = ffmpegLogTail();
        throw new Error(
          `FFmpeg could not start: ${errorMessage(e)}` + (tail ? `\n${tail}` : ''),
        );
      }
      instance = ff;
      return ff;
    })();
    loadPromise.catch(() => { loadPromise = null; });
  }
  return loadPromise;
}

export function setFFmpegProgressHandler(fn: ((p: number) => void) | null) {
  progressHandler = fn;
}

/** Hard-cancel: kills the worker so a running encode stops immediately. */
export function terminateFFmpeg() {
  if (instance) {
    try { instance.terminate(); } catch { /* noop */ }
  }
  instance = null;
  loadPromise = null;
  queue = Promise.resolve();
}

/** Serialize exec calls — the wasm core is single-threaded. */
let queue: Promise<unknown> = Promise.resolve();
export function execFFmpeg(ff: FFmpeg, args: string[]): Promise<number> {
  const run = () => ff.exec(args);
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}

export async function ffWrite(ff: FFmpeg, name: string, data: Uint8Array | Blob): Promise<void> {
  const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
  await ff.writeFile(name, bytes);
}

export async function ffReadBlob(ff: FFmpeg, name: string, mime: string): Promise<Blob> {
  const data = (await ff.readFile(name)) as Uint8Array;
  // Copy into a fresh buffer so we can free the wasm file right after.
  return new Blob([data.slice()], { type: mime });
}

export async function ffCleanup(ff: FFmpeg, names: string[]): Promise<void> {
  for (const n of names) {
    try { await ff.deleteFile(n); } catch { /* already gone */ }
  }
}

/** Rough capability probe used by the UI. */
export function ffmpegSupport(): { wasm: boolean; threads: boolean } {
  return {
    wasm: typeof WebAssembly === 'object',
    threads: typeof SharedArrayBuffer !== 'undefined' && (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true,
  };
}
