/**
 * Turns the packaged Electron apps in desktop-out/ into installable formats:
 *
 *   Linux   .deb (Debian/Ubuntu), .rpm (Fedora/openSUSE), .AppImage (any distro,
 *           no root), .tar.gz (universal, preserves the exec bit)
 *   Windows NSIS setup .exe per architecture
 *
 * macOS .dmg is produced separately on a macOS runner (hdiutil), see
 * .github/workflows/release.yml.
 *
 * Every format is independent: a missing host tool skips that format with a
 * warning rather than failing the release. Run after package-desktop.mjs.
 *
 * Usage: node scripts/package-installers.mjs [--only deb,rpm,appimage,targz,nsis]
 */
import { mkdir, readdir, writeFile, readFile, copyFile, chmod, symlink, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const VERSION = require('../package.json').version;
const ROOT = path.resolve('.');
const OUT = path.join(ROOT, 'desktop-out');
const REL = path.join(ROOT, 'release-assets');
const WORK = path.join(ROOT, 'installer-work');

const DESCRIPTION = 'Free local-first video & photo editor with on-device AI';
const LONG_DESCRIPTION = [
  ' Lemonit is a non-linear video and photo editor that runs entirely on your',
  ' device: multi-track timeline, keyframes, colour grading with curves and LUTs,',
  ' chroma key, transitions, a full photo editor, and on-device AI (captions,',
  ' background removal, noise suppression, text-to-speech, tracking).',
  ' .',
  ' No backend, no accounts, no uploads, no watermark. Works offline.',
].join('\n');

/** Electron target arch -> distro architecture names. */
const DEB_ARCH = { x64: 'amd64', arm64: 'arm64', armv7l: 'armhf', ia32: 'i386' };
const RPM_ARCH = { x64: 'x86_64', arm64: 'aarch64', armv7l: 'armv7hl', ia32: 'i686' };
const APPIMAGE_ARCH = { x64: 'x86_64', arm64: 'aarch64', armv7l: 'armhf', ia32: 'i686' };

const has = (bin) => {
  try { execFileSync('sh', ['-c', `command -v ${bin}`], { stdio: 'ignore' }); return true; }
  catch { return false; }
};
/**
 * Run a packaging tool, echoing its output and keeping the tail in the thrown
 * error. CI logs are not always retrievable, so the reason has to travel with
 * the error into the workflow annotation.
 */
const run = (bin, args, opts = {}) => {
  const r = spawnSync(bin, args, { encoding: 'utf8', ...opts });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error) throw new Error(`${bin}: ${r.error.message}`);
  if (r.status !== 0) {
    const tail = `${r.stderr || ''}\n${r.stdout || ''}`.split('\n').map((l) => l.trim()).filter(Boolean).slice(-10).join(' | ');
    throw new Error(`${bin} exited ${r.status}: ${tail}`);
  }
};
const quiet = (bin, args, opts = {}) => execFileSync(bin, args, { encoding: 'utf8', ...opts });

async function copyTree(src, dest) {
  const { cp } = await import('node:fs/promises');
  await cp(src, dest, { recursive: true, verbatimSymlinks: true });
}

/** Desktop entry shared by deb/rpm/AppImage. */
function desktopEntry(exec, { appImage = false } = {}) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Lemonit',
    `Comment=${DESCRIPTION}`,
    `Exec=${exec}${appImage ? '' : ' %U'}`,
    'Icon=lemonit',
    'Terminal=false',
    'Categories=AudioVideo;Video;AudioVideoEditing;Graphics;',
    'Keywords=video;editor;photo;timeline;ffmpeg;',
    'StartupWMClass=Lemonit',
    appImage ? 'X-AppImage-Version=' + VERSION : '',
  ].filter(Boolean).join('\n') + '\n';
}

async function iconPath() {
  const png = path.join(ROOT, 'electron', 'build', 'icon.png');
  if (existsSync(png)) return png;
  const fallback = path.join(ROOT, 'public', 'icons', 'icon-512.png');
  if (existsSync(fallback)) return fallback;
  throw new Error('No icon found — run scripts/make-desktop-icons.mjs first');
}

/** List the packaged app directories, newest build wins. */
async function targets() {
  if (!existsSync(OUT)) throw new Error('desktop-out/ missing — run scripts/package-desktop.mjs first');
  const found = [];
  for (const dir of await readdir(OUT)) {
    const m = dir.match(/^Lemonit-(win32|linux|darwin)-(.+)$/);
    if (!m) continue;
    const full = path.join(OUT, dir);
    if (!(await stat(full)).isDirectory()) continue;
    found.push({ platform: m[1], arch: m[2], dir: full });
  }
  return found;
}

