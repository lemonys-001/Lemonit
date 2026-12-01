/**
 * Colour-grading and audio-analysis tests.
 *
 * The grade maths is checked against the GLSL source itself (order, constants,
 * clamping) because a CPU/GPU disagreement is invisible until someone exports a
 * LUT and the file looks different from the preview. Beat detection is checked
 * against a synthetic click track with a known tempo. The audio cleanup chain is
 * checked through a recording stub context, so the node graph is verified
 * without Web Audio, plus a source invariant that preview and export build it
 * from the same function.
 */
import { build } from 'esbuild';
import { mkdirSync, readFileSync } from 'node:fs';

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: [
    { in: 'src/lib/grade.ts', out: 'grade' },
    { in: 'src/lib/curves.ts', out: 'curves' },
    { in: 'src/lib/scopes.ts', out: 'scopes' },
    { in: 'src/lib/beats.ts', out: 'beats' },
    { in: 'src/lib/audioEnhance.ts', out: 'audioEnhance' },
    { in: 'src/lib/histogram.ts', out: 'histogram' },
    { in: 'src/lib/sfx.ts', out: 'sfx' },
  ],
  bundle: true, format: 'esm', platform: 'node', outdir: 'tmp-test/grade',
  outExtension: { '.js': '.mjs' }, logLevel: 'error',
});
const G = await import('../tmp-test/grade/grade.mjs');
const CV = await import('../tmp-test/grade/curves.mjs');
const S = await import('../tmp-test/grade/scopes.mjs');
const B = await import('../tmp-test/grade/beats.mjs');
const A = await import('../tmp-test/grade/audioEnhance.mjs');
const X = await import('../tmp-test/grade/sfx.mjs');

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { console.log(`  \u2713 ${n}`); pass++; } else { console.log(`  \u2717 ${n} ${x}`); fail++; } };
const near = (a, b, t = 1e-6) => Math.abs(a - b) < t;
const eq = (n, a, b) => ok(n, a === b, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

/** A grade with every control at its neutral value. */
const neutral = () => ({
  exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, gamma: 1,
  vignette: 0, blur: 0, sharpen: 0, lutId: null, curves: null,
});

console.log('\n[grade] neutral grade is the identity');
{
  const c = neutral();
  for (const v of [0, 0.05, 0.25, 0.5, 0.75, 0.95, 1]) {
    const [r, g, b] = G.applyGrade([v, v, v], c);
    ok(`grey ${v} passes through`, near(r, v, 1e-9) && near(g, v, 1e-9) && near(b, v, 1e-9), `${r},${g},${b}`);
  }
  const col = G.applyGrade([0.2, 0.7, 0.4], c);
  ok('colour passes through unchanged', near(col[0], 0.2) && near(col[1], 0.7) && near(col[2], 0.4), String(col));
}

console.log('\n[grade] each control does what the shader does');
{
  const c = neutral();
  const up = G.applyGrade([0.25, 0.25, 0.25], { ...c, exposure: 1 });
  ok('exposure +1 doubles the level', near(up[0], 0.5), String(up[0]));
  const down = G.applyGrade([0.5, 0.5, 0.5], { ...c, exposure: -1 });
  ok('exposure -1 halves the level', near(down[0], 0.25), String(down[0]));

  const hi = G.applyGrade([0.75, 0.75, 0.75], { ...c, contrast: 0.5 });
  ok('contrast pushes above-mid upward', near(hi[0], 0.875), String(hi[0]));
  ok('contrast leaves mid-grey at mid-grey', near(G.applyGrade([0.5, 0.5, 0.5], { ...c, contrast: 0.9 })[0], 0.5));

  const warm = G.applyGrade([0.5, 0.5, 0.5], { ...c, temperature: 1 });
  ok('positive temperature raises red', near(warm[0], 0.59), String(warm[0]));
  ok('positive temperature lowers blue', near(warm[2], 0.41), String(warm[2]));
  ok('temperature leaves green alone', near(warm[1], 0.5), String(warm[1]));

  const tinted = G.applyGrade([0.5, 0.5, 0.5], { ...c, tint: 1 });
  ok('positive tint raises green', near(tinted[1], 0.56), String(tinted[1]));
  ok('tint also nudges red and blue', near(tinted[0], 0.53) && near(tinted[2], 0.53));

  const grey = G.applyGrade([0.8, 0.4, 0.2], { ...c, saturation: -1 });
  const luma = 0.8 * 0.2126 + 0.4 * 0.7152 + 0.2 * 0.0722;
  ok('saturation -1 gives Rec.709 luma on every channel', near(grey[0], luma) && near(grey[1], luma) && near(grey[2], luma), String(grey));

  const gam = G.applyGrade([0.25, 0.25, 0.25], { ...c, gamma: 2 });
  ok('gamma 2 is a square root', near(gam[0], 0.5), String(gam[0]));
  const gam0 = G.applyGrade([0.25, 0.25, 0.25], { ...c, gamma: 0 });
  ok('gamma 0 is floored at 0.05, not a divide-by-zero', isFinite(gam0[0]) && gam0[0] >= 0 && gam0[0] <= 1, String(gam0[0]));

  const clipped = G.applyGrade([1, 1, 1], { ...c, exposure: 3 });
  ok('output is clamped to 1', clipped.every((v) => v <= 1), String(clipped));
  const black = G.applyGrade([0, 0, 0], { ...c, exposure: -3, contrast: -1 });
  ok('output is clamped to 0', black.every((v) => v >= 0), String(black));
}

console.log('\n[grade] curves match the 256-entry smoothstep texture');
{
  const ramp = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
  ok('identity ramp returns x', near(G.curveAt(ramp, 0.4), Math.round(0.4 * 255) / 255));
  ok('no points is the identity', near(G.curveAt(undefined, 0.37), 0.37));
  ok('a single point cannot define a curve', near(G.curveAt([{ x: 0.5, y: 0.9 }], 0.37), 0.37));

  const lifted = [{ x: 0, y: 0.2 }, { x: 1, y: 1 }];
  ok('below the first point clamps to its y', near(G.curveAt(lifted, 0), 0.2));
  const mid = G.curveAt(lifted, 0.5);
  ok('midpoint of a two-point curve is the smoothstep midpoint', near(mid, Math.round(0.6 * 255) / 255), String(mid));
  ok('curve output is quantized to 8 bits', near(mid * 255, Math.round(mid * 255), 1e-9), String(mid));

  const unsorted = [{ x: 1, y: 1 }, { x: 0, y: 0 }, { x: 0.5, y: 0.8 }];
  const sorted = [{ x: 0, y: 0 }, { x: 0.5, y: 0.8 }, { x: 1, y: 1 }];
  ok('point order does not change the result', near(G.curveAt(unsorted, 0.25), G.curveAt(sorted, 0.25)));
  ok('a lifted curve brightens', G.curveAt(sorted, 0.25) > 0.25);
  for (let i = 0; i <= 20; i++) {
    const v = G.curveAt(sorted, i / 20);
    if (!(v >= 0 && v <= 1)) { ok('curve stays in range', false, String(v)); break; }
    if (i === 20) ok('curve stays in range', true);
  }

  // The renderer builds its texture with curveTable(); the CPU grade must
  // agree with that table exactly, texel for texel.
  const pts = [{ x: 0, y: 0.05 }, { x: 0.35, y: 0.55 }, { x: 1, y: 0.95 }];
  const table = CV.curveTable(pts);
  let worst = 0;
  for (let i = 0; i < 256; i++) worst = Math.max(worst, Math.abs(G.curveAt(pts, i / 255) * 255 - table[i]));
  ok('curveAt agrees with the GPU texture at every texel', worst < 0.51, `worst ${worst}`);
  const rendererSrc = readFileSync('src/engine/renderer.ts', 'utf8');
  ok('the renderer builds its curve texture from the shared table', rendererSrc.includes('curveTable(clip.color.curves![ch])'));
  ok('the video curves editor uses the shared sampler', readFileSync('src/components/CurvesEditor.tsx', 'utf8').includes("import { sampleCurve } from '../lib/curves'"));
  ok('the photo curves editor uses the shared sampler', readFileSync('src/components/photo/PhotoCurves.tsx', 'utf8').includes("import { sampleCurve } from '../../lib/curves'"));
}

console.log('\n[curves] a straight line is a straight line');
{
  // The old smoothstep bent (0,0)-(1,1) into an S-curve, so enabling curves with
  // the default points silently added contrast. That must not come back.
  const identity = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
  let worst = 0;
  for (let i = 0; i <= 255; i++) worst = Math.max(worst, Math.abs(CV.sampleCurve(identity, i / 255) - i / 255));
  ok('the default curve is exactly neutral', worst < 1e-9, `worst ${worst}`);
  const table = CV.curveTable(identity);
  ok('the identity texture is byte-for-byte i', table.every((v, i) => v === i));

  const line = [{ x: 0, y: 0.2 }, { x: 1, y: 0.8 }];
  let lw = 0;
  for (let i = 0; i <= 100; i++) { const x = i / 100; lw = Math.max(lw, Math.abs(CV.sampleCurve(line, x) - (0.2 + 0.6 * x))); }
  ok('any two-point line is linear', lw < 1e-9, `worst ${lw}`);

  const three = [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }];
  let tw = 0;
  for (let i = 0; i <= 100; i++) { const x = i / 100; tw = Math.max(tw, Math.abs(CV.sampleCurve(three, x) - x)); }
  ok('collinear points stay collinear', tw < 1e-9, `worst ${tw}`);

  const s3 = [{ x: 0, y: 0 }, { x: 0.3, y: 0.6 }, { x: 1, y: 1 }];
  for (const p of s3) ok(`passes through the control point at ${p.x}`, Math.abs(CV.sampleCurve(s3, p.x) - p.y) < 1e-9);
  let mono = true, prev = -1;
  for (let i = 0; i <= 200; i++) { const v = CV.sampleCurve(s3, i / 200); if (v < prev - 1e-9) mono = false; prev = v; }
  ok('a rising curve never dips (no overshoot)', mono);
  let inRange = true;
  for (let i = 0; i <= 200; i++) { const v = CV.sampleCurve(s3, i / 200); if (v < -1e-9 || v > 1 + 1e-9) inRange = false; }
  ok('a monotone curve never overshoots 0..1', inRange);

  const flat = [{ x: 0, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }];
  ok('a flat segment stays flat', Math.abs(CV.sampleCurve(flat, 0.25) - 0.5) < 1e-9);
  const dup = [{ x: 0.5, y: 0.2 }, { x: 0.5, y: 0.8 }, { x: 0, y: 0 }, { x: 1, y: 1 }];
  ok('duplicate x values do not divide by zero', isFinite(CV.sampleCurve(dup, 0.5)));
  ok('out-of-range x holds the end value', CV.sampleCurve(s3, -1) === 0 && CV.sampleCurve(s3, 2) === 1);
  ok('fewer than two points is the identity', CV.sampleCurve([{ x: 0.5, y: 0.9 }], 0.3) === 0.3);
  ok('no points is the identity', CV.sampleCurve(undefined, 0.3) === 0.3);
}

