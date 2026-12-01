/**
 * Pure-logic tests for the traditional-editor additions: track occupancy
 * (no overlapping clips), the solo/duck mix rules, and timecode parsing.
 * Run: node scripts/test-editing.mjs
 */
import { build } from 'esbuild';
import { mkdirSync, readFileSync } from 'node:fs';

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: ['src/lib/overlap.ts'],
  bundle: true, format: 'esm', platform: 'node',
  outfile: 'tmp-test/overlap.mjs', logLevel: 'silent',
});
await build({
  entryPoints: ['src/lib/mix.ts'],
  bundle: true, format: 'esm', platform: 'node',
  outfile: 'tmp-test/mix.mjs', logLevel: 'silent',
});
await build({
  entryPoints: ['src/lib/timecode.ts'],
  bundle: true, format: 'esm', platform: 'node',
  outfile: 'tmp-test/goto.mjs', logLevel: 'silent',
});
const { resolveStart, overwriteRange, overlaps } = await import('../tmp-test/overlap.mjs');
const { isAudible, duckRegions, duckGainAt, mergeRegions, duckVolumeExpr } = await import('../tmp-test/mix.mjs');
const { parseTimecode } = await import('../tmp-test/goto.mjs');
await build({
  entryPoints: ['src/lib/advisories.ts'],
  bundle: true, format: 'esm', platform: 'node',
  outfile: 'tmp-test/advisories.mjs', logLevel: 'silent',
});
const { exportAdvisories, videoEnd, audioEnd } = await import('../tmp-test/advisories.mjs');

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { console.log(`  \u2713 ${name}`); pass++; }
  else { console.log(`  \u2717 ${name}${extra ? '  ' + extra : ''}`); fail++; }
};
const clip = (id, start, duration, extra = {}) => ({
  id, start, duration, in: 0, speed: 1, reversed: false, transitionOut: null, ...extra,
});

console.log('[editing] track occupancy');
{
  const a = clip('a', 0, 4);
  const b = clip('b', 4, 4);
  // dragging b left onto a must stop at a's end
  check('drag left stops against the previous clip', resolveStart([a], 4, 4, 1, 4) === 4);
  check('drag left into free space is allowed', resolveStart([a], 4, 4, 4.5, 4) === 4.5);
  // dragging a right onto b must stop so a ends at b.start
  check('drag right stops against the next clip', resolveStart([b], 0, 4, 3, 4) === 0);
  check('a shorter clip can move right up to the neighbour', resolveStart([b], 0, 4, 2, 2) === 2);
  check('negative starts are clamped to zero', resolveStart([], 0, 4, -5, 4) === 0);
  check('an empty track allows any position', resolveStart([], 0, 4, 12, 4) === 12);
  check('overlap detector agrees at the boundary', !overlaps(4, 4, a) && overlaps(3.9, 4, a));
  // three clips: the middle one is boxed in
  const c = clip('c', 8, 4);
  check('boxed-in clip cannot move', resolveStart([a, c], 4, 4, 5, 4) === 4);
  // shrinking the middle clip frees room
  check('a shortened clip fits the gap', resolveStart([a, c], 4, 4, 5, 2) === 5);
}

console.log('\n[editing] Shift-drag overwrite');
{
  let n = 0;
  const id = () => `new${++n}`;
  const nb = clip('n', 2, 8);
  // drop 4..6 inside 2..10 -> two pieces
  const mid = overwriteRange([nb], 4, 2, id);
  check('a middle drop keeps both sides', mid.keep.length === 1 && mid.extra.length === 1);
  check('left piece is trimmed to the drop start', mid.keep[0].duration === 2);
  check('right piece starts at the drop end', mid.extra[0].start === 6 && mid.extra[0].duration === 4);
  check('right piece advances its source in-point', mid.extra[0].in === 4);
  check('the left piece loses its outgoing transition', mid.keep[0].transitionOut === null);

  const head = overwriteRange([clip('n', 0, 5)], 3, 5, id);
  check('a tail drop trims the neighbour', head.keep.length === 1 && head.keep[0].duration === 3 && head.extra.length === 0);

  const tail = overwriteRange([clip('n', 3, 5)], 0, 5, id);
  check('a head drop moves the neighbour and its in-point',
    tail.keep.length === 1 && tail.keep[0].start === 5 && tail.keep[0].duration === 3 && tail.keep[0].in === 2);

  const all = overwriteRange([clip('n', 1, 2)], 0, 5, id);
  check('a fully covered clip is removed', all.remove.length === 1 && all.keep.length === 0);

  const none = overwriteRange([clip('n', 10, 2)], 0, 5, id);
  check('an untouched neighbour is kept as-is', none.keep.length === 1 && none.remove.length === 0 && none.keep[0].start === 10);
}

