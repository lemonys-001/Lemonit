# Desktop apps

Lemonit ships as a native desktop app for Windows, Linux and macOS — the same
web build wrapped in Electron. Grab the latest from
[GitHub Releases](https://github.com/lemonys-001/Lemonit/releases).

## Download & run

| OS | Architectures | Run |
|----|---------------|-----|
| **Windows** | x64, x86 (32-bit), arm64 | unzip → `Lemonit.exe` |
| **Linux** | x64, arm64, arm32 | unzip → `./Lemonit` |
| **macOS** | x64 (Intel), arm64 (Apple Silicon) | unzip → `Lemonit.app` |

- **macOS** builds are unsigned. First launch: right-click → **Open**, or run
  `xattr -dr com.apple.quarantine Lemonit.app`.
- **Windows** may show SmartScreen: **More info → Run anyway**.
- Projects and media persist across launches (stored in the app's profile).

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
```

`@electron/packager` cross-packages every target from one machine (it downloads
prebuilt Chromium+Node runtimes; no native compilation, no wine). Build a single
target with `node scripts/package-desktop.mjs linux-x64`.

## The release pipeline

`.github/workflows/release.yml` builds, tests, packages all targets, and
publishes a GitHub Release containing:

- one `.zip` per desktop target,
- the **raw `.wasm` modules** (`ffmpeg-core.wasm` + glue,
  `ort-wasm-simd-threaded.jsep.wasm`, `rnnoise.wasm`),
- the self-hostable **web build** zip,
- `SHA256SUMS.txt`.

Trigger it by pushing a version tag (`git tag v1.0.1 && git push origin v1.0.1`)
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