console.log('\n[grade] the CPU mirror follows the shader source');
{
  const shader = readFileSync('src/engine/shaders.ts', 'utf8');
  const cpu = readFileSync('src/lib/grade.ts', 'utf8');
  const order = ['pow(2.0, uExposure)', '(c - 0.5) * (1.0 + uContrast)', '0.18 * uTemperature',
    '0.12 * uTint', '0.2126, 0.7152, 0.0722', 'max(uGamma, 0.05)', 'uCurves', 'uLut'];
  const body = shader.slice(shader.lastIndexOf('void main()', shader.indexOf('pow(2.0, uExposure)')));
  let last = -1, ordered = true;
  for (const token of order) {
    const i = body.indexOf(token);
    if (i < 0 || i < last) { ordered = false; break; }
    last = i;
  }
  ok('shader still runs the grade in the documented order', ordered);
  for (const [name, token] of [['exposure', 'Math.pow(2, c.exposure)'], ['contrast', '(1 + c.contrast)'],
    ['temperature', '0.18 * c.temperature'], ['tint', '0.12 * c.tint'],
    ['luma', '0.2126'], ['gamma floor', 'Math.max(c.gamma, 0.05)']]) {
    ok(`CPU mirror carries the ${name} step`, cpu.includes(token));
  }
  ok('CPU mirror clamps the curve input like the shader', cpu.includes('curveAt(c.curves.r, clamp01(r))'));
}