console.log('\n[editing] solo and ducking');
{
  const tr = (id, extra = {}) => ({ id, kind: 'audio', name: id, muted: false, hidden: false, locked: false, solo: false, duck: false, clips: [], ...extra });
  const music = tr('music', { duck: true, clips: [clip('m', 0, 20)] });
  const voice = tr('voice', { clips: [clip('v', 2, 3), clip('v2', 8, 2)] });
  const tracks = [music, voice];

  check('both tracks audible with no solo', isAudible(music, tracks) && isAudible(voice, tracks));
  const soloed = [music, { ...voice, solo: true }];
  check('solo silences the others', !isAudible(soloed[0], soloed) && isAudible(soloed[1], soloed));
  check('mute beats solo', !isAudible({ ...voice, solo: true, muted: true }, soloed));
  check('text tracks are never audible', !isAudible(tr('t', { kind: 'text' }), [tr('t', { kind: 'text' })]));

  const regions = duckRegions(tracks, 'music');
  check('duck regions come from the other track', JSON.stringify(regions) === JSON.stringify([[2, 5], [8, 10]]));
  check('music dips inside speech', Math.abs(duckGainAt(regions, 3, -12) - 0.2512) < 0.001);
  check('music is full level between speech', duckGainAt(regions, 6, -12) === 1);
  check('0 dB ducking is unity', duckGainAt(regions, 3, 0) === 1);
  check('adjacent spans merge', JSON.stringify(mergeRegions([[0, 2], [2, 4], [9, 10]])) === JSON.stringify([[0, 4], [9, 10]]));
  check('a ducked track does not duck itself', duckRegions([music], 'music').length === 0);

  const expr = duckVolumeExpr([[2, 5]], -12);
  check('ffmpeg expression covers the region', /between\(t\\,2\.000\\,5\.000\)/.test(expr) && /0\.2512/.test(expr));
  check('no regions means a plain unity expression', duckVolumeExpr([], -12) === '1');
}

console.log('\n[editing] go-to-time parsing');
{
  check('mm:ss', parseTimecode('01:05', 30) === 65);
  check('hh:mm:ss:ff', parseTimecode('01:00:00:00', 30) === 3600);
  check('mm:ss:ff uses fps', parseTimecode('00:02:15', 30) === 2.5);
  check('plain seconds', parseTimecode('12.5', 30) === 12.5);
  check('seconds with suffix', parseTimecode('12.5s', 30) === 12.5);
  check('frame number', parseTimecode('90f', 30) === 3);
  check('empty is rejected', parseTimecode('', 30) === null);
  check('garbage is rejected', parseTimecode('abc', 30) === null);
  check('a single number is seconds, not a timecode', parseTimecode('7', 30) === 7);
  check('too many fields is rejected', parseTimecode('1:2:3:4:5', 30) === null);
  check('non-numeric field is rejected', parseTimecode('01:xx', 30) === null);
}

