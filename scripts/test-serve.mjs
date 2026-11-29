/**
 * Unit tests for the desktop custom-protocol static handler (electron/serve.cjs).
 * Run: node scripts/test-serve.mjs
 */
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createProtocolHandler } = require('../electron/serve.cjs');

const PARENT = await mkdtemp(path.join(tmpdir(), 'lemonit-parent-'));
const DIST = path.join(PARENT, 'dist');
await mkdir(path.join(DIST, 'assets'), { recursive: true });
await writeFile(path.join(DIST, 'index.html'), '<!doctype html><title>Lemonit</title>');
await writeFile(path.join(DIST, 'assets', 'app.js'), 'console.log(1)');
await writeFile(path.join(DIST, 'assets', 'core.wasm'), Buffer.from([0, 97, 115, 109]));
// A sensitive file OUTSIDE dist that must never be readable via traversal.
await writeFile(path.join(PARENT, 'outside.txt'), 'TOP-SECRET-OUTSIDE-DIST');

const serve = createProtocolHandler(DIST);
const req = (p) => serve({ url: 'lemonit://app' + p });

let pass = 0, fail = 0;
async function check(name, cond) {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name); }
}

// root -> index.html
let r = req('/');
await check('root serves index.html 200', r.status === 200);
await check('root content-type html', (r.headers.get('content-type') || '').includes('text/html'));
await check('root body', (await r.text()).includes('<title>Lemonit</title>'));

// js asset
r = req('/assets/app.js');
await check('js 200', r.status === 200);
await check('js mime', (r.headers.get('content-type') || '').includes('text/javascript'));
await r.text();

// wasm mime (critical for streaming compilation)
r = req('/assets/core.wasm');
await check('wasm 200', r.status === 200);
await check('wasm mime application/wasm', r.headers.get('content-type') === 'application/wasm');
const wb = new Uint8Array(await r.arrayBuffer());
await check('wasm bytes intact', wb[0] === 0 && wb[1] === 97 && wb[2] === 115 && wb[3] === 109);

// SPA fallback for extension-less route
r = req('/some/route');
await check('SPA fallback 200', r.status === 200);
await check('SPA fallback is html', (await r.text()).includes('<title>'));

// missing asset with extension -> 404
r = req('/assets/nope.js');
await check('missing asset 404', r.status === 404);
await r.text();

// Encoded-slash traversal survives URL parsing and must be blocked (403),
// never leaking the outside file's contents.
for (const vec of ['/..%2foutside.txt', '/%2e%2e%2foutside.txt', '/..%2f..%2f..%2fetc%2fpasswd']) {
  r = req(vec);
  const body = await r.text();
  await check(`escape blocked ${vec}`, r.status === 403 && !body.includes('TOP-SECRET'));
}

// Plain '..' is collapsed by the URL parser to an in-dist path; it must never
// return the outside file (either the SPA shell or a 404 is acceptable).
r = req('/../../outside.txt');
const normBody = await r.text();
await check('normalized .. cannot leak outside file', !normBody.includes('TOP-SECRET'));

// content-length present
r = req('/assets/app.js');
await check('content-length set', r.headers.get('content-length') !== null);
await r.text();

await rm(PARENT, { recursive: true, force: true });
console.log(`[serve] ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