console.log('\n[grade] .cube export round-trips through the importer');
{
  const c = { ...neutral(), exposure: 0.3, contrast: 0.15, saturation: 0.2, temperature: -0.25, tint: 0.1, gamma: 1.1 };
  const text = G.writeCube(c, { size: 17, title: 'Test grade' });
  const lines = text.trim().split('\n');
  ok('declares a 3D size', lines.some((l) => l === 'LUT_3D_SIZE 17'));
  ok('declares the 0..1 domain', lines.some((l) => l.startsWith('DOMAIN_MIN 0.0')) && lines.some((l) => l.startsWith('DOMAIN_MAX 1.0')));
  ok('title is quoted', lines[0].startsWith('TITLE "'));
  const rows = lines.filter((l) => /^-?[\d.]+ -?[\d.]+ -?[\d.]+$/.test(l.trim()));
  eq('one row per lattice point', rows.length, 17 * 17 * 17);
  ok('every row has three numbers', rows.every((r) => r.trim().split(/\s+/).length === 3));
  ok('every value is inside 0..1', rows.every((r) => r.trim().split(/\s+/).every((v) => +v >= 0 && +v <= 1)));

  // Red must vary fastest: the first 17 rows walk red with green/blue at 0.
  const first = rows.slice(0, 17).map((r) => r.trim().split(/\s+/).map(Number));
  ok('red varies fastest in the first block', first[16][0] > first[0][0]);
  ok('green is constant across the first block', first.every((p) => near(p[1], first[0][1], 1e-6)));
  ok('blue is constant across the first block', first.every((p) => near(p[2], first[0][2], 1e-6)));
  ok('the second block advances green', Math.abs(+rows[17].trim().split(/\s+/)[1] - first[0][1]) > 1e-6);

  // Re-import with the app's own parser and compare against the CPU grade.
  const media = readFileSync('src/engine/media.ts', 'utf8');
  const fnStart = media.indexOf('function parseCube');
  ok('the app still has parseCube', fnStart > 0);
  const size = 17, d = size - 1;
  const flat = [];
  for (const r of rows) for (const v of r.trim().split(/\s+/)) flat.push(+v);
  let worst = 0;
  for (let bi = 0; bi < size; bi++) {
    for (let gi = 0; gi < size; gi++) {
      for (let ri = 0; ri < size; ri++) {
        const idx = ((bi * size + gi) * size + ri) * 3;
        const want = G.applyGrade([ri / d, gi / d, bi / d], c);
        for (let ch = 0; ch < 3; ch++) worst = Math.max(worst, Math.abs(flat[idx + ch] - want[ch]));
      }
    }
  }
  ok('serialized lattice equals applyGrade everywhere', worst < 1e-6, `worst ${worst}`);

  const small = G.writeCube(c, { size: 1 });
  ok('size is floored at 2', small.includes('LUT_3D_SIZE 2'));
  const big = G.writeCube(c, { size: 500 });
  ok('size is capped at 65', big.includes('LUT_3D_SIZE 65'));
  const quoted = G.writeCube(c, { title: 'say "hi"\nnow' });
  ok('quotes and newlines cannot break out of the header', quoted.split('\n')[0] === 'TITLE "say hi now"');

  const idText = G.writeCube(neutral(), { size: 5 });
  const idRows = idText.trim().split('\n').filter((l) => /^[\d.]+ [\d.]+ [\d.]+$/.test(l.trim()));
  ok('a neutral grade exports an identity LUT', idRows[0].trim() === '0.000000 0.000000 0.000000'
    && idRows[idRows.length - 1].trim() === '1.000000 1.000000 1.000000', idRows[idRows.length - 1]);
}

console.log('\n[grade] LUT exclusions are reported, not silently dropped');
{
  eq('a pure colour grade excludes nothing', G.lutExclusions(neutral()).length, 0);
  ok('blur is excluded', G.lutExclusions({ ...neutral(), blur: 2 }).includes('Blur'));
  ok('sharpen is excluded', G.lutExclusions({ ...neutral(), sharpen: 0.5 }).includes('Sharpen'));
  ok('vignette is excluded', G.lutExclusions({ ...neutral(), vignette: 0.4 }).includes('Vignette'));
  ok('a nested LUT is excluded', G.lutExclusions({ ...neutral(), lutId: 'abc' }).some((s) => s.includes('LUT')));
  eq('all four are reported together', G.lutExclusions({ ...neutral(), blur: 1, sharpen: 1, vignette: 1, lutId: 'x' }).length, 4);
  ok('a negligible blur is not worth a warning', !G.lutExclusions({ ...neutral(), blur: 0.005 }).includes('Blur'));
}

