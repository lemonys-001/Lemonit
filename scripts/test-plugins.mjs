/**
 * Node tests for the community plugin system (pure logic) and sample projects.
 * The browser loader + UI are exercised by tmp-test/plugin-ui.mjs.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.window = globalThis;

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: [
    { in: 'src/lib/plugins.ts', out: 'plugins' },
    { in: 'src/lib/samples.ts', out: 'samples' },
  ],
  bundle: true, splitting: true, format: 'esm', platform: 'node', outdir: 'tmp-test/plugins',
  outExtension: { '.js': '.mjs' }, logLevel: 'error',
});
const P = await import('../tmp-test/plugins/plugins.mjs');
const S = await import('../tmp-test/plugins/samples.mjs');

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.error(`  ✗ ${n} ${x}`); } };

const goodManifest = {
  id: 'com.example.test', name: 'Test', version: '1.0.0', description: 'A test plugin',
  author: 'Tester', license: 'MIT', permissions: ['commands', 'project:write', 'toast'],
  entry: 'https://example.com/test.js',
};

console.log('[plugins] manifest validation');
ok('a valid manifest passes', P.validateManifest(goodManifest).ok);
ok('bad id rejected', !P.validateManifest({ ...goodManifest, id: 'x' }).ok);
ok('bad version rejected', !P.validateManifest({ ...goodManifest, version: '1.0' }).ok);
ok('proprietary license rejected', !P.validateManifest({ ...goodManifest, license: 'Proprietary' }).ok);
ok('CC0 accepted', P.validateManifest({ ...goodManifest, license: 'CC0-1.0' }).ok);
ok('GPL-3.0-or-later accepted', P.validateManifest({ ...goodManifest, license: 'GPL-3.0-or-later' }).ok);
ok('unknown permission rejected', !P.validateManifest({ ...goodManifest, permissions: ['commands', 'root'] }).ok);
ok('http entry rejected', !P.validateManifest({ ...goodManifest, entry: 'http://example.com/x.js' }).ok);
ok('inline entry accepted', P.validateManifest({ ...goodManifest, entry: 'inline' }).ok);
ok('permissions deduped', P.validateManifest({ ...goodManifest, permissions: ['commands', 'commands'] }).manifest.permissions.length === 1);

console.log('[plugins] registry parsing');
const registry = { name: 'Test registry', plugins: [goodManifest, { ...goodManifest, id: 'com.example.two' }] };
ok('a valid registry parses', P.parseRegistry(registry).ok);
ok('registry keeps both plugins', P.parseRegistry(registry).registry.plugins.length === 2);
ok('invalid entry fails the registry', !P.parseRegistry({ name: 'x', plugins: [{ id: 'bad' }] }).ok);
ok('non-array plugins rejected', !P.parseRegistry({ name: 'x', plugins: {} }).ok);

console.log('[plugins] permission-gated API');
function makeDeps() {
  const registered = [];
  return {
    registered,
    deps: {
      registerCommand: (c) => { registered.push(c); return () => { const i = registered.indexOf(c); if (i >= 0) registered.splice(i, 1); }; },
      runCommand: async () => true,
      getProject: () => ({ id: 'p', tracks: [] }),
      editProject: (fn) => fn({ id: 'p', tracks: [] }),
      addTextClip: () => 'clip1',
      addClip: () => 'clip2',
      addTrack: () => 'trk1',
      toast: () => {},
      subscribe: () => () => {},
      fetch: async () => ({ ok: true }),
      appVersion: '1.3.0',
    },
  };
}
{
  const { deps } = makeDeps();
  const api = P.buildPluginApi(P.validateManifest(goodManifest).manifest, deps);
  ok('namespaces command ids', (api.registerCommand({ id: 'add', title: 'Add', category: 'X', run() {} }), true));
}
{
  const { deps, registered } = makeDeps();
  const api = P.buildPluginApi(P.validateManifest(goodManifest).manifest, deps);
  api.registerCommand({ id: 'add', title: 'Add', category: 'X', run() {} });
  ok('command id is namespaced', registered[0].id === 'plugin.com.example.test.add');
}
{
  const { deps } = makeDeps();
  const readOnly = P.buildPluginApi(P.validateManifest({ ...goodManifest, permissions: ['project:read'] }).manifest, deps);
  let threw = false;
  try { readOnly.editProject(() => {}); } catch (e) { threw = e.name === 'PermissionError'; }
  ok('project:write denied without permission', threw);
  ok('project:read allowed', readOnly.getProject().id === 'p');
}
{
  const { deps } = makeDeps();
  const noNet = P.buildPluginApi(P.validateManifest({ ...goodManifest, permissions: ['commands'] }).manifest, deps);
  let threw = false;
  try { noNet.fetch('https://example.com'); } catch (e) { threw = e.name === 'PermissionError'; }
  ok('network denied without permission', threw);
}
{
  const { deps } = makeDeps();
  const net = P.buildPluginApi(P.validateManifest({ ...goodManifest, permissions: ['network'] }).manifest, deps);
  let threw = false;
  try { await net.fetch('http://insecure.example.com'); } catch { threw = true; }
  ok('network fetch is https-only', threw);
}

console.log('[plugins] activation + cleanup');
{
  const { deps, registered } = makeDeps();
  const manifest = P.validateManifest(goodManifest).manifest;
  const ap = await P.activatePlugin(manifest, (api) => {
    api.registerCommand({ id: 'one', title: 'One', category: 'X', run() {} });
    api.registerCommand({ id: 'two', title: 'Two', category: 'X', run() {} });
  }, deps);
  ok('activation registers both commands', registered.length === 2);
  ok('active plugin tracks its commands', ap.commands.length === 2);
  ap.deactivate();
  ok('deactivate unregisters all commands', registered.length === 0);
}
{
  const { deps, registered } = makeDeps();
  const manifest = P.validateManifest(goodManifest).manifest;
  let cleaned = false;
  const ap = await P.activatePlugin(manifest, (api) => {
    api.registerCommand({ id: 'one', title: 'One', category: 'X', run() {} });
    return () => { cleaned = true; };
  }, deps);
  ap.deactivate();
  ok('plugin cleanup function runs on deactivate', cleaned);
}
{
  const { deps, registered } = makeDeps();
  const manifest = P.validateManifest(goodManifest).manifest;
  let threw = false;
  try {
    await P.activatePlugin(manifest, (api) => {
      api.registerCommand({ id: 'one', title: 'One', category: 'X', run() {} });
      throw new Error('boom');
    }, deps);
  } catch { threw = true; }
  ok('a failing activate rolls back its commands', threw && registered.length === 0);
}

console.log('[plugins] persistence');
{
  const manifest = P.validateManifest(goodManifest).manifest;
  P.upsertInstalled({ manifest, enabled: true, installedAt: Date.now(), source: 'https://example.com/test.js', code: 'function activate(){}' });
  ok('installed plugin persists', P.loadInstalled().length === 1);
  P.upsertInstalled({ manifest, enabled: false, installedAt: Date.now(), source: 'x', code: 'y' });
  ok('upsert replaces by id (no duplicate)', P.loadInstalled().length === 1);
  ok('setEnabled toggles', P.setEnabled(manifest.id, true)[0].enabled === true);
  P.removeInstalled(manifest.id);
  ok('removeInstalled deletes', P.loadInstalled().length === 0);
}

console.log('[samples] built-in projects');
ok('three samples advertised', S.SAMPLES.length === 3);
for (const meta of S.SAMPLES) {
  const built = S.buildSample(meta.id);
  ok(`${meta.id} builds`, !!built);
  ok(`${meta.id} has clips`, built.project.tracks.some((t) => t.clips.length > 0));
  ok(`${meta.id} needs no media assets`, built.assets.length === 0);
  const clips = built.project.tracks.flatMap((t) => t.clips);
  ok(`${meta.id} clips are fully formed`, clips.every((c) => c.id && c.trackId && typeof c.start === 'number' && c.text));
}
ok('social reel is vertical', S.buildSample('social-reel').project.settings.height === 1920);
ok('countdown has 5 numbers + title', S.buildSample('countdown').project.tracks.flatMap((t) => t.clips).length === 6);
ok('unknown sample returns null', S.buildSample('nope') === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
