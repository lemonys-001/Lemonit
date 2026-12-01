# Licensing

Lemonit is **free and open source software, GPL-3.0-or-later**. There are no
paywalls, no watermark, no accounts and no tracking. This document explains the
license choice and the obligations that come with the pieces we bundle.

## Why GPL-3.0-or-later (and not MIT / Apache-2.0)

The decisive factor is **FFmpeg**. The app ships a self-hosted FFmpeg WebAssembly
build (`@ffmpeg/core`) configured `--enable-gpl` with the **x264** and **x265**
encoders. Those encoders are GPL-2.0-or-later, and FFmpeg as a whole becomes GPL
when they are enabled. A combined work that links GPL code must itself be
distributed under the GPL. Choosing MIT or Apache-2.0 for Lemonit would not
remove that obligation — the FFmpeg portion would still be GPL, and shipping a
permissively-licensed app around a GPL core would be misleading and legally
fragile.

| Option | Pro | Con for Lemonit |
|---|---|---|
| **GPL-3.0-or-later** ✅ | Matches the bundled GPL FFmpeg; keeps derivatives free; patent grant (GPLv3 §11) | Derivatives must stay GPL; some companies avoid GPL |
| MIT / Apache-2.0 | Maximally permissive, easy for commercial reuse | Cannot honestly cover the GPL FFmpeg build; would require stripping x264/x265 and shipping an LGPL build, losing H.264/H.265 export |
| LGPL build of FFmpeg | Would allow a permissive app | The bundled core is **not** LGPL — it is `--enable-gpl`. Relicensing would mean rebuilding FFmpeg without x264/x265 |

We chose the honest option: **GPL-3.0-or-later**, which is compatible with the
GPL-2.0-**or-later** FFmpeg build (the "or later" lets the combination upgrade to
v3). If a future build drops the GPL encoders and uses an LGPL FFmpeg, the app
license could be revisited — but that is a deliberate trade of features for
permissiveness, not a paperwork change.

### What this means for you

- **Using** Lemonit (web, desktop, Android) is unrestricted and free.
- **Modifying and redistributing** it: you must keep it GPL-3.0-or-later, include
  the source (or an offer of source), and preserve the license and notices.
- **Your projects and exported media are yours.** The GPL covers the *software*,
  not the videos, photos or audio you create with it. No output is encumbered.

## Third-party code

Every npm dependency is audited in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md),
generated reproducibly by `npm run licenses`. All 531 installed packages are
GPL-3.0-compatible (permissive, Apache-2.0, LGPL, MPL-2.0, or free-culture data).
No AGPL, SSPL, source-available or non-commercial code is bundled.

The FFmpeg build's constituent libraries (x264, x265, libvpx, libopus, freetype,
fribidi, libass, zimg, …) are listed there with their licenses.

## AI models

Models are **downloaded on first use** from Hugging Face and cached offline; they
are not part of the repository or the app bundle, so their licenses do not
relicense Lemonit. Each is documented in `THIRD_PARTY_LICENSES.md` and shown in
the AI tab:

- Whisper — MIT
- MODNet — Apache-2.0
- SpeechT5 — MIT
- RNNoise — BSD-3-Clause

AI-generated media is labelled in export metadata (a readable provenance
declaration, not C2PA). See `docs/ai.md`.

## Bundled creative assets

Fonts, sound effects, LUTs and icons are all free to redistribute. Per-asset
detail is in [`ASSETS_LICENSES.md`](ASSETS_LICENSES.md):

- **Inter** font — SIL Open Font License 1.1
- **Sound effects** — synthesised by Lemonit's own code, released CC0
- **Generated LUTs** — CC0
- **App icons** — original Lemonit artwork, CC0

## Patents (H.264 / H.265 / AAC)

Some codecs are covered by patents in certain jurisdictions. Lemonit keeps these
**optional and system-provided** rather than requiring them:

- The bundled FFmpeg can encode H.264/H.265/AAC, but royalty-free alternatives
  (VP8/VP9, AV1 via WebCodecs, Opus, Vorbis, FLAC) are always offered and are the
  recommended defaults for open distribution.
- The export panel flags which formats are patent-encumbered.
- MP3 patents expired in 2017; MP3 is treated as royalty-free.

See [`docs/codecs.md`](docs/codecs.md) for the full codec matrix, the exact FFmpeg
configure string, and the patent notes per format.

## Contributing

By contributing you agree your contribution is licensed GPL-3.0-or-later. See
[`CONTRIBUTING.md`](CONTRIBUTING.md). We do not require a CLA; the GPL covers
contributions inbound = outbound.