console.log('\n[grade] channel statistics');
{
  const solid = new Uint8Array(4 * 100);
  for (let i = 0; i < 100; i++) { solid[i * 4] = 128; solid[i * 4 + 1] = 64; solid[i * 4 + 2] = 255; solid[i * 4 + 3] = 255; }
  const st = G.channelStats(solid);
  ok('mean red', near(st.mean[0], 128 / 255, 1e-6), String(st.mean[0]));
  ok('mean green', near(st.mean[1], 64 / 255, 1e-6));
  ok('mean blue', near(st.mean[2], 1));
  ok('a flat image has zero spread', st.std.every((v) => v < 1e-9), String(st.std));

  const half = new Uint8Array(4 * 100);
  for (let i = 0; i < 100; i++) { const v = i % 2 ? 255 : 0; half[i * 4] = half[i * 4 + 1] = half[i * 4 + 2] = v; half[i * 4 + 3] = 255; }
  const hs = G.channelStats(half, 1);
  ok('a black/white split averages to mid', near(hs.mean[0], 0.5, 1e-6));
  ok('a black/white split has 0.5 spread', near(hs.std[0], 0.5, 1e-6), String(hs.std[0]));

  const clear = new Uint8Array(4 * 10); // alpha 0 everywhere
  const cs = G.channelStats(clear);
  ok('transparent pixels are ignored', cs.mean.every((v) => v === 0));
  ok('an empty buffer does not divide by zero', G.channelStats(new Uint8Array(0)).std.every((v) => v === 0));
}

console.log('\n[grade] colour match stays inside the real controls');
{
  const dark = { mean: [0.2, 0.2, 0.2], std: [0.1, 0.1, 0.1] };
  const bright = { mean: [0.6, 0.6, 0.6], std: [0.2, 0.2, 0.2] };
  const patch = G.matchColor(dark, bright);
  ok('matching a brighter reference raises exposure', patch.exposure > 0, String(patch.exposure));
  ok('matching a punchier reference raises contrast', patch.contrast > 0, String(patch.contrast));
  ok('a neutral-to-neutral match is a no-op', Object.values(G.matchColor(dark, dark)).every((v) => v === 0));
  ok('match returns only the four editable controls',
    Object.keys(patch).sort().join(',') === 'contrast,exposure,temperature,tint', Object.keys(patch).join(','));

  const cool = { mean: [0.3, 0.4, 0.6], std: [0.1, 0.1, 0.1] };
  const warm = { mean: [0.6, 0.4, 0.3], std: [0.1, 0.1, 0.1] };
  ok('cool -> warm asks for positive temperature', G.matchColor(cool, warm).temperature > 0);
  ok('warm -> cool asks for negative temperature', G.matchColor(warm, cool).temperature < 0);
  const green = { mean: [0.3, 0.6, 0.3], std: [0.1, 0.1, 0.1] };
  const grey = { mean: [0.4, 0.4, 0.4], std: [0.1, 0.1, 0.1] };
  ok('a green cast is pulled back with negative tint', G.matchColor(green, grey).tint < 0);

  const black = { mean: [0, 0, 0], std: [0, 0, 0] };
  const white = { mean: [1, 1, 1], std: [1, 1, 1] };
  const extreme = G.matchColor(black, white);
  ok('an impossible match is clamped, not infinite', Object.values(extreme).every((v) => isFinite(v) && Math.abs(v) <= 1), JSON.stringify(extreme));
  ok('exposure stays within the slider range', Math.abs(extreme.exposure) <= 1);
  ok('contrast stays within the slider range', Math.abs(extreme.contrast) <= 1);

  // Applying the patch must actually move the source toward the reference.
  const srcRGBA = new Uint8Array(4 * 400);
  for (let i = 0; i < 400; i++) { const v = i % 2 ? 40 : 70; srcRGBA[i * 4] = srcRGBA[i * 4 + 1] = srcRGBA[i * 4 + 2] = v; srcRGBA[i * 4 + 3] = 255; }
  const tgtRGBA = new Uint8Array(4 * 400);
  for (let i = 0; i < 400; i++) { const v = i % 2 ? 120 : 190; tgtRGBA[i * 4] = tgtRGBA[i * 4 + 1] = tgtRGBA[i * 4 + 2] = v; tgtRGBA[i * 4 + 3] = 255; }
  const before = G.channelStats(srcRGBA), target = G.channelStats(tgtRGBA);
  const p = G.matchColor(before, target);
  const graded = new Uint8Array(srcRGBA.length);
  for (let i = 0; i < 400; i++) {
    const outc = G.applyGrade([srcRGBA[i * 4] / 255, srcRGBA[i * 4 + 1] / 255, srcRGBA[i * 4 + 2] / 255], { ...neutral(), ...p });
    for (let ch = 0; ch < 3; ch++) graded[i * 4 + ch] = Math.round(outc[ch] * 255);
    graded[i * 4 + 3] = 255;
  }
  const after = G.channelStats(graded);
  const lum = (m) => 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
  ok('the match moves the mean toward the reference',
    Math.abs(lum(after.mean) - lum(target.mean)) < Math.abs(lum(before.mean) - lum(target.mean)),
    `${lum(before.mean)} -> ${lum(after.mean)}, target ${lum(target.mean)}`);
}

