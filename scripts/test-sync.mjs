/**
 * Phase 4 tests: split-screen/PiP geometry and beat-synced cutting.
 *
 * The layout maths is checked by mirroring the renderer's own contain-fit and
 * asserting the resulting box lands exactly on the requested cell — that is the
 * only way to know a "2 side by side" preset really produces two half-frame
 * clips instead of two overlapping ones.
 */
import { build } from 'esbuild';
import { mkdirSync, readFileSync } from 'node:fs';

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: [
    { in: 'src/lib/layouts.ts', out: 'layouts' },
    { in: 'src/lib/beatSync.ts', out: 'beatSync' },
    { in: 'src/lib/beats.ts', out: 'beats' },
  ],
  bundle: true, format: 'esm', platform: 'node', outdir: 'tmp-test/sync',
  outExtension: { '.js': '.mjs' }, logLevel: 'error',
});
const L = await import('../tmp-test/sync/layouts.mjs');
const S = await import('../tmp-test/sync/beatSync.mjs');

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { console.log(`  \u2713 ${n}`); pass++; } else { console.log(`  \u2717 ${n} ${x}`); fail++; } };
const near = (a, b, t = 1e-3) => Math.abs(a - b) < t;
const eq = (n, a, b) => ok(n, a === b, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

console.log('\n[layouts] definitions');
{
  ok('there are layouts to choose from', L.LAYOUTS.length >= 8, String(L.LAYOUTS.length));
  ok('ids are unique', new Set(L.LAYOUTS.map((l) => l.id)).size === L.LAYOUTS.length);
  for (const l of L.LAYOUTS) {
    eq(`${l.id}: cell count matches its clip count`, l.cells.length, l.count);
    ok(`${l.id}: every cell is inside the frame`, l.cells.every((c) => c.x >= -1e-9 && c.y >= -1e-9 && c.x + c.w <= 1 + 1e-9 && c.y + c.h <= 1 + 1e-9),
      JSON.stringify(l.cells.find((c) => c.x + c.w > 1.0001)));
    ok(`${l.id}: every cell has area`, l.cells.every((c) => c.w > 0.05 && c.h > 0.05));
  }
  // Non-PiP layouts must not overlap; PiP deliberately does.
  const overlap = (a, b) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;
  for (const l of L.LAYOUTS.filter((x) => !x.id.startsWith('pip'))) {
    let bad = 0;
    for (let i = 0; i < l.cells.length; i++) for (let j = i + 1; j < l.cells.length; j++) if (overlap(l.cells[i], l.cells[j])) bad++;
    eq(`${l.id}: cells do not overlap`, bad, 0);
  }
  for (const l of L.LAYOUTS.filter((x) => x.id.startsWith('pip'))) {
    ok(`${l.id}: the overlay sits inside the base`, l.cells[1].x >= 0 && l.cells[1].x + l.cells[1].w <= 1);
    ok(`${l.id}: the base is the full frame`, l.cells[0].w === 1 && l.cells[0].h === 1);
  }
  eq('an unknown layout resolves to undefined', L.layoutById('nope'), undefined);
  ok('a known layout resolves', L.layoutById('grid4')?.count === 4);
}

console.log('\n[layouts] a patched clip lands exactly on its cell');
{
  const sources = [[1920, 1080], [1080, 1920], [1000, 1000], [720, 480], [3840, 2160], [640, 640]];
  const projects = [[1920, 1080], [1080, 1920], [1080, 1080]];
  let worst = 0, worstAt = '';
  for (const l of L.LAYOUTS) {
    for (let ci = 0; ci < l.cells.length; ci++) {
      for (const [sw, sh] of sources) {
        for (const [pw, ph] of projects) {
          const cell = l.cells[ci];
          const patch = L.fitCell(cell, sw, sh, pw, ph);
          const box = L.renderedBox(patch, sw, sh, pw, ph);
          for (const k of ['x', 'y', 'w', 'h']) {
            const d = Math.abs(box[k] - cell[k]);
            if (d > worst) { worst = d; worstAt = `${l.id} cell${ci} src${sw}x${sh} proj${pw}x${ph} ${k}: ${box[k].toFixed(4)} vs ${cell[k].toFixed(4)}`; }
          }
        }
      }
    }
  }
  ok('every layout/source/project combination fills its cell', worst < 0.002, `worst ${worst.toFixed(5)} ${worstAt}`);

  // Crop fractions must stay legal for every combination.
  let badCrop = 0;
  for (const l of L.LAYOUTS) {
    for (const cell of l.cells) {
      for (const [sw, sh] of sources) {
        const p = L.fitCell(cell, sw, sh, 1920, 1080);
        const { l: cl, t, r, b } = p.crop;
        if ([cl, t, r, b].some((v) => v < -1e-9 || v > 0.5 + 1e-9)) badCrop++;
        if (cl + r >= 1 || t + b >= 1) badCrop++;
      }
    }
  }
  eq('no crop fraction is negative or eats the whole axis', badCrop, 0);

  const half = L.fitCell({ x: 0, y: 0, w: 0.5, h: 1 }, 1920, 1080, 1920, 1080);
  ok('a half-width cell scales to 1 (full height)', near(half.scale, 1), String(half.scale));
  ok('a half-width cell centres at x = -0.25', near(half.x, -0.25), String(half.x));
  ok('a 16:9 source in a half-width cell is cropped on the sides', half.crop.l > 0.2 && near(half.crop.l, half.crop.r), JSON.stringify(half.crop));
  ok('that crop leaves the vertical alone', half.crop.t === 0 && half.crop.b === 0);

  const full = L.fitCell({ x: 0, y: 0, w: 1, h: 1 }, 1920, 1080, 1920, 1080);
  ok('a full-frame cell is the identity transform', full.x === 0 && full.y === 0 && near(full.scale, 1));
  ok('a matching aspect needs no crop', Object.values(full.crop).every((v) => v === 0), JSON.stringify(full.crop));

  const tall = L.fitCell({ x: 0, y: 0, w: 1, h: 1 }, 1920, 1080, 1080, 1920);
  ok('a wide source in a tall project is cropped horizontally', tall.crop.l > 0.3 && tall.crop.t === 0, JSON.stringify(tall.crop));

  const degenerate = L.fitCell({ x: 0, y: 0, w: 0, h: 0 }, 0, 0, 0, 0);
  ok('zero dimensions do not produce NaN', Object.values(degenerate).every((v) => typeof v !== 'number' || isFinite(v)) &&
    Object.values(degenerate.crop).every(isFinite), JSON.stringify(degenerate));
}

console.log('\n[layouts] targets');
{
  const clips = [{ id: 'a', text: null }, { id: 'b', text: { content: 'hi' } }, { id: 'c', text: null }];
  const t = L.layoutTargets(clips);
  eq('text layers are not layout targets', t.length, 2);
  ok('the right clips survive', t.map((c) => c.id).join(',') === 'a,c');
}

console.log('\n[beatSync] cut points');
{
  const grid = { bpm: 120, beats: [0.5, 1.0, 1.5, 2.0, 2.5, 3.0], confidence: 0.9 };
  const clip = { start: 0.5, duration: 2.5 }; // 0.5 .. 3.0
  const pts = S.cutPoints(grid, clip, 1);
  ok('cuts fall strictly inside the clip', pts.every((t) => t > clip.start && t < clip.start + clip.duration), JSON.stringify(pts));
  ok('cuts are on the beat grid', pts.every((t) => near((t - 0.5) % 0.5, 0, 1e-6) || near((t - 0.5) % 0.5, 0.5, 1e-6)), JSON.stringify(pts));
  ok('cuts are ascending', pts.every((t, i) => i === 0 || t > pts[i - 1]));
  const every2 = S.cutPoints(grid, clip, 2);
  ok('every 2nd beat gives fewer cuts', every2.length < pts.length, `${every2.length} vs ${pts.length}`);
  eq('no tempo means no cuts', S.cutPoints({ bpm: 0, beats: [], confidence: 0 }, clip).length, 0);
  // The grid is extrapolated from the tempo, so a later clip still lands on it.
  // That is what lets clips after the music end stay on the same grid.
  const later = S.cutPoints(grid, { start: 10, duration: 1 }, 1);
  ok('the grid extends past the last detected onset', later.length === 1 && near(later[0], 10.5), JSON.stringify(later));
  const beyond = S.cutPoints(grid, { start: 10, duration: 0.2 }, 1);
  eq('a clip between beats gets no cuts', beyond.length, 0);
  const tiny = S.cutPoints(grid, { start: 1.0, duration: 0.03 }, 1);
  eq('a sliver of a clip is not cut', tiny.length, 0);
}

console.log('\n[beatSync] snapping');
{
  const grid = { bpm: 120, beats: [0.25], confidence: 0.9 }; // period 0.5, origin 0.25
  const snapped = S.snapSpan(grid, { start: 0.31, duration: 0.94 });
  ok('the start lands on the grid', near((snapped.start - 0.25) % 0.5, 0, 1e-6), String(snapped.start));
  ok('the duration is a whole number of beats', near(snapped.duration % 0.5, 0, 1e-6) || near(snapped.duration % 0.5, 0.5, 1e-6), String(snapped.duration));
  ok('the span stays at least one beat long', snapped.duration >= 0.5 - 1e-6, String(snapped.duration));
  const tiny = S.snapSpan(grid, { start: 0.26, duration: 0.05 });
  ok('a tiny clip is stretched to a full beat, not collapsed', near(tiny.duration, 0.5), String(tiny.duration));
  const min4 = S.snapSpan(grid, { start: 0.25, duration: 0.6 }, 4);
  ok('minBeats is respected', min4.duration >= 2 - 1e-6, String(min4.duration));
  const none = S.snapSpan({ bpm: 0, beats: [], confidence: 0 }, { start: 1.23, duration: 4.56 });
  ok('no grid leaves the span untouched', none.start === 1.23 && none.duration === 4.56);
}

console.log('\n[beatSync] spreading clips');
{
  const grid = { bpm: 120, beats: [0], confidence: 0.9 };
  const spans = S.assignBeats(grid, 4, 1, 1);
  eq('one span per clip', spans.length, 4);
  ok('spans are consecutive', spans.every((s, i) => i === 0 || near(s.start, spans[i - 1].start + spans[i - 1].duration, 1e-6)));
  ok('each span is one beat long', spans.every((s) => near(s.duration, 0.5)));
  ok('the run starts where asked', near(spans[0].start, 1));
  const every4 = S.assignBeats(grid, 3, 0, 4);
  ok('every 4 beats gives 2 s slots', every4.every((s) => near(s.duration, 2)), JSON.stringify(every4));
  eq('zero clips gives nothing', S.assignBeats(grid, 0, 0).length, 0);
  eq('no tempo gives nothing', S.assignBeats({ bpm: 0, beats: [], confidence: 0 }, 3, 0).length, 0);

  // Retime: a 4 s source must play at 8x to fit one 0.5 s beat.
  ok('speed fills the slot', near(S.speedForBeats(grid, 4, 1), 8), String(S.speedForBeats(grid, 4, 1)));
  ok('a short source slows down', S.speedForBeats(grid, 0.25, 1) < 1, String(S.speedForBeats(grid, 0.25, 1)));
  ok('speed is clamped to the engine range', S.speedForBeats(grid, 1000, 1) <= 16 && S.speedForBeats(grid, 0.0001, 1) >= 0.0625);
  eq('no tempo means no retiming', S.speedForBeats({ bpm: 0, beats: [], confidence: 0 }, 4, 1), 1);
  eq('zero beats means no retiming', S.speedForBeats(grid, 4, 0), 1);
}

console.log('\n[beatSync] smart cut keeps the loud parts');
{
  const clip = { start: 0, duration: 10 };
  const silent = [{ start: 2, end: 3 }, { start: 5, end: 6.5 }];
  const kept = S.keepRegions(clip, silent, 0);
  eq('three sections survive two gaps', kept.length, 3);
  ok('the kept sections are the complement of the gaps',
    near(kept[0].start, 0) && near(kept[0].duration, 2) &&
    near(kept[1].start, 3) && near(kept[1].duration, 2) &&
    near(kept[2].start, 6.5) && near(kept[2].duration, 3.5), JSON.stringify(kept));
  ok('total kept time is right', near(S.keptDuration(kept), 7.5), String(S.keptDuration(kept)));

  const padded = S.keepRegions(clip, silent, 0.1);
  ok('padding shrinks the removed gap, keeping a breath', padded[0].duration > 2 && padded[0].duration < 2.2, String(padded[0].duration));

  eq('no silence keeps the whole clip', S.keepRegions(clip, [], 0).length, 1);
  ok('that one section is the full duration', near(S.keepRegions(clip, [], 0)[0].duration, 10));

  const allSilent = S.keepRegions(clip, [{ start: 0, end: 10 }], 0);
  eq('an entirely silent clip keeps nothing', allSilent.length, 0);

  const overlapping = S.keepRegions(clip, [{ start: 1, end: 4 }, { start: 3, end: 5 }], 0);
  ok('overlapping gaps merge instead of producing negative spans', overlapping.every((s) => s.duration > 0), JSON.stringify(overlapping));
  ok('the merged gap is removed once', near(S.keptDuration(overlapping), 6), String(S.keptDuration(overlapping)));

  const outside = S.keepRegions(clip, [{ start: -5, end: -1 }, { start: 20, end: 30 }], 0);
  eq('gaps outside the clip are ignored', outside.length, 1);
  ok('and the clip is untouched', near(outside[0].duration, 10));

  const slivers = S.keepRegions(clip, [{ start: 0.05, end: 10 }], 0, 0.15);
  eq('a kept sliver shorter than minKeep is dropped', slivers.length, 0);

  const shifted = S.keepRegions({ start: 4, duration: 6 }, [{ start: 6, end: 7 }], 0);
  ok('a clip that does not start at zero is handled', near(shifted[0].start, 4) && near(shifted[0].duration, 2), JSON.stringify(shifted));
  ok('and the tail is right', near(shifted[1].start, 7) && near(shifted[1].duration, 3));
  eq('an empty span list has zero duration', S.keptDuration([]), 0);
}

console.log('\n[sync] the actions use existing primitives');
{
  const src = readFileSync('src/lib/layoutActions.ts', 'utf8');
  ok('layouts write ordinary transform/crop fields', src.includes('s.updateClip(clip.id, patch)'));
  ok('beat cuts use the existing splitAt', src.includes('.splitAt(t, [clipId])'));
  ok('smart cut ripple-deletes through removeClips', src.includes('removeClips(drop, true)'));
  ok('smart cut reuses the existing silence detector', src.includes("from '../ai/vision'") && src.includes('detectSilence('));
  ok('smart cut refuses reversed clips rather than mis-cutting', src.includes('clip.reversed'));
  ok('beat scanning reuses the Phase 3 detector', src.includes('scanClipBeats'));
  const layers = readFileSync('src/components/panels/LayersPanel.tsx', 'utf8');
  ok('the layout picker is mounted in the Layers tab', layers.includes('LAYOUTS.map') && layers.includes('applyLayout'));
  const audio = readFileSync('src/components/panels/AudioPanel.tsx', 'utf8');
  ok('beat cutting is reachable from the Audio tab', audio.includes('cutOnBeats') && audio.includes('smartCut'));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
