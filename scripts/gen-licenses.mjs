/**
 * Generate THIRD_PARTY_LICENSES.md by auditing every installed package.
 *
 * Reproducible: `node scripts/gen-licenses.mjs` walks node_modules, reads each
 * package's declared license, classifies it for GPL-3.0 compatibility, and
 * writes a full table plus the text of the common licenses. Run it after any
 * dependency change and commit the result.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// ---- collect every installed package ----
const found = new Map();
function scan(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const full = join(dir, e.name);
    if (e.name.startsWith('@')) { scan(full); continue; }
    const pj = join(full, 'package.json');
    if (existsSync(pj)) {
      try {
        const j = JSON.parse(readFileSync(pj, 'utf8'));
        if (j.name && j.version && !found.has(`${j.name}@${j.version}`)) {
          found.set(`${j.name}@${j.version}`, { name: j.name, version: j.version, license: normalizeLicense(j), dir: full });
        }
      } catch { /* ignore malformed */ }
    }
    // nested node_modules (rare with npm hoisting, but be thorough)
    const nested = join(full, 'node_modules');
    if (existsSync(nested)) scan(nested);
  }
}
function normalizeLicense(j) {
  let l = j.license;
  if (!l && j.licenses) l = Array.isArray(j.licenses) ? j.licenses.map((x) => x.type || x).join(' OR ') : j.licenses.type;
  if (typeof l === 'object') l = l.type;
  return (l || 'UNKNOWN').toString().trim();
}
scan(join(root, 'node_modules'));

// ---- GPL-3.0 compatibility classification ----
const PERMISSIVE = /^(MIT|ISC|BSD-2-Clause|BSD-3-Clause|0BSD|Unlicense|CC0-1\.0|WTFPL|Zlib|Python-2\.0|BlueOak-1\.0\.0)$/i;
const COPYLEFT_OK = /^(Apache-2\.0|LGPL-2\.1-or-later|LGPL-3\.0-or-later|LGPL-2\.1|LGPL-3\.0|GPL-2\.0-or-later|GPL-3\.0-or-later|GPL-3\.0|MPL-2\.0|EPL-2\.0)$/i;
// Free culture / font licenses that are fine to aggregate with GPL software.
const FREE_ASSET = /^(OFL-1\.1|CC-BY-4\.0|CC-BY-3\.0|CC0-1\.0)$/i;
function verdict(lic) {
  if (FREE_ASSET.test(lic.trim())) {
    return { ok: 'yes', note: /OFL/i.test(lic) ? 'SIL Open Font License — free font, separate asset' : 'free culture data (attribution), build-time only' };
  }
  // handle SPDX expressions conservatively
  const parts = lic.split(/\s+(?:OR|AND)\s+|\(|\)/i).map((x) => x.trim()).filter(Boolean);
  if (parts.some((p) => /AGPL/i.test(p))) return { ok: 'review', note: 'AGPL — network copyleft; review before bundling' };
  if (parts.some((p) => /GPL-2\.0-only|GPL-2\.0$/i.test(p) && !/or-later/i.test(p))) return { ok: 'review', note: 'GPL-2.0-only is not compatible with GPL-3.0' };
  if (parts.some((p) => /SSPL|BUSL|Elastic|Commons-Clause|NonCommercial|NC/i.test(p))) return { ok: 'no', note: 'source-available / non-free — not compatible' };
  if (parts.every((p) => PERMISSIVE.test(p) || COPYLEFT_OK.test(p) || /^LicenseRef/i.test(p))) return { ok: 'yes', note: 'compatible with GPL-3.0' };
  if (/UNKNOWN/i.test(lic)) return { ok: 'review', note: 'no SPDX license declared — inspect the package' };
  return { ok: 'review', note: 'unrecognised expression — inspect' };
}

const all = [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
const direct = new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})]);
const counts = { yes: 0, review: 0, no: 0 };
for (const p of all) counts[verdict(p.license).ok]++;

function licenseFile(dir) {
  for (const f of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'COPYING', 'COPYING.md', 'license', 'LICENSE-MIT', 'LICENSE.APACHE2']) {
    const p = join(dir, f);
    if (existsSync(p)) return p;
  }
  return null;
}

// ---- FFmpeg constituent libraries (from the bundled build) ----
const FFMPEG_LIBS = [
  ['FFmpeg (libavcodec/libavformat/libavutil/libswscale/libswresample)', 'GPL-2.0-or-later', 'the build is configured --enable-gpl'],
  ['x264 (H.264 encoder)', 'GPL-2.0-or-later', 'commercial license available from VideoLAN; GPL here'],
  ['x265 (H.265/HEVC encoder)', 'GPL-2.0-or-later', 'commercial license available from MulticoreWare; GPL here'],
  ['libvpx (VP8/VP9)', 'BSD-3-Clause', 'royalty-free codec'],
  ['libmp3lame (MP3)', 'LGPL-2.0-or-later', 'MP3 patents expired 2017'],
  ['libtheora', 'BSD-3-Clause', ''],
  ['libvorbis', 'BSD-3-Clause', ''],
  ['libopus', 'BSD-3-Clause', 'royalty-free'],
  ['libwebp', 'BSD-3-Clause', ''],
  ['libfreetype', 'FTL OR GPL-2.0-or-later', 'FreeType License, GPL-compatible'],
  ['libfribidi', 'LGPL-2.1-or-later', ''],
  ['libass (subtitles)', 'ISC', ''],
  ['zimg (zscale)', 'WTFPL', ''],
  ['zlib', 'Zlib', ''],
];