console.log('\n[scopes] waveform');
{
  const W = 64, H = 8;
  const img = new Uint8Array(W * H * 4);
  for (let p = 0; p < W * H; p++) {
    // Left half black, right half white: a waveform must separate them by column.
    const v = (p % W) < W / 2 ? 0 : 255;
    img[p * 4] = img[p * 4 + 1] = img[p * 4 + 2] = v; img[p * 4 + 3] = 255;
  }
  const wf = S.computeWaveform(img, W, H, 'luma', 32, 16);
  eq('grid has cols x bins cells', wf.data.length, 32 * 16);
  ok('density is normalized to 1', near(Math.max(...wf.data), 1));
  // Row 0 of the grid is the TOP of the display (level 1); the last row is black.
  let blackLeft = 0, whiteLeft = 0, whiteRight = 0, blackRight = 0;
  for (let col = 0; col < 32; col++) {
    const top = wf.data[0 * 32 + col];          // level ~1
    const bottom = wf.data[15 * 32 + col];      // level ~0
    if (col < 16) { blackLeft += bottom; whiteLeft += top; }
    else { whiteRight += top; blackRight += bottom; }
  }
  ok('black columns plot at the bottom of the display', blackLeft > 0, String(blackLeft));
  ok('black columns never plot at the top', whiteLeft === 0, String(whiteLeft));
  ok('white columns plot at the top of the display', whiteRight > 0, String(whiteRight));
  ok('white columns never plot at the bottom', blackRight === 0, String(blackRight));
  ok('half the frame is clipped high', near(wf.clippedHigh, 0.5, 1e-6), String(wf.clippedHigh));
  ok('half the frame is clipped low', near(wf.clippedLow, 0.5, 1e-6), String(wf.clippedLow));

  const red = new Uint8Array(4 * 16);
  for (let i = 0; i < 16; i++) { red[i * 4] = 255; red[i * 4 + 3] = 255; }
  const wr = S.computeWaveform(red, 4, 4, 'r', 4, 8);
  const wl = S.computeWaveform(red, 4, 4, 'luma', 4, 8);
  ok('pure red reads full-scale on the red channel', Math.max(...wr.data) > 0);
  const topRowR = Array.from(wr.data.slice(0, 4)).reduce((a, b) => a + b, 0);
  const topRowL = Array.from(wl.data.slice(0, 4)).reduce((a, b) => a + b, 0);
  ok('red sits higher on the red parade than on luma', topRowR > 0 && topRowL === 0, `${topRowR} vs ${topRowL}`);

  const clear = new Uint8Array(4 * 16);
  const wc = S.computeWaveform(clear, 4, 4);
  ok('a transparent frame produces an empty scope', wc.data.every((v) => v === 0));
  ok('an empty frame reports no clipping', wc.clippedHigh === 0 && wc.clippedLow === 0);
  ok('luma coefficients are Rec.709 and sum to 1', near(S.LUMA_R + S.LUMA_G + S.LUMA_B, 1));
  ok('luma of white is 1', near(S.luma(255, 255, 255), 1));
  ok('luma of black is 0', near(S.luma(0, 0, 0), 0));
}

console.log('\n[scopes] vectorscope');
{
  const grey = new Uint8Array(4 * 64);
  for (let i = 0; i < 64; i++) { grey[i * 4] = grey[i * 4 + 1] = grey[i * 4 + 2] = 128; grey[i * 4 + 3] = 255; }
  const vg = S.computeVectorscope(grey, 64);
  const centre = vg.data[32 * 64 + 32];
  ok('neutral grey lands in the centre', centre > 0, String(centre));
  ok('neutral grey has no saturation', vg.meanSaturation < 1e-6, String(vg.meanSaturation));

  const red = new Uint8Array(4 * 64);
  for (let i = 0; i < 64; i++) { red[i * 4] = 255; red[i * 4 + 3] = 255; }
  const vr = S.computeVectorscope(red, 64);
  ok('pure red is saturated', vr.meanSaturation > 0.3, String(vr.meanSaturation));
  ok('pure red plots right of centre (Cr positive)', vr.meanAngle > -45 && vr.meanAngle < 45, String(vr.meanAngle));
  let maxX = 0, maxY = 0;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (vr.data[y * 64 + x] > 0) { maxX = x; maxY = y; }
  ok('red trace is on the right half', maxX > 32, String(maxX));

  const blue = new Uint8Array(4 * 64);
  for (let i = 0; i < 64; i++) { blue[i * 4 + 2] = 255; blue[i * 4 + 3] = 255; }
  const vb = S.computeVectorscope(blue, 64);
  let minY = 64;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if (vb.data[y * 64 + x] > 0) minY = Math.min(minY, y);
  ok('blue plots upward on screen', minY < 32, String(minY));
  ok('density is normalized', near(Math.max(...vb.data), 1));
  const empty = S.computeVectorscope(new Uint8Array(0), 32);
  ok('an empty buffer is safe', empty.meanSaturation === 0 && empty.data.every((v) => v === 0));
}

console.log('\n[scopes] density painting');
{
  const grid = new Float32Array([0, 0.01, 0.5, 1]);
  const out = new Uint8ClampedArray(16);
  S.paintDensity(grid, 2, 2, out, [200, 100, 50]);
  eq('empty cells stay black', out[0] + out[1] + out[2], 0);
  ok('every cell is opaque', out[3] === 255 && out[15] === 255);
  ok('a faint cell is still visible (gamma lifts the low end)', out[4] > 0, String(out[4]));
  ok('the busiest cell reaches the full colour', out[12] === 200 && out[13] === 100 && out[14] === 50);
  ok('brightness increases with density', out[8] > out[4] && out[12] > out[8]);
  const short = new Float32Array(1);
  const o2 = new Uint8ClampedArray(16);
  S.paintDensity(short, 2, 2, o2);
  ok('a short grid does not throw or read undefined', o2[8] === 0);
}

console.log('\n[beats] frame energy and flux');
{
  const silence = new Float32Array(4096);
  const e = B.frameEnergy(silence, 1024, 512);
  eq('frame count', e.length, Math.floor((4096 - 1024) / 512) + 1);
  ok('silence has zero energy', e.every((v) => v === 0));
  const loud = new Float32Array(4096).fill(1);
  ok('full-scale signal has RMS 1', near(B.frameEnergy(loud, 1024, 512)[0], 1, 1e-6));
  ok('a zero hop cannot loop forever', B.frameEnergy(loud, 1024, 0).length === 0);
  ok('a buffer shorter than a frame is empty', B.frameEnergy(new Float32Array(10), 1024, 512).length === 0);

  const flux = B.energyFlux(new Float32Array([0, 1, 0.5, 2, 2]));
  ok('rises are kept', near(flux[1], 1) && near(flux[3], 1.5));
  ok('falls are zeroed', flux[2] === 0 && flux[4] === 0);
  ok('the first frame has no flux', flux[0] === 0);
}