console.log('\n[editing] export pre-flight notes');
{
  const tr = (id, kind, clips, extra = {}) => ({ id, kind, name: id, muted: false, hidden: false, locked: false, solo: false, duck: false, clips, ...extra });
  const proj = (tracks) => ({ tracks, settings: { width: 1920, height: 1080, fps: 30, background: '#000000', duckDb: -12 }, markers: [] });

  const clean = proj([tr('Video 1', 'video', [clip('a', 0, 8), clip('b', 8, 8)])]);
  check('a continuous cut has no advisories', exportAdvisories(clean).length === 0);
  check('video end is the last frame', videoEnd(clean) === 16);

  const hole = proj([tr('Video 1', 'video', [clip('a', 0, 6), clip('b', 8, 8)])]);
  const holeNotes = exportAdvisories(hole);
  check('a trim gap is reported', holeNotes.length === 1 && holeNotes[0].kind === 'gap');
  check('the gap note names ripple trim', /Ripple trim \(Q\/W\)/.test(holeNotes[0].text));
  check('the gap note gives the length', /2\.0s of black/.test(holeNotes[0].text));

  const tail = proj([
    tr('Video 1', 'video', [clip('a', 0, 24)]),
    tr('Audio 1', 'audio', [clip('m', 0, 26)]),
  ]);
  const tailNotes = exportAdvisories(tail);
  check('an audio tail is reported', tailNotes.some((n) => n.kind === 'tail'));
  check('the tail note gives the overhang', /2\.0s past the last video frame/.test(tailNotes.find((n) => n.kind === 'tail').text));
  check('audio end includes the music bed', audioEnd(tail) === 26);

  const muted = proj([
    tr('Video 1', 'video', [clip('a', 0, 24)]),
    tr('Audio 1', 'audio', [clip('m', 0, 26)], { muted: true }),
  ]);
  check('a muted track does not create a tail warning', exportAdvisories(muted).length === 0);

  const hidden = proj([tr('Video 1', 'video', [clip('a', 0, 8)], { hidden: true })]);
  check('a hidden track is not measured', videoEnd(hidden) === 0);
  check('an empty project has no advisories', exportAdvisories(proj([])).length === 0);
}

console.log('\n[editing] source invariants');
{
  // Found by editing a real piece: the bake canvas was created without an alpha
  // channel, so every baked title/overlay painted an opaque black rectangle over
  // the video underneath. The export still "succeeded", so only a pixel check
  // caught it — this keeps the fix from being undone.
  const exporter = readFileSync('src/engine/exporter.ts', 'utf8');
  const bakeBlock = exporter.slice(exporter.indexOf('bake complex clips'));
  check('the bake renderer keeps an alpha channel', /new Renderer\(canvas, \{ alpha: true \}\)/.test(bakeBlock));
  check('renderSingle clears to transparent for overlays',
    /beginFrame\('#000000', 0\)/.test(readFileSync('src/engine/frameSource.ts', 'utf8')));

  // A track is one lane: the raw pointer position must never be written straight
  // into clip.start by the timeline drag.
  const timeline = readFileSync('src/components/Timeline.tsx', 'utf8');
  check('clip drags go through the occupancy resolver', /mode: 'resolve'|'resolve'/.test(timeline) && /resolveStart\(/.test(timeline));
  check('shift-drag is wired to overwrite', /overwrite \? 'overwrite' : 'resolve'/.test(timeline));
  // Fine pointers need a real grab target; 9px was unusable with a mouse.
  const css = readFileSync('src/styles/app.css', 'utf8');
  const handle = css.match(/\.clip \.trim-handle \{[^}]*\}/)?.[0] ?? '';
  check('trim handles are at least 24px wide for fine pointers', /width: (2[4-9]|[3-9]\d)px/.test(handle), handle.slice(0, 90));
  check('coarse pointers keep the 44px trim handle', /\.clip \.trim-handle \{ width: var\(--tap\)/.test(css));
  // The empty-state sentence used to orphan the word "tab" on its own line at
  // 390px. It needs one block child (a flex parent splits text into anonymous
  // items, which defeats text-wrap) and "Edit tab" must stay unbreakable.
  check('the empty state is one balanced block', /\.te-copy \{[^}]*text-wrap: balance/.test(css));
  check('"Edit tab" cannot be split across lines', /className="nowrap">Edit tab</.test(timeline) && /\.nowrap \{ white-space: nowrap; \}/.test(css));
  check('the gpu error panel uses a defined surface token', !/var\(--surface-1\)/.test(css));
}

console.log(`\n[editing] ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
