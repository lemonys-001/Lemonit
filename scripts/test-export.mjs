/**
 * Export wiring tests — the layer between the graph builder and the FFmpeg FS.
 *
 * Regression: stills are tagged `kind: 'image'` by the graph builder while the
 * exporter used to copy only `kind: 'media'`. A still on the timeline therefore
 * never reached the wasm virtual FS and every export died with
 * "media_…png: No such file or directory".
 *
 * Run: node scripts/test-export.mjs
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';

mkdirSync('tmp-test', { recursive: true });
writeFileSync('tmp-test/export-entry.ts', `
export { buildFFmpegGraph, inputsToWrite, extForAsset } from '../src/engine/exportGraph';
export { makeClip } from '../src/lib/defaults';
export { makeTrack, makeProject } from '../src/lib/defaults';
`);
await build({
  entryPoints: ['tmp-test/export-entry.ts'],
  bundle: true, format: 'esm', platform: 'node',
  outfile: 'tmp-test/export-bundle.mjs', logLevel: 'silent',
});
const E = await import('../tmp-test/export-bundle.mjs');
const { buildFFmpegGraph, inputsToWrite, extForAsset } = E;

let pass = 0, fail = 0;
const check = (name, cond) => {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name); }
};

// ---------------------------------------------------------------------------
const asset = (id, kind, extra = {}) => ({
  id, name: `${id}.${kind === 'image' ? 'png' : 'mp4'}`, kind,
  mime: kind === 'image' ? 'image/png' : 'video/mp4', size: 1000,
  duration: kind === 'image' ? 0 : 10, width: 640, height: 360, fps: 30,
  hasAudio: kind === 'video', thumb: null, proxyOf: null, createdAt: 0,
  ...extra,
});
const track = (id, kind, clips) => ({ id, kind, name: id, muted: false, hidden: false, locked: false, clips });
const clipFor = (assetId, start, duration, extra = {}) => ({
  ...E.makeClip('t1', { assetId, start, duration, in: 0 }), ...extra,
});
const projectOf = (tracks) => ({
  id: 'p', name: 't', version: 1,
  settings: { width: 640, height: 360, fps: 30, background: '#000' },
  tracks, markers: [], createdAt: 0, updatedAt: 0,
});
const graph = (tracks, assets, extra = {}) => buildFFmpegGraph({
  project: projectOf(tracks), assets, width: 640, height: 360, fps: 30,
  format: 'mp4', bitrateMbps: 8, quality: 'balanced', rangeStart: 0,
  duration: Math.max(...tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)), 1),
  audioMode: 'none', ...extra,
});

// 1. A still on the base track is an input that must be written -----------------
console.log('\nstill image on the base track');
const stillAssets = { img: asset('img', 'image') };
const stillRes = graph([track('t1', 'video', [clipFor('img', 0, 3)])], stillAssets);
{
  const img = stillRes.inputs.find((i) => i.assetId === 'img');
  check('graph declares the still as an input', !!img);
  check('its kind is "image" (the tag that used to fall through)', img?.kind === 'image');
  check('inputsToWrite includes the still', inputsToWrite(stillRes.inputs).some((i) => i.assetId === 'img'));
  check('every asset-bearing input is writable', stillRes.inputs.every((i) => !i.assetId || inputsToWrite(stillRes.inputs).includes(i)));
}

// 2. Video clips still write (no regression on the happy path) ------------------
console.log('\nvideo on the base track');
const vidAssets = { v: asset('v', 'video') };
const vidRes = graph([track('t1', 'video', [clipFor('v', 0, 4)])], vidAssets);
check('inputsToWrite includes the video', inputsToWrite(vidRes.inputs).some((i) => i.assetId === 'v'));

// 3. Overlays: a still above a video both need writing --------------------------
console.log('\nstill overlay above a video');
const mixedAssets = { v: asset('v', 'video'), img: asset('img', 'image') };
const mixedRes = graph([
  track('t1', 'video', [clipFor('v', 0, 4)]),
  track('t2', 'overlay', [{ ...clipFor('img', 1, 2), trackId: 't2' }]),
], mixedAssets);
{
  const wr = inputsToWrite(mixedRes.inputs).map((i) => i.assetId).sort();
  check('video and still both written', wr.includes('v') && wr.includes('img'));
  check('no asset input is left unwritten', mixedRes.inputs.filter((i) => i.assetId).every((i) => wr.includes(i.assetId)));
}

// 4. LUTs ride along as assets and must be written too --------------------------
console.log('\nLUT asset');
const lutAssets = {
  v: asset('v', 'video'),
  lut1: { id: 'lut1', name: 'Teal.cube', kind: 'lut', mime: 'text/plain', size: 10, duration: 0, width: 0, height: 0, fps: 0, hasAudio: false, thumb: null, proxyOf: null, createdAt: 0 },
};
const lutRes = graph([track('t1', 'video', [{ ...clipFor('v', 0, 3), color: { lutId: 'lut1' } }])], lutAssets);
check('LUT input is declared', lutRes.inputs.some((i) => i.assetId === 'lut1'));
check('LUT input is writable', inputsToWrite(lutRes.inputs).some((i) => i.assetId === 'lut1'));

// 5. Text / bake / mix inputs are NOT asset-backed and are written elsewhere ----
console.log('\nnon-asset inputs');
const textRes = graph([track('t1', 'text', [{
  ...E.makeClip('t1'), id: 'text1', kind: 'text', start: 0, duration: 2,
  text: { content: 'Hi', font: 'Inter', size: 0.09, color: '#fff', weight: 700, italic: false,
    bg: null, stroke: null, strokeWidth: 0.06, align: 'center', shadow: true, letterSpacing: 0,
    animation: 'fade', animDur: 0.5, gradient: null, rtl: false },
}])], {});
{
  const textInputs = textRes.inputs.filter((i) => i.kind === 'text');
  check('text input has no assetId', textInputs.every((i) => !i.assetId));
  check('inputsToWrite leaves text alone', inputsToWrite(textRes.inputs).every((i) => i.kind !== 'text'));
}

// 6. extForAsset gives stills a real image extension ----------------------------
console.log('\nfile extensions');
check('still → png', extForAsset(stillAssets.img) === 'png');
check('video → mp4', extForAsset(vidAssets.v) === 'mp4');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
