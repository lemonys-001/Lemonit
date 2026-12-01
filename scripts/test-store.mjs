/**
 * Node smoke test for the zustand store: history, split, ripple delete,
 * keyframes, tracks. Bundles the TS with esbuild and shims browser globals.
 * Run: node scripts/test-store.mjs
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';

// ---- browser shims (store touches localStorage + window) ----
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => ls.get(k) ?? null,
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.window = { innerWidth: 1400, addEventListener() {}, removeEventListener() {} };
globalThis.document = { documentElement: { dataset: {} } };

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: ['src/state/store.ts'],
  bundle: true, format: 'esm', platform: 'node',
  outfile: 'tmp-test/store.mjs', logLevel: 'silent',
});
const { useStore } = await import('../tmp-test/store.mjs');
const s = () => useStore.getState();

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name); }
}

// fresh project
s().newProject('Test');
check('new project has tracks', s().project.tracks.length > 0);

// add a clip
const vTrack = s().project.tracks.find((t) => t.kind === 'video');
const clipId = s().addClip(vTrack.id, {
  name: 'A', start: 0, duration: 4, in: 0, assetId: 'asset-1',
});
check('clip added', s().project.tracks.flatMap((t) => t.clips).length === 1);

// split at 2s
s().splitAt(2, [clipId]);
const clips = () => s().project.tracks.find((t) => t.id === vTrack.id).clips.sort((a, b) => a.start - b.start);
check('split produces two clips', clips().length === 2);
check('split durations', Math.abs(clips()[0].duration - 2) < 1e-6 && Math.abs(clips()[1].duration - 2) < 1e-6);
check('split in-point continuity', Math.abs(clips()[1].in - 2) < 1e-6);

// undo / redo
s().undo();
check('undo restores single clip', clips().length === 1);
s().redo();
check('redo restores split', clips().length === 2);

// move second clip
const second = clips()[1];
s().moveClip(second.id, 5, vTrack.id);
check('moveClip', clips()[1].start === 5);

// ripple delete first clip -> second shifts left by 2
s().removeClips([clips()[0].id], true);
check('ripple delete shifts successor', clips().length === 1 && clips()[0].start === 3);

// keyframes
const kid = clips()[0].id;
s().setKeyframe(kid, 'x', 0, -0.5);
s().setKeyframe(kid, 'x', 1, 0.5);
check('keyframes stored', (s().project.tracks.flatMap((t) => t.clips).find((c) => c.id === kid).keyframes.x ?? []).length === 2);
s().removeKeyframe(kid, 'x', 0);
check('keyframe removed', s().project.tracks.flatMap((t) => t.clips).find((c) => c.id === kid).keyframes.x.length === 1);

// text clip
const textId = s().addTextClip({ content: 'Hello' }, 1);
check('text clip on text track', s().project.tracks.some((t) => t.kind === 'text' && t.clips.some((c) => c.id === textId)));

// duplicate + merge
s().duplicateClips([kid]);
const n = clips().length;
check('duplicate', n === 2);
s().mergeClips(clips().map((c) => c.id));
check('merge adjacent same-asset clips', clips().length === 1);

// track ops
const aId = s().addTrack('audio');
check('addTrack', s().project.tracks.some((t) => t.id === aId));
s().toggleTrack(aId, 'muted');
check('toggleTrack muted', s().project.tracks.find((t) => t.id === aId).muted === true);
s().removeTrack(aId);
check('removeTrack', !s().project.tracks.some((t) => t.id === aId));

// selection
s().select([kid]);
check('selection', s().selection.includes(kid));
s().select([], false);
check('deselect', s().selection.length === 0);

// history cap: 100 commits
for (let i = 0; i < 100; i++) s().setProjectName('p' + i);
check('history capped at 80', s().past.length <= 80);

// ---- track occupancy: a track is one lane ----
{
  const st = useStore.getState();
  // a fresh track, so earlier cases' clips cannot interfere
  const tid = st.addTrack('video');
  const aId = st.addClip(tid, { name: 'A', start: 0, duration: 4 });
  const bId = useStore.getState().addClip(tid, { name: 'B', start: 4, duration: 4 });
  const clipsOf = () => useStore.getState().project.tracks.find((t) => t.id === tid).clips;

  useStore.getState().moveClip(bId, 1, tid);
  const b1 = clipsOf().find((c) => c.id === bId);
  check('a normal drag cannot overlap its neighbour', b1.start === 4, `start=${b1.start}`);

  useStore.getState().moveClip(aId, 3, tid);
  const a1 = clipsOf().find((c) => c.id === aId);
  check('dragging the first clip right is also blocked', a1.start === 0, `start=${a1.start}`);

  useStore.getState().moveClip(bId, 6, tid);
  check('moving into free space still works', clipsOf().find((c) => c.id === bId).start === 6);

  // Shift-drag overwrite: drop B onto A's tail
  useStore.getState().moveClip(bId, 2, tid, true, 'overwrite');
  const after = clipsOf();
  const a2 = after.find((c) => c.id === aId);
  const b2 = after.find((c) => c.id === bId);
  check('overwrite moves the clip to the dropped range', b2.start === 2, `start=${b2.start}`);
  check('overwrite trims the covered neighbour', a2.duration === 2, `dur=${a2.duration}`);
  const sorted = [...after].sort((x, y) => x.start - y.start);
  let clean = true;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].start + sorted[i - 1].duration - 1e-3) clean = false;
  }
  check('no overlap remains after an overwrite', clean);
}

// ---- solo / duck flags survive a round trip ----
{
  const st = useStore.getState();
  const tr = st.project.tracks.find((t) => t.kind === 'audio');
  st.toggleTrack(tr.id, 'solo');
  check('solo toggles on', useStore.getState().project.tracks.find((t) => t.id === tr.id).solo === true);
  st.toggleTrack(tr.id, 'duck');
  check('duck toggles on', useStore.getState().project.tracks.find((t) => t.id === tr.id).duck === true);
  st.toggleTrack(tr.id, 'solo');
  check('solo toggles off', useStore.getState().project.tracks.find((t) => t.id === tr.id).solo === false);
}

console.log(`[store] ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
