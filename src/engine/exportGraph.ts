/**
 * Timeline → FFmpeg filter_complex builder.
 *
 * Strategy:
 *  - The first video track is assembled with concat/xfade (gap fillers keep
 *    exact timeline timing; transitions consume media "handles" beyond the
 *    trim points, freezing at media bounds — identical to the preview).
 *  - Every other video/overlay clip is overlaid individually with
 *    `overlay=x:y:enable=between(t,..)`; keyframed x/y become piecewise-linear
 *    expressions. Text clips are PNG overlays rendered by the same canvas
 *    code as the preview. Clips too complex for filters (animated scale /
 *    rotation / opacity, typewriter, blend modes) are baked to PNG sequences
 *    by the GPU compositor and fed back as image2 inputs.
 *  - Audio is a pre-rendered WAV (Web Audio) or, when decoding fails, an
 *    FFmpeg-side atrim/atempo/amix graph.
 */
import { isAudible, duckRegions, duckVolumeExpr } from '../lib/mix';
import type { ExportFormatId } from '../lib/formats';
import type { Asset, Clip, Project, Track } from '../types';
import { clamp, round, projectDuration } from '../lib/utils';
import { displaySize, needsBake, isRasterOverlay } from './composite';

export interface GraphInput {
  name: string;
  args: string[];
  kind: 'media' | 'image' | 'text' | 'bake' | 'audio';
  assetId?: string;
  clipId?: string;
}

export interface GraphOptions {
  project: Project;
  assets: Record<string, Asset>;
  width: number;
  height: number;
  fps: number;
  rangeStart: number;
  duration: number;
  format: ExportFormatId;
  bitrateMbps: number;
  quality: 'low' | 'medium' | 'high';
  audioMode: 'wav' | 'fallback' | 'none';
}

export interface GraphResult {
  inputs: GraphInput[];
  filterGraph: string;
  outputArgs: string[];
  textClips: { clip: Clip; track: Track }[];
  bakeClips: { clip: Clip; track: Track }[];
  warnings: string[];
  /** GIF is encoded in two passes (palettegen then paletteuse) to stay within wasm memory. */
  gif?: { fps: number; width: number; videoLabel: string };
}

const XFADE_NAME: Record<string, string> = {
  crossfade: 'fade', fadeblack: 'fadeblack', fadewhite: 'fadewhite',
  wipeleft: 'wipeleft', wiperight: 'wiperight', slideleft: 'slideleft',
  slideright: 'slideright', circleopen: 'circleopen', zoomin: 'zoomin', pixelize: 'pixelize',
};

const n = (v: number) => round(v, 4).toString();

/** Real file extension so FFmpeg can demux without ambiguity. */
export function extForAsset(asset: Asset): string {
  const fromName = asset.name.split('.').pop()?.toLowerCase() ?? '';
  if (/^(mp4|m4v|mov|webm|mkv|avi|mp3|wav|ogg|m4a|aac|flac|opus|png|jpg|jpeg|webp|gif|bmp)$/.test(fromName)) {
    return fromName === 'jpeg' ? 'jpg' : fromName;
  }
  const m = asset.mime;
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('webm')) return 'webm';
  if (m.includes('quicktime')) return 'mov';
  if (m.includes('matroska')) return 'mkv';
  if (m.includes('mpeg')) return 'mp3';
  if (m.includes('wav')) return 'wav';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  return asset.kind === 'image' ? 'png' : 'mp4';
}

/** Shift the timeline so rangeStart becomes 0 (for range exports). */
export function offsetProject(project: Project, rangeStart: number): Project {
  if (rangeStart <= 0) return project;
  const p = structuredClone(project);
  for (const track of p.tracks) {
    const keep: Clip[] = [];
    for (const c of track.clips) {
      c.start -= rangeStart;
      if (c.start + c.duration <= 0) continue;
      if (c.start < 0) {
        const cut = -c.start;
        c.in = c.reversed ? c.in - cut * c.speed : c.in + cut * c.speed;
        c.duration -= cut;
        c.start = 0;
        // shift keyframes
        for (const kfs of Object.values(c.keyframes)) {
          if (!kfs) continue;
          for (const k of kfs) k.t -= cut;
        }
      }
      keep.push(c);
    }
    track.clips = keep;
  }
  return p;
}

function atempoChain(speed: number): string {
  if (Math.abs(speed - 1) < 0.001) return '';
  const parts: string[] = [];
  let s = speed;
  while (s > 2) { parts.push('atempo=2'); s /= 2; }
  while (s < 0.5) { parts.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 0.001) parts.push(`atempo=${n(s)}`);
  return parts.length ? ',' + parts.join(',') : '';
}

