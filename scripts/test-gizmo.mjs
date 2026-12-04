/**
 * Node tests for the direct-manipulation UI: gizmo maths (move / scale /
 * rotate), keyframe navigation + auto-key routing, the store's moveKeyframe,
 * and the store-facing transform actions. Bundles the TS with esbuild and
 * shims browser globals, exactly like test-store.mjs.
 * Run: node scripts/test-gizmo.mjs
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';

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
// One entry so the store is a SINGLE zustand instance shared by the actions.
writeFileSync('tmp-test/gizmo-entry.ts', `
export * from '../src/lib/gizmo';
export * from '../src/lib/keyframeNav';
export * from '../src/lib/transformActions';
export { useStore } from '../src/state/store';
`);
await build({
  entryPoints: ['tmp-test/gizmo-entry.ts'],
  bundle: true, format: 'esm', platform: 'node',
  outfile: 'tmp-test/gizmo-bundle.mjs', logLevel: 'silent',
});
const M = await import('../tmp-test/gizmo-bundle.mjs');
const { useStore } = M;
const s = () => useStore.getState();

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name); }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

console.log('— gizmo: effective transform —');
{
  const clip = { x: 0.1, y: -0.2, scale: 1, rotation: 0, opacity: 1, keyframes: {} };
  const t = M.effectiveTransform(clip, 0);
  check('static fallback', near(t.x, 0.1) && near(t.y, -0.2) && near(t.scale, 1));
  clip.keyframes.x = [{ t: 0, v: 0 }, { t: 2, v: 1 }];
  check('keyframe evaluated mid-span', near(M.effectiveTransform(clip, 1).x, 0.5));
  check('keyframe clamped past end', near(M.effectiveTransform(clip, 5).x, 1));
}

console.log('— gizmo: move —');
{
  check('snapAxis snaps near centre', M.snapAxis(0.005) === 0);
  check('snapAxis keeps far values', M.snapAxis(0.2) === 0.2);
  const t0 = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };
  const p = M.movePatch(t0, 0.3, -0.1);
  check('move adds delta', near(p.x, 0.3) && near(p.y, -0.1));
  check('move snaps to centre', M.movePatch(t0, 0.004, 0.5).x === 0);
  check('move without snap keeps small offset', near(M.movePatch(t0, 0.004, 0, false).x, 0.004));
  check('move clamps to limit', M.movePatch(t0, 5, 5).x === M.GIZMO_POS_LIMIT);
}

console.log('— gizmo: scale —');
{
  // centre (0.5,0.5), start corner (1,1) -> d0; pointer (1.5,1.5) -> 2x distance
  check('scale doubles when distance doubles', near(M.scaleFromDrag(1, 0.5, 0.5, 1, 1, 1.5, 1.5), 2));
  check('scale halves when distance halves', near(M.scaleFromDrag(1, 0.5, 0.5, 1, 1, 0.75, 0.75), 0.5));
  check('scale clamps to max', M.scaleFromDrag(3, 0.5, 0.5, 1, 1, 10, 10) === M.GIZMO_SCALE_MAX);
  check('scale clamps to min', M.scaleFromDrag(1, 0.5, 0.5, 1, 1, 0.5, 0.5) === M.GIZMO_SCALE_MIN);
  check('degenerate start keeps scale', near(M.scaleFromDrag(1.2, 0.5, 0.5, 0.5, 0.5, 1, 1), 1.2));
}

console.log('— gizmo: rotate —');
{
  check('normAngle wraps', M.normAngle(270) === -90 && M.normAngle(-270) === 90);
  // start at angle 0 (right of centre), drag to angle 90 (below centre)
  const r = M.rotationFromDrag(0.5, 0.5, 1, 0.5, 0.5, 1, 0);
  check('90° drag rotates 90', near(r, 90, 1e-6));
  check('rotation accumulates on start', near(M.rotationFromDrag(0.5, 0.5, 1, 0.5, 0.5, 1, 30), 120));
  check('shift snaps to 15°', M.rotationFromDrag(0.5, 0.5, 1, 0.5, 0.5, 1, 7, true) % 15 === 0);
}

console.log('— gizmo: boxes —');
{
  const clip = { text: { content: 'Hi', size: 0.1 }, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, keyframes: {}, crop: { l: 0, t: 0, r: 0, b: 0 } };
  const t = M.effectiveTransform(clip, 0);
  const b = M.textGizmoBox(clip, 1920, 1080, t);
  const [cx, cy] = M.boxCenter(b);
  check('text box centred on frame centre', near(cx, 0.5) && near(cy, 0.5));
  const bigger = M.textGizmoBox(clip, 1920, 1080, { ...t, scale: 2 });
  check('text box scales with transform', near(bigger.w, b.w * 2) && near(bigger.h, b.h * 2));
  const corners = M.boxCorners(b, 0);
  check('four corners', corners.length === 4);
  check('point inside box', M.pointInBox(b, 0, cx, cy));
  check('point outside box', !M.pointInBox(b, 0, cx + b.w, cy));
  // rotate the box 90° about its centre: a point just right of centre along
  // the long axis lands outside once the long axis is vertical.
  const wide = { x: 0.2, y: 0.45, w: 0.6, h: 0.1 };
  check('rotated box hit-test respects rotation',
    M.pointInBox(wide, 0, 0.75, 0.5) && !M.pointInBox(wide, 90, 0.75, 0.5));
}

console.log('— keyframeNav —');
{
  const clip = {
    keyframes: {
      x: [{ t: 0, v: 0 }, { t: 2, v: 1 }],
      scale: [{ t: 1, v: 1 }, { t: 2, v: 2 }],
      opacity: [{ t: 2, v: 1 }],
    },
  };
  check('keyList sorted across props', M.keyList(clip).map((k) => k.t).join(',') === '0,1,2,2,2');
  check('keyTimes dedups', M.keyTimes(clip).join(',') === '0,1,2');
  check('nextKeyTime forward', M.nextKeyTime(clip, 0.5, 1) === 1);
  check('nextKeyTime backward', M.nextKeyTime(clip, 1.5, -1) === 1);
  check('nextKeyTime null at end', M.nextKeyTime(clip, 2, 1) === null);
  check('nextKeyTime null at start', M.nextKeyTime(clip, 0, -1) === null);
  check('keyAt finds within eps', M.keyAt(clip, 'x', 2.01) !== null);
  check('keyAt misses far time', M.keyAt(clip, 'x', 1) === null);
  check('hasTransformKeyAt false when partial', !M.hasTransformKeyAt(clip, 2));
  check('keyedTransformProps lists animated', M.keyedTransformProps(clip).join(',') === 'x,scale,opacity');
  check('keyCount totals', M.keyCount(clip) === 5);

  const full = { keyframes: {} };
  for (const p of M.TRANSFORM_PROPS) full.keyframes[p] = [{ t: 1, v: 0 }];
  check('hasTransformKeyAt true when all five keyed', M.hasTransformKeyAt(full, 1));

  // routing: static when nothing animated and auto-key off
  const plain = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, keyframes: {} };
  let r = M.routeTransformPatch(plain, { x: 0.5, scale: 2 }, 1, false, true);
  check('static route when not animated', r.keys.length === 0 && r.staticPatch.x === 0.5);
  // animated property routes to a key even with auto-key off
  const anim = { ...plain, keyframes: { x: [{ t: 0, v: 0 }] } };
  r = M.routeTransformPatch(anim, { x: 0.5, scale: 2 }, 1, false, true);
  check('animated prop routes to key', r.keys.length === 1 && r.keys[0].prop === 'x' && r.staticPatch.scale === 2 && !('x' in r.staticPatch));
  // auto-key on routes every transform prop
  r = M.routeTransformPatch(plain, { x: 0.5, scale: 2 }, 1, true, true);
  check('auto-key routes all transform props', r.keys.length === 2 && Object.keys(r.staticPatch).length === 0);
  // outside the clip everything stays static
  r = M.routeTransformPatch(anim, { x: 0.5 }, 1, true, false);
  check('outside clip stays static', r.keys.length === 0 && r.staticPatch.x === 0.5);

  // writeKeyframe merges + sorts
  const w = { keyframes: {} };
  M.writeKeyframe(w, 'x', 2, 5);
  M.writeKeyframe(w, 'x', 0, 1);
  M.writeKeyframe(w, 'x', 2.01, 9);
  check('writeKeyframe merges near time', w.keyframes.x.length === 2);
  check('writeKeyframe keeps sorted', w.keyframes.x[0].t === 0 && w.keyframes.x[1].v === 9);
}

console.log('— store: moveKeyframe —');
{
  s().newProject('Gizmo');
  const vTrack = s().project.tracks.find((t) => t.kind === 'video');
  const id = s().addClip(vTrack.id, { name: 'A', start: 0, duration: 4, in: 0, assetId: 'a1' });
  const get = () => s().project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
  s().setKeyframe(id, 'x', 1, 0.2);
  s().setKeyframe(id, 'scale', 1, 1.5);
  s().setKeyframe(id, 'x', 3, 0.8);
  const pastBefore = s().past.length;
  s().moveKeyframe(id, 1, 2, true);
  check('moveKeyframe retimes every prop at that time',
    get().keyframes.x.some((k) => near(k.t, 2)) && get().keyframes.scale.some((k) => near(k.t, 2)));
  check('moveKeyframe leaves other keys', get().keyframes.x.some((k) => near(k.t, 3)));
  check('moveKeyframe is one history step', s().past.length === pastBefore + 1);
  s().undo();
  check('undo restores key times', get().keyframes.x.some((k) => near(k.t, 1)));
  // overwrite a key at the destination
  s().moveKeyframe(id, 1, 3, true);
  check('moveKeyframe overwrites destination key', get().keyframes.x.filter((k) => near(k.t, 3)).length === 1);
  check('moveKeyframe clamps to duration', (s().moveKeyframe(id, 3, 99, true), get().keyframes.x.every((k) => k.t <= 4)));
}

console.log('— transformActions —');
{
  s().newProject('Actions');
  const vTrack = s().project.tracks.find((t) => t.kind === 'video');
  const id = s().addClip(vTrack.id, { name: 'A', start: 0, duration: 4, in: 0, assetId: 'a1' });
  const get = () => s().project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
  s().select([id]);
  s().setTime(2);

  // static edit with auto-key off
  s().setUI({ autoKey: false });
  M.applyTransformPatch(id, { x: 0.3 }, true);
  check('static edit writes clip value', near(get().x, 0.3) && !(get().keyframes.x?.length));

  // one-tap diamond keys all five transform props at the playhead
  M.toggleTransformKeyframe(id);
  check('diamond keys all transform props', M.TRANSFORM_PROPS.every((p) => (get().keyframes[p]?.length ?? 0) === 1));
  check('diamond keys at local playhead time', M.TRANSFORM_PROPS.every((p) => near(get().keyframes[p][0].t, 2)));
  check('diamond captured current x', near(get().keyframes.x[0].v, 0.3));

  // dragging an animated property updates the key, not the static value
  M.applyTransformPatch(id, { x: 0.6 }, false);
  check('animated drag updates key', near(get().keyframes.x[0].v, 0.6) && near(get().x, 0.3));

  // diamond again removes the keys (toggle)
  M.toggleTransformKeyframe(id);
  check('diamond toggles keys off', M.TRANSFORM_PROPS.every((p) => !(get().keyframes[p]?.length)));

  // auto-key on: a plain drag records keys
  s().setUI({ autoKey: true });
  M.applyTransformPatch(id, { scale: 1.4 }, false);
  check('auto-key records scale key', near(get().keyframes.scale[0].v, 1.4));
  s().setUI({ autoKey: false });

  // gotoKeyframe jumps between keys (the auto-key scale key at t=2 counts too)
  s().setKeyframe(id, 'x', 0.5, 0);
  s().setKeyframe(id, 'x', 3.5, 1);
  s().setTime(0);
  M.gotoKeyframe(1);
  check('gotoKeyframe jumps forward', near(s().time, 0.5));
  M.gotoKeyframe(1);
  check('gotoKeyframe jumps to next', near(s().time, 2));
  M.gotoKeyframe(1);
  check('gotoKeyframe reaches last key', near(s().time, 3.5));
  M.gotoKeyframe(-1);
  check('gotoKeyframe jumps back', near(s().time, 2));

  // playhead outside the clip: diamond refuses, edits stay static
  s().setTime(10);
  M.toggleTransformKeyframe(id);
  check('diamond outside clip is a no-op', !(get().keyframes.scale?.length > 1));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
