/**
 * Tests the extra package formats against a fixture desktop-out/, so the .deb
 * / .tar.gz structure is verified without downloading Electron runtimes.
 * Formats whose host tool is missing must be skipped, not fail the release.
 * Run: npm run test:installers
 */
import { mkdtemp, mkdir, writeFile, readdir, copyFile, chmod, rm, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};
const eq = (name, a, b) => ok(name, a === b, `(got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const REPO = path.resolve('.');
const SCRIPT = path.join(REPO, 'scripts', 'package-installers.mjs');
const has = (bin) => { try { execFileSync('sh', ['-c', `command -v ${bin}`], { stdio: 'ignore' }); return true; } catch { return false; } };

const work = await mkdtemp(path.join(tmpdir(), 'lemonit-installers-'));

/** A stand-in for an @electron/packager output directory. */
async function fixture(platform, arch) {
  const dir = path.join(work, 'desktop-out', `Lemonit-${platform}-${arch}`);
  await mkdir(path.join(dir, 'resources', 'app', 'dist'), { recursive: true });
  await mkdir(path.join(dir, 'locales'), { recursive: true });
  await writeFile(path.join(dir, platform === 'win32' ? 'Lemonit.exe' : 'Lemonit'), '#!/bin/sh\necho lemonit\n');
  await chmod(path.join(dir, platform === 'win32' ? 'Lemonit.exe' : 'Lemonit'), 0o755);
  await writeFile(path.join(dir, 'chrome-sandbox'), 'sandbox');
  await writeFile(path.join(dir, 'resources', 'app', 'dist', 'index.html'), '<html></html>');
  await writeFile(path.join(dir, 'resources', 'app', 'package.json'), '{"name":"lemonit"}');
  await writeFile(path.join(dir, 'icudtl.dat'), 'icu');
  await writeFile(path.join(dir, 'locales', 'en-US.pak'), 'pak');
  await writeFile(path.join(dir, 'version'), '43.8.13');
  return dir;
}

await mkdir(path.join(work, 'electron', 'build'), { recursive: true });
await copyFile(path.join(REPO, 'public', 'icons', 'icon-512.png'), path.join(work, 'electron', 'build', 'icon.png'));
await copyFile(path.join(REPO, 'public', 'icons', 'icon-512.png'), path.join(work, 'electron', 'build', 'icon.ico'));
await fixture('linux', 'x64');
await fixture('linux', 'arm64');
await fixture('linux', 'armv7l');
await fixture('win32', 'x64');

const runPackager = (args = []) => execFileSync('node', [SCRIPT, ...args], { cwd: work, encoding: 'utf8' });
const REL = path.join(work, 'release-assets');

console.log('\n— run —');
const out = runPackager(['--only=deb,targz']);
ok('packager ran', existsSync(REL));
const assets = await readdir(REL);
ok('selected formats produced assets', assets.some((a) => a.endsWith('.deb')) && assets.some((a) => a.endsWith('.tar.gz')), assets.join(','));
void out;

// An unrestricted run must survive whatever tools this machine happens to have:
// available formats build, unavailable ones warn and are skipped.
const allFormats = runPackager([]);
ok('unrestricted run does not fail', existsSync(REL));
for (const [label, bin] of [['rpm', 'rpmbuild'], ['AppImage', 'appimagetool'], ['Windows installer', 'makensis']]) {
  if (has(bin)) {
    ok(`${label} tool present (${bin}) — format attempted`, true);
  } else {
    ok(`${label} skipped when ${bin} is absent`, allFormats.includes(`${label} skipped::`), allFormats.slice(0, 300));
  }
}

console.log('\n— tar.gz —');
for (const [arch, label] of [['x64', 'linux-x64'], ['arm64', 'linux-arm64'], ['armv7l', 'linux-arm32']]) {
  const name = assets.find((a) => a.endsWith(`-${label}.tar.gz`));
  ok(`${label} tarball built`, !!name, assets.join(','));
  if (!name) continue;
  const listing = execFileSync('tar', ['-tzf', path.join(REL, name)], { encoding: 'utf8' });
  ok(`${label} keeps a single top-level folder`, listing.split('\n').filter(Boolean).every((l) => l.startsWith(`Lemonit-linux-${arch}/`)));
  ok(`${label} contains the app`, listing.includes(`Lemonit-linux-${arch}/resources/app/dist/index.html`));
  const modes = execFileSync('tar', ['-tvzf', path.join(REL, name)], { encoding: 'utf8' });
  const exeLine = modes.split('\n').find((l) => l.endsWith(`Lemonit-linux-${arch}/Lemonit`));
  ok(`${label} preserves the executable bit`, /^-rwx/.test(exeLine ?? ''), exeLine);
}

console.log('\n— .deb —');
if (!has('dpkg-deb')) {
  console.log('  (dpkg-deb unavailable — skipping deb assertions)');
} else {
  for (const [label, debArch] of [['linux-x64', 'amd64'], ['linux-arm64', 'arm64'], ['linux-arm32', 'armhf']]) {
    const name = assets.find((a) => a.endsWith(`-${label}.deb`));
    ok(`${label} .deb built`, !!name);
    if (!name) continue;
    const full = path.join(REL, name);
    const info = execFileSync('dpkg-deb', ['-f', full], { encoding: 'utf8' });
    ok(`${label} package name`, /^Package: lemonit$/m.test(info));
    ok(`${label} architecture ${debArch}`, new RegExp(`^Architecture: ${debArch}$`, 'm').test(info), info);
    ok(`${label} version`, /^Version: \d+\.\d+\.\d+$/m.test(info));
    ok(`${label} has a description`, /^Description: .+/m.test(info));
    ok(`${label} declares GTK dependency`, /libgtk-3-0/.test(info));
    ok(`${label} handles the t64 rename`, /libgtk-3-0t64 \| libgtk-3-0/.test(info));
    ok(`${label} installed-size set`, /^Installed-Size: \d+$/m.test(info));

    const contents = execFileSync('dpkg-deb', ['-c', full], { encoding: 'utf8' });
    ok(`${label} installs to /opt/Lemonit`, contents.includes('./opt/Lemonit/Lemonit'));
    ok(`${label} puts lemonit on PATH`, contents.includes('./usr/bin/lemonit'));
    ok(`${label} installs a desktop entry`, contents.includes('./usr/share/applications/lemonit.desktop'));
    ok(`${label} installs an icon`, contents.includes('./usr/share/icons/hicolor/512x512/apps/lemonit.png'));
    ok(`${label} ships the app itself`, contents.includes('./opt/Lemonit/resources/app/dist/index.html'));
    ok(`${label} executable stays executable`, /^-rwxr-xr-x .*\.\/opt\/Lemonit\/Lemonit$/m.test(contents), contents.split('\n').find((l) => l.endsWith('/opt/Lemonit/Lemonit')));
    ok(`${label} PATH entry is a symlink`, /^lrwxrwxrwx .*\.\/usr\/bin\/lemonit -> \/opt\/Lemonit\/Lemonit$/m.test(contents));

    const ctrl = execFileSync('dpkg-deb', ['-e', full, path.join(work, `ctrl-${label}`)], { encoding: 'utf8' });
    void ctrl;
    const postinst = await readFile(path.join(work, `ctrl-${label}`, 'postinst'), 'utf8');
    ok(`${label} postinst fixes the sandbox`, /chmod 4755 \/opt\/Lemonit\/chrome-sandbox/.test(postinst));
    ok(`${label} postinst is a shell script`, postinst.startsWith('#!/bin/sh'));
    const postrm = await readFile(path.join(work, `ctrl-${label}`, 'postrm'), 'utf8');
    ok(`${label} postrm cleans up`, /rm -rf \/opt\/Lemonit/.test(postrm));
  }
}

console.log('\n— generated RPM spec —');
const { rpmSpec, nsisScript } = await import(`file://${SCRIPT}`);
for (const [arch, rpmArch] of [['x64', 'x86_64'], ['arm64', 'aarch64'], ['armv7l', 'armv7hl']]) {
  const spec = rpmSpec({ arch: rpmArch, version: '1.2.0' });
  ok(`${arch} spec targets ${rpmArch}`, new RegExp(`^BuildArch: ${rpmArch}$`, 'm').test(spec));
  ok(`${arch} spec copies the staged payload in %install`, /cp -a %\{_lemonit_stage\}\/\. %\{buildroot\}\//.test(spec));
  ok(`${arch} spec disables debuginfo`, /%define debug_package %\{nil\}/.test(spec));
  ok(`${arch} spec disables post-install stripping`, /%define __os_install_post %\{nil\}/.test(spec));
  ok(`${arch} spec lists the payload`, /^\/opt\/Lemonit$/m.test(spec) && /^\/usr\/bin\/lemonit$/m.test(spec));
  ok(`${arch} spec fixes the sandbox in %post`, /chmod 4755 \/opt\/Lemonit\/chrome-sandbox/.test(spec));
  ok(`${arch} spec has no auto dependency scanning`, /AutoReqProv: no/.test(spec));
}

console.log('\n— generated NSIS script —');
for (const arch of ['x64', 'ia32', 'arm64']) {
  const nsi = nsisScript({ srcDir: '/build/Lemonit-win32-' + arch, outFile: '/rel/setup.exe', arch, version: '1.2.0', icon: '/build/icon.ico' });
  ok(`${arch} nsi is unicode`, /^Unicode true$/m.test(nsi));
  ok(`${arch} nsi uses POSIX separators for File`, /File \/r "\$\{SRC\}\/\.\*"/.test(nsi) || /File \/r "\$\{SRC\}\/\*\.\*"/.test(nsi), nsi.split('\n').find((l) => l.includes('File /r')));
  ok(`${arch} nsi defines its source dir`, nsi.includes('!define SRC "/build/Lemonit-win32-' + arch + '"'));
  ok(`${arch} nsi writes an uninstaller`, /WriteUninstaller "\$INSTDIR\\uninstall\.exe"/.test(nsi));
  ok(`${arch} nsi registers Add/Remove Programs`, /CurrentVersion\\Uninstall\\Lemonit/.test(nsi));
  ok(`${arch} nsi creates shortcuts`, /CreateShortCut "\$DESKTOP\\Lemonit\.lnk"/.test(nsi));
  ok(`${arch} nsi requests admin`, /RequestExecutionLevel admin/.test(nsi));
  ok(`${arch} nsi has no unresolved icon placeholder`, !nsi.includes('ROOT_ICON'));
  const dirLine = nsi.split('\n').find((l) => l.startsWith('InstallDir '));
  if (arch === 'ia32') ok('ia32 installs into 32-bit Program Files', dirLine.includes('$PROGRAMFILES\\'), dirLine);
  else ok(`${arch} installs into 64-bit Program Files`, dirLine.includes('$PROGRAMFILES64'), dirLine);
}

console.log('\n— checksums —');
const sums = await readFile(path.join(REL, 'SHA256SUMS.txt'), 'utf8');
const listed = sums.trim().split('\n').map((l) => l.split(/\s+/)[1]);
for (const a of assets.filter((f) => f !== 'SHA256SUMS.txt')) {
  ok(`checksum covers ${a}`, listed.includes(a));
}
ok('checksums are 64 hex chars', sums.trim().split('\n').every((l) => /^[0-9a-f]{64}  /.test(l)));
ok('checksum file does not list itself', !listed.includes('SHA256SUMS.txt'));

console.log('\n— selection —');
const onlyDeb = runPackager(['--only=deb']);
ok('--only limits the formats', !/built .*\.tar\.gz/.test(onlyDeb), onlyDeb.slice(-200));

await rm(work, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
