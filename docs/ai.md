# AI features

All AI runs **on your device**. Models are downloaded once from Hugging Face,
cached by the browser, and then work fully offline. Nothing you edit is ever
uploaded. Inference happens in Web Workers so the interface stays responsive.

Open the **AI** tab. The badge at the top shows whether you're on **WebGPU**
(fast) or **wasm CPU** (universal fallback). Most tools need a clip selected.

## The tools

| Tool | What it does | Engine |
|------|--------------|--------|
| **Auto Captions** | Transcribes speech to timed text clips + SRT | Whisper tiny/base |
| **Remove Background** | Cuts a person out of a video (alpha or green-screen) | MODNet |
| **Noise Suppression** | Cleans voice recordings | RNNoise |
| **Text-to-Speech** | Generates a voiceover from typed text | SpeechT5 |
| **Scene Detection** | Splits a clip at shot changes | histogram analysis |
| **Silence Removal** | Ripple-deletes quiet gaps | RMS analysis |
| **Auto Reframe** | Keeps the subject centered in 9:16 | motion tracking |
| **Object Tracking** | Makes text/stickers follow a point you click | patch correlation |
| **Enhance & Upscale** | 2× resolution + sharpening | FFmpeg lanczos/unsharp |
| **Stabilize** | Reduces camera shake | FFmpeg deshake |

The last five are **model-free** — they analyze frames/audio directly, so they
need no download and work instantly.

## Auto captions

1. Select a clip with audio (or let it pick the first one).
2. Choose a language (or leave **Auto** to detect).
3. **Generate captions**. Timed text clips are added on a text track.
4. **Export SRT** to download subtitles.

Captions respect the clip's speed, reverse and trim. Whisper runs in 30-second
chunks with overlap for long audio.

## Background removal

Select a video clip (≤ 25s for per-frame AI) and run **Remove Background**.
Lemonit produces an alpha WebM when supported, otherwise a green-screen MP4 with
the chroma key pre-configured. The result replaces the clip non-destructively —
the original asset is untouched.

## Noise suppression & voiceover

- **Noise Suppression** runs RNNoise over a clip's audio and swaps in a cleaned
  copy. Great for voiceovers and interviews.
- **Text-to-Speech** (in the AI tab) turns typed text into a spoken audio clip
  placed at the playhead.

## Object tracking

Run **Object Tracking**, then **click the object** in the preview. Lemonit
tracks it across the clip and attaches a follower (a selected text/sticker clip,
or a new marker) with position keyframes.

## Model manager

The **Models** button (top bar, or AI tab) opens the manager:

- **Download / Reload** a model to cache it for offline use.
- Pick a **size variant** (e.g. Whisper tiny ≈ 42 MB vs base ≈ 75 MB).
- **Delete** a model to free space; see total storage usage.

| Model | Purpose | Approx. size |
|-------|---------|--------------|
| Whisper tiny / base | Captions | 42 / 75 MB |
| MODNet | Background removal | 25 MB |
| SpeechT5 | Text-to-speech | 45 MB |
| RNNoise | Noise suppression | bundled (~0.1 MB) |

## Performance & privacy

- **WebGPU** uses fp16 for speed; the **wasm** fallback uses quantized (q8)
  weights. Both produce good results; WebGPU is just faster.
- After the first download, **every AI feature works offline**.
- Model weights come from Hugging Face; your media and edits **never leave the
  device**. See [FAQ → Privacy](faq.html#privacy).