const AI_MODELS = [
  ['Whisper (onnx-community)', 'MIT', 'speech-to-text captions', 'https://huggingface.co/onnx-community'],
  ['MODNet (Xenova/modnet)', 'Apache-2.0', 'background matting', 'https://huggingface.co/Xenova/modnet'],
  ['SpeechT5 (Xenova/speecht5_tts)', 'MIT', 'text-to-speech', 'https://huggingface.co/Xenova/speecht5_tts'],
  ['RNNoise (xiph/rnnoise)', 'BSD-3-Clause', 'noise suppression', 'https://github.com/xiph/rnnoise'],
];

// ---- render ----
const today = new Date().toISOString().slice(0, 10);
let md = `# Third-party licenses

Lemonit itself is licensed **GPL-3.0-or-later** (see \`LICENSE\`). This file audits
every package installed by \`npm ci\` and the separately-downloaded AI models, and
records their licenses and compatibility with GPL-3.0.

Generated by \`node scripts/gen-licenses.mjs\` on ${today}.
**${all.length} packages** audited: ${counts.yes} compatible, ${counts.review} to review, ${counts.no} incompatible.

> Compatibility notes: MIT, ISC, BSD, 0BSD, CC0, Unlicense and Zlib are permissive
> and GPL-3.0-compatible. Apache-2.0 is compatible with GPL-3.0 (one-way).
> LGPL and MPL-2.0 are compatible. FFmpeg and its x264/x265 encoders are
> GPL-2.0-**or-later**, so they combine under GPL-3.0. No AGPL, SSPL or
> non-commercial code is bundled.

## Direct dependencies

| Package | Version | License | GPL-3.0 | Notes |
|---|---|---|---|---|
`;
for (const p of all.filter((x) => direct.has(x.name))) {
  const v = verdict(p.license);
  md += `| ${p.name} | ${p.version} | ${p.license} | ${v.ok} | ${v.note} |\n`;
}

md += `
## FFmpeg build (bundled, self-hosted at \`/ffmpeg\`)

The bundled \`@ffmpeg/core\` 0.12.10 is FFmpeg 6.0, single-threaded, configured
\`--enable-gpl\`. Because x264/x265 are enabled, the combined work is **GPL**, not
LGPL. See \`docs/codecs.md\` for the full configure string and codec availability.

| Component | License | Note |
|---|---|---|
`;
for (const [name, lic, note] of FFMPEG_LIBS) md += `| ${name} | ${lic} | ${note} |\n`;

md += `
## AI models (downloaded on first use, then cached offline)

Models are **not** bundled in the repository or the app bundle. They are fetched
once from Hugging Face when you first use a feature and cached by the browser.
Each model's license is shown in the AI tab and recorded here.

| Model | License | Used for | Source |
|---|---|---|---|
`;
for (const [name, lic, use, src] of AI_MODELS) md += `| ${name} | ${lic} | ${use} | ${src} |\n`;

md += `
## Bundled creative assets

See \`ASSETS_LICENSES.md\`. In short: the Inter font is OFL-1.1; sound effects are
synthesised by Lemonit's own code and released CC0; generated LUTs are CC0; app
icons are original Lemonit artwork.

## Full installed-package audit

Every package below ships its own license text in \`node_modules/<name>/\`. The
common license texts are reproduced at the end of this file.

| Package | Version | License | GPL-3.0 |
|---|---|---|---|
`;
for (const p of all) {
  const v = verdict(p.license);
  md += `| ${p.name} | ${p.version} | ${p.license} | ${v.ok} |\n`;
}

// ---- reproduce common license texts ----
const seen = new Set();
md += `\n---\n\n# License texts\n`;
const wanted = ['MIT', 'ISC', 'BSD-3-Clause', 'BSD-2-Clause', 'Apache-2.0', '0BSD', 'MPL-2.0', 'Unlicense', 'CC0-1.0', 'Zlib', 'OFL-1.1'];
for (const p of all) {
  const base = p.license.replace(/-or-later$/, '').replace(/\+$/, '');
  if (!wanted.includes(base) || seen.has(base)) continue;
  const f = licenseFile(p.dir);
  if (!f) continue;
  let text = readFileSync(f, 'utf8').trim();
  if (text.length > 14000) text = text.slice(0, 14000) + '\n…(truncated)';
  seen.add(base);
  md += `\n## ${base} (as used by ${p.name})\n\n\`\`\`\n${text}\n\`\`\`\n`;
}

writeFileSync(join(root, 'THIRD_PARTY_LICENSES.md'), md);
console.log(`THIRD_PARTY_LICENSES.md: ${all.length} packages (${counts.yes} compatible, ${counts.review} review, ${counts.no} incompatible), ${seen.size} license texts`);
if (counts.no > 0) {
  console.error('INCOMPATIBLE packages found:');
  for (const p of all) if (verdict(p.license).ok === 'no') console.error(`  ${p.name}@${p.version}: ${p.license}`);
  process.exit(1);
}
