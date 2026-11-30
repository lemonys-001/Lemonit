# Desktop apps

Lemonit ships as a native desktop app for Windows, Linux and macOS — the same
web build wrapped in Electron. Grab the latest from
[GitHub Releases](https://github.com/lemonys-001/Lemonit/releases).

## Linux: one-line install

```bash
curl -fsSL https://raw.githubusercontent.com/lemonys-001/Lemonit/main/install.sh | bash
```

Or from a clone: `./install.sh`. Swap `main` for a release tag (e.g. `v1.2.0`) to
pin a version. The script:

1. detects your CPU (x86_64, aarch64, armv7l),
2. picks the best package for your system — `.deb` on Debian/Ubuntu, `.rpm` on
   Fedora/openSUSE, otherwise a portable **AppImage** or tarball in `~/.local`
   (no root needed),
3. verifies the download against the release's `SHA256SUMS.txt`,
4. installs a menu entry, an icon and a `lemonit` command.

| Option | Effect |
|--------|--------|
| `--format deb\|rpm\|appimage\|tar` | Force a format instead of auto-detecting |
| `--version v1.2.0` | Install a specific release |
| `--prefix DIR` | Base directory for user-local installs (default `~/.local`) |
| `--no-verify` | Skip the checksum check |
| `-y` | Don't prompt before system-wide changes |
| `--uninstall` | Remove Lemonit again |

> A home-directory install can't make Electron's sandbox helper setuid root, so
> its launcher passes `--no-sandbox`. The `.deb`/`.rpm` packages set the helper up
> properly in their post-install script and keep the sandbox enabled.

## Download & run

| OS | Formats | Architectures |
|----|---------|---------------|
| **Linux** | `.deb`, `.rpm`, `.AppImage`, `.tar.gz`, `.zip` | x64, arm64, arm32 |
| **Windows** | `-setup.exe` installer, portable `.zip` | x64, x86 (32-bit), arm64 |
| **macOS** | `.dmg` disk image, `.zip` | x64 (Intel), arm64 (Apple Silicon) |

Manual installation:

```bash
sudo apt install ./Lemonit-*-linux-x64.deb        # Debian/Ubuntu/Mint
sudo dnf install ./Lemonit-*-linux-x64.rpm        # Fedora/openSUSE/RHEL
chmod +x Lemonit-*-linux-x64.AppImage && ./Lemonit-*-linux-x64.AppImage
```

- **macOS** builds are unsigned. First launch: right-click → **Open**, or run
  `xattr -dr com.apple.quarantine /Applications/Lemonit.app`.
- **Windows** may show SmartScreen: **More info → Run anyway**.
- Projects and media persist across launches (stored in the app's profile).
- System packages install to `/opt/Lemonit` and put `lemonit` on your `PATH`.

## Why some targets don't exist

Chromium/Electron never produced **Windows-on-ARM32**, **32-bit-x86 Linux**, or
**32-bit / ARM32 macOS** builds, so those four cells of the OS×arch grid can't be
built by anyone. Every target that *can* exist is shipped (8 total). Desktop
packages pin **Electron 43**, the last line shipping the 32-bit runtimes.

## How the desktop shell works

The Electron main process serves the built app from a custom `lemonit://`
scheme registered as a **standard, secure** origin. That gives:

- a **stable origin** across launches → IndexedDB projects/media persist,
- a **secure context** → WebCodecs, WebGPU and the microphone work,
- **no network port and no backend** → nothing leaves the machine.

The protocol handler reads only from the bundled `dist/` and blocks path
traversal (unit-tested). External links open in your default browser.

## Building desktop packages yourself

```bash
npm run build              # web build -> dist/
npm run icons:desktop      # icon.png / icon.ico / icon.icns
npm run desktop:stage      # packages all 8 targets into desktop-out/
npm run desktop:collect    # zips + raw .wasm + SHA256SUMS -> release-assets/
npm run desktop:installers # .deb / .rpm / AppImage / tar.gz / Windows setup.exe
```

`desktop:installers` skips any format whose host tool is missing, so it is safe
to run anywhere. To build them all you need `dpkg-deb`, `rpmbuild` (`apt install
rpm`), `makensis` (`apt install nsis`) and
[appimagetool](https://github.com/AppImage/AppImageKit) on your `PATH` (or point
`APPIMAGETOOL` at it). macOS `.dmg` images are built on a macOS runner with
`hdiutil`, since that format needs macOS tooling.

`@electron/packager` cross-packages every target from one machine (it downloads
prebuilt Chromium+Node runtimes; no native compilation, no wine). Build a single
target with `node scripts/package-desktop.mjs linux-x64`.

## The release pipeline

`.github/workflows/release.yml` builds, tests, packages all targets, and
publishes a GitHub Release containing:

- one `.zip` per desktop target (8 targets),
- Linux `.deb`, `.rpm`, `.AppImage` and `.tar.gz` for x64 / arm64 / arm32,
- Windows `-setup.exe` installers for x64 / x86 / arm64,
- macOS `.dmg` disk images for Intel and Apple Silicon (built in a parallel
  macOS job, because `hdiutil` only exists there),
- the **raw `.wasm` modules** (`ffmpeg-core.wasm` + glue,
  `ort-wasm-simd-threaded.jsep.wasm`, `rnnoise.wasm`),
- the self-hostable **web build** zip,
- `SHA256SUMS.txt` covering every asset.

`.github/workflows/android.yml` adds the Android `.apk` to the same release.

Trigger it by pushing a version tag (`git tag v1.2.0 && git push origin v1.2.0`)
or from the Actions tab.

## Reusing the WebAssembly modules

The raw `.wasm` files attached to each release are reusable outside Lemonit:

- **`ffmpeg-core.wasm`** needs its **`ffmpeg-core.js`** glue (also attached).
  Load it with `@ffmpeg/ffmpeg`'s `FFmpeg.load({ coreURL, wasmURL })`, or boot it
  directly in a worker. `scripts/test-wasm.mjs` shows a minimal Node boot
  (worker shims + `wasmBinary`).
- **`ort-wasm-simd-threaded.jsep.wasm`** is the ONNX Runtime Web binary used by
  transformers.js; point ORT's `wasmPaths` at it.
- **`rnnoise.wasm`** is the Jitsi RNNoise build; load it via its JS wrapper.

To rebuild FFmpeg with different codecs, see the
[README](https://github.com/lemonys-001/Lemonit#the-wasm-modules) — it documents
the `ffmpeg.wasm` Emscripten build and where to drop the output.
