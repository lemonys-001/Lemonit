/**
 * Runs the real @ffmpeg/core (single-thread wasm) inside Node to validate
 * the export pipeline without a browser. Usage:
 *   node scripts/test-wasm.mjs            # smoke test
 *   node scripts/test-wasm.mjs --graphs   # also run export-graph tests
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const corePath = join(process.cwd(), 'node_modules/@ffmpeg/core/dist/umd/ffmpeg-core.js');
const wasmPath = join(process.cwd(), 'node_modules/@ffmpeg/core/dist/umd/ffmpeg-core.wasm');

// The core is compiled for a Web-Worker environment; shim the globals it
// expects so it also runs under Node (used only for CI-style validation).
globalThis.self = globalThis;
globalThis.location = { href: 'file://' + corePath };

const createFFmpegCore = require(corePath);
const logs = [];
const core = await createFFmpegCore({
  wasmBinary: readFileSync(wasmPath),
  print: (s) => logs.push(s),
  printErr: (s) => logs.push(s),
});
console.log('[wasm] core loaded');

core.setLogger((d) => logs.push(d.message));
function run(args) {
  logs.length = 0;
  core.setTimeout(-1);
  core.exec(...args);
  const ret = core.ret;
  core.reset();
  return { ret, logs: logs.slice() };
}

// ---- smoke test: lavfi sources -> x264 + aac -------------------------------
let r = run([
  '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=15',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-shortest', 'smoke.mp4',
]);
console.log('[smoke] ret =', r.ret, '| last log:', r.logs[r.logs.length-1]);
if (r.ret !== 0) {
  console.log(r.logs.slice(-30).join('\n'));
  process.exit(1);
}
const out = core.FS.readFile('smoke.mp4');
console.log('[smoke] smoke.mp4 bytes =', out.length);
mkdirSync('tmp-test', { recursive: true });
writeFileSync('tmp-test/smoke.mp4', out);
core.FS.unlink('smoke.mp4');

// ---- probe available filters ----------------------------------------------
const wanted = [
  'eq', 'curves', 'colorbalance', 'colortemperature', 'colorchannelmixer',
  'chromakey', 'colorkey', 'xfade', 'overlay', 'scale', 'crop', 'pad',
  'transpose', 'hflip', 'vflip', 'setpts', 'fps', 'format', 'concat',
  'tpad', 'loop', 'reverse', 'trim', 'settb', 'vignette', 'boxblur', 'gblur',
  'unsharp', 'lut3d', 'lutrgb', 'alphamerge', 'geq', 'drawtext', 'palettegen',
  'paletteuse', 'deshake', 'blend', 'amix', 'volume', 'afade', 'atempo',
  'areverse', 'highpass', 'lowpass', 'equalizer', 'acompressor', 'afftdn',
  'loudnorm', 'aformat', 'aresample', 'atrim', 'asetpts', 'anull', 'null',
  'fade', 'rotate', 'scale2ref', 'setsar', 'fieldorder', 'yadif', 'hqdn3d',
];
r = run(['-filters']);
const filterList = r.logs.join('\n');
const missing = wanted.filter((f) => !new RegExp(`\\s${f}\\s`).test(filterList));
console.log('[filters] missing from core:', missing.length ? missing.join(', ') : '(none)');

// ---- encoders ---------------------------------------------------------------
r = run(['-encoders']);
const encList = r.logs.join('\n');
for (const e of ['libx264', 'libvpx', 'libvpx-vp9', 'aac', 'libmp3lame', 'libopus', 'gif', 'libvorbis', 'png', 'mjpeg']) {
  console.log(`[encoder] ${e}: ${new RegExp(`\\s${e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s`).test(encList) ? 'yes' : 'NO'}`);
}

if (process.argv.includes('--graphs')) {
  const { runGraphTests } = await import('./test-graphs.mjs');
  await runGraphTests({ core, run });
}
console.log('[wasm] done');
process.exit(0);
