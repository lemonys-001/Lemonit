# Licensing & your rights

Lemonit is **free and open source** under **GPL-3.0-or-later**. No paywalls, no
watermark, no accounts, no tracking.

## The short version

- **Use it freely.** Web, desktop and Android, for personal or commercial work.
- **Your exports are yours.** The license covers the software, not the videos,
  photos or audio you make. Nothing you create is encumbered or watermarked.
- **Share changes openly.** If you redistribute a modified Lemonit, keep it
  GPL-3.0-or-later and provide the source.
- **No required cloud.** Editing and AI run on your device. Backups are local;
  exporting a `.lemonit` file to your own storage is always available.

## Why GPL?

The bundled FFmpeg is a **GPL build** (it includes the x264/x265 encoders), so the
combined app must be GPL. A permissive MIT/Apache license could not honestly cover
that build. The full reasoning and the trade-off table are in
[`LICENSING.md`](https://github.com/lemonys-001/Lemonit/blob/main/LICENSING.md).

## What's inside, license-wise

| Piece | License |
|---|---|
| Lemonit source | GPL-3.0-or-later |
| npm dependencies (531 audited) | All GPL-3.0-compatible — see `THIRD_PARTY_LICENSES.md` |
| FFmpeg + x264/x265 | GPL-2.0-or-later |
| Inter font | OFL-1.1 |
| Sound effects, generated LUTs, icons | CC0 |
| AI models (Whisper, MODNet, SpeechT5, RNNoise) | MIT / Apache-2.0 / MIT / BSD-3-Clause — downloaded on demand |

Details: [`THIRD_PARTY_LICENSES.md`](https://github.com/lemonys-001/Lemonit/blob/main/THIRD_PARTY_LICENSES.md)
and [`ASSETS_LICENSES.md`](https://github.com/lemonys-001/Lemonit/blob/main/ASSETS_LICENSES.md).

## Patents

H.264/H.265/AAC are patent-encumbered in some regions and are kept **optional**;
royalty-free formats (VP9/AV1/Opus/FLAC) are always offered and recommended for
open distribution. See [codecs](codecs.html).

## Privacy

No telemetry by default. Crash reports are **opt-in** and show you the exact
payload (version, browser, project shape — never your media or file names) before
anything is sent, as a prefilled GitHub issue you control. The update checker is
opt-in too. See the **Privacy** tab in Settings.

## Support the project

Supporting Lemonit is entirely optional and never unlocks features — there is
nothing to unlock. If you'd like to help, see the
[Support link](https://github.com/sponsors/lemonys-001) in Settings → About. No
nag screens, ever.
