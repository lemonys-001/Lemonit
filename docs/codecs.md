# Codecs, FFmpeg build & patents

Lemonit imports and exports a wide range of formats using two engines: the
browser's own **WebCodecs** (hardware-accelerated, no download) and a self-hosted
**FFmpeg WebAssembly** build at `/ffmpeg` (no network, no server). This page
documents exactly what the bundled FFmpeg can do, which codecs are
patent-encumbered, and how colour and frame-rate problems are fixed.

## The bundled FFmpeg build

| | |
|---|---|
| Package | `@ffmpeg/core` **0.12.10** |
| FFmpeg version | **6.0** |
| Threading | **single-thread** — no `SharedArrayBuffer`, so no COOP/COEP headers are needed and it works on GitHub Pages |
| License | **GPL-2.0-or-later** (built `--enable-gpl` with libx264 and libx265) |
| Programs | `--disable-programs` — there is **no ffprobe**; metadata is read from the `ffmpeg -i` banner |

Configure flags:

```
--enable-gpl --enable-libx264 --enable-libx265 --enable-libvpx
--enable-libmp3lame --enable-libtheora --enable-libvorbis
--enable-libopus --enable-zlib --enable-libwebp
--enable-libfreetype --enable-libfribidi --enable-libass --enable-libzimg
-O3 -msimd128 --disable-programs --disable-pthreads --disable-autodetect
```

**Present:** x264, x265, HEVC decode, ProRes (`prores_ks`), FFV1, WebP, VP8,
Theora, Vorbis, MP3, `zscale`/`tonemap` (HDR→SDR), `drawtext`, `lut3d`, EXR, PSD.

**Absent:** libaom / libsvtav1 / libdav1d (**no AV1 encode/decode in FFmpeg**),
libde265, librsvg (SVG is rasterised by the browser instead), pthreads.

> Because x264/x265 are enabled this is a **GPL** build, not LGPL. That is why
> Lemonit is GPL-3.0-or-later. See [licensing](licensing.html).

## Export formats

| Format | Engine | Codec | Patent status |
|---|---|---|---|
| MP4 | WebCodecs / FFmpeg | H.264 (`avc1` / libx264) | **Encumbered** — see below |
| WebM (VP8) | WebCodecs / FFmpeg | VP8 | Royalty-free |
| WebM (VP9) | WebCodecs only | VP9 | Royalty-free; FFmpeg falls back to VP8 |
| MP4 (AV1) | WebCodecs only | AV1 | Royalty-free; needs a browser AV1 encoder |
| MOV (ProRes 422) | FFmpeg | `prores_ks` | Intermediate codec; large files |
| Animated GIF | FFmpeg | two-pass palette | Royalty-free; no audio, 256 colours |
| MP3 | FFmpeg | libmp3lame | Patents expired 2017 |
| WAV | Canvas / FFmpeg | PCM s16le | Royalty-free, lossless |
| FLAC | FFmpeg | FLAC | Royalty-free, lossless |
| Ogg | FFmpeg | **Vorbis** | Royalty-free (this core's libopus wrapper faults on stereo 48 kHz; use Opus/WebM for Opus) |
| Opus (WebM) | WebCodecs | Opus | Royalty-free, best quality per bit |
| M4A | FFmpeg | AAC | **Encumbered** — see below |
| PNG sequence (ZIP) | Canvas | PNG | Lossless, one file per frame + manifest |
| JPEG sequence (ZIP) | Canvas | MJPEG | One file per frame + manifest |
| PNG still | Canvas | PNG | The frame at the playhead |
| PDF | Canvas | embedded JPEG/PNG | One page per frame, for storyboards |

Sequences are capped at 1800 frames and PDF at 60 pages / 2 fps to stay within
browser memory; the manifest tells you if a render was truncated.

## Patent-encumbered codecs (kept optional)

**H.264/AVC, H.265/HEVC and AAC** are covered by patents in some jurisdictions.
Lemonit's position:

- They are **optional, never required.** Every export offers a royalty-free
  alternative (VP8/VP9/AV1 for video, Opus/Vorbis/FLAC for audio).
- Encoding uses the **browser's own encoder** (WebCodecs) or the bundled FFmpeg;
  Lemonit does not ship a separate patent license and pays no royalty on your
  behalf. Personal use is generally unproblematic; **commercial distribution
  terms are your responsibility.**
- The export panel labels each encumbered format so the choice is explicit.
- **Recommended open defaults:** WebM (VP9 or AV1) + Opus for the web, ProRes or
  PNG sequence for editing hand-off, FLAC/WAV for audio.

Royalty-free everywhere: VP8, VP9, AV1, Opus, Vorbis, FLAC, Theora, PNG, JPEG,
GIF, WebP. MP3 since 2017.

## Import & automatic fixes

Import covers MP4/MOV/MKV/AVI/WebM/HEVC/ProRes/VFR video; MP3/WAV/AAC/FLAC audio;
JPG/PNG/WebP/HEIC/TIFF, RAW (CR2/NEF/ARW/DNG — embedded preview), PSD (composite),
SVG (sanitised raster), GIF and Lottie. Formats the browser cannot decode are
remuxed or transcoded by FFmpeg on import, and the asset records what was done
(`Asset.origin`).

The **Check & fix** action (Media panel) detects and repairs:

- **Variable frame rate (VFR)** → constant frame rate at the nearest standard rate.
- **Rotation metadata** (display matrix) → baked pixels, metadata cleared.
- **Colour space / HDR** — Rec.709, Rec.2020, HDR10, HLG and log (S-Log2/3,
  V-Log, C-Log/Log-C, Log3G10). HDR is tone-mapped to Rec.709 with `zscale` +
  `tonemap`; log is expanded with a generated CC0 `.cube` LUT (`lut3d`).

Fixes never overwrite the original: a new "(fixed).mp4" asset is created and the
timeline clips are re-pointed, so you can always go back.

## Interchange & subtitles

- **Project interchange:** FCP7 XML (`.xml`), EDL (`.edl`), FCPXML (`.fcpxml`),
  and CapCut / VN draft import. Cuts, timing, speed, levels and markers transfer;
  unmatched media becomes a placeholder you can relink.
- **Subtitles:** import and export SRT, VTT and ASS.

See [exporting](export.html) for the step-by-step UI.
