# 🍋 Lemonit

**A free, local-first video & photo editor with on-device AI that runs entirely in your browser.**
No backend. No accounts. No uploads. No watermark. Install it as an app on desktop, Android and iOS, and keep editing even when you're offline.

> **v1.3** adds **wide format support** (MKV/AVI/ProRes/HEVC/RAW/PSD/SVG/Lottie import, AV1/VP9/Opus/ProRes/FLAC/PDF export, VFR/rotation/HDR auto-fix, XML/EDL/FCPXML/CapCut/VN interchange, SRT/VTT/ASS subtitles), **data safety** (crash recovery, restart-surviving undo, local backups, media relink, storage cleaner, low-end/battery/thermal modes), a full **settings panel** (accessibility, shortcut rebinding, 6-language switcher with RTL, opt-in privacy controls), and **GPL-3.0 licensing** with a complete dependency + asset audit.
>
> **v1.2** fixes the **mobile preview** (a reserved GLSL word broke the shader on phone GPUs), recovers from GPU resets, and adds a **Linux install script** plus **.deb / .rpm / AppImage / tar.gz**, **Windows installers** and **macOS .dmg** builds.
>
> **v1.1** adds a full **photo editor** (adjust, crop, looks, AI cutout & auto-enhance, PNG/JPEG/WebP export), **auto color** for video, smoother **object tracking**, a refined **mobile/touch** experience, and an **Android APK** that works offline and checks for updates in-app.

### 🐧 Install on Linux

```bash
curl -fsSL https://raw.githubusercontent.com/lemonys-001/Lemonit/main/install.sh | bash
```

Detects your CPU, picks `.deb` / `.rpm` / AppImage / tarball, verifies the SHA-256,
and adds a menu entry plus a `lemonit` command. No root needed for the portable
formats. `./install.sh --uninstall` removes it. See [Desktop apps](docs/desktop.md).

> Replace `main` with a release tag (e.g. `v1.2.0`) to pin the installer to a
> specific version.


### 🌐 Live app & docs

