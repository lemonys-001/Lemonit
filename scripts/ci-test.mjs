/**
 * Runs the test suites in CI and, when one fails, echoes its output tail as
 * GitHub `::error::` annotations. Annotations stay readable through the API even
 * when the raw run logs cannot be fetched, which makes CI failures debuggable.
 *
 * Usage: node scripts/ci-test.mjs store serve photo graphs update native gpu ...
 * (each name maps to `npm run test:<name>`)
 */
import { spawn } from 'node:child_process';

const suites = process.argv.slice(2);
if (!suites.length) { console.error('usage: ci-test.mjs <suite> [suite...]'); process.exit(2); }

const annotate = (level, title, text) => {
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\r/g, '').replace(/%/g, '%25').trimEnd();
    if (line.trim()) console.log(`::${level} title=${title}::${line}`);
  }
};

const run = (name) => new Promise((resolve) => {
  const child = spawn('npm', ['run', '--silent', `test:${name}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
  child.stderr.on('data', (d) => { out += d; process.stderr.write(d); });
  child.on('error', (e) => resolve({ name, code: 1, out: out + String(e) }));
  child.on('close', (code) => resolve({ name, code: code ?? 1, out }));
});

const failed = [];
for (const name of suites) {
  console.log(`\n===== test:${name} =====`);
  const { code, out } = await run(name);
  if (code !== 0) {
    failed.push(name);
    // Only the failing assertions plus the tail, to stay under annotation limits.
    const lines = out.split('\n');
    const failures = lines.filter((l) => l.includes('✗') || /Error|error:|not ok|failed/i.test(l)).slice(0, 25);
    const tail = lines.slice(-25);
    annotate('error', `test:${name} FAILED`, [...new Set([...failures, '--- tail ---', ...tail])].join('\n'));
  }
}

if (failed.length) {
  console.log(`\nFailed suites: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`\nAll ${suites.length} suites passed.`);
