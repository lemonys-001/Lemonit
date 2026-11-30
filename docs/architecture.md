# Architecture

Lemonit is a static, local-first app. The project is plain JSON; the timeline
never touches pixels. One WebGL renderer draws both preview and export, and all
heavy work runs in workers.

```
src/
├── types.ts            # Project → Tracks → Clips, Assets (the data model)
├── state/store.ts      # zustand store; commit() = undoable project mutations
├── state/photoStore.ts # photo-editor store (per-photo edits + own undo history)
├── photo/              # photo data model, pure edit geometry, IndexedDB autosave
├── db.ts / db-lut.ts   # IndexedDB: media blobs, projects, waveforms, LUTs
├── lib/                # defaults, presets, keyframe math, histogram, actions
├── engine/
│   ├── media.ts        # import, probe, thumbnails, waveforms, proxies
│   ├── renderer.ts     # WebGL2 compositor (color, curves, LUT, chroma, masks,
│   │                   #   blends, transitions) — used by preview AND export
│   ├── shaders.ts      # GLSL sources
│   ├── player.ts       # realtime playback clock + audio graph
│   ├── audioRender.ts  # OfflineAudioContext mix (volume/fades/EQ/keyframes)
│   ├── exporter.ts     # WebCodecs → muxers, or FFmpeg fallback
│   ├── exportGraph.ts  # pure builder: project → FFmpeg filter_complex graph
│   ├── ffmpeg.ts       # lazy FFmpeg.wasm singleton (worker)
│   ├── photoRender.ts  # photo preview/export via the SAME renderer (alpha-aware)
│   └── projectIO.ts    # .lemonit ZIP, SRT export
├── ai/
│   ├── worker.ts       # Whisper / MODNet / SpeechT5 in a dedicated worker
│   ├── aiClient.ts     # RPC client + audio extraction helpers
│   ├── rnnoise.ts      # noise suppression worker wrapper
│   ├── vision.ts       # model-free scene/silence/reframe/tracking analysis
│   ├── tracking.ts     # pure track smoothing → keyframes / bounds
│   ├── autoColor.ts    # histogram auto-grade for video clips
│   ├── photoAI.ts      # photo background removal + auto-enhance
│   ├── bake.ts         # FFmpeg bakes: stabilize, upscale, bg-removal → alpha
│   └── models.ts       # model registry, variants, cache management
├── components/         # React UI: timeline, preview, inspector, dock panels
│   └── photo/          # photo editor: stage, filmstrip, tools panel, curves
├── hooks/              # keyboard shortcuts, autosave
└── styles/app.css      # design system, dark/light, responsive
```

## Design rules

1. **The project is JSON.** Tracks hold clips; clips reference assets by id and
   carry non-destructive edits (trim, speed, transform, color, keyframes).
   Undo/redo is a snapshot swap (80 steps).
2. **One renderer, WYSIWYG.** `renderer.ts` (WebGL2) composites every frame for
   both the live preview and the export. Effects that FFmpeg can't express
   per-frame are pre-baked to PNG sequences / alpha WebM by the same renderer,
   then composited by the export graph. The **photo editor reuses this exact
   renderer** (with an alpha canvas + straight-alpha draw) so a photo's grading,
   curves, crop and transforms are identical in preview and export.
3. **Workers for heavy work.** Decoding, encoding and AI run off the main
   thread; the UI only draws and handles input.
4. **Everything is cached.** App shell (precache), FFmpeg core + ONNX runtime
   (CacheFirst), model weights (CacheFirst + transformers.js cache), media
   (IndexedDB).

## The WebAssembly modules

| Module | Role | Delivery |
|--------|------|----------|
| `ffmpeg-core.wasm` (+ `.js`) | FFmpeg 6 decode/encode/filters | copied to `public/ffmpeg` on install; served statically |
| `ort-wasm-simd-threaded.jsep.wasm` | ONNX Runtime Web for AI | bundled by transformers.js into `dist/assets` |
| `rnnoise.wasm` | Noise suppression | bundled as an asset |

The FFmpeg core is the **single-threaded** build so it works without
`SharedArrayBuffer` (no COOP/COEP headers needed) — important for static hosts
and iOS. WebCodecs/WebGPU provide acceleration when present; wasm is the
universal fallback. See [Desktop → wasm](desktop.html) for reuse and rebuild
notes, and the raw `.wasm` files attached to each GitHub Release.

## Export pipeline

1. `exportGraph.ts` builds a pure FFmpeg `filter_complex` graph from the project
   (inputs, trims, speed/reverse, overlays, transitions, color, audio mix).
2. `exporter.ts` chooses **WebCodecs** (hardware encode → mp4-muxer/webm-muxer)
   or the **FFmpeg.wasm** fallback.
3. Keyframed/animated effects are baked by the WebGL renderer first, then
   composited. GIF uses a two-pass palette; WebM supports alpha.

The graph builder is pure and unit-tested against the real wasm core
(22 end-to-end encode tests).

## Project file format

A `.lemonit` file is a ZIP (fflate) containing:

- `project.json` — `{ format: 'lemonit', version: 1, project, assets }`
- the media blobs (and `.cube` LUTs) referenced by the project.

Importing remaps ids and restores media into IndexedDB. SRT export is separate.

## Testing

```bash
npm run test:wasm     # boots the real FFmpeg core in Node, probes filters
npm run test:graphs   # 22 end-to-end export-graph encodes
npm run test:store    # 20 state-machine tests (undo/split/ripple/keyframes)
npm run test:serve    # 16 desktop protocol-handler tests (incl. traversal)
npm run test:photo    # 55 photo geometry / histogram / tracking / store tests
npm run test:update   # 26 native version-compare + update-check tests
npm run test:native   # 31 Android file-saving tests
npm run test:gpu      # 43 GLSL portability, context fallback, sampler-unit wiring
npm run test:a11y     # 170 contrast / focus / target-size / dialog / keyboard / token / deploy tests
npm run test:installers  # 129 packaging tests
npm run test:installsh   # 26 install.sh tests
```

`scripts/ci-test.mjs <suite…>` runs the same suites in CI and turns failures into
GitHub annotations. `test:gpu` and `test:a11y` are static linters — they catch the
class of defect that produces no exception: a reserved GLSL word that only mobile
drivers reject, a sampler left on the wrong texture unit (black preview), or a
contrast token that quietly drops below AA.
