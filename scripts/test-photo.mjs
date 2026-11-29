/**
 * Node unit tests for the v1.1 pure logic: photo geometry, histogram/auto-color,
 * and object-tracking post-processing. Bundles TS with esbuild (no browser).
 * Run: node scripts/test-photo.mjs
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';

// minimal shims so the store module loads (no DOM calls are exercised here)
const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: {
    edit: 'src/photo/edit.ts',
    histogram: 'src/lib/histogram.ts',
    tracking: 'src/ai/tracking.ts',
    photoStore: 'src/state/photoStore.ts',
  },
  bundle: true, format: 'esm', platform: 'node', outdir: 'tmp-test',
  outExtension: { '.js': '.mjs' }, logLevel: 'silent',
});
const edit = await import('../tmp-test/edit.mjs');
const { computeHistogram, autoColor } = await import('../tmp-test/histogram.mjs');
const tracking = await import('../tmp-test/tracking.mjs');
const { usePhotoStore } = await import('../tmp-test/photoStore.mjs');

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name); }
}
const near = (a, b, eps = 1e-3) => Math.abs(a - b) < eps;

console.log('photo geometry');
check('orientedDims 0 keeps dims', JSON.stringify(edit.orientedDims(4000, 3000, 0)) === '{"w":4000,"h":3000}');
check('orientedDims 90 swaps', JSON.stringify(edit.orientedDims(4000, 3000, 90)) === '{"w":3000,"h":4000}');
check('orientedDims 180 keeps', JSON.stringify(edit.orientedDims(4000, 3000, 180)) === '{"w":4000,"h":3000}');
check('orientedDims 270 swaps', JSON.stringify(edit.orientedDims(4000, 3000, 270)) === '{"w":3000,"h":4000}');

const meta = { width: 4000, height: 3000 };
const base = edit.defaultPhotoEdit();
check('output size identity = source', JSON.stringify(edit.photoOutputSize(meta, base, 1)) === '{"w":4000,"h":3000}');
check('output size 90 swaps', JSON.stringify(edit.photoOutputSize(meta, { ...base, rotation: 90 }, 1)) === '{"w":3000,"h":4000}');
check('output size scale 0.5', JSON.stringify(edit.photoOutputSize(meta, base, 0.5)) === '{"w":2000,"h":1500}');
const cropped = { ...base, crop: { l: 0.1, t: 0.1, r: 0.1, b: 0.1 } };
check('output size crop 10% each side', JSON.stringify(edit.photoOutputSize(meta, cropped, 1)) === '{"w":3200,"h":2400}');

check('coverScale 0deg = 1', near(edit.coverScale(0, 1000, 1000), 1));
check('coverScale >1 for nonzero angle', edit.coverScale(10, 1000, 1000) > 1.1);
check('coverScale wider for landscape', edit.coverScale(10, 2000, 1000) > edit.coverScale(10, 1000, 1000));

const sq = edit.cropForAspect(4000, 3000, 1);
check('crop 4:3 -> 1:1 trims sides', sq.l > 0 && sq.r > 0 && sq.t === 0 && sq.b === 0);
check('crop 4:3 -> 1:1 keeps 75% width', near(1 - sq.l - sq.r, 0.75));
const wide = edit.cropForAspect(4000, 3000, 16 / 9);
check('crop 4:3 -> 16:9 trims top/bottom', wide.t > 0 && wide.b > 0 && wide.l === 0);
check('crop null = no crop', JSON.stringify(edit.cropForAspect(4000, 3000, null)) === '{"l":0,"t":0,"r":0,"b":0}');
check('crop matching aspect = no crop', JSON.stringify(edit.cropForAspect(1920, 1080, 16 / 9)) === '{"l":0,"t":0,"r":0,"b":0}');

check('rotateStep +1 from 0 = 90', edit.rotateStep(0, 1) === 90);
check('rotateStep +1 from 270 = 0', edit.rotateStep(270, 1) === 0);
check('rotateStep -1 from 0 = 270', edit.rotateStep(0, -1) === 270);

const vivid = edit.applyPreset(base, 'vivid');
check('applyPreset vivid sets saturation', vivid.color.saturation === 0.35 && vivid.preset === 'vivid');
const noir = edit.applyPreset(base, 'noir');
check('applyPreset noir desaturates', noir.color.saturation === -1);
check('applyPreset none resets color', JSON.stringify(edit.applyPreset(vivid, 'none').color) === JSON.stringify(base.color));
check('isIdentityEdit true for default', edit.isIdentityEdit(base));
check('isIdentityEdit false after preset', !edit.isIdentityEdit(vivid));

const sc = edit.sanitizeCrop({ l: 0.8, t: 0, r: 0.8, b: 0 });
check('sanitizeCrop prevents crossing', sc.l + sc.r <= 0.95 + 1e-9);

console.log('histogram + auto color');
function flat(r, g, b, n = 4000) {
  const a = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { a[i * 4] = r; a[i * 4 + 1] = g; a[i * 4 + 2] = b; a[i * 4 + 3] = 255; }
  return a;
}
const hMid = computeHistogram(flat(128, 128, 128));
check('histogram counts pixels', hMid.count === 4000);
check('histogram mean mid ~0.5', near(hMid.meanLuma, 0.502, 0.01));
const acMid = autoColor(hMid);
check('auto color flat gray: no contrast boost', acMid.contrast === 0);
check('auto color flat gray: small exposure', Math.abs(acMid.exposure) < 0.2);

const hDark = computeHistogram(flat(25, 25, 25));
check('auto color dark -> positive exposure', autoColor(hDark).exposure > 0.3);
const hBright = computeHistogram(flat(235, 235, 235));
check('auto color bright -> negative exposure', autoColor(hBright).exposure < -0.3);
const hBlue = computeHistogram(flat(80, 110, 200));
check('auto color blue cast -> warm (positive temp)', autoColor(hBlue).temperature > 0.1);
const hRed = computeHistogram(flat(210, 120, 80));
check('auto color red cast -> cool (negative temp)', autoColor(hRed).temperature < -0.1);

// low-contrast gradient (values clustered 100..150)
const grad = new Uint8Array(4000 * 4);
for (let i = 0; i < 4000; i++) { const v = 100 + (i % 50); grad[i * 4] = v; grad[i * 4 + 1] = v; grad[i * 4 + 2] = v; grad[i * 4 + 3] = 255; }
const acGrad = autoColor(computeHistogram(grad));
check('auto color low-contrast -> positive contrast', acGrad.contrast > 0);
check('auto color values within safe ranges',
  acGrad.exposure >= -0.7 && acGrad.exposure <= 0.7 && acGrad.contrast >= 0 && acGrad.contrast <= 0.3 &&
  Math.abs(acGrad.temperature) <= 0.35);

console.log('object tracking');
const pts = [];
for (let i = 0; i < 40; i++) pts.push({ t: i / 5, x: 0.2 + i * 0.01 + (i % 2 ? 0.02 : -0.02), y: 0.5 });
const sm = tracking.smoothTrack(pts, 2);
check('smoothTrack preserves length', sm.length === pts.length);
check('smoothTrack reduces jitter', Math.abs(sm[10].x - (0.2 + 10 * 0.01)) < Math.abs(pts[10].x - (0.2 + 10 * 0.01)) + 1e-9);
const dec = tracking.decimate(pts, 10);
check('decimate caps count', dec.length === 10);
check('decimate keeps endpoints', dec[0].t === pts[0].t && dec[9].t === pts[39].t);
const kf = tracking.trackToKeyframes(pts, { smoothing: 2, maxKeys: 20 });
check('trackToKeyframes x/y lengths match', kf.x.length === kf.y.length && kf.x.length <= 20);
check('trackToKeyframes centered (v = p-0.5)', near(kf.x[0].v, pts[0].x - 0.5, 0.05));
check('trackToKeyframes sorted by time', kf.x.every((k, i) => i === 0 || k.t >= kf.x[i - 1].t));
const b = tracking.trackBounds(pts);
check('trackBounds cx within range', b.cx >= b.minX && b.cx <= b.maxX);
check('trackBounds width >= 0', b.w >= 0 && b.h >= 0);
check('trackBounds empty safe', tracking.trackBounds([]).cx === 0.5);

console.log('photo store');
const ps = () => usePhotoStore.getState();
const activeEdit = () => ps().edits[ps().activeId];
usePhotoStore.setState({
  photos: [{ id: 'p1', name: 'a.jpg', width: 4000, height: 3000, mime: 'image/jpeg', size: 1, thumb: null, createdAt: 1, hasAlpha: false }],
  activeId: 'p1', edits: { p1: edit.defaultPhotoEdit() }, past: [], future: [], loaded: true,
});
ps().patchColor({ exposure: 0.4 });
check('store patchColor applies', activeEdit().color.exposure === 0.4);
check('store patchColor snapshots history', ps().past.length === 1);
ps().rotate(1);
check('store rotate -> 90', activeEdit().rotation === 90);
ps().flip('h');
check('store flipH toggles', activeEdit().flipH === true);
// rotation is 90 here, so the oriented source is portrait 3000x4000 → 1:1 trims top/bottom
ps().setAspect(1);
check('store setAspect 1:1 trims portrait top/bottom', activeEdit().crop.t > 0 && activeEdit().crop.b > 0);
const beforeUndo = activeEdit().crop.t;
ps().undo();
check('store undo reverts aspect', activeEdit().crop.t !== beforeUndo);
ps().redo();
check('store redo restores aspect', Math.abs(activeEdit().crop.t - beforeUndo) < 1e-9);
ps().beginHistory();
const histLen = ps().past.length;
ps().beginHistory();
check('store beginHistory dedupes no-op', ps().past.length === histLen);
ps().reset();
check('store reset -> identity', edit.isIdentityEdit(activeEdit()));
ps().patchColor({ saturation: 0.5 }, false);
check('store no-history patch keeps past length', ps().past.length === histLen);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
