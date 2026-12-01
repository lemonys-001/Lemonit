/**
 * Phase 5 tests: photo local adjustments.
 *
 * Locals are a masked second grade, so the things that can go wrong are the
 * mask geometry, the delta maths, and whether a neutral local wastes a render
 * pass. All three are checked here without a GPU; a browser probe separately
 * proves the pixels only change inside the mask.
 */
import { build } from 'esbuild';
import { mkdirSync, readFileSync } from 'node:fs';

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: [
    { in: 'src/photo/locals.ts', out: 'locals' },
    { in: 'src/lib/grade.ts', out: 'grade' },
  ],
  bundle: true, format: 'esm', platform: 'node', outdir: 'tmp-test/local',
  outExtension: { '.js': '.mjs' }, logLevel: 'error',
});
const L = await import('../tmp-test/local/locals.mjs');
const G = await import('../tmp-test/local/grade.mjs');

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { console.log(`  \u2713 ${n}`); pass++; } else { console.log(`  \u2717 ${n} ${x}`); fail++; } };
const near = (a, b, t = 1e-6) => Math.abs(a - b) < t;
const eq = (n, a, b) => ok(n, a === b, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

const global = () => ({
  exposure: 0.2, contrast: 0.1, saturation: 0.05, temperature: -0.1, tint: 0,
  gamma: 1.1, vignette: 0.3, blur: 0.5, sharpen: 0.2, lutId: 'lut1', curves: null,
});

console.log('\n[locals] construction');
{
  const r = L.makeLocal('radial', 0);
  eq('a radial is an ellipse mask', L.localMask(r).shape, 'ellipse');
  ok('a radial starts inside the frame', r.x >= 0 && r.y >= 0 && r.x + r.w <= 1 && r.y + r.h <= 1, JSON.stringify(r));
  ok('a radial starts enabled', r.enabled);
  ok('a radial starts with a useful lift', r.color.exposure > 0);
  ok('a radial is named with its index', /Radial 1/.test(r.name), r.name);
  const g = L.makeLocal('linear', 2);
  eq('a graduated filter is a linear mask', L.localMask(g).shape, 'linear');
  ok('a graduated filter spans the width', g.w === 1);
  ok('a graduated filter starts at the top', g.y === 0);
  ok('a graduated filter darkens by default', g.color.exposure < 0);
  // The renderer's linear mask keeps the half-plane BELOW the box centre, so a
  // sky filter must ship inverted or it would darken the ground instead.
  ok('a graduated filter ships inverted so it acts on the top', g.invert === true);
  ok('its centre line sits at the horizon, not the frame edge', g.y + g.h / 2 > 0.2 && g.y + g.h / 2 < 0.6, String(g.y + g.h / 2));
  const skyPreset = L.LOCAL_PRESETS.find((p) => p.id === 'sky').make();
  ok('the sky preset inherits the inverted half-plane', skyPreset.invert === true);
  ok('ids are unique', L.makeLocal('radial').id !== L.makeLocal('radial').id);
  ok('a radial has more feather than none', r.feather > 0);
}

console.log('\n[locals] mask conversion');
{
  const l = { ...L.makeLocal('radial'), x: 0.1, y: 0.2, w: 0.5, h: 0.6, feather: 0.2, rotation: 30, invert: true, amount: 0.8 };
  const m = L.localMask(l);
  ok('geometry is carried through', m.x === 0.1 && m.y === 0.2 && m.w === 0.5 && m.h === 0.6);
  ok('feather is carried through', m.feather === 0.2);
  ok('rotation is carried through', m.rotation === 30);
  ok('invert is carried through', m.invert === true);
  ok('the mask is enabled', m.enabled);
  eq('a disabled local disables its mask', L.localMask({ ...l, enabled: false }).enabled, false);
  eq('a zero-strength local disables its mask', L.localMask({ ...l, amount: 0 }).enabled, false);
  const clamped = L.localMask({ ...l, x: -5, y: 9, w: 40, h: -3, feather: 9 });
  ok('out-of-range geometry is clamped, not passed to the GPU',
    clamped.x >= 0 && clamped.x <= 1 && clamped.y >= 0 && clamped.y <= 1 &&
    clamped.w > 0 && clamped.w <= 1 && clamped.h > 0 && clamped.h <= 1 && clamped.feather <= 0.5,
    JSON.stringify(clamped));
}

console.log('\n[locals] the delta maths');
{
  const g = global();
  const l = { ...L.makeLocal('radial'), color: { exposure: 0.5, contrast: 0.2, temperature: 0.3, gamma: 1.2, sharpen: 0.3, blur: 1 } };
  const c = L.localColor(g, l);
  ok('exposure adds to the global', near(c.exposure, 0.7), String(c.exposure));
  ok('contrast adds to the global', near(c.contrast, 0.3), String(c.contrast));
  ok('temperature adds to the global', near(c.temperature, 0.2), String(c.temperature));
  ok('gamma multiplies the global', near(c.gamma, 1.32), String(c.gamma));
  ok('sharpen adds', near(c.sharpen, 0.5), String(c.sharpen));
  ok('blur adds', near(c.blur, 1.5), String(c.blur));
  ok('the global LUT is preserved, not replaced', c.lutId === 'lut1');
  ok('the global vignette is preserved', c.vignette === 0.3);
  ok('a local cannot introduce its own vignette', L.localColor(g, { ...l, color: { vignette: 0.9 } }).vignette === 0.3);
  ok('untouched controls keep the global value', c.tint === g.tint && c.saturation === g.saturation);

  const extreme = L.localColor(g, { ...l, color: { exposure: 99, contrast: -99, gamma: 99, blur: -5 } });
  ok('exposure stays bounded', extreme.exposure <= 4, String(extreme.exposure));
  ok('contrast stays bounded', extreme.contrast >= -2, String(extreme.contrast));
  ok('gamma stays bounded', extreme.gamma <= 4, String(extreme.gamma));
  ok('blur never goes negative', extreme.blur >= 0, String(extreme.blur));

  // A local must actually change the rendered colour.
  const px = [0.4, 0.45, 0.5];
  const before = G.applyGrade(px, g);
  const after = G.applyGrade(px, L.localColor(g, { ...l, color: { exposure: 0.8 } }));
  ok('a positive local brightens the pixel', after[0] > before[0], `${before[0]} -> ${after[0]}`);
  const darker = G.applyGrade(px, L.localColor(g, { ...l, color: { exposure: -0.8 } }));
  ok('a negative local darkens the pixel', darker[0] < before[0], `${before[0]} -> ${darker[0]}`);
}

console.log('\n[locals] neutral locals are skipped');
{
  eq('no locals means no passes', L.activeLocals(undefined).length, 0);
  eq('an empty list means no passes', L.activeLocals([]).length, 0);
  ok('a fresh radial is not neutral', !L.localIsNeutral(L.makeLocal('radial')));
  ok('an empty colour is neutral', L.localIsNeutral({ ...L.makeLocal('radial'), color: {} }));
  ok('gamma 1 is neutral', L.localIsNeutral({ ...L.makeLocal('radial'), color: { gamma: 1 } }));
  ok('gamma 1.5 is not neutral', !L.localIsNeutral({ ...L.makeLocal('radial'), color: { gamma: 1.5 } }));
  ok('a disabled local is neutral', L.localIsNeutral({ ...L.makeLocal('radial'), enabled: false }));
  ok('a zero-amount local is neutral', L.localIsNeutral({ ...L.makeLocal('radial'), amount: 0 }));
  ok('a tiny exposure is neutral', L.localIsNeutral({ ...L.makeLocal('radial'), color: { exposure: 1e-9 } }));
  const list = [L.makeLocal('radial'), { ...L.makeLocal('linear'), color: {} }, { ...L.makeLocal('radial'), enabled: false }];
  eq('only the useful local survives', L.activeLocals(list).length, 1);
}

console.log('\n[locals] drag geometry');
{
  const l = { ...L.makeLocal('radial'), x: 0.25, y: 0.2, w: 0.5, h: 0.6 };
  const moved = L.moveLocal(l, 0.1, 0.05);
  ok('a move shifts the box', near(moved.x, 0.35) && near(moved.y, 0.25), JSON.stringify(moved));
  ok('a move keeps the size', moved.w === l.w && moved.h === l.h);
  const edge = L.moveLocal(l, 5, 5);
  ok('a move cannot leave the frame', edge.x + edge.w <= 1 + 1e-9 && edge.y + edge.h <= 1 + 1e-9, JSON.stringify(edge));
  const neg = L.moveLocal(l, -5, -5);
  ok('a move cannot go negative', neg.x === 0 && neg.y === 0);
  const big = L.resizeLocal(l, 5, 5);
  ok('a resize is capped at the frame', big.w <= 1 && big.h <= 1);
  const small = L.resizeLocal(l, -5, -5);
  ok('a resize keeps a minimum size', small.w >= 0.02 && small.h >= 0.02);
  const c = L.clampLocal({ ...l, amount: 4, feather: -1 });
  ok('strength is clamped to 0..1', c.amount === 1);
  ok('feather is clamped to 0..0.5', c.feather === 0);
}

console.log('\n[locals] presets');
{
  ok('there are presets', L.LOCAL_PRESETS.length >= 5, String(L.LOCAL_PRESETS.length));
  ok('preset ids are unique', new Set(L.LOCAL_PRESETS.map((p) => p.id)).size === L.LOCAL_PRESETS.length);
  for (const p of L.LOCAL_PRESETS) {
    const l = p.make();
    ok(`${p.id}: produces an active local`, !L.localIsNeutral(l));
    ok(`${p.id}: stays inside the frame`, l.x >= 0 && l.y >= 0 && l.x + l.w <= 1 && l.y + l.h <= 1);
    ok(`${p.id}: has a name`, !!l.name);
  }
  const sky = L.LOCAL_PRESETS.find((p) => p.id === 'sky').make();
  ok('the sky preset darkens', sky.color.exposure < 0);
  eq('the sky preset is graduated', L.localMask(sky).shape, 'linear');
  const burn = L.LOCAL_PRESETS.find((p) => p.id === 'burn').make();
  const dodge = L.LOCAL_PRESETS.find((p) => p.id === 'dodge').make();
  ok('burn and dodge are opposites', burn.color.exposure < 0 && dodge.color.exposure > 0);
  const n = L.neutralLocalColor();
  ok('the neutral colour really is neutral', L.localIsNeutral({ ...L.makeLocal('radial'), color: n }));
  eq('a fresh photo has no locals', L.defaultLocals().length, 0);
}

console.log('\n[locals] wiring');
{
  const render = readFileSync('src/engine/photoRender.ts', 'utf8');
  ok('renderPhoto draws a pass per active local', render.includes('for (const local of activeLocals(edit.locals))'));
  ok('the local pass uses the shared colour merge', render.includes('localColor(edit.color, local)'));
  ok('the local pass uses the shared mask conversion', render.includes('localMask(local)'));
  ok('the local pass blends (no noBlend) so the mask limits it', !/localColor\(edit\.color, local\)[\s\S]{0,260}noBlend:\s*true/.test(render));
  ok('strength drives the pass opacity', render.includes('local.amount'));
  const types = readFileSync('src/photo/types.ts', 'utf8');
  ok('PhotoEdit carries locals', /locals:\s*LocalAdjust\[\]/.test(types));
  ok('a new photo starts with an empty locals list', /locals:\s*\[\]/.test(types));
  const store = readFileSync('src/state/photoStore.ts', 'utf8');
  ok('saved projects are normalized so locals always exists', store.includes('locals: (e as PhotoEdit)?.locals ?? []'));
  ok('the Local tool is registered', store.includes("'local'"));
  const panel = readFileSync('src/components/photo/PhotoPanel.tsx', 'utf8');
  ok('the Local tool is reachable in the photo UI', panel.includes("tool === 'local'") && panel.includes('<PhotoLocal />'));
  const ui = readFileSync('src/components/photo/PhotoLocal.tsx', 'utf8');
  ok('locals can be deleted from the UI', ui.includes('locals.filter'));
  ok('the UI reports how many locals are active', ui.includes('activeLocals(locals).length'));
  // Export must go through the same renderer, so locals cannot desync.
  ok('export uses renderPhoto, not a separate path', /renderPhotoToCanvas[\s\S]{0,600}renderPhoto\(/.test(render));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
