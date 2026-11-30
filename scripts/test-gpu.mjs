/**
 * GPU portability tests.
 *
 * 1. Lints every GLSL ES 3.00 shader for constructs that strict mobile drivers
 *    reject (reserved words such as `half`, ESSL1-only builtins, unbalanced
 *    braces, missing #version/precision). This is the class of bug that makes
 *    an app work on desktop and report "WebGL unavailable" on a phone.
 * 2. Exercises the context-creation fallback ladder and the shader compat
 *    rewrite with a stubbed canvas.
 * 3. Lints the renderer's texture-unit wiring: every sampler uniform must be
 *    given its own unit, and 3D uploads must not inherit the 2D pixel-store
 *    flags. Both silently produce a black preview rather than an exception.
 *
 * Run: npm run test:gpu
 */
import { build } from 'esbuild';
import path from 'node:path';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (name, a, b) => ok(name, a === b, `(got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

// Reserved for future use in GLSL ES 3.00 (spec 3.6). Using one of these as an
// identifier is an error on conformant compilers, even where desktop drivers
// happen to accept it.
const RESERVED = new Set(`
common partition active asm class union enum typedef template this packed
goto inline noinline volatile public static extern external interface
long short double half fixed unsigned superp input output
hvec2 hvec3 hvec4 fvec2 fvec3 fvec4 dvec2 dvec3 dvec4
sampler2DRect sampler3DRect sampler2DRectShadow sizeof cast namespace using
row_major filter resource patch sample subroutine
`.trim().split(/\s+/));

const ESSL1_ONLY = ['texture2D', 'textureCube', 'gl_FragColor', 'gl_FragData', 'varying', 'attribute'];

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');

/** Returns a list of portability problems in a GLSL ES 3.00 shader. */
export function lintShader(src, label = 'shader') {
  const problems = [];
  if (!/^#version 300 es\s*\n/.test(src)) problems.push(`${label}: must start with "#version 300 es"`);
  const body = stripComments(src);
  const seen = new Set();
  for (const m of body.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
    const id = m[0];
    if (RESERVED.has(id) && !seen.has(id)) { seen.add(id); problems.push(`${label}: "${id}" is a reserved GLSL ES word`); }
  }
  for (const bad of ESSL1_ONLY) {
    if (new RegExp(`\\b${bad}\\b`).test(body)) problems.push(`${label}: uses ESSL1-only "${bad}"`);
  }
  for (const [open, close] of [['{', '}'], ['(', ')'], ['[', ']']]) {
    const a = (body.match(new RegExp(`\\${open}`, 'g')) || []).length;
    const b = (body.match(new RegExp(`\\${close}`, 'g')) || []).length;
    if (a !== b) problems.push(`${label}: unbalanced ${open}${close} (${a}/${b})`);
  }
  if (/void\s+main\s*\(/.test(body) && !/precision\s+(lowp|mediump|highp)\s+float\s*;/.test(body)) {
    problems.push(`${label}: missing a float precision qualifier`);
  }
  return problems;
}

/**
 * Lints sampler wiring in the renderer against the samplers a shader declares.
 *
 * A sampler uniform left at its default unit 0 shares that unit with uTex; if
 * the two have different texture types (sampler2D vs sampler3D) every draw call
 * fails with GL_INVALID_OPERATION and the canvas shows only the clear colour.
 * Nothing throws, so only a static check catches it.
 */
export function lintSamplers(shaderSrc, rendererSrc, label = 'shader') {
  const problems = [];
  const body = stripComments(shaderSrc);
  const declared = [...body.matchAll(/uniform\s+(sampler[23]D)\s+(\w+)\s*;/g)]
    .map((m) => ({ type: m[1], name: m[2] }));
  const units = new Map();
  for (const { name, type } of declared) {
    // Matches gl.uniform1i(U('uLut'), 3) and gl.uniform1i(this.u(prog, 'uLut'), 3).
    const re = new RegExp(`uniform1i\\(\\s*(?:this\\.)?[uU]\\([^)]*['\"]${name}['\"]\\s*\\)\\s*,\\s*(\\d+)`);
    const m = rendererSrc.match(re);
    if (!m) { problems.push(`${label}: sampler "${name}" (${type}) is never assigned a texture unit`); continue; }
    const unit = Number(m[1]);
    if (units.has(unit)) problems.push(`${label}: "${name}" and "${units.get(unit)}" share texture unit ${unit}`);
    else units.set(unit, name);
  }
  return problems;
}

/** texImage3D rejects UNPACK_FLIP_Y_WEBGL / UNPACK_PREMULTIPLY_ALPHA_WEBGL. */
export function lint3DUploads(rendererSrc) {
  const problems = [];
  const src = stripComments(rendererSrc);
  const sets2DFlags = /pixelStorei\(\s*gl\.UNPACK_FLIP_Y_WEBGL\s*,\s*true\s*\)/.test(src);
  for (const m of src.matchAll(/texImage3D\(/g)) {
    // Look back for the nearest enclosing helper call on the same statement.
    const lineStart = src.lastIndexOf('\n', m.index) + 1;
    const stmt = src.slice(lineStart, m.index);
    if (sets2DFlags && !/upload3D\(/.test(stmt)) {
      problems.push('texImage3D is called while UNPACK_FLIP_Y_WEBGL is enabled; wrap it in upload3D()');
    }
  }
  return problems;
}

const dir = await mkdtemp(path.join(tmpdir(), 'lemonit-gpu-'));
const bundle = async (entry, name) => {
  const out = path.join(dir, name);
  await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
  return import(`file://${out}`);
};

console.log('\n— the linter has teeth —');
ok('flags the real mobile bug (vec2 half)', lintShader('#version 300 es\nprecision highp float;\nvoid main(){ vec2 half = vec2(0.5); gl_Position = vec4(half,0,1); }').some((p) => p.includes('"half"')));
ok('flags ESSL1 texture2D', lintShader('#version 300 es\nprecision highp float;\nvoid main(){ texture2D(t, uv); }').some((p) => p.includes('texture2D')));
ok('flags a missing #version', lintShader('precision highp float;\nvoid main(){}').some((p) => p.includes('#version')));
ok('flags unbalanced braces', lintShader('#version 300 es\nprecision highp float;\nvoid main(){').some((p) => p.includes('unbalanced')));
ok('flags a missing precision', lintShader('#version 300 es\nvoid main(){}').some((p) => p.includes('precision')));
eq('clean shader passes', lintShader('#version 300 es\nprecision highp float;\nvoid main(){ vec2 halfSize = vec2(0.5); gl_Position = vec4(halfSize,0,1); }').length, 0);
ok('ignores reserved words inside comments', lintShader('#version 300 es\nprecision highp float;\n// half is reserved\nvoid main(){}').length === 0);

console.log('\n— the app shaders —');
const shaders = await bundle('src/engine/shaders.ts', 'shaders.mjs');
const names = Object.keys(shaders).filter((k) => typeof shaders[k] === 'string');
ok('found the shader set', names.length >= 4, names.join(','));
for (const name of names) {
  const problems = lintShader(shaders[name], name);
  ok(`${name} is portable GLSL ES 3.00`, problems.length === 0, problems.join('; '));
}

console.log('\n— context fallback ladder —');
const gpu = await bundle('src/engine/gpu.ts', 'gpu.mjs');
globalThis.WebGL2RenderingContext = function () {};
const makeCanvas = (behaviour) => {
  const tried = [];
  return {
    tried,
    getContext(type, attrs) {
      if (type !== 'webgl2') return null;
      tried.push(attrs);
      return behaviour(attrs, tried.length);
    },
  };
};
const liveGL = { isContextLost: () => false, getParameter: () => 'stub', getExtension: () => null };

let canvas = makeCanvas(() => liveGL);
eq('first choice succeeds', gpu.createGL(canvas), liveGL);
eq('only one attempt needed', canvas.tried.length, 1);
eq('asks for high-performance first', canvas.tried[0].powerPreference, 'high-performance');

canvas = makeCanvas((attrs) => (attrs.powerPreference ? null : liveGL));
eq('falls back when the power hint is refused', gpu.createGL(canvas), liveGL);
eq('retried without the power hint', canvas.tried.length, 2);
ok('second attempt drops powerPreference', !('powerPreference' in canvas.tried[1]));

canvas = makeCanvas((attrs) => (attrs.preserveDrawingBuffer ? null : liveGL));
eq('falls back when preserveDrawingBuffer is refused', gpu.createGL(canvas), liveGL);
ok('third attempt drops preserveDrawingBuffer', canvas.tried[2].preserveDrawingBuffer === undefined);

canvas = makeCanvas((attrs) => (Object.keys(attrs).length > 1 ? null : liveGL));
eq('falls back to bare attributes', gpu.createGL(canvas), liveGL);

canvas = makeCanvas(() => null);
let thrown = null;
try { gpu.createGL(canvas); } catch (e) { thrown = e; }
ok('throws GPUError when every attempt fails', thrown instanceof gpu.GPUError);
ok('tried the whole ladder', canvas.tried.length === 5, String(canvas.tried.length));
ok('explains what to do', /hardware acceleration|chrome:\/\/gpu/i.test(thrown?.detail ?? ''), thrown?.detail);

canvas = makeCanvas(() => ({ isContextLost: () => true }));
thrown = null;
try { gpu.createGL(canvas); } catch (e) { thrown = e; }
ok('a lost context is not treated as usable', thrown instanceof gpu.GPUError);
ok('reports the loss', /lost/i.test(thrown?.message ?? ''));

canvas = makeCanvas(() => { throw new Error('boom'); });
thrown = null;
try { gpu.createGL(canvas); } catch (e) { thrown = e; }
ok('a throwing getContext is survivable', thrown instanceof gpu.GPUError);

console.log('\n— shader compat rewrite —');
const src = '#version 300 es\nprecision highp float;\nprecision highp sampler3D;\nvoid main(){}';
const alt = gpu.compatShader(src);
ok('downgrades sampler3D precision', alt.includes('precision mediump sampler3D;'));
ok('keeps float precision untouched', alt.includes('precision highp float;'));
eq('rewrite is idempotent', gpu.compatShader(alt), alt);
eq('no-op on shaders without highp samplers', gpu.compatShader('precision highp float;'), 'precision highp float;');
ok('rewritten shader still lints clean', lintShader(alt).length === 0);
ok('every app shader survives the rewrite', names.every((n) => lintShader(gpu.compatShader(shaders[n]), n).length === 0));

console.log('\n— sampler / texture-unit wiring —');
const rendererSrc = await readFile('src/engine/renderer.ts', 'utf8');
for (const name of names) {
  const problems = lintSamplers(shaders[name], rendererSrc, name);
  ok(`${name}: every sampler has its own unit`, problems.length === 0, problems.join('; '));
}
{
  const shader = '#version 300 es\nprecision highp float;\nuniform sampler2D uTex;\nuniform sampler3D uLut;\nvoid main(){}';
  ok('flags an unassigned sampler3D (the black-preview bug)',
    lintSamplers(shader, "gl.uniform1i(U('uTex'), 0);").some((p) => p.includes('uLut')));
  ok('flags two samplers on one unit',
    lintSamplers(shader, "gl.uniform1i(U('uTex'), 0); gl.uniform1i(U('uLut'), 0);").some((p) => p.includes('share texture unit 0')));
  eq('accepts distinct units',
    lintSamplers(shader, "gl.uniform1i(U('uTex'), 0); gl.uniform1i(U('uLut'), 3);").length, 0);
}
{
  const problems = lint3DUploads(rendererSrc);
  ok('every texImage3D is wrapped against the 2D pixel-store flags', problems.length === 0, problems.join('; '));
  ok('flags a bare texImage3D while FLIP_Y is on',
    lint3DUploads("gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);\ngl.texImage3D(gl.TEXTURE_3D, 0);").length === 1);
  eq('accepts a wrapped upload',
    lint3DUploads("gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);\nthis.upload3D(() => gl.texImage3D(gl.TEXTURE_3D, 0));").length, 0);
}

await rm(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