console.log('\n[beats] a synthetic click track is detected at its true tempo');
{
  const rate = 22050, bpm = 120, seconds = 12;
  const n = rate * seconds;
  const samples = new Float32Array(n);
  const period = (60 / bpm) * rate;
  // A short decaying noise burst on every beat, silence between.
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff) * 2 - 1; };
  for (let b = 0; b * period < n; b++) {
    const start = Math.round(b * period);
    for (let i = 0; i < 900 && start + i < n; i++) {
      samples[start + i] = rnd() * Math.exp(-i / 220) * 0.9;
    }
  }
  const res = B.detectBeats(samples, rate);
  ok('a tempo is found', res.bpm > 0, String(res.bpm));
  ok(`tempo is within 2 BPM of 120 (got ${res.bpm})`, Math.abs(res.bpm - 120) <= 2, String(res.bpm));
  ok('at least 18 of 24 beats are found', res.beats.length >= 18, String(res.beats.length));
  ok('onsets are ascending', res.beats.every((t, i) => i === 0 || t > res.beats[i - 1]));
  ok('onsets are inside the audio', res.beats.every((t) => t >= 0 && t <= seconds));
  ok('confidence is reported', res.confidence > 0.2, String(res.confidence));
  const errs = res.beats.map((t) => Math.abs(t / 0.5 - Math.round(t / 0.5)) * 0.5);
  const meanErr = errs.reduce((a, b) => a + b, 0) / errs.length;
  ok('onsets sit on the 0.5 s grid within 40 ms', meanErr < 0.04, `${meanErr}`);

  const silent = B.detectBeats(new Float32Array(rate * 4), rate);
  ok('silence reports no tempo', silent.bpm === 0);
  ok('silence reports no beats', silent.beats.length === 0);
  ok('silence reports no confidence', silent.confidence === 0);

  const grid = B.beatGrid(res, 6, 1);
  ok('the grid starts at the first onset', near(grid[0], res.beats[0], 1e-3));
  ok('the grid stays inside the duration', grid.every((t) => t < 6));
  const every4 = B.beatGrid(res, 6, 4);
  ok('every 4th beat gives roughly a quarter of the points', every4.length <= Math.ceil(grid.length / 4) + 1, `${every4.length} vs ${grid.length}`);
  ok('every 4th beat spaces points 2 s apart at 120 BPM', every4.length < 2 || near(every4[1] - every4[0], 2, 0.02));
  eq('no tempo means no grid', B.beatGrid({ bpm: 0, beats: [0], confidence: 0 }, 10).length, 0);
  eq('no onsets means no grid', B.beatGrid({ bpm: 120, beats: [], confidence: 0 }, 10).length, 0);
}

console.log('\n[beats] tempo voting survives octave errors and gaps');
{
  const regular = (bpm, count, start = 0) => Array.from({ length: count }, (_, i) => start + i * (60 / bpm));
  ok('a 100 BPM grid reads 100', Math.abs(B.estimateTempo(regular(100, 16)).bpm - 100) < 1.5, String(B.estimateTempo(regular(100, 16)).bpm));
  ok('a 150 BPM grid reads 150', Math.abs(B.estimateTempo(regular(150, 20)).bpm - 150) < 2, String(B.estimateTempo(regular(150, 20)).bpm));
  const half = regular(60, 12); // detected every other beat of a 120 BPM track
  const hb = B.estimateTempo(half).bpm;
  ok('every-other-beat detection lands on 60 or 120, not 30', hb >= 59 && hb <= 121, String(hb));
  const gapped = regular(120, 20).filter((_, i) => i % 5 !== 3);
  ok('a missing onset does not destroy the tempo', Math.abs(B.estimateTempo(gapped).bpm - 120) < 3, String(B.estimateTempo(gapped).bpm));
  eq('fewer than three onsets is not a tempo', B.estimateTempo([0, 0.5]).bpm, 0);
  eq('an empty onset list is not a tempo', B.estimateTempo([]).bpm, 0);
  const outOfRange = B.estimateTempo(regular(300, 10), 60, 200);
  ok('the search respects the BPM bounds', outOfRange.bpm === 0 || (outOfRange.bpm >= 60 && outOfRange.bpm <= 200), String(outOfRange.bpm));
  const noisy = regular(120, 24).map((t, i) => t + (i % 3 - 1) * 0.008);
  ok('slightly humanized timing still reads 120', Math.abs(B.estimateTempo(noisy).bpm - 120) < 2);
  // Off-beat hats must not drag the tempo to a non-musical value.
  const withHats = [];
  const strengths = [];
  for (let i = 0; i < 16; i++) { withHats.push(i * 0.5); strengths.push(1); withHats.push(i * 0.5 + 0.25); strengths.push(0.15); }
  const hr = B.estimateTempo(withHats, 60, 200, strengths);
  ok('loud kicks outvote quiet off-beat hats', Math.abs(hr.bpm - 120) < 4, String(hr.bpm));
  // Without strengths the hats count as much as the kicks, so the honest
  // answer is a faster subdivision. This is exactly why detectBeats weights.
  const unweighted = B.estimateTempo(withHats, 60, 200);
  ok('unweighted, off-beat hats pull the reading faster (why weighting exists)', unweighted.bpm > hr.bpm, `${unweighted.bpm} vs ${hr.bpm}`);
  ok('a dense aperiodic signal reports low confidence', B.estimateTempo(Array.from({ length: 40 }, (_, i) => i * 0.137 + (i % 5) * 0.021)).confidence < 0.6);
}

console.log('\n[beats] downmix');
{
  const l = new Float32Array([1, 1, 1, 1]);
  const r = new Float32Array([-1, -1, -1, -1]);
  const mono = B.toMono([l, r]);
  ok('opposite channels cancel to silence', mono.every((v) => v === 0));
  ok('a single channel is returned as-is', B.toMono([l]) === l);
  eq('no channels is an empty buffer', B.toMono([]).length, 0);
  const half = B.toMono([new Float32Array([1, 1]), new Float32Array([0, 0])]);
  ok('two channels are averaged, not summed', near(half[0], 0.5), String(half[0]));
}

