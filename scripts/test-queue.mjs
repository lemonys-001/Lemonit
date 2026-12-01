/**
 * Phase 6 tests: the render queue, the command registry, and the recipe-based
 * scripting API. The queue is driven with a stub exporter so ordering, cancel
 * and retry semantics are checked without running FFmpeg.
 */
import { build } from 'esbuild';
import { mkdirSync, readFileSync } from 'node:fs';

// Browser shims: the store reads localStorage at module load.
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => ls.get(k) ?? null,
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.window = { innerWidth: 1400, addEventListener() {}, removeEventListener() {} };
globalThis.document = { documentElement: { dataset: {} }, createElement: () => ({ getContext: () => null, style: {} }) };

mkdirSync('tmp-test', { recursive: true });
await build({
  entryPoints: [
    { in: 'src/lib/commands.ts', out: 'commands' },
    { in: 'src/lib/renderQueue.ts', out: 'renderQueue' },
    { in: 'src/lib/scripting.ts', out: 'scripting' },
  ],
  // splitting keeps ONE copy of the command registry across the three entry
  // points; without it each bundle would get its own private registry.
  bundle: true, splitting: true, format: 'esm', platform: 'node', outdir: 'tmp-test/queue',
  outExtension: { '.js': '.mjs' }, logLevel: 'error',
});
const C = await import('../tmp-test/queue/commands.mjs');
const Q = await import('../tmp-test/queue/renderQueue.mjs');
const S = await import('../tmp-test/queue/scripting.mjs');

