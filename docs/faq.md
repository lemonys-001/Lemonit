# FAQ & troubleshooting

## Is it really free? Is there a watermark?

Yes, completely free (MIT licensed), and **no watermark** on any export. There
are no accounts, subscriptions or paywalls.

## Which browsers work? {#browsers}

| Browser | Editing & preview | Export | AI |
|---------|-------------------|--------|-----|
| Chrome / Edge 113+ | ✅ full | ✅ WebCodecs GPU + wasm fallback | ✅ WebGPU or wasm |
| Chrome Android 113+ | ✅ touch UI | ✅ WebCodecs where supported | ✅ wasm |
| Safari 16.4+ / iOS 16.4+ | ✅ | ✅ WebCodecs or wasm fallback | ✅ wasm (WebGPU 18+) |
| Firefox 130+ | ✅ | ✅ WebCodecs (H.264 may use wasm) | ✅ wasm |

Requirements: WebAssembly + WebGL2 (universal above). Accelerators degrade
gracefully: **WebCodecs → FFmpeg.wasm**, **WebGPU → ONNX wasm CPU**.

## Do I need to install anything?

No. Open the site and edit. To use it **offline**, install it as an app (the ⬇
button in the top bar, or your browser's install / "Add to Home Screen"). Native
desktop builds are also available — see [Desktop](desktop.html).

## Privacy {#privacy}

**Your media never leaves your device.** Decoding, editing, encoding and AI all
run locally. The only network requests are:

1. loading the app itself (and its `.wasm` engines), and
2. downloading AI model weights **once** from Hugging Face (then cached).

There is no analytics, no telemetry, no account, no upload. Exported files are
generated on-device and saved straight to your downloads.

## Where are my projects stored?

In the browser's **IndexedDB** (or the desktop app's profile). They autosave as
you edit. Use **Projects → Export current** to write a portable `.lemonit` file
(includes the media) for backup or moving between devices. Clearing site data
will remove locally stored projects, so export important work.

## Troubleshooting {#troubleshooting}

### "WebGL unavailable" on a phone, but WebGL test sites work {#mobile-webgl}

Fixed in **v1.2.0** — update (or hard-refresh) and the preview will work. The
compositor shader declared a variable called `half`, which is a *reserved word*
in GLSL ES 3.00. Desktop drivers accepted it; many phone GPUs rejected the
shader, so the renderer failed to start and the app blamed WebGL even though
WebGL itself was fine. Every shader is now linted for reserved words in CI.

If you still see a GPU message, the preview area now shows the **real** reason
and the GPU name, with a **Retry** button:

- *"The graphics context was lost"* — the OS reclaimed the GPU (common when
  switching apps). It usually restores itself; Retry rebuilds the canvas.
- *"The browser refused a WebGL2 context"* — hardware acceleration is off or the
  driver is blocklisted. Check `chrome://gpu`, enable hardware acceleration, and
  update Chrome / Android System WebView.
- *"Shader … was rejected by the GPU driver"* — press **Technical details** and
  report it with the GPU name; the editor already retries with a
  compatibility variant automatically.

Only the live preview needs the GPU — importing, editing and exporting still
work.

**The preview is black.**
See [the GPU section above](#mobile-webgl) — the preview area now names the exact
cause. If the context was lost it recovers on its own or with Retry; if WebGL2 is
genuinely missing, update the browser or use the desktop app, which bundles a
known-good Chromium.

**Export is very slow.**
The wasm engine is single-threaded. Use **Auto** engine (WebCodecs when
available), lower the resolution to 1080p, or use the desktop app. Long 4K
exports on low-end phones are the slowest case.

**WebCodecs unavailable.**
Some browsers/codecs aren't supported; Lemonit automatically falls back to
FFmpeg.wasm. The Export panel shows which engine will be used.

**AI model won't download / fails.**
Check your connection for the first download. After it's cached, AI works
offline. If WebGPU init fails, Lemonit falls back to wasm CPU automatically.
Manage or re-download models in the **Models** dialog.

**Background removal says "limited to 25s".**
Per-frame AI is expensive; trim the clip to ≤ 25s first, or split it.

**Microphone not working (voiceover).**
Grant mic permission when prompted. On the web it requires HTTPS (or localhost).
The desktop app grants it automatically.

**"Out of memory" on huge files.**
Create a **proxy** for large videos (library card menu) to keep editing smooth;
the original is used for export. Export in shorter ranges if needed.

**macOS won't open the app.**
Unsigned builds are quarantined: right-click → Open, or
`xattr -dr com.apple.quarantine Lemonit.app`.

## Known limits

- The wasm FFmpeg core is single-threaded (works everywhere, slower than GPU).
- WebM uses VP8 in wasm (VP9 via WebCodecs where supported).
- GIF is capped at 15 fps / 128 colors.
- Per-frame AI background removal is limited to 25s clips.

## Getting help

Open an issue on [GitHub](https://github.com/lemonys-001/Lemonit/issues). Include
your browser/OS, the steps to reproduce, and any console errors.