/** Piecewise-linear expression for a keyframed overlay coordinate. */
function kfExpr(kfs: { t: number; v: number }[], base: number, start: number, scale: number, offsetExpr: string): string {
  if (!kfs.length) return `${n(base * scale)}+${offsetExpr}`;
  // build nested if(lt(t,k), interp, rest)
  const val = (i: number): string => {
    if (i >= kfs.length - 1) return n(kfs[kfs.length - 1].v * scale);
    const a = kfs[i], b = kfs[i + 1];
    const t0 = round(a.t + start, 4), t1 = round(b.t + start, 4);
    const v0 = n(a.v * scale), v1 = n(b.v * scale);
    const interp = `${v0}+(${v1}-${v0})*(t-${t0})/${n(Math.max(0.0001, t1 - t0))}`;
    return `if(lt(t,${t1}),${interp},${val(i + 1)})`;
  };
  const first = kfs[0];
  return `if(lt(t,${n(first.t + start)}),${n(first.v * scale)},${val(0)})+${offsetExpr}`;
}

/**
 * Graph inputs whose bytes must be copied into the FFmpeg virtual FS before
 * `exec`. The rule is "carries an assetId", not "is a video": stills are tagged
 * `kind: 'image'` and LUTs ride along as media, and the wasm process cannot read
 * IndexedDB, so anything asset-backed that is skipped surfaces as
 * "media_…: No such file or directory" from deep inside FFmpeg.
 *
 * Text, bake frames and the audio mix are produced by the app itself and are
 * written by dedicated steps in the exporter.
 */
/**
 * Inputs the exporter must materialise in the wasm filesystem.
 *
 * Asset-backed inputs are written from IndexedDB; the Web Audio mixdown
 * (`mix.wav`) is written from the rendered WAV buffer. It has no `assetId`,
 * so filtering on `assetId` alone silently dropped it and FFmpeg then failed
 * with "mix.wav: No such file or directory".
 */
export function inputsToWrite(inputs: GraphInput[]): GraphInput[] {
  return inputs.filter((inp) => !!inp.assetId || inp.name === 'mix.wav');
}