let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { console.log(`  \u2713 ${n}`); pass++; } else { console.log(`  \u2717 ${n} ${x}`); fail++; } };
const eq = (n, a, b) => ok(n, a === b, `got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('\n[commands] registry');
{
  C.resetCommands();
  eq('a fresh registry is empty', C.allCommands().length, 0);
  const off = C.registerCommand({ id: 'a.one', title: 'Alpha one', category: 'Test', run: () => {} });
  eq('a command registers', C.allCommands().length, 1);
  ok('it can be fetched by id', C.getCommand('a.one')?.title === 'Alpha one');
  eq('an unknown id is undefined', C.getCommand('nope'), undefined);
  off();
  eq('unregister removes it', C.allCommands().length, 0);

  let changes = 0;
  const offL = C.onCommandsChanged(() => changes++);
  C.registerCommand({ id: 'b.two', title: 'Beta two', category: 'Test', run: () => {} });
  ok('listeners are notified on register', changes === 1, String(changes));
  offL();
  C.registerCommand({ id: 'c.three', title: 'Gamma three', category: 'Test', run: () => {} });
  ok('a removed listener is not notified', changes === 1, String(changes));

  // Re-registering replaces rather than duplicating (HMR / plugins).
  C.registerCommand({ id: 'b.two', title: 'Beta replaced', category: 'Test', run: () => {} });
  eq('re-registering does not duplicate', C.allCommands().filter((c) => c.id === 'b.two').length, 1);
  eq('the newest definition wins', C.getCommand('b.two').title, 'Beta replaced');
}

console.log('\n[commands] availability and running');
{
  C.resetCommands();
  let ran = 0, gotArgs = null;
  C.registerCommand({ id: 'always', title: 'Always', category: 'T', run: (a) => { ran++; gotArgs = a; } });
  C.registerCommand({ id: 'never', title: 'Never', category: 'T', available: () => false, run: () => { ran += 100; } });
  eq('an unavailable command is hidden', C.availableCommands().length, 1);
  eq('but still listed for documentation', C.allCommands().length, 2);
  ok('running an available command works', await C.runCommand('always', { x: 1 }));
  eq('it ran once', ran, 1);
  eq('arguments are passed through', gotArgs?.x, 1);
  ok('running an unavailable command reports false', !(await C.runCommand('never')));
  ok('running an unknown command reports false', !(await C.runCommand('missing')));
  eq('neither ran', ran, 1);

  let asyncDone = false;
  C.registerCommand({ id: 'slow', title: 'Slow', category: 'T', run: async () => { await wait(10); asyncDone = true; } });
  await C.runCommand('slow');
  ok('async commands are awaited', asyncDone);
}

console.log('\n[commands] fuzzy search');
{
  C.resetCommands();
  const add = (id, title, category, keywords) => C.registerCommand({ id, title, category, keywords, run: () => {} });
  add('edit.split', 'Split at playhead', 'Edit', ['cut', 'razor']);
  add('edit.speed', 'Set speed to 2x', 'Edit', ['fast']);
  add('export.mp4', 'Export MP4', 'Project', ['render', 'movie']);
  add('view.theme', 'Toggle light / dark theme', 'View', ['appearance']);

  ok('an exact title matches', C.scoreMatch('Split at playhead', 'Split at playhead') > 0);
  ok('a prefix scores higher than a mid-word hit', C.scoreMatch('split', 'Split at playhead') > C.scoreMatch('lit', 'Split at playhead'));
  ok('a subsequence matches', C.scoreMatch('spl', 'Split at playhead') > 0);
  ok('a non-subsequence does not match', C.scoreMatch('xyz', 'Split at playhead') === 0);
  ok('out-of-order characters do not match', C.scoreMatch('tilps', 'Split at playhead') === 0);
  ok('an empty query matches everything', C.scoreMatch('', 'anything') > 0);
  ok('search is case-insensitive', C.scoreMatch('SPLIT', 'Split at playhead') > 0);
  ok('multiple tokens all have to match', C.scoreMatch('exp mp4', 'Export MP4 Project render movie') > 0);
  ok('one missing token kills the match', C.scoreMatch('exp avi', 'Export MP4 Project render movie') === 0);

  const hits = C.searchCommands('split');
  ok('the palette finds split first', hits[0]?.command.id === 'edit.split', hits.map((h) => h.command.id).join(','));
  const kw = C.searchCommands('razor');
  ok('keywords are searchable', kw.some((h) => h.command.id === 'edit.split'));
  const cat = C.searchCommands('project');
  ok('the category is searchable', cat.some((h) => h.command.id === 'export.mp4'));
  eq('an unmatched query returns nothing', C.searchCommands('zzzzz').length, 0);
  eq('an empty query returns all commands', C.searchCommands('').length, 4);
  ok('the empty query is grouped by category', C.searchCommands('')[0].command.category === 'Edit');
  eq('the limit is respected', C.searchCommands('', 2).length, 2);

  C.registerCommand({ id: 'hidden', title: 'Hidden thing', category: 'Edit', available: () => false, run: () => {} });
  ok('unavailable commands do not appear in the palette', !C.searchCommands('hidden').some((h) => h.command.id === 'hidden'));
}

console.log('\n[queue] ordering and snapshots');
{
  const q = Q.renderQueue;
  const order = [];
  let release = null;
  q.setRunner(async (job, onProgress) => {
    order.push(job.name);
    onProgress('Rendering', 0.5);
    if (job.name === 'first') await new Promise((r) => { release = r; });
    return { blob: { size: 123 }, filename: `${job.name}.mp4`, engine: 'stub' };
  });

  const settings = { format: 'mp4', fps: 30, bitrateMbps: 8, preset: 'source', resolution: 'source', range: 'all', engine: 'auto', quality: 0.9 };
  const project = { name: 'P', tracks: [], settings: { width: 1920, height: 1080 }, markers: [] };
  const id1 = q.enqueue({ name: 'first', project, assets: {}, settings, rangeStart: 0, duration: 4 });
  const id2 = q.enqueue({ name: 'second', project, assets: {}, settings, rangeStart: 0, duration: 2 });
  await wait(30);
  const snap = q.snapshot();
  eq('both jobs are queued', snap.jobs.length, 2);
  eq('the first is running', snap.jobs[0].status, 'running');
  eq('the second waits', snap.jobs[1].status, 'queued');
  eq('only one runs at a time', order.length, 1);
  ok('progress is reported', snap.jobs[0].progress === 0.5, String(snap.jobs[0].progress));
  ok('the phase is reported', snap.jobs[0].phase === 'Rendering');
  ok('counts reflect the state', q.counts().running === 1 && q.counts().queued === 1, JSON.stringify(q.counts()));

  // The snapshot must not change when the caller mutates their settings object.
  settings.fps = 60;
  eq('a queued job keeps the settings it was given', q.snapshot().jobs[1].settings.fps, 30);

  release();
  await wait(60);
  const after = q.snapshot();
  eq('both finished', after.jobs.filter((j) => j.status === 'done').length, 2);
  eq('they ran in order', order.join(','), 'first,second');
  ok('the result is stored', after.jobs[0].result?.filename === 'first.mp4');
  ok('progress completes', after.jobs[0].progress === 1);
  ok('timestamps are recorded', after.jobs[0].startedAt > 0 && after.jobs[0].finishedAt >= after.jobs[0].startedAt);
  ok('the label describes the job', /MP4/.test(Q.jobLabel(after.jobs[0])) && /4\.0s/.test(Q.jobLabel(after.jobs[0])), Q.jobLabel(after.jobs[0]));

  q.clearFinished();
  eq('clearing finished empties the queue', q.snapshot().jobs.length, 0);
  ok('the ids were unique', id1 !== id2);
}

console.log('\n[queue] failure, cancel and retry');
{
  const q = Q.renderQueue;
  let attempts = 0;
  q.setRunner(async (job) => {
    attempts++;
    if (job.name === 'bad' && attempts === 1) throw new Error('encoder exploded');
    if (job.name === 'slow') { await wait(200); return { blob: { size: 1 }, filename: 'slow.mp4', engine: 'stub' }; }
    return { blob: { size: 1 }, filename: `${job.name}.mp4`, engine: 'stub' };
  });
  const settings = { format: 'mp4', fps: 30, bitrateMbps: 8 };
  const project = { name: 'P', tracks: [], settings: {}, markers: [] };
  const badId = q.enqueue({ name: 'bad', project, assets: {}, settings, rangeStart: 0, duration: 1 });
  const goodId = q.enqueue({ name: 'good', project, assets: {}, settings, rangeStart: 0, duration: 1 });
  await wait(80);
  let jobs = q.snapshot().jobs;
  eq('the failed job is marked failed', jobs.find((j) => j.id === badId).status, 'failed');
  ok('the failure carries a real message', /encoder exploded/.test(jobs.find((j) => j.id === badId).error || ''), jobs.find((j) => j.id === badId).error);
  eq('a failure does not stop the queue', jobs.find((j) => j.id === goodId).status, 'done');

  q.retry(badId);
  await wait(60);
  jobs = q.snapshot().jobs;
  eq('retry re-runs the job', jobs.find((j) => j.id === badId).status, 'done');
  eq('the error is cleared on retry', jobs.find((j) => j.id === badId).error, null);
  q.clearFinished();

  // Cancel a queued job: it must never run.
  let ranSlow = false;
  q.setRunner(async (job) => {
    if (job.name === 'blocker') { await wait(120); return { blob: { size: 1 }, filename: 'b.mp4', engine: 'stub' }; }
    ranSlow = true;
    return { blob: { size: 1 }, filename: 'x.mp4', engine: 'stub' };
  });
  q.enqueue({ name: 'blocker', project, assets: {}, settings, rangeStart: 0, duration: 1 });
  const cancelId = q.enqueue({ name: 'cancelled', project, assets: {}, settings, rangeStart: 0, duration: 1 });
  q.cancel(cancelId);
  eq('a queued job cancels immediately', q.snapshot().jobs.find((j) => j.id === cancelId).status, 'cancelled');
  await wait(200);
  ok('a cancelled job never runs', !ranSlow);

  // Cancel a running job.
  q.clearFinished();
  let sawAbort = false;
  q.setRunner(async (job, _p, signal) => {
    await wait(150);
    if (signal.aborted) { sawAbort = true; throw new Error('aborted'); }
    return { blob: { size: 1 }, filename: 'y.mp4', engine: 'stub' };
  });
  const runId = q.enqueue({ name: 'running', project, assets: {}, settings, rangeStart: 0, duration: 1 });
  await wait(20);
  q.cancel(runId);
  await wait(220);
  const rj = q.snapshot().jobs.find((j) => j.id === runId);
  ok('the runner sees the abort signal', sawAbort);
  eq('a cancelled running job is not marked done', rj.status, 'cancelled');
  eq('a cancelled job stores no result', rj.result, null);

  // Removing a running job cancels it rather than orphaning the render.
  q.clearFinished();
  q.setRunner(async () => { await wait(120); return { blob: { size: 1 }, filename: 'z.mp4', engine: 'stub' }; });
  const remId = q.enqueue({ name: 'rem', project, assets: {}, settings, rangeStart: 0, duration: 1 });
  await wait(20);
  q.remove(remId);
  eq('removing a running job cancels it first', q.snapshot().jobs.find((j) => j.id === remId)?.status, 'cancelled');
  await wait(160);
  q.remove(remId);
  eq('then it can be removed', q.snapshot().jobs.find((j) => j.id === remId), undefined);
  q.clearFinished();
}

console.log('\n[queue] subscribers');
{
  const q = Q.renderQueue;
  q.setRunner(async () => ({ blob: { size: 1 }, filename: 's.mp4', engine: 'stub' }));
  const seen = [];
  const off = q.subscribe((s) => seen.push(s.jobs.length));
  ok('subscribing delivers the current state immediately', seen.length === 1);
  const id = q.enqueue({ name: 'sub', project: { name: 'P', tracks: [], settings: {}, markers: [] }, assets: {}, settings: { format: 'mp4' }, rangeStart: 0, duration: 1 });
  await wait(60);
  ok('subscribers see updates', seen.length > 2, String(seen.length));
  off();
  const before = seen.length;
  q.clearFinished();
  eq('unsubscribing stops updates', seen.length, before);
  // A snapshot must be a copy.
  q.enqueue({ name: 'copy', project: { name: 'P', tracks: [], settings: {}, markers: [] }, assets: {}, settings: { format: 'mp4' }, rangeStart: 0, duration: 1 });
  const snap = q.snapshot();
  snap.jobs[0].status = 'tampered';
  ok('a snapshot cannot mutate queue state', q.snapshot().jobs[0].status !== 'tampered');
  await wait(60);
  q.clearFinished();
}

console.log('\n[scripting] recipe validation');
{
  C.resetCommands();
  C.registerCommand({ id: 'x.noop', title: 'Noop', category: 'T', run: () => {} });
  C.registerCommand({ id: 'x.guarded', title: 'Guarded', category: 'T', available: () => false, run: () => {} });

  ok('a valid recipe validates', S.validateRecipe({ version: 1, steps: [{ cmd: 'x.noop' }] }).ok);
  ok('a wrong version is rejected', !S.validateRecipe({ version: 99, steps: [] }).ok);
  ok('a non-object is rejected', !S.validateRecipe(null).ok);
  ok('a string is rejected', !S.validateRecipe('nope').ok);
  ok('missing steps is rejected', !S.validateRecipe({ version: 1 }).ok);
  ok('an unknown command is rejected', !S.validateRecipe({ version: 1, steps: [{ cmd: 'does.not.exist' }] }).ok);
  const errs = S.validateRecipe({ version: 1, steps: [{ cmd: 'does.not.exist' }] }).errors;
  ok('the error names the step', /Step 1/.test(errs[0]) && /does\.not\.exist/.test(errs[0]), errs.join(';'));
  ok('a step without cmd is rejected', !S.validateRecipe({ version: 1, steps: [{}] }).ok);
  ok('non-object args are rejected', !S.validateRecipe({ version: 1, steps: [{ cmd: 'x.noop', args: 5 }] }).ok);
  ok('array args are rejected', !S.validateRecipe({ version: 1, steps: [{ cmd: 'x.noop', args: [] }] }).ok);
  ok('a negative wait is rejected', !S.validateRecipe({ version: 1, steps: [{ cmd: 'x.noop', wait: -1 }] }).ok);
  ok('an enormous wait is rejected', !S.validateRecipe({ version: 1, steps: [{ cmd: 'x.noop', wait: 999999 }] }).ok);
  ok('a reasonable wait is accepted', S.validateRecipe({ version: 1, steps: [{ cmd: 'x.noop', wait: 100 }] }).ok);
  const many = { version: 1, steps: Array.from({ length: 501 }, () => ({ cmd: 'x.noop' })) };
  ok('an oversized recipe is rejected', !S.validateRecipe(many).ok);
  ok('an empty recipe is valid', S.validateRecipe({ version: 1, steps: [] }).ok);
}

console.log('\n[scripting] recipe execution');
{
  C.resetCommands();
  const log = [];
  C.registerCommand({ id: 'r.one', title: 'One', category: 'T', run: (a) => { log.push(['one', a?.v]); } });
  C.registerCommand({ id: 'r.two', title: 'Two', category: 'T', run: () => { log.push(['two']); } });
  C.registerCommand({ id: 'r.boom', title: 'Boom', category: 'T', run: () => { throw new Error('kaboom'); } });
  C.registerCommand({ id: 'r.guarded', title: 'Guarded', category: 'T', available: () => false, run: () => { log.push(['guarded']); } });

  const res = await S.runRecipe({ version: 1, steps: [{ cmd: 'r.one', args: { v: 7 } }, { cmd: 'r.two' }] });
  ok('a recipe runs', res.ok, res.error);
  eq('both steps ran', res.ran, 2);
  eq('in order, with arguments', JSON.stringify(log), JSON.stringify([['one', 7], ['two']]));

  log.length = 0;
  const dry = await S.runRecipe({ version: 1, steps: [{ cmd: 'r.one' }, { cmd: 'r.two' }] }, { dryRun: true });
  ok('a dry run reports success', dry.ok);
  eq('a dry run executes nothing', log.length, 0);
  eq('but reports every step', dry.ran, 2);

  log.length = 0;
  const bad = await S.runRecipe({ version: 1, steps: [{ cmd: 'r.one' }, { cmd: 'r.boom' }, { cmd: 'r.two' }] });
  ok('a throwing step fails the recipe', !bad.ok);
  eq('it stops before the next step', log.length, 1, JSON.stringify(log));
  ok('the error names the failing step', /Step 2/.test(bad.error || ''), bad.error);
  ok('the step result carries the reason', /kaboom/.test(bad.results[1].reason || ''), JSON.stringify(bad.results[1]));

  log.length = 0;
  const guarded = await S.runRecipe({ version: 1, steps: [{ cmd: 'r.guarded' }, { cmd: 'r.one' }] });
  ok('an unavailable step fails the recipe', !guarded.ok);
  eq('and nothing after it runs', log.length, 0);

  const invalid = await S.runRecipe({ version: 2, steps: [] });
  ok('an invalid recipe does not run', !invalid.ok);
  eq('and reports no steps', invalid.ran, 0);

  const timed = await S.runRecipe({ version: 1, steps: [{ cmd: 'r.one', wait: 20 }, { cmd: 'r.two' }] });
  ok('waits are honoured without failing', timed.ok);
}

console.log('\n[scripting] the public API');
{
  C.resetCommands();
  C.registerCommand({ id: 'api.hello', title: 'Hello', category: 'T', keywords: ['greet'], run: () => {} });
  const api = S.buildApi();
  eq('the API advertises its version', api.version, 1);
  ok('list exposes commands with availability', api.list()[0].id === 'api.hello' && api.list()[0].available === true);
  ok('search works through the API', api.search('greet')[0]?.id === 'api.hello');
  ok('run works through the API', await api.run('api.hello'));
  ok('an unknown command reports false', !(await api.run('nope')));
  ok('validate is exposed', api.validate({ version: 1, steps: [] }).ok);
  ok('recipe is exposed', (await api.recipe({ version: 1, steps: [{ cmd: 'api.hello' }] })).ok);
  const off = api.register({ id: 'plugin.mine', title: 'From a plugin', category: 'Plugin', run: () => {} });
  ok('a plugin can register a command', !!C.getCommand('plugin.mine'));
  ok('and it becomes searchable', api.search('plugin').some((c) => c.id === 'plugin.mine'));
  ok('and runnable', await api.run('plugin.mine'));
  off();
  eq('unregistering removes it again', C.getCommand('plugin.mine'), undefined);
  ok('queue counts are exposed', typeof api.queue.counts().queued === 'number');
  const recipe = S.makeRecipe('My recipe', [{ cmd: 'api.hello' }]);
  ok('makeRecipe produces a valid recipe', S.validateRecipe(recipe).ok);
  eq('with the given name', recipe.name, 'My recipe');
}

console.log('\n[queue+palette] wiring');
{
  const app = readFileSync('src/App.tsx', 'utf8');
  ok('commands are installed at startup', app.includes('installCommands()'));
  ok('the scripting API is installed at startup', app.includes('installScriptingApi()'));
  ok('the palette is mounted', app.includes('<CommandPalette />'));
  const kb = readFileSync('src/hooks/useKeyboard.ts', 'utf8');
  ok('Ctrl+K opens the palette', /key\.toLowerCase\(\) === 'k'/.test(kb) && kb.includes('showPalette'));
  const defs = readFileSync('src/lib/commandDefs.ts', 'utf8');
  ok('commands call existing actions, not new implementations', defs.includes("from './actions'") && defs.includes('splitAtPlayhead'));
  ok('layouts are exposed as commands', defs.includes('applyLayout(l.id)'));
  ok('the sound library is exposed as commands', defs.includes('addLibrarySound'));
  const panel = readFileSync('src/components/panels/ExportPanel.tsx', 'utf8');
  ok('exports can be queued from the Export tab', panel.includes('renderQueue.enqueue'));
  ok('the queue list is mounted', panel.includes('<RenderQueuePanel />'));
  const qp = readFileSync('src/components/RenderQueuePanel.tsx', 'utf8');
  ok('the queue can be cancelled from the UI', qp.includes('renderQueue.cancel'));
  ok('failed jobs can be retried from the UI', qp.includes('renderQueue.retry'));
  ok('finished jobs can be downloaded again', qp.includes('downloadBlob'));
  const pal = readFileSync('src/components/CommandPalette.tsx', 'utf8');
  ok('the palette is a labelled modal', pal.includes('role="dialog"') && pal.includes('aria-modal="true"'));
  ok('the palette list is a listbox with options', pal.includes('role="listbox"') && pal.includes('role="option"'));
  ok('the palette tracks the active option for screen readers', pal.includes('aria-activedescendant'));
  ok('the palette handles Escape', pal.includes("e.key === 'Escape'"));
  // Scripts must not be eval'd.
  const script = readFileSync('src/lib/scripting.ts', 'utf8');
  ok('recipes are not evaluated as JavaScript', !/\beval\(|new Function\(/.test(script));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