const label = (t) => `linux-${t.arch === 'armv7l' ? 'arm32' : t.arch}`;

// ---------------------------------------------------------------- deb
async function buildDeb(t) {
  if (!has('dpkg-deb')) return skip('deb', 'dpkg-deb not installed');
  const arch = DEB_ARCH[t.arch];
  if (!arch) return skip('deb', `no Debian arch for ${t.arch}`);
  const name = `Lemonit-${VERSION}-${label(t)}.deb`;
  const root = path.join(WORK, `deb-${t.arch}`);
  await rm(root, { recursive: true, force: true });
  await mkdir(path.join(root, 'DEBIAN'), { recursive: true });
  await mkdir(path.join(root, 'opt'), { recursive: true });
  await copyTree(t.dir, path.join(root, 'opt', 'Lemonit'));

  // Executable bit + the setuid sandbox helper Electron needs.
  await chmod(path.join(root, 'opt', 'Lemonit', 'Lemonit'), 0o755);

  const installedSize = Math.ceil(await dirSize(path.join(root, 'opt')) / 1024);
  await writeFile(path.join(root, 'DEBIAN', 'control'), [
    'Package: lemonit',
    `Version: ${VERSION}`,
    'Section: video',
    'Priority: optional',
    `Architecture: ${arch}`,
    'Maintainer: Lemonit <lemonit@users.noreply.github.com>',
    `Installed-Size: ${installedSize}`,
    // Alternates cover the 64-bit time_t transition (Ubuntu 24.04+/Debian 13
    // renamed several libraries to *t64) as well as older releases.
    'Depends: libgtk-3-0t64 | libgtk-3-0, libnss3, libxss1, libxtst6, xdg-utils,',
    ' libatspi2.0-0t64 | libatspi2.0-0, libuuid1, libsecret-1-0,',
    ' libasound2t64 | libasound2',
    'Recommends: libnotify4',
    `Homepage: https://github.com/lemonys-001/Lemonit`,
    `Description: ${DESCRIPTION}`,
    LONG_DESCRIPTION,
  ].join('\n') + '\n');

  await writeFile(path.join(root, 'DEBIAN', 'postinst'), [
    '#!/bin/sh',
    'set -e',
    '# Electron\'s sandbox helper must be setuid root.',
    'if [ -f /opt/Lemonit/chrome-sandbox ]; then',
    '  chown root:root /opt/Lemonit/chrome-sandbox',
    '  chmod 4755 /opt/Lemonit/chrome-sandbox',
    'fi',
    'if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database -q || true; fi',
    'exit 0',
  ].join('\n') + '\n');
  await chmod(path.join(root, 'DEBIAN', 'postinst'), 0o755);

  await writeFile(path.join(root, 'DEBIAN', 'postrm'), [
    '#!/bin/sh',
    'set -e',
    'if [ "$1" = "purge" ] || [ "$1" = "remove" ]; then rm -rf /opt/Lemonit; fi',
    'if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database -q || true; fi',
    'exit 0',
  ].join('\n') + '\n');
  await chmod(path.join(root, 'DEBIAN', 'postrm'), 0o755);

  await mkdir(path.join(root, 'usr', 'bin'), { recursive: true });
  await symlink('/opt/Lemonit/Lemonit', path.join(root, 'usr', 'bin', 'lemonit'));
  await mkdir(path.join(root, 'usr', 'share', 'applications'), { recursive: true });
  await writeFile(path.join(root, 'usr', 'share', 'applications', 'lemonit.desktop'), desktopEntry('/opt/Lemonit/Lemonit'));
  await mkdir(path.join(root, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps'), { recursive: true });
  await copyFile(await iconPath(), path.join(root, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps', 'lemonit.png'));

  await mkdir(REL, { recursive: true });
  // zstd is much faster than xz and supported by every current Debian/Ubuntu.
  const compression = debSupportsZstd() ? ['-Zzstd', '-z6'] : ['-Zxz', '-z3'];
  run('dpkg-deb', ['--root-owner-group', ...compression, '--build', root, path.join(REL, name)]);
  return name;
}

let _zstd = null;
function debSupportsZstd() {
  if (_zstd === null) {
    try { _zstd = quiet('dpkg-deb', ['--help']).includes('zstd'); } catch { _zstd = false; }
  }
  return _zstd;
}

async function dirSize(dir) {
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(full);
    else if (e.isFile()) total += (await stat(full)).size;
  }
  return total;
}

// ---------------------------------------------------------------- rpm
/** Generate the RPM spec (exported so tests can inspect it without rpmbuild). */
export function rpmSpec({ arch, version }) {
  return [
    '# Repackaging prebuilt binaries: no compilation, stripping or debuginfo.',
    '%define debug_package %{nil}',
    '%define __os_install_post %{nil}',
    '%global _build_id_links none',
    '%define _binary_payload w5.xzdio',
    '',
    'Name: lemonit',
    `Version: ${version}`,
    'Release: 1',
    `Summary: ${DESCRIPTION}`,
    'License: MIT',
    'URL: https://github.com/lemonys-001/Lemonit',
    // NB: no BuildArch line. Naming a foreign architecture there makes rpmbuild
    // refuse with "No compatible architectures found for build"; the package
    // architecture comes from --target instead.
    'AutoReqProv: no',
    'Requires: gtk3, nss, libXScrnSaver, libXtst, xdg-utils, at-spi2-atk, libuuid, libsecret, alsa-lib',
    '',
    '%description',
    LONG_DESCRIPTION.replace(/^ /gm, ''),
    '',
    '%prep',
    '',
    '%build',
    '',
    '%install',
    'mkdir -p %{buildroot}',
    'cp -a %{_lemonit_stage}/. %{buildroot}/',
    '',
    '%files',
    '/opt/Lemonit',
    '/usr/bin/lemonit',
    '/usr/share/applications/lemonit.desktop',
    '/usr/share/icons/hicolor/512x512/apps/lemonit.png',
    '',
    '%post',
    'if [ -f /opt/Lemonit/chrome-sandbox ]; then',
    '  chown root:root /opt/Lemonit/chrome-sandbox',
    '  chmod 4755 /opt/Lemonit/chrome-sandbox',
    'fi',
    '',
    '%postun',
    'if [ "$1" = "0" ]; then rm -rf /opt/Lemonit; fi',
    '',
  ].join('\n');
}

async function buildRpm(t) {
  if (!has('rpmbuild')) return skip('rpm', 'rpmbuild not installed (apt install rpm)');
  const arch = RPM_ARCH[t.arch];
  if (!arch) return skip('rpm', `no RPM arch for ${t.arch}`);
  const name = `Lemonit-${VERSION}-${label(t)}.rpm`;
  const top = path.join(WORK, `rpm-${t.arch}`);
  await rm(top, { recursive: true, force: true });
  // rpmbuild wipes %{buildroot} at the start of %install, so the payload is
  // staged outside it and copied in by the %install scriptlet.
  const stage = path.join(top, 'stage');
  await mkdir(stage, { recursive: true });
  await mkdir(path.join(top, 'RPMS'), { recursive: true });
  await copyTree(t.dir, path.join(stage, 'opt', 'Lemonit'));
  await chmod(path.join(stage, 'opt', 'Lemonit', 'Lemonit'), 0o755);
  await mkdir(path.join(stage, 'usr', 'bin'), { recursive: true });
  await symlink('/opt/Lemonit/Lemonit', path.join(stage, 'usr', 'bin', 'lemonit'));
  await mkdir(path.join(stage, 'usr', 'share', 'applications'), { recursive: true });
  await writeFile(path.join(stage, 'usr', 'share', 'applications', 'lemonit.desktop'), desktopEntry('/opt/Lemonit/Lemonit'));
  await mkdir(path.join(stage, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps'), { recursive: true });
  await copyFile(await iconPath(), path.join(stage, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps', 'lemonit.png'));

  const spec = path.join(top, 'lemonit.spec');
  await writeFile(spec, rpmSpec({ arch, version: VERSION }));

  run('rpmbuild', [
    '-bb', spec,
    '--define', `_topdir ${top}`,
    '--define', `_lemonit_stage ${stage}`,
    // Standard RPM target triplet; a bare arch is not always recognised.
    '--target', `${arch}-redhat-linux`,
    '--quiet',
  ]);
  // rpmbuild nests the result under RPMS/<arch>/
  const rpmDir = path.join(top, 'RPMS');
  const found = await findFile(rpmDir, /\.rpm$/);
  if (!found) throw new Error('rpmbuild produced no .rpm');
  await mkdir(REL, { recursive: true });
  await copyFile(found, path.join(REL, name));
  return name;
}

async function findFile(dir, re) {
  if (!existsSync(dir)) return null;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { const r = await findFile(full, re); if (r) return r; }
    else if (re.test(e.name)) return full;
  }
  return null;
}

// ---------------------------------------------------------------- AppImage
async function buildAppImage(t) {
  const tool = process.env.APPIMAGETOOL || 'appimagetool';
  if (!has(tool) && !existsSync(tool)) return skip('AppImage', 'appimagetool not available');
  const arch = APPIMAGE_ARCH[t.arch];
  if (!arch) return skip('AppImage', `no AppImage arch for ${t.arch}`);
  const name = `Lemonit-${VERSION}-${label(t)}.AppImage`;
  const appDir = path.join(WORK, `appimage-${t.arch}`);
  await rm(appDir, { recursive: true, force: true });
  await copyTree(t.dir, appDir);
  await chmod(path.join(appDir, 'Lemonit'), 0o755);

  await writeFile(path.join(appDir, 'AppRun'), [
    '#!/bin/sh',
    'HERE="$(dirname "$(readlink -f "$0")")"',
    'export LD_LIBRARY_PATH="$HERE:$HERE/usr/lib:$LD_LIBRARY_PATH"',
    'exec "$HERE/Lemonit" "$@"',
  ].join('\n') + '\n');
  await chmod(path.join(appDir, 'AppRun'), 0o755);
  await writeFile(path.join(appDir, 'lemonit.desktop'), desktopEntry('Lemonit', { appImage: true }));
  const icon = await iconPath();
  await copyFile(icon, path.join(appDir, 'lemonit.png'));
  await copyFile(icon, path.join(appDir, '.DirIcon'));

  await mkdir(REL, { recursive: true });
  run(tool, ['--no-appstream', appDir, path.join(REL, name)], {
    // appimagetool is itself an AppImage; CI runners have no FUSE.
    env: { ...process.env, ARCH: arch, APPIMAGE_EXTRACT_AND_RUN: '1' },
  });
  await chmod(path.join(REL, name), 0o755);
  return name;
}

// ---------------------------------------------------------------- tar.gz
async function buildTarGz(t) {
  const name = `Lemonit-${VERSION}-${label(t)}.tar.gz`;
  await mkdir(REL, { recursive: true });
  // -h is deliberately NOT used: keep Electron's internal symlinks intact.
  run('tar', ['-czf', path.join(REL, name), '-C', path.dirname(t.dir), path.basename(t.dir)]);
  return name;
}

// ---------------------------------------------------------------- NSIS
/** Generate the NSIS installer script (exported so tests can inspect it). */
export function nsisScript({ srcDir, outFile, arch, version, icon }) {
  const winArch = arch === 'x64' || arch === 'arm64';
  return [
    'Unicode true',
    'SetCompressor /SOLID lzma',
    'SetCompressorDictSize 32',
    '!include "MUI2.nsh"',
    '',
    `!define PRODUCT "Lemonit"`,
    `!define VERSION "${version}"`,
    `!define PUBLISHER "Lemonit"`,
    `!define SRC "${srcDir}"`,
    '',
    `Name "${DESCRIPTION}"`,
    `OutFile "${outFile}"`,
    winArch ? 'InstallDir "$PROGRAMFILES64\\Lemonit"' : 'InstallDir "$PROGRAMFILES\\Lemonit"',
    'InstallDirRegKey HKLM "Software\\Lemonit" "InstallDir"',
    'RequestExecutionLevel admin',
    winArch ? 'ManifestSupportedOS all' : '',
    '',
    '!define MUI_ICON "${ROOT_ICON}"',
    '!define MUI_ABORTWARNING',
    '!insertmacro MUI_PAGE_DIRECTORY',
    '!insertmacro MUI_PAGE_INSTFILES',
    '!insertmacro MUI_PAGE_FINISH',
    '!insertmacro MUI_UNPAGE_CONFIRM',
    '!insertmacro MUI_UNPAGE_INSTFILES',
    '!insertmacro MUI_LANGUAGE "English"',
    '',
    'Section "Install"',
    '  SetOutPath "$INSTDIR"',
    '  File /r "${SRC}/*.*"', 
    '  WriteRegStr HKLM "Software\\Lemonit" "InstallDir" "$INSTDIR"',
    '  WriteRegStr HKLM "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lemonit" "DisplayName" "Lemonit ${VERSION}"',
    '  WriteRegStr HKLM "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lemonit" "DisplayVersion" "${VERSION}"',
    '  WriteRegStr HKLM "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lemonit" "Publisher" "${PUBLISHER}"',
    '  WriteRegStr HKLM "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lemonit" "DisplayIcon" "$INSTDIR\\Lemonit.exe"',
    '  WriteRegStr HKLM "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lemonit" "UninstallString" "$INSTDIR\\uninstall.exe"',
    '  WriteRegDWORD HKLM "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lemonit" "NoModify" 1',
    '  WriteRegDWORD HKLM "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lemonit" "NoRepair" 1',
    '  WriteUninstaller "$INSTDIR\\uninstall.exe"',
    '  CreateDirectory "$SMPROGRAMS\\Lemonit"',
    '  CreateShortCut "$SMPROGRAMS\\Lemonit\\Lemonit.lnk" "$INSTDIR\\Lemonit.exe"',
    '  CreateShortCut "$DESKTOP\\Lemonit.lnk" "$INSTDIR\\Lemonit.exe"',
    'SectionEnd',
    '',
    'Section "Uninstall"',
    '  Delete "$DESKTOP\\Lemonit.lnk"',
    '  Delete "$SMPROGRAMS\\Lemonit\\Lemonit.lnk"',
    '  RMDir "$SMPROGRAMS\\Lemonit"',
    '  RMDir /r "$INSTDIR"',
    '  DeleteRegKey HKLM "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lemonit"',
    '  DeleteRegKey HKLM "Software\\Lemonit"',
    'SectionEnd',
    '',
  ].filter((l) => l !== '').join('\n').replace(/\$\{ROOT_ICON\}/g, icon) + '\n';
}

async function buildNsis(t) {
  const labelWin = `windows-${t.arch === 'ia32' ? 'x86' : t.arch}`;
  const name = `Lemonit-${VERSION}-${labelWin}-setup.exe`;
  await mkdir(WORK, { recursive: true });
  const script = path.join(WORK, `nsis-${t.arch}.nsi`);
  await writeFile(script, nsisScript({
    srcDir: t.dir,
    outFile: path.join(REL, name),
    arch: t.arch,
    version: VERSION,
    icon: path.join(ROOT, 'electron', 'build', 'icon.ico'),
  }));
  if (!has('makensis')) return skip('Windows installer', 'makensis not installed (apt install nsis)');
  await mkdir(REL, { recursive: true });
  run('makensis', ['-V2', script]);
  return name;
}

function skip(format, why) {
  console.log(`::warning title=${format} skipped::${why}`);
  return null;
}

/** Regenerate SHA256SUMS.txt over everything currently in release-assets/. */
export async function writeChecksums(dir = REL) {
  const { createHash } = await import('node:crypto');
  const files = (await readdir(dir)).filter((f) => f !== 'SHA256SUMS.txt').sort();
  const lines = [];
  for (const f of files) {
    const full = path.join(dir, f);
    if (!(await stat(full)).isFile()) continue;
    lines.push(`${createHash('sha256').update(await readFile(full)).digest('hex')}  ${f}`);
  }
  await writeFile(path.join(dir, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
  return lines;
}

async function main() {
  const only = (process.argv.find((a) => a.startsWith('--only='))?.split('=')[1] || '').split(',').filter(Boolean);
  const want = (f) => !only.length || only.includes(f);
  const list = await targets();
  const made = [];
  await mkdir(WORK, { recursive: true });

  for (const t of list) {
    if (t.platform === 'linux') {
      for (const [key, fn] of [['deb', buildDeb], ['rpm', buildRpm], ['appimage', buildAppImage], ['targz', buildTarGz]]) {
        if (!want(key)) continue;
        try {
          const n = await fn(t);
          if (n) { made.push(n); console.log('built', n); }
        } catch (e) {
          console.log(`::error title=${key} ${t.arch} failed::${(e.message || '').replace(/\n/g, ' ').slice(0, 900)}`);
          if (process.env.STRICT_INSTALLERS === '1') throw e;
        }
      }
    } else if (t.platform === 'win32' && want('nsis')) {
      try {
        const n = await buildNsis(t);
        if (n) { made.push(n); console.log('built', n); }
      } catch (e) {
        console.log(`::error title=nsis ${t.arch} failed::${(e.message || '').replace(/\n/g, ' ').slice(0, 900)}`);
        if (process.env.STRICT_INSTALLERS === '1') throw e;
      }
    }
  }

  if (existsSync(REL)) {
    const lines = await writeChecksums();
    console.log(`\nSHA256SUMS.txt refreshed (${lines.length} assets)`);
  }
  console.log('\nInstallers built:\n' + (made.length ? made.map((m) => '  ' + m).join('\n') : '  (none)'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
