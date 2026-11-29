# Architecture

Lemonit is a static, local-first app. The project is plain JSON; the timeline
never touches pixels. One WebGL renderer draws both preview and export, and all
heavy work runs in workers.

```
src/
├── types.ts            # Project → Tracks → Clips, Assets (the data model)
├── state/store.ts      # zustand store; commit() = undoable project mutations
├── db.ts / db-lut.ts   # IndexedDB: media blobs, projects, waveforms, LUTs
├── lib/                # defaults, presets, keyframe math, high-level actions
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
│   └── projectIO.ts    # .lemonit ZIP, SRT export
├── ai/
│   ├── worker.ts       # Whisper / MODNet / SpeechT5 in a dedicated worker
│   ├── aiClient.ts     # RPC client + audio extraction helpers
│   ├── rnnoise.ts      # noise suppression worker wrapper
│   ├── vision.ts       # model-free scene/silence/reframe/tracking analysis
│   ├── bake.ts         # FFmpeg bakes: stabilize, upscale, bg-removal → alpha
│   └── models.ts       # model registry, variants, cache management
├── components/         # React UI: timeline, preview, inspector, dock panels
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
   then composited by the export graph.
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
```
