/**
 * Node tests for the Phase-11 polish features (pure logic):
 *   - motion presets (Ken Burns / zoom / pan) — keyframe writers
 *   - screen/camera recording helpers — mime selection + extension
 *   - text gradient + RTL defaults and backward-compatible normalization
 *   - sample projects use the engine's centre-offset coordinate convention
 * The recording UI and inspector are exercised by tmp-test probes.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.window = globalThis;

// MediaRecorder shim so the recording helpers can be exercised in Node.
const SUPPORTED = new Set(['video/webm;codecs=vp9,opus', 'video/webm']);
globalThis.MediaRecorder = class {
  static isTypeSupported(t) { return SUPPORTED.has(t); }
};
// Node 22 exposes `navigator` as a getter-only global; redefine it.
const navShim = { mediaDevices: {} };
Object.defineProperty(globalThis, 'navigator', { value: navShim, configurable: true, writable: true });

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: [
    { in: 'src/lib/motion.ts', out: 'motion' },
    { in: 'src/lib/screenRecord.ts', out: 'screenRecord' },
    { in: 'src/lib/defaults.ts', out: 'defaults' },
    { in: 'src/lib/samples.ts', out: 'samples' },
  ],
  bundle: true, splitting: true, format: 'esm', platform: 'node', outdir: 'tmp-test/polish',
  outExtension: { '.js': '.mjs' }, logLevel: 'error',
});
const M = await import('../tmp-test/polish/motion.mjs');
const R = await import('../tmp-test/polish/screenRecord.mjs');
const D = await import('../tmp-test/polish/defaults.mjs');
const S = await import('../tmp-test/polish/samples.mjs');

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.error(`  ✗ ${n} ${x}`); } };

console.log('[motion] presets');
ok('six presets advertised', M.MOTION_PRESETS.length === 6);
const clip = { duration: 4, keyframes: { opacity: [{ t: 0, v: 1, ease: 'linear' }] } };
const kb = M.motionKeyframes(clip, 'kenburns');
ok('ken burns writes scale track', kb.scale.length === 2);
ok('ken burns zooms in (1 → 1.15)', kb.scale[0].v === 1 && kb.scale[1].v === 1.15);
ok('ken burns spans the clip duration', kb.scale[1].t === 4);
ok('ken burns drifts x and y', kb.x.length === 2 && kb.y.length === 2);
ok('ken burns preserves unrelated tracks', kb.opacity && kb.opacity.length === 1);
ok('zoom-in ends larger', M.motionKeyframes(clip, 'zoom-in').scale[1].v > 1);
ok('zoom-out starts larger', M.motionKeyframes(clip, 'zoom-out').scale[0].v > 1);
ok('pan-right moves left→right', (() => { const k = M.motionKeyframes(clip, 'pan-right'); return k.x[0].v < k.x[1].v; })());
ok('pan-left moves right→left', (() => { const k = M.motionKeyframes(clip, 'pan-left'); return k.x[0].v > k.x[1].v; })());
const none = M.motionKeyframes({ duration: 4, keyframes: { scale: [{ t: 0, v: 1, ease: 'linear' }], x: [{ t: 0, v: 0, ease: 'linear' }] } }, 'none');
ok('none removes motion tracks', !none.scale && !none.x && !none.y);
ok('motionKeyframes does not mutate the clip', clip.keyframes.scale === undefined);
ok('hasMotion detects a move', M.hasMotion({ keyframes: kb }));
ok('hasMotion false when empty', !M.hasMotion({ keyframes: {} }));
ok('short clip duration is clamped', M.motionKeyframes({ duration: 0, keyframes: {} }, 'zoom-in').scale[1].t === 0.1);

console.log('[record] helpers');
ok('canRecord true with MediaRecorder', R.canRecord());
ok('pickRecorderMime prefers a supported type', R.pickRecorderMime() === 'video/webm;codecs=vp9,opus');
ok('recordExtension webm', R.recordExtension('video/webm;codecs=vp9,opus') === 'webm');
ok('recordExtension mp4', R.recordExtension('video/mp4;codecs=avc1') === 'mp4');
ok('canRecordScreen false without getDisplayMedia', !R.canRecordScreen());
globalThis.navigator.mediaDevices.getDisplayMedia = () => {};
ok('canRecordScreen true with getDisplayMedia', R.canRecordScreen());

console.log('[text] gradient + RTL defaults');
const t = D.defaultText();
ok('default text has null gradient', t.gradient === null);
ok('default text is ltr', t.rtl === false);
const g = D.defaultText({ gradient: { from: '#fff', to: '#000', angle: 90 }, rtl: true });
ok('gradient partial honoured', g.gradient.angle === 90);
ok('rtl partial honoured', g.rtl === true);

console.log('[text] backward-compatible normalization');
const old = D.makeClip('trk');
old.text = { content: 'hi', font: 'Inter', size: 0.1, color: '#fff', weight: 700, italic: false, bg: null, stroke: null, strokeWidth: 0.06, align: 'center', shadow: true, letterSpacing: 0, animation: 'fade', animDur: 0.5 };
const norm = D.normalizeClip(old);
ok('old text gains gradient field', norm.text.gradient === null);
ok('old text gains rtl field', norm.text.rtl === false);
ok('old text content preserved', norm.text.content === 'hi');
ok('clip without text stays null', D.normalizeClip(D.makeClip('trk')).text === null);

console.log('[samples] centre-offset coordinates');
for (const meta of S.SAMPLES) {
  const built = S.buildSample(meta.id);
  const clips = built.project.tracks.flatMap((tr) => tr.clips);
  // Every centred title must sit at offset 0, not the old normalized 0.5.
  const xs = clips.flatMap((c) => (c.keyframes.x || []).map((k) => k.v));
  const ys = clips.flatMap((c) => (c.keyframes.y || []).map((k) => k.v));
  ok(`${meta.id} x offsets stay on-screen (|x|<=0.5)`, xs.every((v) => Math.abs(v) <= 0.5));
  ok(`${meta.id} y offsets stay on-screen (|y|<=0.5)`, ys.every((v) => Math.abs(v) <= 0.5));
}
const title = S.buildSample('title-lowerthird').project.tracks.flatMap((tr) => tr.clips)[0];
ok('title card is centred (x=0)', title.keyframes.x[0].v === 0);
ok('countdown description has no emoji keycaps', !/️⃣/.test(S.SAMPLES.find((m) => m.id === 'countdown').description));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
