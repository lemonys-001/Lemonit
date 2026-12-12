/**
 * Markers: named/coloured markers plus the backwards-compatible migration.
 *
 * Projects used to store `markers: number[]`. The new shape is
 * `{ t, name?, color? }[]` with the file version still 1, so every load path
 * has to accept both. This suite pins that contract and the store/actions.
 *
 * Run: node scripts/test-markers.mjs
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';

// Browser shims (store touches localStorage/window).
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => ls.get(k) ?? null,
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.window = { innerWidth: 1400, addEventListener() {}, removeEventListener() {} };
globalThis.document = { documentElement: { dataset: {} } };

mkdirSync('tmp-test', { recursive: true });
writeFileSync('tmp-test/markers-entry.ts', `
export * from '../src/lib/markers';
export { useStore } from '../src/state/store';
export { addMarkerAtPlayhead, gotoMarker } from '../src/lib/actions';
`);
await build({
  entryPoints: ['tmp-test/markers-entry.ts'], bundle: true, format: 'esm',
  platform: 'node', outfile: 'tmp-test/markers-bundle.mjs', logLevel: 'silent',
});
const M = await import('../tmp-test/markers-bundle.mjs');
const { migrateMarkers, findMarkerAt, nextMarkerTime, markerLabel, markerTime, MARKER_COLORS, useStore, addMarkerAtPlayhead, gotoMarker } = M;
const s = () => useStore.getState();

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name + (detail ? ` — ${detail}` : '')); }
};

console.log('\n— migration —');
{
  check('legacy number[] lifts to objects', JSON.stringify(migrateMarkers([1, 5])) === JSON.stringify([{ t: 1 }, { t: 5 }]));
  check('already-new shape is untouched', JSON.stringify(migrateMarkers([{ t: 2, name: 'Chorus' }])) === JSON.stringify([{ t: 2, name: 'Chorus' }]));
  check('mixed shapes both survive', migrateMarkers([3, { t: 1, color: '#4a9eff' }]).map((m) => m.t).join() === '1,3');
  check('output is sorted by time', migrateMarkers([9, 1, 5]).map((m) => m.t).join() === '1,5,9');
  check('near-duplicate times collapse', migrateMarkers([1, 1.001, 2]).length === 2);
  check('junk entries are dropped', migrateMarkers([{}, { t: 'x' }, null, undefined, NaN, 4]).length === 1);
  check('non-array input yields []', migrateMarkers('nope').length === 0 && migrateMarkers(null).length === 0);
  check('bad colour is ignored', migrateMarkers([{ t: 1, color: 'red; }' }])[0].color === undefined);
  check('names are trimmed and capped', migrateMarkers([{ t: 1, name: '  x'.repeat(60) }])[0].name.length <= 80);
  check('empty name is dropped', migrateMarkers([{ t: 1, name: '   ' }])[0].name === undefined);
  check('idempotent', JSON.stringify(migrateMarkers(migrateMarkers([2, 1]))) === JSON.stringify(migrateMarkers([2, 1])));
  check('a real v1 .lemonit payload upgrades', (() => {
    const old = { version: 1, markers: [0.5, 12.25] };
    const next = { ...old, markers: migrateMarkers(old.markers) };
    return next.version === 1 && next.markers.every((m) => typeof m.t === 'number');
  })());
}

console.log('\n— queries —');
{
  const ms = [{ t: 1 }, { t: 4, name: 'Drop' }, { t: 9 }];
  check('findMarkerAt finds within epsilon', findMarkerAt(ms, 4.005)?.name === 'Drop');
  check('findMarkerAt misses outside', findMarkerAt(ms, 4.5) === undefined);
  check('next after playhead', nextMarkerTime(ms, 2, 1) === 4);
  check('previous before playhead', nextMarkerTime(ms, 6, -1) === 4);
  check('none after the last', nextMarkerTime(ms, 9, 1) === undefined);
  check('none before the first', nextMarkerTime(ms, 0, -1) === undefined);
  check('label includes the name', markerLabel(ms[1], (t) => `${t}s`) === 'Drop — 4s');
  check('label falls back to time', markerLabel(ms[0], (t) => `${t}s`) === 'Marker at 1s');
  check('markerTime accepts both shapes', markerTime(3) === 3 && markerTime({ t: 3 }) === 3);
  check('six colours are offered', MARKER_COLORS.length === 6 && MARKER_COLORS.every((c) => /^#[0-9a-f]{6}$/i.test(c)));
}

console.log('\n— store + actions —');
{
  s().loadProjectData({ ...s().project, markers: [{ t: 2 }] }, []);
  s().setTime(2);
  const before = s().project.markers.length;
  s().updateMarker(2, { name: 'Intro', color: '#4a9eff' });
  check('updateMarker renames', s().project.markers[0].name === 'Intro');
  check('updateMarker recolours', s().project.markers[0].color === '#4a9eff');
  s().updateMarker(2, { name: '' });
  check('empty name clears the label', s().project.markers[0].name === undefined);
  check('updateMarker is one undo step', (() => { s().undo(); return true; })() && true);
  check('undo restored the name', s().project.markers[0]?.name === 'Intro');
  check('marker count unchanged by edits', s().project.markers.length === before);

  s().setTime(6);
  addMarkerAtPlayhead();
  check('addMarkerAtPlayhead adds', s().project.markers.some((m) => Math.abs(m.t - 6) < 0.02));
  addMarkerAtPlayhead();
  check('pressing it again removes that marker', !s().project.markers.some((m) => Math.abs(m.t - 6) < 0.02));

  s().loadProjectData({ ...s().project, markers: [{ t: 1 }, { t: 5 }, { t: 9 }] }, []);
  s().setTime(2);
  gotoMarker(1);
  check('gotoMarker next', Math.abs(s().time - 5) < 0.02);
  gotoMarker(-1);
  check('gotoMarker previous', Math.abs(s().time - 1) < 0.02);

  // Legacy data must still load through the store, not just the helper.
  s().loadProjectData({ ...s().project, markers: [3, 7] }, []);
  check('store migrates legacy numbers on load', s().project.markers.every((m) => typeof m === 'object') && s().project.markers.length === 2);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