- **Editor:** https://lemonys-001.github.io/Lemonit/
- **Documentation:** https://lemonys-001.github.io/Lemonit/docs/
- **Desktop + Android downloads:** https://github.com/lemonys-001/Lemonit/releases
- **Android APK:** `Lemonit-<version>.apk` on the [latest release](https://github.com/lemonys-001/Lemonit/releases/latest) — see [Android app](docs/android.md)

The hosted editor serves its `.wasm` engines (FFmpeg, ONNX Runtime, RNNoise)
statically and works offline after the first load. The documentation site is
built from [`docs/`](docs/) and deployed alongside the app on GitHub Pages.

---

## Features

### Core editing
- **Multi-track timeline** — video, audio, text and overlay tracks; drag & drop reorder, cross-track moves, trim handles, snapping, Ctrl+wheel / pinch zoom.
- **Non-destructive** — every edit is a JSON operation on the project; source media is never modified. 80-step undo/redo.
- **Trim · split · merge · ripple delete · duplicate · freeze frame · detach audio**.
- **Speed** (0.1×–4×), **reverse**, **keyframe animation** (position, scale, rotation, opacity, volume) with easing.
- **Crop / rotate / flip / scale**, aspect presets (16:9, 9:16, 1:1, 4:5), PiP via overlay tracks.
- **Transitions** — crossfade, fade-to-black/white, wipes, slides, circle, zoom, pixelize.
- **Filters & color grading** — one-click looks, exposure, contrast, saturation, temperature, tint, gamma, RGB **curves editor**, vignette, blur, sharpen, **.cube LUT import**.
- **Chroma key** (green screen), **masks** (rect/ellipse + feather + invert), **blend modes**.
- **Text & captions** — styled presets, fonts, outline/background/shadow, animations (fade, rise, pop, typewriter, slide), emoji stickers.
- **Audio** — volume, fades, 3-band EQ, waveform display, voiceover recording, music/SFX import.
- **Autosave** to IndexedDB, project library, **.lemonit** project export/import (ZIP with media), **SRT** caption export.

### Photo editor (v1.1)
- **Video / Photo mode switch** in the top bar; a dedicated, non-destructive photo workspace with its own undo history and per-photo autosave.
- **Adjust** — exposure, contrast, gamma, saturation, temperature, tint, sharpen, blur, vignette and per-channel **RGB curves**.
- **Crop** — aspect presets (1:1, 4:5, 5:4, 3:2, 2:3, 16:9, 9:16), 90° rotate, flip H/V, **straighten** (auto-cover), manual edge trim.
- **Looks** — one-tap presets + histogram **Auto** enhance.
- **AI** — background removal → transparent PNG cutout, and model-free auto-enhance.
- **Export** — PNG / JPEG / WebP, quality control, 0.25×–4× **scale/upscale**, JPEG flatten background.
- Reuses the **same WebGL renderer** as video, so preview and export are pixel-identical. Hold-to-compare original.

### Export
- **MP4** (H.264/AAC), **WebM** (VP8/Opus, alpha supported), **GIF** (two-pass palette), **MP3**.
- 480p → **4K**, adjustable fps (12–60) and bitrate, quality presets, social aspect presets, whole-timeline or selection range.
- **WebCodecs + GPU acceleration** where available, with a full **FFmpeg.wasm fallback** — the same WebGL renderer draws preview and export, so what you see is what you get.
- No watermark, ever.

### On-device AI (offline after first download)
| Feature | Engine |
|---|---|
| Auto captions (99 languages) + SRT | Whisper tiny/base via transformers.js |
| Background removal / person cutout | MODNet |
| Noise suppression / voice cleanup | RNNoise (bundled wasm) |
| Text-to-speech voiceover | SpeechT5 |
| Scene detection (auto-split) | histogram analysis, model-free |
| Silence removal (ripple) | RMS analysis, model-free |
| Auto reframe to 9:16 | motion-centroid tracking, model-free |
| Object tracking for text/stickers/overlays | patch correlation + smoothing, model-free |
| Auto color (exposure/contrast/cast) | histogram analysis, model-free |
| Photo background removal → transparent PNG | MODNet |
| Photo auto-enhance | histogram analysis, model-free |
| Upscale 2× + sharpen | FFmpeg lanczos + unsharp |
| Stabilization | FFmpeg deshake |

Models run on **WebGPU** when available (fp16) and fall back to **wasm CPU** (q8). Weights are cached by the browser after the first download — the **Model Manager** lets you pick sizes, pre-download, delete, and see storage usage. All inference happens in Web Workers; the UI never freezes.

---

## Run it

Requires **Node 20+**.

```bash
npm install        # also copies the FFmpeg wasm core into public/ffmpeg
npm run dev        # dev server on http://localhost:5173
```

Production build + local preview:

```bash
npm run build      # type-check + Vite build + service worker generation
npm run preview    # serve dist/ on http://localhost:4173
```

Deploy `dist/` to any static host (GitHub Pages, Netlify, Cloudflare Pages, IPFS…). `base: './'` means it works under any sub-path. Serve over **HTTPS** (or localhost) — service workers, WebCodecs, WebGPU and the microphone all require a secure context.

### Tests

```bash
npm run test:wasm     # boots the real FFmpeg wasm core in Node, probes filters/encoders
npm run test:graphs   # ↑ plus 22 end-to-end export-graph encodes (transitions, overlays, GIF, MP3…)
npm run test:store    # 20 state-machine tests: undo/redo, split, ripple, keyframes, tracks
npm run test:serve    # 16 tests: desktop lemonit:// protocol handler (MIME, traversal guard, SPA)
npm run test:photo    # 55 tests: photo geometry, histogram/auto-color, tracking, photo store
npm run test:update   # 26 tests: native version compare + GitHub update check (mocked)
npm run test:native   # 31 tests: Android file saving (chunking, base64, fallback)
npm run test:gpu      # 43 tests: GLSL ES portability lint, context fallback ladder, sampler wiring
npm run test:a11y     # 188 tests: WCAG AA contrast, focus ring, 24/44px targets, dialogs, keyboard guards, undefined tokens, deploy config
npm run test:installers  # 129 tests: .deb/.tar.gz via dpkg-deb + RPM spec + NSIS script
npm run test:installsh   # 26 tests: install.sh end-to-end against a fixture server
```

556 assertions in total.

### Regenerate PWA icons

```bash
npm run icons      # sharp renders the lemon mark into public/icons/*
```

---

## Desktop apps & releases

Lemonit also ships as a native desktop app (the same web build wrapped in
Electron). The desktop shell serves the app from a custom `lemonit://` secure
origin, so IndexedDB projects persist across launches and WebCodecs / WebGPU /
microphone all work — with **no network port and no backend**.

### Supported targets

| OS | x86_64 | x86 (32-bit) | ARM64 | ARM32 | Formats |
|----|:------:|:------------:|:-----:|:-----:|---------|
| Windows | ✅ | ✅ | ✅ | — | `-setup.exe` installer, portable `.zip` |
| Linux | ✅ | — | ✅ | ✅ | `.deb`, `.rpm`, `.AppImage`, `.tar.gz`, `.zip` |
| macOS | ✅ | — | ✅ | — | `.dmg`, `.zip` |

Eight targets total. The empty cells don't exist: Chromium/Electron never
produced Windows-on-ARM32, 32-bit-x86 Linux, or 32-bit/ARM32 macOS builds.
Desktop packages pin **Electron 43** (the last line shipping the 32-bit runtimes).

### Build desktop packages locally

```bash
npm run build                 # web build -> dist/
npm run icons:desktop         # icon.png / icon.ico / icon.icns
npm run desktop:stage         # packages all 8 targets into desktop-out/
npm run desktop:collect       # zips + raw .wasm + SHA256SUMS -> release-assets/
npm run desktop:installers    # .deb / .rpm / AppImage / tar.gz / Windows setup.exe
```

`desktop:installers` skips formats whose host tool is missing (`rpmbuild`,
`makensis`, `appimagetool`), so it runs anywhere. macOS `.dmg` images are built on
a macOS runner with `hdiutil`.

`@electron/packager` cross-packages every target from one machine (it downloads
prebuilt Chromium+Node runtimes; no native compilation, no wine). To build a
single target: `node scripts/package-desktop.mjs linux-x64`.

### Automated releases (GitHub Actions)

`.github/workflows/release.yml` builds, tests, packages all targets, and
publishes a GitHub Release with the archives **plus the raw `.wasm` modules**
(`ffmpeg-core.wasm` + glue, `ort-wasm-simd-threaded.jsep.wasm`, `rnnoise.wasm`)
and a `SHA256SUMS.txt`. Trigger it by pushing a version tag:

```bash
git tag v1.0.0
git push origin v1.0.0
```

…or run it manually from the Actions tab (`workflow_dispatch`). macOS builds
are unsigned — right-click → Open the first launch (or
`xattr -dr com.apple.quarantine Lemonit.app`).

---

## Android app (offline APK)

Lemonit also ships as a native **Android APK** — the same editor wrapped in a
Capacitor WebView, with the app **and all three `.wasm` engines bundled inside
the package**. It needs no server and no connection to edit, render or export.

- **Install:** download `Lemonit-<version>.apk` from the
  [latest release](https://github.com/lemonys-001/Lemonit/releases/latest), open
  it on your phone, allow "install unknown apps" once, tap Install.
  Requires **Android 6.0+ (API 23)**.
- **Offline:** UI, FFmpeg encode/decode, ONNX Runtime, RNNoise, projects and the
  documentation are all in the APK. Only the optional AI **model weights**
  download once, then cache on-device. The web service worker is intentionally
  disabled in the APK so updates can't be masked by stale caches.
- **Updates in-app:** the app checks GitHub Releases on launch and shows an
  *Update available* banner, plus a permanent **`vX.Y.Z · Updates`** chip for
  manual checks. Download installs over the existing app and keeps your projects.
- **Exports** are written to **Documents/Lemonit** on the device (media-scanned,
  so they appear in the gallery), with an app-folder fallback on older Android —
  the WebView has no browser download handler, so the app saves files natively.
- **Permissions:** `INTERNET` (models + update check), microphone for voiceover,
  and legacy storage only on Android 10 and older. No camera, no location.

```bash
npm run android:apk      # build web app → cap sync → gradlew assembleRelease
npm run android:sync     # rebuild web assets into android/
npm run icons:android    # regenerate launcher icons
npx cap open android     # open in Android Studio
```

Needs Node 22, **JDK 21** and Android SDK 35. In CI,
`.github/workflows/android.yml` builds the APK on a `v*` tag (or manual dispatch)
and attaches it to the matching release. Full guide: [`docs/android.md`](docs/android.md).

---

## The wasm modules

Lemonit ships **prebuilt wasm** — you don't need Emscripten or Rust to build or run it:

| Module | Source | How it gets here |
|---|---|---|
| `public/ffmpeg/core/ffmpeg-core.{js,wasm}` (~31 MB) | [`@ffmpeg/core`](https://www.npmjs.com/package/@ffmpeg/core) (single-threaded build of FFmpeg 6 with x264, vpx, lame, opus, freetype…) | `scripts/copy-ffmpeg.mjs` runs on `npm install` and copies it from `node_modules` |
| ONNX Runtime Web (~21 MB) | bundled inside `@huggingface/transformers` | Vite emits it into `dist/assets/`; the service worker caches it on first use |
| RNNoise (~112 KB) | `@jitsi/rnnoise-wasm` | imported with Vite `?url`, emitted as an asset |

**Why single-threaded FFmpeg?** The multi-threaded core needs `SharedArrayBuffer`, which requires COOP/COEP headers that most static hosts (and iOS Safari embeds) won't send. The ST core works everywhere; heavy lifting is chunked in workers and accelerated by WebCodecs/WebGPU when present.

**Building FFmpeg yourself** (optional — only if you want different codecs):

```bash
git clone https://github.com/ffmpegwasm/ffmpeg.wasm
cd ffmpeg.wasm && ./build.sh   # needs Emscripten SDK; see their README
# then replace public/ffmpeg/core/ffmpeg-core.{js,wasm} with your build
```

The Node test harness (`scripts/test-wasm.mjs`) documents exactly how the core is booted outside a browser (worker shims + `wasmBinary`), which is also a useful reference for custom integrations.

---

## Browser compatibility

| Browser | Editing & preview | Export | AI |
|---|---|---|---|
| **Chrome / Edge 113+** (desktop) | ✅ full | ✅ WebCodecs GPU + wasm fallback | ✅ WebGPU (fast) or wasm |
| **Chrome Android 113+** | ✅ touch UI, pinch zoom, bottom sheets | ✅ WebCodecs where supported | ✅ wasm (WebGPU on flagship devices) |
| **Safari 16.4+ / iOS 16.4+** | ✅ | ✅ WebCodecs (Safari 16.4+) or wasm fallback | ✅ wasm (WebGPU in Safari 18+ / iOS 18+) |
| **Firefox 130+** | ✅ | ✅ WebCodecs (H.264 may fall back to wasm) | ✅ wasm |

Requirements: WebAssembly + WebGL2 (universal in the above). Optional accelerators degrade gracefully: **WebCodecs** → FFmpeg.wasm export; **WebGPU** → ONNX wasm CPU; **IndexedDB persistence** is requested but not required. Install as a PWA via the browser's install button / the ⬇ button in the top bar (iOS: Share → Add to Home Screen).

Known limits: the wasm core is single-threaded, so very long 4K exports are slow on low-end phones — use the WebCodecs engine (Auto picks it when available) or export at 1080p. VP9 wasm encoding is disabled (memory); WebM uses VP8, or VP9 via WebCodecs where supported.

---

## Architecture

```
src/
├── types.ts               # shared data model (Project → Tracks → Clips, Assets)
├── state/store.ts         # zustand store; commit() = undoable project mutations
├── db.ts / db-lut.ts      # IndexedDB: media blobs, projects, waveforms, LUTs
├── lib/                   # defaults, presets, keyframe math, high-level actions
├── engine/
│   ├── media.ts           # import, probe, thumbnails, waveforms, proxies
│   ├── renderer.ts        # WebGL2 compositor: color, curves, LUT, chroma, masks,
│   │                      #   blends, transitions — used by BOTH preview & export
│   ├── shaders.ts         # GLSL sources
│   ├── player.ts          # realtime playback clock + audio graph
│   ├── audioRender.ts     # OfflineAudioContext mix (volume/fades/EQ/keyframes)
│   ├── exporter.ts        # WebCodecs → mp4-muxer/webm-muxer, or FFmpeg fallback
│   ├── exportGraph.ts     # pure builder: project → FFmpeg filter_complex graph
│   ├── ffmpeg.ts          # lazy FFmpeg.wasm singleton (worker)
│   └── projectIO.ts       # .lemonit ZIP, SRT export
├── ai/
│   ├── worker.ts          # Whisper / MODNet / SpeechT5 in a dedicated worker
│   ├── aiClient.ts        # RPC client + audio extraction helpers
│   ├── rnnoise.ts         # noise suppression worker wrapper
│   ├── vision.ts          # model-free scene/silence/reframe/tracking analysis
│   ├── bake.ts            # FFmpeg bakes: stabilize, upscale, bg-removal → alpha WebM
│   └── models.ts          # model registry, variants, cache management
├── components/            # React UI: timeline, preview, inspector, dock panels…
├── hooks/                 # keyboard shortcuts, autosave
└── styles/app.css         # design system, dark/light, responsive ≤860px
```

**Design rules**
- The project is plain JSON; the timeline never touches pixels. Undo = snapshot swap.
- One renderer for preview and export ⇒ WYSIWYG. Effects that FFmpeg can't express per-frame (keyframed transforms, animated text, exotic blends) are pre-baked to PNG sequences/alpha WebM by the same renderer, then composited by the export graph.
- All heavy work (decode, encode, AI) runs in workers; the main thread only draws and handles input.
- Everything is cached: app shell (precache), FFmpeg core + ONNX runtime (CacheFirst), model weights (CacheFirst + transformers.js cache), media (IndexedDB).

## License

**GPL-3.0-or-later** — free and open source, no paywalls, no watermark, no
accounts, no tracking. The bundled FFmpeg is a GPL build (`--enable-gpl` with
x264/x265), so the combined work is GPL; see [`LICENSING.md`](LICENSING.md) for
the full rationale and the GPL-vs-MIT/Apache trade-off.

- [`LICENSE`](LICENSE) — GPL-3.0 text
- [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) — every dependency audited
  for GPL-3.0 compatibility (reproducible via `npm run licenses`), plus the FFmpeg
  constituent libraries and AI model licenses
- [`ASSETS_LICENSES.md`](ASSETS_LICENSES.md) — per-asset licenses (OFL Inter font,
  CC0 sound effects / LUTs / icons)
- [`docs/codecs.md`](docs/codecs.md) — codec matrix, FFmpeg configure string, and
  H.264/H.265/AAC patent notes (encumbered codecs are kept optional)

Your projects and exported media are **yours** — the license covers the software,
not what you create with it.

## Community

- [`CONTRIBUTING.md`](CONTRIBUTING.md) — setup, checks, translations, good first issues
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) — Contributor Covenant 2.1
- [`ROADMAP.md`](ROADMAP.md) — public, community-driven roadmap
- [Issue templates](.github/ISSUE_TEMPLATE) · [Pull request template](.github/PULL_REQUEST_TEMPLATE.md)
- Optional [Support the project](https://github.com/sponsors/lemonys-001) link —
  never a nag screen, never unlocks features (there is nothing to unlock).