console.log('\n[audio] cleanup chain');
{
  ok('nothing is active by default', !A.enhanceActive(A.DEFAULT_ENHANCE));
  ok('undefined is not active', !A.enhanceActive(undefined));
  ok('denoise engages the chain', A.enhanceActive({ denoise: 0.5, voice: false }));
  ok('voice alone engages the chain', A.enhanceActive({ denoise: 0, voice: true }));
  ok('a negligible amount is off', !A.enhanceActive({ denoise: 0.0005, voice: false }));

  ok('more denoise raises the rumble cut', A.highpassFor(1, false) > A.highpassFor(0, false));
  ok('voice mode cuts at least 100 Hz', A.highpassFor(0, true) >= 100);
  ok('the rumble cut stays below the voice band', A.highpassFor(1, true) <= 250, String(A.highpassFor(1, true)));
  ok('more denoise lowers the hiss ceiling', A.lowpassFor(1) < A.lowpassFor(0));
  ok('light denoise keeps the top octave', A.lowpassFor(0.1) > 18000, String(A.lowpassFor(0.1)));
  ok('the ceiling never falls into the speech band', A.lowpassFor(1) > 8000, String(A.lowpassFor(1)));
  ok('out-of-range amounts are clamped', A.highpassFor(5, false) === A.highpassFor(1, false) && A.lowpassFor(-3) === A.lowpassFor(0));

  /** Recording stub: enough of BaseAudioContext to verify the graph. */
  const stub = () => {
    const made = [];
    const node = (kind) => {
      const n = { kind, type: '', params: {}, connects: [], connect(t) { this.connects.push(t); } };
      n.frequency = { value: 0 }; n.Q = { value: 0 }; n.gain = { value: 1 };
      n.threshold = { value: 0 }; n.knee = { value: 0 }; n.ratio = { value: 0 };
      n.attack = { value: 0 }; n.release = { value: 0 };
      made.push(n); return n;
    };
    return {
      made,
      createBiquadFilter: () => node('biquad'),
      createDynamicsCompressor: () => node('compressor'),
      createGain: () => node('gain'),
    };
  };
  eq('an inactive setting allocates no nodes', A.buildEnhanceChain(stub(), A.DEFAULT_ENHANCE), null);
  const c1 = stub();
  const chain = A.buildEnhanceChain(c1, { denoise: 0.5, voice: false });
  ok('denoise builds two filters', c1.made.length === 2 && c1.made.every((n) => n.kind === 'biquad'), String(c1.made.length));
  ok('the chain is wired end to end', chain.input === c1.made[0] && chain.output === c1.made[1] && c1.made[0].connects[0] === c1.made[1]);
  ok('the first filter is a highpass', c1.made[0].type === 'highpass', c1.made[0].type);
  ok('the second filter is a lowpass', c1.made[1].type === 'lowpass', c1.made[1].type);
  ok('the highpass frequency matches highpassFor', near(c1.made[0].frequency.value, A.highpassFor(0.5, false)));
  ok('the lowpass frequency matches lowpassFor', near(c1.made[1].frequency.value, A.lowpassFor(0.5)));

  const c2 = stub();
  const vc = A.buildEnhanceChain(c2, { denoise: 0, voice: true });
  ok('voice mode adds a compressor', c2.made.some((n) => n.kind === 'compressor'));
  ok('voice mode adds makeup gain', c2.made.some((n) => n.kind === 'gain'));
  ok('voice mode lifts presence around 3 kHz', c2.made.some((n) => n.kind === 'biquad' && n.frequency.value === 3000 && n.gain.value > 0));
  ok('voice mode cuts mud around 250 Hz', c2.made.some((n) => n.kind === 'biquad' && n.frequency.value === 250 && n.gain.value < 0));
  ok('the voice chain ends at the makeup gain', vc.output.kind === 'gain');
  let linked = true;
  for (let i = 0; i < c2.made.length - 1; i++) if (c2.made[i].connects[0] !== c2.made[i + 1]) linked = false;
  ok('every voice node is chained in order', linked);
  const comp = c2.made.find((n) => n.kind === 'compressor');
  ok('the compressor is gentle, not a limiter', comp.ratio.value <= 4 && comp.threshold.value < 0);
}

console.log('\n[audio] preview and export share one chain builder');
{
  const player = readFileSync('src/engine/player.ts', 'utf8');
  const render = readFileSync('src/engine/audioRender.ts', 'utf8');
  ok('the player imports the shared builder', player.includes("from '../lib/audioEnhance'") && player.includes('buildEnhanceChain'));
  ok('the export mixdown imports the shared builder', render.includes("from '../lib/audioEnhance'") && render.includes('buildEnhanceChain'));
  ok('the player rebuilds only when the settings change', player.includes('enhanceKey'));
  ok('the player disconnects the chain on teardown', /enhance[\s\S]{0,200}disconnect/.test(player));
  ok('the export inserts cleanup before the clip gain', render.indexOf('buildEnhanceChain(') < render.lastIndexOf('gain'));
  const types = readFileSync('src/types.ts', 'utf8');
  ok('Clip carries the enhance settings', /enhance\??:\s*AudioEnhanceSettings/.test(types));
  const defaults = readFileSync('src/lib/defaults.ts', 'utf8');
  ok('new clips get a default enhance value', defaults.includes('enhance'));
  ok('older projects are normalized rather than crashing', /enhance:\s*\(clip as Partial<Clip>\)\.enhance\s*\?\?/.test(defaults));
}

console.log('\n[scopes] the capture path does not read pixels every frame');
{
  const renderer = readFileSync('src/engine/renderer.ts', 'utf8');
  const player = readFileSync('src/engine/player.ts', 'utf8');
  ok('the renderer exposes a readback', renderer.includes('readFrame('));
  ok('readback uses readPixels, not drawImage', renderer.includes('readPixels'));
  ok('readback bails out when the context is lost', /readFrame[\s\S]{0,300}(contextLost|disposed)/.test(renderer));
  ok('capture is opt-in', player.includes('captureWanted') && player.includes('requestCapture'));
  const scopes = readFileSync('src/components/Scopes.tsx', 'utf8');
  ok('capture is throttled, not per-frame', /t - last > \d+/.test(scopes));
  ok('the throttle is at least 100 ms', Number((scopes.match(/t - last > (\d+)/) || [])[1] || 0) >= 100);
  ok('the Scopes component subscribes to captures', scopes.includes('onCapture'));
  ok('the Scopes component unsubscribes on unmount', /return\s*\(\)\s*=>/.test(scopes));
}

