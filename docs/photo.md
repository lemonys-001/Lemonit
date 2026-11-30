# Photo editor

New in **v1.1**, Lemonit includes a full photo editor alongside the video
timeline. Switch to it with the **Video / Photo** toggle in the top bar. Like
everything else in Lemonit, it runs entirely on your device — your photos are
never uploaded.

The photo editor reuses the *exact same* WebGL engine as the video editor, so
grading, curves, crop and transforms look identical in the preview and in the
exported file.

## Getting started

1. Click **Photo** in the top bar.
2. Press **Import** in the filmstrip (or drag images anywhere onto the page).
   PNG, JPEG, WebP, GIF, BMP and AVIF are supported.
3. Click a thumbnail to edit it. Each photo keeps its own non-destructive edit;
   switching photos never loses your work.
4. Hold the **Original** button on the preview to compare before / after.

## Tools

The right-hand panel (a bottom sheet on mobile) has five tabs:

### Adjust
Fine-grained, non-destructive controls:

- **Light** — Exposure, Contrast, Gamma
- **Color** — Saturation, Temperature (cool ↔ warm), Tint (green ↔ magenta)
- **Detail & effects** — Sharpen, Blur, Vignette
- **Curves** — per-channel RGB curves (click to add a point, double-click to
  remove)

Every slider takes a single undo snapshot when you start dragging, so undo
always lands on a meaningful state. **Reset color adjustments** clears grading
without touching your framing.

### Crop
- **Aspect ratio** presets: Free, 1:1, 4:5, 5:4, 3:2, 2:3, 16:9, 9:16
- **Rotate** left / right in 90° steps
- **Flip** horizontally / vertically
- **Straighten** — fine rotation (±45°). The image is automatically zoomed to
  cover the frame so you never get empty corners.
- **Trim edges** — manual left / right / top / bottom crop

### Looks
One-tap presets (Vivid, Warm, Cool, B&W, Noir, Cinematic, Vintage, Dreamy,
Sunset, Portrait, Landscape, Food) plus **Auto**, which analyzes the photo's
histogram and balances exposure, contrast and color cast for you. Applying a
look replaces the grading; you can fine-tune it afterwards in **Adjust**.

### AI
On-device intelligence (see [AI features](ai.html) for model details):

- **Auto Enhance** — histogram-based exposure / color / contrast balance with a
  touch of sharpening. No model download required.
- **Remove Background** — MODNet portrait matting produces a clean cutout and
  adds it to your library as a **transparent PNG**. The original photo is kept.

### Export
- **Format** — PNG (lossless, keeps transparency), JPEG (smallest), WebP
  (modern, keeps transparency)
- **Quality** — for JPEG / WebP
- **Scale** — 0.25× to 4×. Use **2×** with a little Sharpen for a quick upscale.
- **Background** — flatten color for JPEG (which has no transparency)

The output dimensions are shown live. Press **Export photo** to download.

## Tips

- **Upscaling**: set Export → Scale to 2× and add ~20% Sharpen in Adjust. This
  is a high-quality Lanczos-style resize done on the GPU.
- **Cutouts**: after Remove Background, the new photo has a checkerboard
  background in the preview. Export as **PNG** or **WebP** to keep transparency;
  JPEG flattens it over your chosen background color.
- **Shortcuts**: `Ctrl/Cmd+Z` undo, `Ctrl/Cmd+Shift+Z` redo, `[` / `]` rotate,
  `Ctrl/Cmd+E` jump to Export.

## Privacy

Photos are stored in your browser's IndexedDB and autosaved per device. Nothing
is sent to a server. Clearing site data removes them — export anything you want
to keep.
