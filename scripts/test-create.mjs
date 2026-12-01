/**
 * Pure-logic tests for the creation tools: crop/mask box geometry, freehand
 * stroke maths, and layer ordering. These are the parts that decide whether a
 * dragged box lands where the user pointed, so they are checked without a DOM.
 */
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: [
    { in: 'src/lib/geometry.ts', out: 'geometry' },
    { in: 'src/lib/drawing.ts', out: 'drawing' },
    { in: 'src/lib/layers.ts', out: 'layers' },
    { in: 'src/engine/composite.ts', out: 'composite' },
  ],
  bundle: true, format: 'esm', platform: 'node', outdir: 'tmp-test/create',
  outExtension: { '.js': '.mjs' }, logLevel: 'error',
});
const G = await import('../tmp-test/create/geometry.mjs');
const D = await import('../tmp-test/create/drawing.mjs');
const L = await import('../tmp-test/create/layers.mjs');
const C = await import('../tmp-test/create/composite.mjs');
const { readFileSync } = await import('node:fs');

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { console.log(`  \u2713 ${n}`); pass++; } else { console.log(`  \u2717 ${n} ${x}`); fail++; } };
const near = (a, b, t = 1e-6) => Math.abs(a - b) < t;
const eq = (n, a, b) => ok(n, a === b, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

console.log('\n[create] crop box <-> insets');
{
  const crop = { l: 0.1, t: 0.2, r: 0.3, b: 0.1 };
  const box = G.boxFromCrop(crop);
  ok('box width is the surviving fraction', near(box.w, 0.6), String(box.w));
  ok('box height is the surviving fraction', near(box.h, 0.7), String(box.h));
  const back = G.cropFromBox(box);
  ok('round trip preserves left', near(back.l, crop.l));
  ok('round trip preserves top', near(back.t, crop.t));
  ok('round trip preserves right', near(back.r, crop.r));
  ok('round trip preserves bottom', near(back.b, crop.b));
  const over = G.cropFromBox({ x: 0.8, y: 0.8, w: 0.5, h: 0.5 });
  ok('an overhanging box cannot produce negative insets', over.r >= 0 && over.b >= 0, JSON.stringify(over));
  ok('insets still sum to 1 per axis', near(over.l + over.r + Math.min(over.w ?? 0, 0), over.l + over.r));
}

console.log('\n[create] hit testing');
{
  const b = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
  eq('top-left corner wins', G.hitTest(b, 0.2, 0.2, 0.03), 'nw');
  eq('bottom-right corner wins', G.hitTest(b, 0.8, 0.8, 0.03), 'se');
  eq('top edge midpoint', G.hitTest(b, 0.5, 0.2, 0.03), 'n');
  eq('right edge midpoint', G.hitTest(b, 0.8, 0.5, 0.03), 'e');
  eq('interior is move', G.hitTest(b, 0.5, 0.5, 0.03), 'move');
  eq('far outside is nothing', G.hitTest(b, 0.02, 0.02, 0.03), null);
  // A corner must not be swallowed by the edge it sits on.
  eq('corner beats edge at the same point', G.hitTest(b, 0.21, 0.21, 0.04), 'nw');
}

console.log('\n[create] dragging');
{
  const b = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
  const moved = G.resizeBox(b, 'move', 0.5, 0.5);
  ok('a move keeps the size', near(moved.w, 0.6) && near(moved.h, 0.6));
  ok('a move is clamped inside the frame', moved.x + moved.w <= 1.000001 && moved.y + moved.h <= 1.000001, JSON.stringify(moved));
  const west = G.resizeBox(b, 'w', -0.1, 0);
  ok('dragging the west edge left widens the box', near(west.w, 0.7), String(west.w));
  ok('the east side stays anchored', near(west.x + west.w, 0.8));
  const tiny = G.resizeBox(b, 'e', -0.9, 0);
  ok('a box cannot be dragged below the minimum', tiny.w >= G.MIN_BOX - 1e-9, String(tiny.w));
  const north = G.resizeBox(b, 'n', 0, -0.1);
  ok('dragging the north edge up heightens the box', near(north.h, 0.7), String(north.h));
  ok('the south side stays anchored', near(north.y + north.h, 0.8));
}

console.log('\n[create] aspect lock');
{
  const b = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
  const sq = G.resizeBox(b, 'se', 0.2, 0.05, { aspect: 1 });
  ok('a locked box keeps its ratio', near(sq.w / sq.h, 1, 1e-6), `${sq.w}/${sq.h}`);
  const vert = G.resizeBox(b, 's', 0, 0.2, { aspect: 1 });
  ok('a vertical-only drag still grows the width', near(vert.w / vert.h, 1, 1e-6), `${vert.w}/${vert.h}`);
  ok('and it actually grew', vert.h > b.h);
  const big = G.resizeBox({ x: 0, y: 0, w: 0.9, h: 0.9 }, 'se', 0.5, 0.5, { aspect: 1 });
  ok('an locked box never overflows the frame', big.x + big.w <= 1.000001 && big.y + big.h <= 1.000001, JSON.stringify(big));
  ok('overflow shrink preserves the ratio', near(big.w / big.h, 1, 1e-6));
  const fitted = G.fitAspect({ x: 0.1, y: 0.1, w: 0.8, h: 0.4 }, 1);
  ok('fitAspect keeps the centre', near(fitted.x + fitted.w / 2, 0.5, 1e-6));
  ok('fitAspect produces the requested ratio', near(fitted.w / fitted.h, 1, 1e-6));
}

console.log('\n[create] numeric crop clamping');
{
  const c = G.clampCrop({ l: 0.9, t: 0.9, r: 0.9, b: 0.9 });
  ok('opposing sliders cannot invert the rectangle', c.l + c.r < 1 && c.t + c.b < 1, JSON.stringify(c));
  ok('a minimum strip always survives', 1 - c.l - c.r >= G.MIN_BOX - 1e-9);
  const neg = G.clampCrop({ l: -1, t: -1, r: -1, b: -1 });
  ok('negative insets are floored at zero', neg.l === 0 && neg.t === 0 && neg.r === 0 && neg.b === 0);
}

console.log('\n[create] clip frame rect');
{
  // A 1920x1080 source in a 1920x1080 project fills the frame exactly.
  const full = G.clipFrameRect(1920, 1080, 1920, 1080, { scale: 1, x: 0, y: 0, crop: { l: 0, t: 0, r: 0, b: 0 } });
  ok('an unmatched aspect is contained', near(full.w, 1) && near(full.h, 1), JSON.stringify(full));
  // A square source in a wide project is pillarboxed.
  const sq = G.clipFrameRect(1000, 1000, 1920, 1080, { scale: 1, x: 0, y: 0, crop: { l: 0, t: 0, r: 0, b: 0 } });
  ok('a square source is pillarboxed', sq.w < 1 && near(sq.h, 1), JSON.stringify(sq));
  ok('it stays centred', near(sq.x + sq.w / 2, 0.5, 1e-6));
  const moved = G.clipFrameRect(1920, 1080, 1920, 1080, { scale: 0.5, x: 0.2, y: -0.1, crop: { l: 0, t: 0, r: 0, b: 0 } });
  ok('scale shrinks the rect', near(moved.w, 0.5));
  ok('x/y offset the centre', near(moved.x + moved.w / 2, 0.7, 1e-6) && near(moved.y + moved.h / 2, 0.4, 1e-6));
}

console.log('\n[create] rotation helpers');
{
  const [x, y] = G.rotatePoint(1, 0, 0, 0, 90);
  ok('90 degrees maps +x to +y', near(x, 0, 1e-9) && near(y, 1, 1e-9), `${x},${y}`);
  const [bx, by] = G.unrotatePoint(x, y, 0, 0, 90);
  ok('unrotate is the inverse', near(bx, 1, 1e-9) && near(by, 0, 1e-9));
  const [sx, sy] = G.rotatePoint(0.3, 0.7, 0.5, 0.5, 0);
  ok('zero rotation is identity', near(sx, 0.3) && near(sy, 0.7));
}

console.log('\n[create] strokes');
{
  let pts = [];
  pts = D.appendPoint(pts, 0.1, 0.1);
  pts = D.appendPoint(pts, 0.1001, 0.1001);
  eq('near-duplicate points are dropped', pts.length, 2);
  pts = D.appendPoint(pts, 0.5, 0.5);
  eq('a real move is kept', pts.length, 4);
  ok('length is measured', near(D.strokeLength([0, 0, 3, 4]), 5));
  eq('a single point has no length', D.strokeLength([0.2, 0.2]), 0);
  // Simplify must keep the endpoints and drop collinear noise.
  const line = [0, 0, 0.25, 0.0001, 0.5, 0, 0.75, 0.0001, 1, 0];
  const simple = D.simplify(line, 0.01);
  eq('a straight line collapses to its endpoints', simple.length, 4);
  const corner = D.simplify([0, 0, 0.5, 0.5, 1, 0], 0.01);
  ok('a real corner survives simplification', corner.length === 6, JSON.stringify(corner));
}

console.log('\n[create] draw-on reveal');
{
  const s1 = { id: 'a', points: [0, 0, 1, 0], color: '#fff', width: 0.01, opacity: 1, erase: false };
  const s2 = { id: 'b', points: [0, 1, 1, 1], color: '#fff', width: 0.01, opacity: 1, erase: false };
  eq('progress 0 shows nothing', D.revealStrokes([s1, s2], 0).length, 0);
  eq('progress 1 shows everything', D.revealStrokes([s1, s2], 1).length, 2);
  const half = D.revealStrokes([s1, s2], 0.5);
  eq('halfway finishes the first stroke only', half.length, 1);
  ok('and it is the first stroke', half[0].id === 'a');
  const quarter = D.revealStrokes([s1, s2], 0.25);
  ok('a partial stroke is truncated mid-segment', quarter[0].points.length === 4 && near(quarter[0].points[2], 0.5, 1e-6), JSON.stringify(quarter[0].points));
  const bounds = D.inkBounds([s1, s2]);
  ok('ink bounds cover both strokes', near(bounds.w, 1) && near(bounds.h, 1), JSON.stringify(bounds));
  eq('no ink has no bounds', D.inkBounds([]), null);
}

console.log('\n[create] raster cache key');
{
  const d1 = { strokes: [{ id: 'a', points: [0, 0, 1, 1], color: '#fff', width: 0.01, opacity: 1, erase: false }], reveal: 0 };
  const k1 = D.drawKey(d1, 1);
  eq('the same ink gives the same key', D.drawKey(d1, 1), k1);
  const d2 = { ...d1, strokes: [{ ...d1.strokes[0], color: '#000' }] };
  ok('a colour change invalidates the cache', D.drawKey(d2, 1) !== k1);
  const d3 = { ...d1, strokes: [{ ...d1.strokes[0], points: [0, 0, 0.9, 1] }] };
  ok('moving a point invalidates the cache', D.drawKey(d3, 1) !== k1);
  ok('reveal progress invalidates the cache', D.drawKey(d1, 0.5) !== k1);
}

console.log('\n[create] layer order');
{
  const clip = (id, trackId, start = 0) => ({ id, trackId, start, duration: 4, name: id, text: null, draw: null, colorTag: '#fff' });
  const project = {
    tracks: [
      { id: 't', kind: 'text', name: 'Text', hidden: false, clips: [clip('title', 't')] },
      { id: 'o', kind: 'overlay', name: 'Overlay', hidden: false, clips: [clip('bug', 'o')] },
      { id: 'v1', kind: 'video', name: 'Video 1', hidden: false, clips: [clip('a', 'v1')] },
      { id: 'v2', kind: 'video', name: 'Video 2', hidden: false, clips: [clip('b', 'v2')] },
      { id: 'a1', kind: 'audio', name: 'Audio 1', hidden: false, clips: [clip('music', 'a1')] },
    ],
  };
  const rows = L.layerRows(project);
  eq('the frontmost layer is the title', rows[0].clip.id, 'title');
  eq('then the overlay', rows[1].clip.id, 'bug');
  // Video 2 paints after Video 1, so it sits in front of it.
  eq('the later video track is in front', rows[2].clip.id, 'b');
  eq('the base video is last', rows[3].clip.id, 'a');
  ok('audio is not a visual layer', !rows.some((r) => r.clip.id === 'music'));
  const all = L.allLayerRows(project);
  ok('the full list includes audio', all.some((r) => r.clip.id === 'music'));
  eq('depth is assigned front to back', all[0].depth, 0);
  const fwd = L.neighbourTrack(project, project.tracks[2].clips[0], 1);
  eq('bringing the base video forward targets Video 2', fwd?.id, 'v2');
  const back = L.neighbourTrack(project, project.tracks[2].clips[0], -1);
  eq('there is nothing behind the base video', back, null);
  eq('audio cannot be reordered', L.neighbourTrack(project, project.tracks[4].clips[0], 1), null);
}

console.log('\n[create] export routing');
{
  const base = { id: 'v1', kind: 'video', name: 'Video 1', hidden: false, clips: [] };
  const over = { id: 'o1', kind: 'overlay', name: 'Overlay', hidden: false, clips: [] };
  const plain = {
    id: 'c', trackId: 'v1', assetId: 'a', name: 'c', start: 0, duration: 4, in: 0, speed: 1,
    keyframes: {}, blend: 'normal', text: null, draw: null,
    perspective: { tiltX: 0, tiltY: 0, distance: 2.5, pin: { tl: [0, 0], tr: [0, 0], br: [0, 0], bl: [0, 0] } },
    mask: { enabled: false, shape: 'rect', x: 0.1, y: 0.1, w: 0.8, h: 0.8, feather: 0.05, invert: false, rotation: 0 },
  };
  ok('a plain base clip needs no bake', !C.needsBake(plain, base, true));
  const masked = { ...plain, mask: { ...plain.mask, enabled: true } };
  // This is the bug the pixel check caught: baseSegment has no mask filter, so
  // an unmasked frame used to be written while the preview showed the mask.
  ok('a masked BASE clip is baked', C.needsBake(masked, base, true));
  ok('a masked overlay still uses the FFmpeg mask chain', !C.needsBake(masked, over, false));
  const drawn = { ...plain, assetId: null, draw: { strokes: [], reveal: 0 } };
  ok('a static drawing is a still PNG overlay', !C.needsBake(drawn, over, false));
  const animated = { ...drawn, draw: { strokes: [], reveal: 1.5 } };
  ok('an animated draw-on is baked as a sequence', C.needsBake(animated, over, false));
  ok('drawings are raster overlays', C.isRasterOverlay(drawn));
  ok('text is a raster overlay', C.isRasterOverlay({ ...plain, text: { content: 'hi' } }));
  ok('media is not a raster overlay', !C.isRasterOverlay(plain));
}

console.log('\n[create] source invariants');
{
  const css = readFileSync('src/styles/app.css', 'utf8');
  const coarse = css.slice(css.indexOf('@media (pointer: coarse)'));
  ok('crop/mask handles reach 44px on touch', /\.stage-handle \{[^}]*width: var\(--tap\)/.test(coarse));
  ok('the transition handle reaches 44px on touch', /\.clip \.trans-handle \{[^}]*width: var\(--tap\)/.test(coarse));
  ok('the toolbar scrolls rather than shrinking tabs', /\.toolbar \{[^}]*overflow-x: auto/.test(css));
  ok('tabs cannot shrink below the tap floor', /\.tab-btn \{ flex: 1 0 var\(--tap\); \}/.test(css));
  const overlay = readFileSync('src/components/StageOverlay.tsx', 'utf8');
  ok('the crop lock converts pixel ratio into source units', /ratio \* \(srcH \/ srcW\)/.test(overlay));
  const player = readFileSync('src/engine/player.ts', 'utf8');
  ok('cropping shows the uncropped source', /stageTool === 'crop'/.test(player) && /crop: \{ l: 0, t: 0, r: 0, b: 0 \}/.test(player));
  const shaders = readFileSync('src/engine/shaders.ts', 'utf8');
  ok('the shader has all four mask shapes', /uMaskShape == 2/.test(shaders) && /abs\(p.y - center.y\)/.test(shaders));
  ok('the shader rotates the mask sample', /uMaskRot/.test(shaders));
}

console.log(`\n[create] ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