console.log('\n[sfx] the built-in sound library');
{
  ok('the library is not empty', X.SFX_LIBRARY.length >= 12, String(X.SFX_LIBRARY.length));
  ok('every entry has a unique id', new Set(X.SFX_LIBRARY.map((s) => s.id)).size === X.SFX_LIBRARY.length);
  ok('every entry has a name and a hint', X.SFX_LIBRARY.every((s) => s.name && s.hint));
  ok('unknown ids resolve to undefined', X.sfxById('nope') === undefined);
  eq('an unknown id renders nothing', X.renderSfx('nope', 48000).length, 0);
  eq('an unknown id has zero duration', X.sfxDuration('nope'), 0);

  const rate = 48000;
  for (const def of X.SFX_LIBRARY) {
    const s = X.renderSfx(def.id, rate, 100);
    const want = Math.round(X.sfxDuration(def.id, 100) * rate);
    ok(`${def.id}: length matches its declared duration`, Math.abs(s.length - want) <= 1, `${s.length} vs ${want}`);
    let peak = 0, energy = 0, bad = 0;
    for (let i = 0; i < s.length; i++) {
      const v = s[i];
      if (!isFinite(v) || Math.abs(v) > 1) bad++;
      peak = Math.max(peak, Math.abs(v));
      energy += v * v;
    }
    ok(`${def.id}: no NaN or overs`, bad === 0, String(bad));
    ok(`${def.id}: is audible`, energy / Math.max(1, s.length) > 1e-5, `rms ${(energy / s.length).toExponential(2)}`);
    ok(`${def.id}: peaks below full scale`, peak <= 1 && peak > 0.2, String(peak.toFixed(3)));
  }

  // Determinism: the same sound must be byte-identical on every run.
  const a = X.renderSfx('whoosh', rate);
  const b = X.renderSfx('whoosh', rate);
  ok('generation is deterministic', a.length === b.length && a.every((v, i) => v === b[i]));

  // Tempo-locked loops must scale with BPM; one-shots must not.
  const slow = X.renderSfx('lofi', rate, 60);
  const fast = X.renderSfx('lofi', rate, 120);
  ok('a tempo-locked loop doubles in length at half the tempo', Math.abs(slow.length / fast.length - 2) < 0.01, `${slow.length} / ${fast.length}`);
  ok('a one-shot ignores tempo', X.renderSfx('whoosh', rate, 60).length === X.renderSfx('whoosh', rate, 180).length);
  ok('tempo is clamped to a sane range', X.sfxDuration('lofi', 1) === X.sfxDuration('lofi', 40));
  ok('tempo is clamped at the top too', X.sfxDuration('lofi', 9999) === X.sfxDuration('lofi', 220));

  // The lo-fi loop must actually contain beats at the requested tempo.
  const loop = X.renderSfx('house', rate, 120);
  const beats = B.detectBeats(loop, rate);
  ok('the house loop has a detectable beat', beats.beats.length >= 4, String(beats.beats.length));
  const nearOctave = (got, want) => [0.5, 1, 2].some((k) => Math.abs(got - want * k) < 4);
  ok('the house loop detects its generated tempo (or a musical octave)', nearOctave(beats.bpm, 120), String(beats.bpm));
  ok('the house loop reports usable confidence', beats.confidence > 0.5, String(beats.confidence));
  for (const bpm of [100, 120, 140]) {
    const r = B.detectBeats(X.renderSfx('house', rate, bpm), rate);
    ok(`a ${bpm} BPM house loop reads ${bpm}`, Math.abs(r.bpm - bpm) < 4, String(r.bpm));
  }
  const lo = B.detectBeats(X.renderSfx('lofi', rate, 120), rate);
  ok('the lo-fi loop reads its tempo too', nearOctave(lo.bpm, 120), String(lo.bpm));

  // WAV container.
  const samples = X.renderSfx('click', rate);
  const wav = X.encodeMonoWav(samples, rate);
  const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const tag = (o) => String.fromCharCode(wav[o], wav[o + 1], wav[o + 2], wav[o + 3]);
  eq('RIFF header', tag(0), 'RIFF');
  eq('WAVE form', tag(8), 'WAVE');
  eq('fmt chunk', tag(12), 'fmt ');
  eq('data chunk', tag(36), 'data');
  eq('PCM format', dv.getUint16(20, true), 1);
  eq('mono', dv.getUint16(22, true), 1);
  eq('sample rate', dv.getUint32(24, true), rate);
  eq('byte rate', dv.getUint32(28, true), rate * 2);
  eq('block align', dv.getUint16(32, true), 2);
  eq('bit depth', dv.getUint16(34, true), 16);
  eq('data size', dv.getUint32(40, true), samples.length * 2);
  eq('file size', wav.length, 44 + samples.length * 2);
  eq('RIFF size field', dv.getUint32(4, true), 36 + samples.length * 2);
  // Round-trip a known value through the 16-bit quantizer.
  const one = X.encodeMonoWav(new Float32Array([0, 1, -1, 0.5]), rate);
  const odv = new DataView(one.buffer, one.byteOffset, one.byteLength);
  eq('zero encodes to 0', odv.getInt16(44, true), 0);
  eq('full scale encodes to 32767', odv.getInt16(46, true), 32767);
  eq('negative full scale encodes to -32767', odv.getInt16(48, true), -32767);
  ok('half scale is about 16384', Math.abs(odv.getInt16(50, true) - 16384) <= 1);
  const over = X.encodeMonoWav(new Float32Array([5, -5]), rate);
  const odv2 = new DataView(over.buffer, over.byteOffset, over.byteLength);
  ok('out-of-range samples clamp instead of wrapping', odv2.getInt16(44, true) === 32767 && odv2.getInt16(46, true) === -32767);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
