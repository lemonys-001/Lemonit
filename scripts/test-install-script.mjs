/**
 * End-to-end test of install.sh against a local fixture "release" server, so the
 * real download → verify → extract → launcher → desktop-entry → uninstall path
 * is exercised without touching GitHub.
 * Run: npm run test:installsh
 */
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

const REPO = path.resolve('.');
const VERSION = JSON.parse(await readFile(path.join(REPO, 'package.json'), 'utf8')).version;
const TAG = `v${VERSION}`;
const ARCH = { x86_64: 'x64', aarch64: 'arm64', armv7l: 'arm32' }[process.arch === 'arm64' ? 'aarch64' : 'x86_64'] || 'x64';

const work = await mkdtemp(path.join(tmpdir(), 'lemonit-installsh-'));
const home = path.join(work, 'home');
const prefix = path.join(home, '.local');
await mkdir(home, { recursive: true });

// ---- fixture release ----------------------------------------------------
const files = new Map();
const appDir = path.join(work, `Lemonit-linux-${ARCH}`);
await mkdir(path.join(appDir, 'resources', 'app', 'dist', 'icons'), { recursive: true });
await writeFile(path.join(appDir, 'Lemonit'), '#!/bin/sh\necho "lemonit $@"\n');
await chmod(path.join(appDir, 'Lemonit'), 0o755);
await writeFile(path.join(appDir, 'chrome-sandbox'), 'sandbox');
await writeFile(path.join(appDir, 'resources', 'app', 'dist', 'index.html'), '<html></html>');
await copyFile(path.join(REPO, 'public', 'icons', 'icon-512.png'), path.join(appDir, 'resources', 'app', 'dist', 'icons', 'icon-512.png'));
execFileSync('tar', ['-czf', path.join(work, `Lemonit-${VERSION}-linux-${ARCH}.tar.gz`), '-C', work, `Lemonit-linux-${ARCH}`]);

const tarName = `Lemonit-${VERSION}-linux-${ARCH}.tar.gz`;
const tarBuf = await readFile(path.join(work, tarName));
files.set(tarName, tarBuf);
files.set('SHA256SUMS.txt', Buffer.from(`${createHash('sha256').update(tarBuf).digest('hex')}  ${tarName}\n`));

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.endsWith('/releases/latest')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ tag_name: TAG }));
    return;
  }
  const name = decodeURIComponent(url.pathname.split('/').pop());
  if (files.has(name)) {
    const buf = files.get(name);
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(buf.length) });
    res.end(req.method === 'HEAD' ? undefined : buf);
    return;
  }
  res.writeHead(404); res.end('nope');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const env = {
  ...process.env,
  HOME: home,
  LEMONIT_API_BASE: `${base}/repos/lemonys-001/Lemonit`,
  LEMONIT_DL_BASE: `${base}/download`,
};
// Must be async: the fixture HTTP server runs on this same event loop, so a
// synchronous child would deadlock waiting for a response we cannot serve.
const run = (args) => new Promise((resolve, reject) => {
  const child = spawn('bash', [path.join(REPO, 'install.sh'), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`install.sh timed out\n${stdout}\n${stderr}`)); }, 60000);
  child.on('error', (e) => { clearTimeout(timer); reject(e); });
  child.on('close', (code) => {
    clearTimeout(timer);
    if (code === 0) resolve(stdout);
    else reject(Object.assign(new Error(`exit ${code}`), { stdout, stderr, code }));
  });
});

console.log('\n— help & validation —');
const help = await run(['--help']);
ok('help describes the formats', /appimage/.test(help) && /--uninstall/.test(help));
ok('help does not leak shell code', !/set -euo pipefail/.test(help));
let bad = '';
try { await run(['--bogus']); } catch (e) { bad = String(e.stderr || e.stdout || ''); }
ok('rejects unknown options', /Unknown option/.test(bad), bad);

console.log('\n— tar install (user-local, no root) —');
const out = await run(['--format', 'tar', '--prefix', prefix, '--yes']);
ok('resolves the latest version', out.includes(TAG), out.slice(0, 300));
ok('verifies the checksum', /SHA-256 verified/.test(out), out);
const app = path.join(prefix, 'share', 'Lemonit');
ok('extracted the app', existsSync(path.join(app, 'resources', 'app', 'dist', 'index.html')));
ok('no nested wrapper directory', !existsSync(path.join(app, `Lemonit-linux-${ARCH}`)));
const launcher = path.join(prefix, 'bin', 'lemonit');
ok('created a launcher', existsSync(launcher));
const launcherSrc = await readFile(launcher, 'utf8');
ok('launcher points at the app', launcherSrc.includes(path.join(app, 'Lemonit')));
ok('launcher handles the unprivileged sandbox', /--no-sandbox/.test(launcherSrc) && /\[ -u /.test(launcherSrc));
const desktopFile = path.join(prefix, 'share', 'applications', 'lemonit.desktop');
ok('created a desktop entry', existsSync(desktopFile));
const desktop = await readFile(desktopFile, 'utf8');
ok('desktop entry has a name', /^Name=Lemonit$/m.test(desktop));
ok('desktop entry is categorised as a video editor', /Categories=.*Video/.test(desktop));
ok('desktop entry exec is quoted', /^Exec=".*Lemonit" %U$/m.test(desktop), desktop);
ok('installed the icon', existsSync(path.join(prefix, 'share', 'icons', 'hicolor', '512x512', 'apps', 'lemonit.png')));
const ran = execFileSync(launcher, ['--hello'], { encoding: 'utf8' });
ok('launcher actually runs the app', ran.includes('lemonit'), ran);
ok('passes arguments through', ran.includes('--hello'), ran);

console.log('\n— checksum enforcement —');
const goodSum = files.get('SHA256SUMS.txt');
files.set('SHA256SUMS.txt', Buffer.from(`${'0'.repeat(64)}  ${tarName}\n`));
let mismatch = '';
try { await run(['--format', 'tar', '--prefix', path.join(work, 'bad'), '--yes']); }
catch (e) { mismatch = String(e.stderr || '') + String(e.stdout || ''); }
ok('refuses a corrupted download', /Checksum mismatch/.test(mismatch), mismatch.slice(-300));
ok('did not install the bad copy', !existsSync(path.join(work, 'bad', 'share', 'Lemonit', 'Lemonit')));
files.set('SHA256SUMS.txt', goodSum);
const noVerify = await run(['--format', 'tar', '--prefix', path.join(work, 'noverify'), '--yes', '--no-verify']);
ok('--no-verify skips verification', !/SHA-256 verified/.test(noVerify));

console.log('\n— pinned version —');
const pinned = await run(['--format', 'tar', '--prefix', path.join(work, 'pinned'), '--version', TAG, '--yes']);
ok('accepts an explicit version', pinned.includes(TAG));

console.log('\n— uninstall —');
const un = await run(['--uninstall', '--prefix', prefix, '--yes']);
ok('uninstall reports completion', /Done\./.test(un), un);
ok('removed the app', !existsSync(app));
ok('removed the launcher', !existsSync(launcher));
ok('removed the desktop entry', !existsSync(desktopFile));
ok('removed the icon', !existsSync(path.join(prefix, 'share', 'icons', 'hicolor', '512x512', 'apps', 'lemonit.png')));

server.close();
await rm(work, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