export function buildFFmpegGraph(opts: GraphOptions): GraphResult {
  const { assets, width: W, height: H, fps, format, quality, bitrateMbps } = opts;
  const project = offsetProject(opts.project, opts.rangeStart);
  const duration = opts.duration;
  const inputs: GraphInput[] = [];
  const chains: string[] = [];
  const warnings: string[] = [];
  const textClips: { clip: Clip; track: Track }[] = [];
  const bakeClips: { clip: Clip; track: Track }[] = [];
  let labelCounter = 0;
  const lbl = (p: string) => `${p}${labelCounter++}`;

  const mediaIndex = new Map<string, number>();
  const inputFor = (asset: Asset): number => {
    const existing = mediaIndex.get(asset.id);
    if (existing !== undefined) return existing;
    const ext = extForAsset(asset);
    const name = `media_${asset.id}.${ext}`;
    const idx = inputs.length;
    inputs.push({
      name,
      args: asset.kind === 'image' ? ['-loop', '1', '-framerate', n(fps), '-i', name] : ['-i', name],
      kind: asset.kind === 'image' ? 'image' : 'media',
      assetId: asset.id,
    });
    mediaIndex.set(asset.id, idx);
    return idx;
  };

  // ---- color grading chain (matches the preview shader) ----
  const colorChain = (clip: Clip): string => {
    const c = clip.color;
    const parts: string[] = [];
    if (Math.abs(c.exposure) > 0.001) {
      const k = n(Math.pow(2, c.exposure));
      parts.push(`lutrgb=r='clip(val*${k},0,255)':g='clip(val*${k},0,255)':b='clip(val*${k},0,255)'`);
    }
    if (Math.abs(c.contrast) > 0.001 || Math.abs(c.saturation) > 0.001 || Math.abs(c.gamma - 1) > 0.001) {
      parts.push(`eq=contrast=${n(clamp(1 + c.contrast, 0, 2))}:saturation=${n(clamp(1 + c.saturation, 0, 3))}:gamma=${n(clamp(c.gamma, 0.1, 10))}`);
    }
    if (Math.abs(c.temperature) > 0.001 || Math.abs(c.tint) > 0.001) {
      const rr = n(1 + 0.18 * c.temperature + 0.06 * c.tint);
      const gg = n(1 + 0.12 * c.tint);
      const bb = n(1 - 0.18 * c.temperature + 0.06 * c.tint);
      parts.push(`colorchannelmixer=rr=${rr}:gg=${gg}:bb=${bb}`);
    }
    if (c.curves) {
      const fmt = (pts: { x: number; y: number }[]) =>
        pts.slice().sort((a, b) => a.x - b.x).map((p) => `${n(p.x)}/${n(p.y)}`).join(' ');
      const ch = (pts: { x: number; y: number }[] | undefined) =>
        pts && pts.length >= 2 ? fmt(pts) : '0/0 1/1';
      parts.push(`curves=r='${ch(c.curves.r)}':g='${ch(c.curves.g)}':b='${ch(c.curves.b)}'`);
    }
    if (c.lutId && assets[c.lutId]) {
      const lutName = `lut_${c.lutId}.cube`;
      if (!inputs.some((i) => i.name === lutName)) {
        inputs.push({ name: lutName, args: [], kind: 'media', assetId: c.lutId });
      }
      parts.push(`lut3d=file='${lutName}'`);
    }
    if (c.vignette > 0.001) parts.push(`vignette=a=${n(c.vignette * Math.PI / 3)}`);
    if (c.blur > 0.05) {
      const r = n(clamp(c.blur, 0.1, Math.min(W, H) / 4));
      parts.push(`boxblur=luma_radius=${r}:luma_power=1:chroma_radius=${r}:chroma_power=1`);
    }
    if (c.sharpen > 0.001) parts.push(`unsharp=5:5:${n(c.sharpen * 1.5)}:5:5:0`);
    return parts.length ? ',' + parts.join(',') : '';
  };

  const chromaChain = (clip: Clip): string =>
    clip.chroma.enabled
      ? `,chromakey=color=${clip.chroma.color.replace('#', '0x')}:similarity=${n(clip.chroma.similarity * 0.6)}:blend=${n(clip.chroma.smooth * 0.3)}`
      : '';

  const maskChain = (clip: Clip, w: number, h: number): string => {
    if (!clip.mask.enabled) return '';
    const m = clip.mask;
    const feather = Math.max(1, m.feather * Math.min(w, h));
    const ccx = (m.x + m.w / 2) * w, ccy = (m.y + m.h / 2) * h;
    const cx = n(ccx), cy = n(ccy);
    // Match the shader: rotate the sample into the mask's frame before testing
    // the shape, so a rotated mask exports the same pixels the preview showed.
    let X = 'X', Y = 'Y';
    if (Math.abs(m.rotation) > 0.01) {
      const rad = (m.rotation * Math.PI) / 180;
      const cs = n(Math.cos(rad)), sn = n(Math.sin(rad));
      X = `(${cx}+(X-${cx})*${cs}+(Y-${cy})*${sn})`;
      Y = `(${cy}-(X-${cx})*${sn}+(Y-${cy})*${cs})`;
    }
    let expr: string;
    if (m.shape === 'rect') {
      const L = n(m.x * w), T = n(m.y * h), R = n((m.x + m.w) * w), B = n((m.y + m.h) * h);
      expr = `255*clip(min(min(${X}-${L},${R}-${X}),min(${Y}-${T},${B}-${Y}))/${n(feather)},0,1)`;
    } else if (m.shape === 'ellipse') {
      const rx = n(Math.max(1, m.w * w / 2)), ry = n(Math.max(1, m.h * h / 2));
      const fr = n(Math.max(1, Math.min(m.w * w, m.h * h) / 2));
      expr = `255*clip((1-sqrt(pow((${X}-${cx})/${rx},2)+pow((${Y}-${cy})/${ry},2)))*${fr}/${n(feather)},0,1)`;
    } else if (m.shape === 'linear') {
      expr = `255*clip((${cy}-${Y})/${n(feather)},0,1)`;
    } else {
      const half = n(Math.max(1, (m.h * h) / 2));
      expr = `255*clip((${half}-abs(${Y}-${cy}))/${n(feather)},0,1)`;
    }
    if (m.invert) expr = `255-(${expr})`;
    return `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${expr}'`;
  };

  const flipRotate = (clip: Clip, expand: boolean): string => {
    let s = '';
    if (clip.flipH) s += ',hflip';
    if (clip.flipV) s += ',vflip';
    if (Math.abs(clip.rotation) > 0.01) {
      const rad = n((clip.rotation * Math.PI) / 180);
      if (expand) s += `,rotate=${rad}:fillcolor=black@0:ow='hypot(iw,ih)':oh='hypot(iw,ih)'`;
      else s += `,rotate=${rad}:fillcolor=black:ow='hypot(iw,ih)':oh='hypot(iw,ih)',crop=${W}:${H}`;
    }
    return s;
  };

  // ---- base-track segment (full frame, yuv420p) ----
  const baseSegment = (clip: Clip, preExt: number, postExt: number): { label: string; dur: number } | null => {
    const asset = clip.assetId ? assets[clip.assetId] : null;
    const segDur = clip.duration + preExt + postExt;
    const out = lbl('bs');
    let head: string;
    if (asset && asset.kind === 'image') {
      const idx = inputFor(asset);
      head = `[${idx}:v]trim=duration=${n(segDur)},setpts=PTS-STARTPTS`;
    } else if (asset) {
      const idx = inputFor(asset);
      const speed = clip.speed;
      const mediaDur = asset.duration;
      let s0: number, s1: number;
      if (clip.reversed) {
        s0 = clip.in - (clip.duration + postExt) * speed;
        s1 = clip.in + preExt * speed;
      } else {
        s0 = clip.in - preExt * speed;
        s1 = clip.in + (clip.duration + postExt) * speed;
      }
      const cs0 = clamp(s0, 0, Math.max(0, mediaDur - 0.04));
      const cs1 = clamp(s1, cs0 + 0.04, mediaDur);
      const missPre = Math.max(0, -s0) / speed;
      const missPost = Math.max(0, s1 - mediaDur) / speed;
      if (clip.reversed && segDur > 30) warnings.push(`Reverse on "${clip.name}" buffers ${n(segDur)}s in memory — keep reversed clips short.`);
      head = `[${idx}:v]trim=start=${n(cs0)}:end=${n(cs1)}`;
      if (clip.reversed) head += ',reverse';
      head += `,setpts=(PTS-STARTPTS)/${n(speed)}`;
      if (missPre > 0.001) head += `,tpad=start_mode=clone:start_duration=${n(missPre)}`;
      if (missPost > 0.001) head += `,tpad=stop_mode=clone:stop_duration=${n(missPost)}`;
    } else {
      return null;
    }
    const crop = clip.crop;
    let cropS = '';
    if (crop.l + crop.r + crop.t + crop.b > 0.001) {
      cropS = `,crop=trunc(iw*${n(1 - crop.l - crop.r)}/2)*2:trunc(ih*${n(1 - crop.t - crop.b)}/2)*2:trunc(iw*${n(crop.l)}/2)*2:trunc(ih*${n(crop.t)}/2)*2`;
    }
    const chain =
      head + `,fps=${n(fps)},settb=AVTB` + cropS +
      `,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1` +
      colorChain(clip) + chromaChain(clip) +
      flipRotate(clip, false) +
      `,format=yuv420p[${out}]`;
    chains.push(chain);
    return { label: out, dur: segDur };
  };

  // ---- overlay segment (display size, rgba) ----
  const overlaySegment = (clip: Clip, track: Track, preExt: number, postExt: number): { label: string; dur: number; w: number; h: number } | null => {
    const asset = clip.assetId ? assets[clip.assetId] : null;
    const isText = isRasterOverlay(clip);
    const { w: dw, h: dh } = displaySize(clip, asset, W, H, isText);
    const segDur = clip.duration + preExt + postExt;
    const out = lbl('os');
    let head: string;
    if (isText) {
      const name = `text_${clip.id}.png`;
      const idx = inputs.length;
      inputs.push({ name, args: ['-loop', '1', '-framerate', n(fps), '-i', name], kind: 'text', clipId: clip.id });
      textClips.push({ clip, track });
      head = `[${idx}:v]trim=duration=${n(segDur)},setpts=PTS-STARTPTS`;
    } else if (asset && asset.kind === 'image') {
      const idx = inputFor(asset);
      head = `[${idx}:v]trim=duration=${n(segDur)},setpts=PTS-STARTPTS`;
    } else if (asset) {
      const idx = inputFor(asset);
      const speed = clip.speed;
      const mediaDur = asset.duration;
      let s0: number, s1: number;
      if (clip.reversed) {
        s0 = clip.in - (clip.duration + postExt) * speed;
        s1 = clip.in + preExt * speed;
      } else {
        s0 = clip.in - preExt * speed;
        s1 = clip.in + (clip.duration + postExt) * speed;
      }
      const cs0 = clamp(s0, 0, Math.max(0, mediaDur - 0.04));
      const cs1 = clamp(s1, cs0 + 0.04, mediaDur);
      const missPre = Math.max(0, -s0) / speed;
      const missPost = Math.max(0, s1 - mediaDur) / speed;
      head = `[${idx}:v]trim=start=${n(cs0)}:end=${n(cs1)}`;
      if (clip.reversed) head += ',reverse';
      head += `,setpts=(PTS-STARTPTS)/${n(speed)}`;
      if (missPre > 0.001) head += `,tpad=start_mode=clone:start_duration=${n(missPre)}`;
      if (missPost > 0.001) head += `,tpad=stop_mode=clone:stop_duration=${n(missPost)}`;
    } else {
      return null;
    }
    const crop = clip.crop;
    let cropS = '';
    if (!isText && crop.l + crop.r + crop.t + crop.b > 0.001) {
      cropS = `,crop=iw*${n(1 - crop.l - crop.r)}:ih*${n(1 - crop.t - crop.b)}:iw*${n(crop.l)}:ih*${n(crop.t)}`;
    }
    let textFade = '';
    if (isText && clip.text?.animation === 'fade') {
      const ad = Math.max(0.05, clip.text.animDur);
      textFade = `,fade=t=in:st=0:d=${n(ad)}:alpha=1,fade=t=out:st=${n(Math.max(0, segDur - ad))}:d=${n(ad)}:alpha=1`;
    }
    const chain =
      head + `,fps=${n(fps)},settb=AVTB` + cropS +
      `,scale=${dw}:${dh}` +
      `,format=rgba` +
      maskChain(clip, dw, dh) +
      chromaChain(clip) + colorChain(clip) +
      (clip.opacity < 0.999 ? `,colorchannelmixer=aa=${n(clip.opacity)}` : '') +
      flipRotate(clip, true) + textFade +
      `[${out}]`;
    chains.push(chain);
    return { label: out, dur: segDur, w: dw, h: dh };
  };

  // ---- baked segment (PNG sequence from the GPU compositor) ----
  const bakedSegment = (clip: Clip, track: Track): { label: string; dur: number } => {
    const dir = `bake_${clip.id}`;
    const idx = inputs.length;
    inputs.push({ name: `${dir}/%05d.png`, args: ['-framerate', n(fps), '-i', `${dir}/%05d.png`], kind: 'bake', clipId: clip.id });
    bakeClips.push({ clip, track });
    const out = lbl('bk');
    // bakes may be rendered at reduced resolution to save memory; upscale here
    // `format=argb` keeps the buffer at 8 bits per channel. The default was
    // `rgba`, i.e. 16-bit planar — on a 1280x720 bake that is 4x the memory
    // (about 14 MB per frame) and, with one concat stage per clip queuing
    // frames behind it, the wasm heap ran out mid-encode with
    // "Error while filtering: Out of memory" at the end of the first bake.
    chains.push(`[${idx}:v]fps=${n(fps)},settb=AVTB,scale=${W}:${H},format=argb[${out}]`);
    return { label: out, dur: clip.duration };
  };

  // ---- assemble ----
  const videoTracks = project.tracks.filter((t) => t.kind === 'video' && !t.hidden && t.clips.length);
  const overlayTracks = project.tracks.filter((t) => (t.kind === 'overlay') && !t.hidden && t.clips.length);
  const textTracks = project.tracks.filter((t) => t.kind === 'text' && !t.hidden && t.clips.length);

  let acc: string | null = null;
  let accDur = 0;
  const needVideo = !AUDIO_ONLY.has(format);

  if (needVideo) {
    const baseTrack = videoTracks[0] ?? null;
    if (baseTrack) {
      const clips = [...baseTrack.clips].sort((a, b) => a.start - b.start);
      // Contiguous runs that will be joined in one concat at the end.
      const segments: string[] = [];
      // transition extents per clip
      const preExt = new Map<string, number>();
      const postExt = new Map<string, number>();
      for (let i = 0; i < clips.length - 1; i++) {
        const A = clips[i], B = clips[i + 1];
        // a baked clip is a full-frame render; xfade padding would double-apply its animation
        if (needsBake(A, baseTrack, true) || needsBake(B, baseTrack, true)) continue;
        if (A.transitionOut && Math.abs(B.start - (A.start + A.duration)) < 0.05) {
          postExt.set(A.id, A.transitionOut.duration / 2);
          preExt.set(B.id, A.transitionOut.duration / 2);
        }
      }
      let cursor = 0;
      for (let i = 0; i < clips.length; i++) {
        const clip = clips[i];
        if (clip.start > cursor + 0.01) {
          const gap = clip.start - cursor;
          const g = lbl('gap');
          chains.push(`color=c=black:s=${W}x${H}:r=${n(fps)}:d=${n(gap)},settb=AVTB,format=yuv420p[${g}]`);
          segments.push(g);
          cursor = clip.start;
        }
        const pre = preExt.get(clip.id) ?? 0;
        const post = postExt.get(clip.id) ?? 0;
        // Base-track clips used to go straight through the FFmpeg filters, which
        // silently dropped keyframed position/scale/opacity and any perspective
        // warp — the export did not match the preview. Anything the filters
        // cannot express is rendered by the same GPU compositor the preview uses.
        let seg: { label: string; dur: number } | null;
        if (needsBake(clip, baseTrack, true)) {
          const bk = bakedSegment(clip, baseTrack);
          if (!bk) continue;
          const flat = lbl('bsb');
          chains.push(`[${bk.label}]format=yuv420p[${flat}]`);
          seg = { label: flat, dur: bk.dur };
          if (clip.duration > 20) warnings.push(`"${clip.name}" uses keyframes or perspective — baked ${n(clip.duration)}s of PNG frames (slower export).`);
        } else {
          seg = baseSegment(clip, pre, post);
        }
        if (!seg) continue;
        {
          const prev = clips[i - 1];
          const trans = prev?.transitionOut && !needsBake(prev, baseTrack, true) && !needsBake(clip, baseTrack, true)
            && Math.abs(clip.start - (prev.start + prev.duration)) < 0.05 ? prev.transitionOut : null;
          if (trans && segments.length) {
            // A transition fuses two segments into one, so it must stay a
            // pairwise xfade; only the plain joins are batched below.
            const a = segments.pop()!;
            const o = lbl('bx');
            // `format=yuv420p` before the transition is not cosmetic: xfade
            // negotiates a common pixel format and, against an RGB segment
            // (stills and baked overlays come out of the compositor as RGBA),
            // it inserts a converter that buffers whole 1080p frames on both
            // sides. With a 0.6s transition that was enough to exhaust the
            // wasm heap — "Error while filtering: Out of memory" four seconds
            // into a 26-second film. Forcing both inputs to yuv420p first
            // keeps one frame of state per side.
            const fa = lbl('fa'), fb = lbl('fb');
            chains.push(`[${a}]format=yuv420p[${fa}]`);
            chains.push(`[${seg.label}]format=yuv420p[${fb}]`);
            chains.push(`[${fa}][${fb}]xfade=transition=${XFADE_NAME[trans.type] ?? 'fade'}:duration=${n(trans.duration)}:offset=${n(accDur - trans.duration / 2)}[${o}]`);
            accDur += seg.dur - trans.duration;
            segments.push(o);
          } else {
            segments.push(seg.label);
            accDur += seg.dur;
          }
        }
        cursor = clip.start + clip.duration;
      }
      // tail gap to full duration
      if (segments.length && accDur < duration - 0.01) {
        const g = lbl('tail');
        chains.push(`color=c=black:s=${W}x${H}:r=${n(fps)}:d=${n(duration - accDur)},settb=AVTB,format=yuv420p[${g}]`);
        segments.push(g);
        accDur = duration;
      }
      // Batched join. The graph used to append one `concat=n=2` per clip, i.e.
      // a left-deep chain of eleven nested concat filters for a twelve-shot
      // film. Each stage keeps its own queue of full-size 1080p frames, so the
      // wasm heap ran out partway through the encode ("Error while filtering:
      // Out of memory") even though the timeline was only 26 seconds. One
      // concat with N inputs is a single filter with N queues, and it is the
      // difference between a film that exports and one that cannot.
      if (segments.length === 1) {
        acc = segments[0];
      } else if (segments.length > 1) {
        const o = lbl('cat');
        chains.push(segments.map((x) => `[${x}]`).join('') + `concat=n=${segments.length}:v=1:a=0[${o}]`);
        acc = o;
      }
    }
    if (acc === null) {
      const g = lbl('bg');
      chains.push(`color=c=${project.settings.background.replace('#', '0x')}:s=${W}x${H}:r=${n(fps)}:d=${n(duration)},settb=AVTB,format=yuv420p[${g}]`);
      acc = g; accDur = duration;
    }

    // ---- individual overlays (other video tracks, overlay track, text) ----
    const overlaySources: { track: Track; clip: Clip }[] = [];
    for (const t of videoTracks.slice(1)) for (const c of t.clips) overlaySources.push({ track: t, clip: c });
    for (const t of overlayTracks) for (const c of t.clips) overlaySources.push({ track: t, clip: c });
    for (const t of textTracks) for (const c of t.clips) overlaySources.push({ track: t, clip: c });
    overlaySources.sort((a, b) => a.clip.start - b.clip.start);

    // group transition pairs on the same track
    const consumed = new Set<string>();
    for (const { track, clip } of overlaySources) {
      if (consumed.has(clip.id)) continue;
      const next = overlaySources.find((o) => o.track.id === track.id && o.clip.start > clip.start && Math.abs(o.clip.start - (clip.start + clip.duration)) < 0.05);
      const hasTrans = clip.transitionOut && next && !needsBake(clip, track) && !needsBake(next.clip, next.track);

      if (hasTrans && next) {
        consumed.add(next.clip.id);
        const d = clip.transitionOut!.duration;
        const segA = overlaySegment(clip, track, 0, d / 2);
        const segB = overlaySegment(next.clip, next.track, d / 2, 0);
        if (segA && segB) {
          // pad both to full frame at their positions, then xfade
          const pA = lbl('pa'), pB = lbl('pb');
          const ax = clamp((W - segA.w) / 2 + clip.x * W, 0, Math.max(0, W - segA.w));
          const ay = clamp((H - segA.h) / 2 + clip.y * H, 0, Math.max(0, H - segA.h));
          const bx = clamp((W - segB.w) / 2 + next.clip.x * W, 0, Math.max(0, W - segB.w));
          const by = clamp((H - segB.h) / 2 + next.clip.y * H, 0, Math.max(0, H - segB.h));
          chains.push(`[${segA.label}]pad=${W}:${H}:${n(ax)}:${n(ay)}:color=black@0,format=rgba[${pA}]`);
          chains.push(`[${segB.label}]pad=${W}:${H}:${n(bx)}:${n(by)}:color=black@0,format=rgba[${pB}]`);
          const xf = lbl('oxf');
          chains.push(`[${pA}][${pB}]xfade=transition=${XFADE_NAME[clip.transitionOut!.type] ?? 'fade'}:duration=${n(d)}:offset=${n(clip.duration - d / 2)},setpts=PTS-STARTPTS+${n(clip.start)}/TB[${xf}]`);
          const o = lbl('ov');
          chains.push(`[${acc}][${xf}]overlay=0:0:enable='between(t,${n(clip.start)},${n(next.clip.start + next.clip.duration)})'[${o}]`);
          acc = o;
          continue;
        }
      }

      // single overlay clip
      let seg: { label: string; dur: number } | null;
      let baked = false;
      if (needsBake(clip, track)) {
        seg = bakedSegment(clip, track);
        baked = true;
        if (clip.duration > 20) warnings.push(`"${clip.name}" uses keyframed animation — baked ${n(clip.duration)}s of PNG frames (slower export).`);
      } else {
        seg = overlaySegment(clip, track, 0, 0);
      }
      if (!seg) continue;
      const start = clip.start;
      const end = clip.start + clip.duration;
      const shifted = lbl('sh');
      chains.push(`[${seg.label}]setpts=PTS-STARTPTS+${n(start)}/TB[${shifted}]`);

      const kx = clip.keyframes.x, ky = clip.keyframes.y;
      let xExpr: string, yExpr: string;
      if (baked) {
        // baked frames are full-frame with position/animation already applied
        xExpr = '0'; yExpr = '0';
      } else if (kx?.length || ky?.length) {
        xExpr = `'${kfExpr(kx ?? [], clip.x, start, W, '(main_w-overlay_w)/2')}'`;
        yExpr = `'${kfExpr(ky ?? [], clip.y, start, H, '(main_h-overlay_h)/2')}'`;
      } else {
        xExpr = `(main_w-overlay_w)/2+${n(clip.x * W)}`;
        yExpr = `(main_h-overlay_h)/2+${n(clip.y * H)}`;
      }

      if (!baked && clip.blend !== 'normal' && track.kind !== 'video') {
        // blend filter against a full-frame padded copy, enabled over the clip range
        const pad = lbl('bp');
        const px = clamp((W - (seg as { w?: number }).w!) / 2 + clip.x * W, 0, W);
        const py = clamp((H - (seg as { h?: number }).h!) / 2 + clip.y * H, 0, H);
        chains.push(`[${shifted}]pad=${W}:${H}:${n(px)}:${n(py)}:color=black@0,format=rgba[${pad}]`);
        const mode = clip.blend === 'add' ? 'addition' : clip.blend;
        const o = lbl('bl');
        chains.push(`[${acc}][${pad}]blend=all_mode=${mode}:all_opacity=${n(clip.opacity)}:enable='between(t,${n(start)},${n(end)})'[${o}]`);
        acc = o;
      } else {
        const o = lbl('ov');
        chains.push(`[${acc}][${shifted}]overlay=x=${xExpr}:y=${yExpr}:enable='between(t,${n(start)},${n(end)})'[${o}]`);
        acc = o;
      }
    }

    // final format conversion
    const vout = lbl('vout');
    chains.push(`[${acc}]format=yuv420p[${vout}]`);
    acc = vout;
  }

  // ---- audio ----
  let audioMap: string[] = [];
  if (format !== 'gif' && !AUDIO_ONLY.has(format)) {
    if (opts.audioMode === 'wav') {
      const idx = inputs.length;
      inputs.push({ name: 'mix.wav', args: ['-i', 'mix.wav'], kind: 'audio' });
      audioMap = ['-map', `${idx}:a`];
    } else if (opts.audioMode === 'fallback') {
      const audioLabels: string[] = [];
      for (const track of project.tracks) {
        if (!isAudible(track, project.tracks)) continue;
        for (const clip of track.clips) {
          const asset = clip.assetId ? assets[clip.assetId] : null;
          // `hasAudio` is now measured from the file at import time. The extra
          // kind guard means a stale asset (imported by an older build that
          // guessed `hasAudio: true` for every video) can never produce an
          // `:a` reference to a stream that does not exist, which used to fail
          // the whole export with "matches no streams".
          if (!asset || !asset.hasAudio || asset.kind === 'image' || asset.kind === 'lut') continue;
          if (clip.start + clip.duration <= 0 || clip.start >= duration) continue;
          const idx = inputFor(asset);
          const speed = clip.speed;
          const s0 = clip.reversed ? Math.max(0, clip.in - clip.duration * speed) : clip.in;
          const s1 = clip.reversed ? clip.in : Math.min(asset.duration, clip.in + clip.duration * speed);
          const a = lbl('a');
          let chain = `[${idx}:a]atrim=start=${n(s0)}:end=${n(Math.max(s0 + 0.02, s1))},asetpts=PTS-STARTPTS`;
          if (clip.reversed) chain += ',areverse';
          chain += atempoChain(speed);
          if (track.duck) {
            const regions = duckRegions(project.tracks, track.id).map(([a, b]) => [a - clip.start, b - clip.start] as [number, number]);
            chain += `,volume=${duckVolumeExpr(regions, project.settings.duckDb ?? -12)}:eval=frame`;
          }
          chain += `,volume=${n(clamp(clip.volume, 0, 2))}`;
          if (clip.fadeIn > 0) chain += `,afade=t=in:st=0:d=${n(clip.fadeIn)}`;
          if (clip.fadeOut > 0) chain += `,afade=t=out:st=${n(Math.max(0, clip.duration - clip.fadeOut))}:d=${n(clip.fadeOut)}`;
          if (clip.eq.low) chain += `,bass=g=${n(clip.eq.low)}:f=250`;
          if (clip.eq.mid) chain += `,equalizer=f=1200:t=q:w=1:g=${n(clip.eq.mid)}`;
          if (clip.eq.high) chain += `,treble=g=${n(clip.eq.high)}:f=5000`;
          chain += `,adelay=${Math.round(clip.start * 1000)}|${Math.round(clip.start * 1000)}`;
          chain += `,aformat=sample_rates=48000:channel_layouts=stereo[${a}]`;
          chains.push(chain);
          audioLabels.push(a);
        }
      }
      if (audioLabels.length) {
        const aout = lbl('aout');
        chains.push(audioLabels.map((l) => `[${l}]`).join('') + `amix=inputs=${audioLabels.length}:duration=longest:normalize=0[${aout}]`);
        audioMap = ['-map', `[${aout}]`];
      }
    }
  }

  // ---- output args ----
  const outputArgs: string[] = [];
  const crf = quality === 'high' ? 19 : quality === 'medium' ? 23 : 28;
  // AV1 and VP9 are WebCodecs-only in this build; if we ended up here the
  // exporter already fell back, so encode the closest supported codec.
  const base = format === 'mp4-av1' ? 'mp4' : format === 'webm-vp9' ? 'webm' : format;
  if (base === 'mov-prores') {
    outputArgs.push('-map', `[${acc}]`, ...audioMap,
      '-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le',
      '-vendor', 'apl0');
    if (audioMap.length) outputArgs.push('-c:a', 'pcm_s16le');
  } else if (base === 'mp4') {
    outputArgs.push('-map', `[${acc}]`, ...audioMap,
      '-c:v', 'libx264', '-preset', 'veryfast',
      // Bound the encoder's memory. x264's defaults are tuned for a desktop
      // process (a 40-frame rc-lookahead plus frame threads holding full-size
      // reference frames); inside the FFmpeg.wasm 32-bit heap on a 1080p
      // timeline that is enough to die with "Error while filtering: Out of
      // memory" partway through. Fewer lookahead frames and one frame thread
      // cost a little compression efficiency and nothing in correctness.
      '-x264-params', 'rc-lookahead=10:sync-lookahead=0:bframes=3',
      '-threads', '1',
      '-b:v', `${n(bitrateMbps)}M`, '-maxrate', `${n(bitrateMbps * 1.4)}M`, '-bufsize', `${n(bitrateMbps * 2)}M`,
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart');
    if (audioMap.length) outputArgs.push('-c:a', 'aac', '-b:a', '192k');
  } else if (base === 'webm') {
    // VP8: the single-thread wasm core cannot allocate VP9's lookahead buffers.
    outputArgs.push('-map', `[${acc}]`, ...audioMap,
      '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8',
      '-b:v', `${n(bitrateMbps)}M`, '-pix_fmt', 'yuv420p');
    // Vorbis, not Opus: this wasm build's libopus wrapper faults ("memory
    // access out of bounds") on the stereo 48 kHz PCM mix we feed it, which
    // hung the whole export. libvorbis encodes the same mix cleanly and is a
    // standard WebM audio codec.
    if (audioMap.length) outputArgs.push('-c:a', 'libvorbis', '-b:a', '160k');
  } else if (base === 'gif') {
    const gifFps = Math.min(fps, 15);
    outputArgs.push('-map', `[${acc}]`);
    return { inputs, filterGraph: chains.join(';\n'), outputArgs, textClips, bakeClips, warnings, gif: { fps: gifFps, width: W, videoLabel: acc! } };
  } else if (base === 'mp3') {
    const br = quality === 'high' ? '320k' : quality === 'medium' ? '192k' : '128k';
    if (!audioMap.length) {
      // silence so the file is still valid
      const idx = inputs.length;
      inputs.push({ name: '', args: ['-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo:d=${n(duration)}`], kind: 'audio' });
      audioMap = ['-map', `${idx}:a`];
    }
    outputArgs.push(...audioMap, '-c:a', 'libmp3lame', '-b:a', br);
  }
  outputArgs.push('-t', n(duration));

  return { inputs, filterGraph: chains.join(';\n'), outputArgs, textClips, bakeClips, warnings };
}

/** Formats with no video stream at all. */
export const AUDIO_ONLY = new Set<ExportFormatId>(['mp3', 'wav', 'flac', 'ogg', 'opus', 'm4a']);

export { projectDuration };
