/**
 * Licensing gate: the legal/governance artifacts must exist and stay consistent.
 * Run after `npm run licenses` (which regenerates THIRD_PARTY_LICENSES.md).
 */
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; } else { fail++; console.error(`  ✗ ${n} ${x}`); } };
const read = (p) => readFileSync(join(root, p), 'utf8');

console.log('[licenses] core artifacts exist');
for (const f of ['LICENSE', 'LICENSING.md', 'THIRD_PARTY_LICENSES.md', 'ASSETS_LICENSES.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'ROADMAP.md']) {
  ok(`${f} exists`, existsSync(join(root, f)));
}
ok('issue + PR templates exist',
  existsSync(join(root, '.github/ISSUE_TEMPLATE/bug_report.md')) &&
  existsSync(join(root, '.github/ISSUE_TEMPLATE/feature_request.md')) &&
  existsSync(join(root, '.github/ISSUE_TEMPLATE/config.yml')) &&
  existsSync(join(root, '.github/PULL_REQUEST_TEMPLATE.md')));

console.log('[licenses] GPL choice is consistent');
const license = read('LICENSE');
ok('LICENSE is GPL-3.0', /GNU GENERAL PUBLIC LICENSE/.test(license) && /Version 3/.test(license));
ok('LICENSE has a project copyright notice', /Copyright \(C\) 2026 Lemonit contributors/.test(license));
const readme = read('README.md');
ok('README declares GPL-3.0-or-later', /GPL-3\.0-or-later/.test(readme));
ok('README no longer claims MIT', !/^MIT — do anything/m.test(readme));
ok('LICENSING explains the FFmpeg GPL trade-off', /x264/.test(read('LICENSING.md')) && /MIT/.test(read('LICENSING.md')));

console.log('[licenses] dependency audit is clean');
const third = read('THIRD_PARTY_LICENSES.md');
ok('audit reports zero incompatible packages', /0 incompatible/.test(third));
ok('audit covers the direct dependencies', /@ffmpeg\/core/.test(third) && /@huggingface\/transformers/.test(third) && /zustand/.test(third));
ok('audit lists the FFmpeg GPL build', /GPL-2\.0-or-later/.test(third) && /x265/.test(third));
ok('audit lists AI model licenses', /Whisper/.test(third) && /MODNet/.test(third) && /RNNoise/.test(third));
ok('OFL font license text is reproduced', /SIL Open Font License/.test(third));

console.log('[licenses] assets are freely licensed');
const assets = read('ASSETS_LICENSES.md');
ok('Inter is OFL-1.1', /OFL-1\.1/.test(assets));
ok('SFX/LUTs/icons are CC0', /CC0-1\.0/.test(assets));

console.log('[licenses] patent + codec docs');
const codecs = read('docs/codecs.md');
ok('codecs doc flags H.264/AAC as encumbered', /Encumbered/.test(codecs));
ok('codecs doc offers royalty-free alternatives', /Royalty-free/.test(codecs) && /AV1/.test(codecs));
ok('codecs doc records the GPL configure', /--enable-gpl/.test(codecs) && /--enable-libx265/.test(codecs));
const nav = read('scripts/build-docs.mjs');
ok('docs nav includes codecs + licensing', /codecs/.test(nav) && /licensing/.test(nav));

console.log('[licenses] package metadata');
const pkg = JSON.parse(read('package.json'));
// Assert the version is a real semver rather than a literal: a hardcoded
// release number here just fails every bump without testing anything.
ok('version is semver', /^\d+\.\d+\.\d+$/.test(pkg.version), pkg.version);
ok('version matches the lockfile root', JSON.parse(read('package-lock.json')).version === pkg.version);
ok('licenses script is wired', pkg.scripts.licenses === 'node scripts/gen-licenses.mjs');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
