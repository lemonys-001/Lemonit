/**
 * Media probe tests — the "recording imports as 00:00" bug class.
 *
 * Regression: a WebM written by MediaRecorder has no Duration in its header,
 * so `HTMLVideoElement.duration` is permanently Infinity. The importer did
 * `isFinite(el.duration) ? el.duration : 0`, turning every such recording into
 * a 0-duration asset, which `addAssetToTimeline` then placed as a 0.2s clip
 * with a "00:00" badge. Lemonit's own "Record screen or camera" produced files
 * in exactly that shape, so it broke itself.
 *
 * The fix is the spec-blessed end-seek: set currentTime past the end and wait
 * for the element to report a real duration. These tests drive settleDuration
 * with a fake element so they need no browser.
 *
 * Run: node scripts/test-media-probe.mjs
 */
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

// Browser shims (media.ts imports the store, which touches localStorage/window).
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => ls.get(k) ?? null,
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.window = { innerWidth: 1400, addEventListener() {}, removeEventListener() {} };
globalThis.document = { documentElement: { dataset: {} } };

mkdirSync('tmp-test', { recursive: true });
writeFileSync('tmp-test/media-probe-entry.ts', `
export { settleDuration } from '../src/engine/media';
`);
await build({
  entryPoints: ['tmp-test/media-probe-entry.ts'],
  bundle: true, format: 'esm', platform: 'node',
  outfile: 'tmp-test/media-probe-bundle.mjs', logLevel: 'silent',
  external: ['idb', 'zustand', 'zustand/*'],
});
const { settleDuration } = await import('../tmp-test/media-probe-bundle.mjs');

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name, extra); }
};

/** A fake media element whose duration only becomes known after a deep seek. */
function fakeEl({ headerDuration = Infinity, realDuration = 1.965, resolvesOnSeek = true, hang = false } = {}) {
  const el = {
    duration: headerDuration,
    currentTime: 0,
    ontimeupdate: null,
  };
  Object.defineProperty(el, 'currentTime', {
    get() { return this._t ?? 0; },
    set(v) {
      this._t = v;
      if (!resolvesOnSeek || !(v > 1e6)) return;
      if (hang) return;
      // The element "scans to the end" asynchronously, like a real browser.
      setTimeout(() => {
        this.duration = realDuration;
        this.ontimeupdate?.();
      }, 5);
    },
  });
  return el;
}

const settle = (el, ms = 4000) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(null), ms);
  settleDuration(el, (d) => { clearTimeout(timer); resolve(d); });
});

// 1. Callers short-circuit on a finite header rather than calling in ---------
//    (settleDuration exists only for the Infinity case, so a well-formed
//    container must never reach it — asserted against the source, because the
//    guard lives at each call site.)
console.log('\nwell-formed containers never reach the recovery path');
{
  const src = readFileSync('src/engine/media.ts', 'utf8') + readFileSync('src/engine/mediaDecode.ts', 'utf8');
  const sites = src.split('settleDuration(').length - 1 + (src.match(/currentTime = 1e101/g) || []).length;
  check('media.ts guards probeVideo with isFinite', /if \(!isFinite\(el\.duration\)\) \{\s*settleDuration/.test(
    readFileSync('src/engine/media.ts', 'utf8')));
  check('media.ts guards probeAudio with isFinite', /if \(isFinite\(el\.duration\)\) \{[^}]*resolve\(d\); return; \}/.test(
    readFileSync('src/engine/media.ts', 'utf8')));
  check('mediaDecode.ts guards the converted-video probe', /if \(isFinite\(el\.duration\)\) \{ finish/.test(
    readFileSync('src/engine/mediaDecode.ts', 'utf8')));
  check('the recovery path exists in all three probes', sites >= 3, `${sites} sites`);
}

// 2. MediaRecorder WebM: Infinity resolves via the end-seek -------------------
console.log('\nMediaRecorder WebM (no header duration)');
{
  const el = fakeEl({ headerDuration: Infinity, realDuration: 1.965 });
  const d = await settle(el);
  check('recovers the real duration', d === 1.965, `got ${d}`);
  check('performs the deep seek', el.currentTime > 1e6, `currentTime ${el.currentTime}`);
  check('is not reported as 0 (the old bug)', d !== 0, `got ${d}`);
}

// 3. A longer recording also recovers ---------------------------------------
console.log('\nlong recording');
{
  const el = fakeEl({ headerDuration: Infinity, realDuration: 184.32 });
  const d = await settle(el);
  check('recovers 3+ minutes', d === 184.32, `got ${d}`);
}

// 4. An element that never resolves falls back to 0, not a hang --------------
console.log('\nan element that never reports a duration');
{
  const el = fakeEl({ headerDuration: Infinity, hang: true });
  const t0 = Date.now();
  const d = await settle(el, 5000);
  const ms = Date.now() - t0;
  check('resolves instead of hanging', d !== null, 'timed out');
  check('falls back to 0', d === 0, `got ${d}`);
  check('does so on its own 4s fallback', ms < 4900, `${ms}ms`);
}

// 5. Calls done() exactly once even if several timeupdates fire --------------
console.log('\ncalled once');
{
  const el = fakeEl({ headerDuration: Infinity, realDuration: 7 });
  let calls = 0;
  let value = null;
  await new Promise((resolve) => {
    settleDuration(el, (d) => { calls++; value = d; setTimeout(resolve, 40); });
  });
  check('the callback fires exactly once', calls === 1, `${calls} calls`);
  check('with the recovered value', value === 7, `got ${value}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
