/**
 * WebGL2 compositor. Renders the whole timeline frame-by-frame:
 * video/image/text layers with transforms, grading, curves, 3D LUTs,
 * chroma key, masks, blend modes and transitions. The same renderer drives
 * the live preview AND the WebCodecs / PNG-sequence export paths, so what
 * you see is what you export.
 */
import type { Clip, TransitionType } from '../types';
import { hexToRgb, evalKeyframes, clamp, errorMessage } from '../lib/utils';
import { curveTable } from '../lib/curves';
import { QUAD_VS, CLIP_FS, BLIT_FS, TRANSITION_FS } from './shaders';
import { createGL, gpuSummary, compatShader, GPUError } from './gpu';
import type { CubeLUT } from '../db-lut';

export interface DrawItem {
  source: TexImageSource;
  srcW: number;
  srcH: number;
  clip: Clip;
  localTime: number;      // seconds since clip start (for keyframes/animation)
  sourceVersion?: number; // bump to re-upload static sources (text canvases)
  opacityOverride?: number;
  transformOverride?: { x?: number; y?: number; scale?: number; rotation?: number };
  noBlend?: boolean;      // photo mode: write straight RGBA (preserve cutout alpha)
}

export const MASK_SHAPE_INDEX: Record<string, number> = { rect: 0, ellipse: 1, linear: 2, mirror: 3 };

const BLEND_INDEX: Record<string, number> = {
  normal: 0, screen: 1, multiply: 2, overlay: 3, add: 4, darken: 5, lighten: 6,
};
export const TRANSITION_INDEX: Record<TransitionType, number> = {
  crossfade: 0, fadeblack: 1, fadewhite: 2, wipeleft: 3, wiperight: 4,
  slideleft: 5, slideright: 6, circleopen: 7, zoomin: 8, pixelize: 9,
};

interface TexEntry { tex: WebGLTexture; w: number; h: number; version: number }
interface FBO { fb: WebGLFramebuffer; tex: WebGLTexture }

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error((log || 'unknown compiler error').trim());
  }
  return sh;
}

/**
 * Compile a shader, retrying once with the mobile-compat rewrite. Mobile GLSL
 * front ends are stricter than desktop ones, so a shader that links fine on a
 * workstation can be rejected on a phone; the fallback keeps the editor usable
 * and the original error is preserved for the diagnostics panel.
 */
function compileCompat(gl: WebGL2RenderingContext, type: number, src: string, label: string): WebGLShader {
  try {
    return compile(gl, type, src);
  } catch (e) {
    const first = errorMessage(e);
    const alt = compatShader(src);
    if (alt !== src) {
      try {
        return compile(gl, type, alt);
      } catch { /* report the original failure below */ }
    }
    throw new GPUError(`Shader "${label}" was rejected by the GPU driver.`, first);
  }
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string, label: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compileCompat(gl, gl.VERTEX_SHADER, vs, `${label}:vertex`));
  gl.attachShader(p, compileCompat(gl, gl.FRAGMENT_SHADER, fs, `${label}:fragment`));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new GPUError(`Shader "${label}" could not be linked.`, (gl.getProgramInfoLog(p) || '').trim());
  }
  return p;
}

export class Renderer {
  private gl: WebGL2RenderingContext;
  private clipProg!: WebGLProgram;
  private blitProg!: WebGLProgram;
  private transProg!: WebGLProgram;
  private vao!: WebGLVertexArrayObject;
  private vbo!: WebGLBuffer;
  private uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  private texCache = new WeakMap<TexImageSource, TexEntry>();
  private curveCache = new Map<string, WebGLTexture>();
  private lutCache = new Map<string, { tex: WebGLTexture; size: number }>();
  private scene!: FBO;
  private copy!: FBO;
  private transA!: FBO;
  private transB!: FBO;
  private transOut!: FBO;
  private width = 0;
  private height = 0;
  private disposed = false;
  private contextLost = false;
  private lastError: Error | null = null;
  private onLost!: (e: Event) => void;
  private onRestored!: () => void;
  /** Notified when the context is lost (false) or restored (true). */
  onContextChange: ((ok: boolean) => void) | null = null;
  /**
   * Preview-only quality reduction (low-end / battery saver / thermal guard).
   * Skips the expensive per-pixel blur/sharpen/vignette passes. The exporter
   * creates its own Renderer with this left false, so exports are never degraded.
   */
  cheapEffects = false;

  constructor(public canvas: HTMLCanvasElement, opts?: { alpha?: boolean }) {
    this.gl = createGL(canvas, { alpha: opts?.alpha ?? false });
    this.initGL();

    // Mobile browsers drop the GPU context when the tab is backgrounded or
    // memory runs short. preventDefault() asks for it back; on restore every
    // GPU object has to be rebuilt, otherwise the preview stays black forever.
    this.onLost = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.onContextChange?.(false);
    };
    this.onRestored = () => {
      try {
        this.initGL();
        const w = this.width || this.canvas.width || 1280;
        const h = this.height || this.canvas.height || 720;
        this.width = 0; this.height = 0;
        this.contextLost = false;
        this.setSize(w, h);
        this.onContextChange?.(true);
      } catch (err) {
        this.contextLost = true;
        this.lastError = err as Error;
        this.onContextChange?.(false);
      }
    };
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.setSize(canvas.width || 1280, canvas.height || 720);
  }

  /** (Re)build every GPU resource. Used at startup and after a context restore. */
  private initGL() {
    const gl = this.gl;
    this.uniforms.clear();
    this.texCache = new WeakMap();
    this.curveCache.clear();
    this.lutCache.clear();
    this._dummyLut = null;
    this.scene = undefined as unknown as FBO;
    this.copy = undefined as unknown as FBO;
    this.transA = undefined as unknown as FBO;
    this.transB = undefined as unknown as FBO;
    this.transOut = undefined as unknown as FBO;
    this.clipProg = program(gl, QUAD_VS, CLIP_FS, 'clip');
    this.blitProg = program(gl, QUAD_VS, BLIT_FS, 'blit');
    this.transProg = program(gl, QUAD_VS, TRANSITION_FS, 'transition');
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  /** True while the GPU context is lost (rendering is skipped until restored). */
  get lost() { return this.contextLost; }

  /** Last GPU error, if any — shown by the diagnostics panel. */
  get error() { return this.lastError; }

  /** Description of the GPU actually in use, for diagnostics. */
  get info() { return gpuSummary(this.gl); }

  private u(prog: WebGLProgram, name: string): WebGLUniformLocation | null {
    let m = this.uniforms.get(prog);
    if (!m) { m = new Map(); this.uniforms.set(prog, m); }
    if (!m.has(name)) m.set(name, this.gl.getUniformLocation(prog, name));
    return m.get(name)!;
  }

  private makeFBO(w: number, h: number): FBO {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex };
  }

  private deleteFBO(f: FBO) {
    this.gl.deleteFramebuffer(f.fb);
    this.gl.deleteTexture(f.tex);
  }

  setSize(w: number, h: number) {
    if (this.disposed || this.contextLost) return;
    w = Math.max(2, Math.round(w));
    h = Math.max(2, Math.round(h));
    if (w === this.width && h === this.height) return;
    this.width = w; this.height = h;
    this.canvas.width = w; this.canvas.height = h;
    const gl = this.gl;
    for (const f of [this.scene, this.copy, this.transA, this.transB, this.transOut]) {
      if (f) this.deleteFBO(f);
    }
    this.scene = this.makeFBO(w, h);
    this.copy = this.makeFBO(w, h);
    this.transA = this.makeFBO(w, h);
    this.transB = this.makeFBO(w, h);
    this.transOut = this.makeFBO(w, h);
    gl.viewport(0, 0, w, h);
  }

  get size() { return { width: this.width, height: this.height }; }

  private upload(source: TexImageSource, w: number, h: number, version: number): WebGLTexture {
    const gl = this.gl;
    let entry = this.texCache.get(source);
    if (!entry) {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      entry = { tex, w: 0, h: 0, version: -1 };
      this.texCache.set(source, entry);
    }
    gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    if (entry.w !== w || entry.h !== h) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      entry.w = w; entry.h = h; entry.version = -1;
    }
    if (entry.version !== version) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
      entry.version = version;
    }
    return entry.tex;
  }

  private quadMode = 0;   // gl.TRIANGLE_STRIP
  private quadCount = 4;

  /** Draw whatever setQuad / setWarpQuad last uploaded. */
  private drawQuad() {
    this.gl.drawArrays(this.quadMode || this.gl.TRIANGLE_STRIP, 0, this.quadCount);
  }

  private setQuad(cx: number, cy: number, hw: number, hh: number, rotDeg: number, uv: [number, number, number, number], flipH: boolean, flipV: boolean) {
    // cx/cy/hw/hh in clip space; uv = [u0,v0,u1,v1]
    let [u0, v0, u1, v1] = uv;
    if (flipH) [u0, u1] = [u1, u0];
    if (flipV) [v0, v1] = [v1, v0];
    const corners: [number, number, number, number][] = [
      [-hw, -hh, u0, v0],
      [hw, -hh, u1, v0],
      [-hw, hh, u0, v1],
      [hw, hh, u1, v1],
    ];
    const a = (-rotDeg * Math.PI) / 180;
    const cos = Math.cos(a), sin = Math.sin(a);
    const data = new Float32Array(16);
    corners.forEach(([x, y, u, v], i) => {
      data[i * 4] = cx + x * cos - y * sin;
      data[i * 4 + 1] = cy + x * sin + y * cos;
      data[i * 4 + 2] = u;
      data[i * 4 + 3] = v;
    });
    const gl = this.gl;
    this.quadMode = gl.TRIANGLE_STRIP;
    this.quadCount = 4;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  }

  /**
   * Perspective / corner-pin warp.
   *
   * A 4-vertex strip cannot express a perspective transform: the GPU
   * interpolates UVs affinely per triangle, so a corner-pinned quad shears
   * instead of foreshortening. Instead we subdivide the quad into a grid whose
   * vertex positions come from the real 3D projection (tilt) followed by the
   * corner-pin homography. At 16x16 cells the per-triangle affine error is
   * below a pixel at project resolutions, and no shader change is needed.
   */
  private setWarpQuad(
    cx: number, cy: number, hw: number, hh: number, rotDeg: number,
    uv: [number, number, number, number], flipH: boolean, flipV: boolean,
    tiltXDeg: number, tiltYDeg: number, distance: number,
    pin: { tl: [number, number]; tr: [number, number]; br: [number, number]; bl: [number, number] },
  ) {
    const gl = this.gl;
    let [u0, v0, u1, v1] = uv;
    if (flipH) [u0, u1] = [u1, u0];
    if (flipV) [v0, v1] = [v1, v0];

    const ax = (tiltXDeg * Math.PI) / 180;
    const ay = (tiltYDeg * Math.PI) / 180;
    const f = Math.max(0.6, distance);
    const cosX = Math.cos(ax), sinX = Math.sin(ax);
    const cosY = Math.cos(ay), sinY = Math.sin(ay);
    const rot = (-rotDeg * Math.PI) / 180;
    const cosR = Math.cos(rot), sinR = Math.sin(rot);

    // unit square (s,t) in 0..1 -> warped clip-space position
    const at = (s: number, t: number): [number, number] => {
      // 3D tilt about Y then X, then a simple perspective divide.
      const X = (s * 2 - 1) * hw;
      const Y = (t * 2 - 1) * hh;
      const x1 = X * cosY;
      const z1 = -X * sinY;
      const y2 = Y * cosX - z1 * sinX;
      const z2 = Y * sinX + z1 * cosX;
      const k = f / Math.max(0.15, f + z2);
      let px = x1 * k;
      let py = y2 * k;
      // Corner pin: bilinear blend of the four corner offsets, scaled by the
      // quad half-size so the values are resolution independent.
      const wtl = (1 - s) * (1 - t), wtr = s * (1 - t), wbr = s * t, wbl = (1 - s) * t;
      px += (pin.tl[0] * wtl + pin.tr[0] * wtr + pin.br[0] * wbr + pin.bl[0] * wbl) * hw;
      py += (pin.tl[1] * wtl + pin.tr[1] * wtr + pin.br[1] * wbr + pin.bl[1] * wbl) * hh;
      return [cx + px * cosR - py * sinR, cy + px * sinR + py * cosR];
    };

    const N = 16;
    const data = new Float32Array(N * N * 6 * 4);
    let o = 0;
    const push = (s: number, t: number) => {
      const [x, y] = at(s, t);
      data[o++] = x; data[o++] = y;
      data[o++] = u0 + (u1 - u0) * s;
      data[o++] = v0 + (v1 - v0) * t;
    };
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const s0 = i / N, s1 = (i + 1) / N, t0 = j / N, t1 = (j + 1) / N;
        push(s0, t0); push(s1, t0); push(s0, t1);
        push(s1, t0); push(s1, t1); push(s0, t1);
      }
    }
    this.quadMode = gl.TRIANGLES;
    this.quadCount = N * N * 6;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  }

  private fullQuad() {
    this.setQuad(0, 0, 1, 1, 0, [0, 0, 1, 1], false, false);
  }

  private bindFBO(f: FBO | null) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f ? f.fb : null);
    gl.viewport(0, 0, this.width, this.height);
  }

  private clear(f: FBO | null, r: number, g: number, b: number, a: number) {
    this.bindFBO(f);
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.clearColor(r, g, b, a);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  beginFrame(bgHex: string, alpha = 1) {
    if (this.disposed || this.contextLost) return;
    const [r, g, b] = hexToRgb(bgHex);
    this.clear(this.scene, r, g, b, alpha);
  }

  /** Compute the destination quad for a clip (contain-fit + transform + keyframes). */
  private quadFor(item: DrawItem): { cx: number; cy: number; hw: number; hh: number; rot: number } {
    const { clip, srcW, srcH, localTime } = item;
    const ov = item.transformOverride ?? {};
    const x = ov.x ?? evalKeyframes(clip.keyframes.x, localTime, clip.x);
    const y = ov.y ?? evalKeyframes(clip.keyframes.y, localTime, clip.y);
    const scale = ov.scale ?? evalKeyframes(clip.keyframes.scale, localTime, clip.scale);
    const rot = ov.rotation ?? evalKeyframes(clip.keyframes.rotation, localTime, clip.rotation);
    const cw = Math.max(1, srcW * (1 - clip.crop.l - clip.crop.r));
    const ch = Math.max(1, srcH * (1 - clip.crop.t - clip.crop.b));
    const projAspect = this.width / this.height;
    const srcAspect = cw / ch;
    let fitW: number, fitH: number;
    if (srcAspect > projAspect) { fitW = this.width; fitH = this.width / srcAspect; }
    else { fitH = this.height; fitW = this.height * srcAspect; }
    fitW *= scale; fitH *= scale;
    return {
      cx: x * 2,
      cy: -y * 2,
      hw: fitW / this.width,
      hh: fitH / this.height,
      rot,
    };
  }

  private curvesTexture(clip: Clip): WebGLTexture | null {
    if (!clip.color.curves) return null;
    const key = JSON.stringify(clip.color.curves);
    const cached = this.curveCache.get(key);
    if (cached) return cached;
    const gl = this.gl;
    const data = new Uint8Array(256 * 4);
    const channels: ('r' | 'g' | 'b')[] = ['r', 'g', 'b'];
    channels.forEach((ch, ci) => {
      // One shared interpolation with the CPU grade and both curve editors, so
      // a straight line stays straight and the LUT export matches the preview.
      const table = curveTable(clip.color.curves![ch]);
      for (let i = 0; i < 256; i++) data[i * 4 + ci] = table[i];
    });
    for (let i = 0; i < 256; i++) data[i * 4 + 3] = 255;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (this.curveCache.size > 40) {
      const first = this.curveCache.keys().next().value as string;
      gl.deleteTexture(this.curveCache.get(first)!);
      this.curveCache.delete(first);
    }
    this.curveCache.set(key, tex);
    return tex;
  }

  setLut(id: string, lut: CubeLUT) {
    if (this.disposed || this.contextLost) return;
    if (this.lutCache.has(id)) return;
    const gl = this.gl;
    const n = lut.size;
    // .cube ordering: red fastest -> matches texImage3D x fastest.
    const bytes = new Uint8Array(lut.data.length);
    for (let i = 0; i < lut.data.length; i++) bytes[i] = clamp(Math.round(lut.data[i] * 255), 0, 255);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, tex);
    this.upload3D(() => gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, n, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgbaFromRgb(bytes, n)));
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    this.lutCache.set(id, { tex, size: n });
  }

  /** Draw one clip into the current target (scene by default). */
  drawClip(item: DrawItem, target: 'scene' | 'transA' | 'transB' = 'scene') {
    if (this.disposed || this.contextLost) return;
    const gl = this.gl;
    const { clip, srcW, srcH } = item;
    const fbo = target === 'scene' ? this.scene : target === 'transA' ? this.transA : this.transB;
    this.bindFBO(fbo);

    const tex = this.upload(item.source, srcW, srcH, item.sourceVersion ?? performance.now());
    const q = this.quadFor(item);
    const uv: [number, number, number, number] = [
      clip.crop.l, clip.crop.b, 1 - clip.crop.r, 1 - clip.crop.t,
    ];
    // Perspective is optional: with no tilt and no pin we keep the cheap
    // 4-vertex path, so ordinary clips cost exactly what they did before.
    const uploadQuad = () => {
      const persp = clip.perspective;
      const tiltX = evalKeyframes(clip.keyframes.tiltX, item.localTime, persp?.tiltX ?? 0);
      const tiltY = evalKeyframes(clip.keyframes.tiltY, item.localTime, persp?.tiltY ?? 0);
      const pin = persp?.pin;
      const pinned = !!pin && (
        pin.tl[0] !== 0 || pin.tl[1] !== 0 || pin.tr[0] !== 0 || pin.tr[1] !== 0 ||
        pin.br[0] !== 0 || pin.br[1] !== 0 || pin.bl[0] !== 0 || pin.bl[1] !== 0
      );
      if (tiltX !== 0 || tiltY !== 0 || pinned) {
        this.setWarpQuad(
          q.cx, q.cy, q.hw, q.hh, q.rot, uv, clip.flipH, clip.flipV,
          tiltX, tiltY, persp?.distance ?? 2.5,
          pin ?? { tl: [0, 0], tr: [0, 0], br: [0, 0], bl: [0, 0] },
        );
      } else {
        this.setQuad(q.cx, q.cy, q.hw, q.hh, q.rot, uv, clip.flipH, clip.flipV);
      }
    };
    uploadQuad();

    gl.useProgram(this.clipProg);
    const U = (n: string) => this.u(this.clipProg, n);

    const blendIdx = BLEND_INDEX[clip.blend] ?? 0;
    const needsDest = target === 'scene' && blendIdx !== 0 && blendIdx !== 4;
    if (needsDest) {
      // copy scene so we can sample it while rendering into it
      this.bindFBO(this.copy);
      gl.disable(gl.BLEND);
      gl.useProgram(this.blitProg);
      this.fullQuad();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
      gl.uniform1i(this.u(this.blitProg, 'uTex'), 0);
      gl.uniform1f(this.u(this.blitProg, 'uOpacity'), 1);
      this.drawQuad();
      this.bindFBO(fbo);
      gl.useProgram(this.clipProg);
      // re-upload quad (fullQuad overwrote it)
      uploadQuad();
    }

    if (item.noBlend) { gl.disable(gl.BLEND); }
    else if (blendIdx === 4) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); }
    else if (needsDest) { gl.disable(gl.BLEND); }
    else { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(U('uTex'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, needsDest ? this.copy.tex : tex);
    gl.uniform1i(U('uDest'), 1);

    const curvesTex = this.curvesTexture(clip);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, curvesTex ?? tex);
    gl.uniform1i(U('uCurves'), 2);
    gl.uniform1i(U('uHasCurves'), curvesTex ? 1 : 0);

    const lut = clip.color.lutId ? this.lutCache.get(clip.color.lutId) : undefined;
    gl.activeTexture(gl.TEXTURE3);
    // uLut MUST be pointed at unit 3. Left at its default of 0 it shares a unit
    // with uTex, and a sampler3D + sampler2D on one unit makes every draw call
    // fail with "Two textures of different types use the same sampler location"
    // — the preview then renders nothing but the clear colour.
    gl.uniform1i(U('uLut'), 3);
    // A sampler3D still needs a complete 3D texture bound even when unused.
    gl.bindTexture(gl.TEXTURE_3D, lut ? lut.tex : this.dummyLut());
    gl.uniform1i(U('uHasLut'), lut ? 1 : 0);
    gl.uniform1f(U('uLutSize'), lut ? lut.size : 33);

    const c = clip.color;
    gl.uniform2f(U('uTexel'), 1 / srcW, 1 / srcH);
    gl.uniform1f(U('uExposure'), c.exposure);
    gl.uniform1f(U('uContrast'), c.contrast);
    gl.uniform1f(U('uSaturation'), c.saturation);
    gl.uniform1f(U('uTemperature'), c.temperature);
    gl.uniform1f(U('uTint'), c.tint);
    gl.uniform1f(U('uGamma'), c.gamma);
    // In the reduced-quality preview tier these per-pixel passes are skipped;
    // the exporter's renderer keeps cheapEffects false so output is unaffected.
    gl.uniform1f(U('uVignette'), this.cheapEffects ? 0 : c.vignette);
    gl.uniform1f(U('uBlur'), this.cheapEffects ? 0 : c.blur);
    gl.uniform1f(U('uSharpen'), this.cheapEffects ? 0 : c.sharpen);
    const opacity = item.opacityOverride ?? evalKeyframes(clip.keyframes.opacity, item.localTime, clip.opacity);
    gl.uniform1f(U('uOpacity'), clamp(opacity, 0, 1));
    gl.uniform1i(U('uBlend'), needsDest ? blendIdx : 0);
    gl.uniform1i(U('uChromaOn'), clip.chroma.enabled ? 1 : 0);
    const [kr, kg, kb] = hexToRgb(clip.chroma.color);
    gl.uniform3f(U('uKeyColor'), kr, kg, kb);
    gl.uniform1f(U('uChromaSim'), clip.chroma.similarity * 0.6);
    gl.uniform1f(U('uChromaSmooth'), clip.chroma.smooth * 0.3);
    gl.uniform1i(U('uMaskOn'), clip.mask.enabled ? 1 : 0);
    gl.uniform1i(U('uMaskShape'), MASK_SHAPE_INDEX[clip.mask.shape] ?? 0);
    gl.uniform1f(U('uMaskRot'), (clip.mask.rotation * Math.PI) / 180);
    gl.uniform1i(U('uMaskInvert'), clip.mask.invert ? 1 : 0);
    gl.uniform4f(U('uMaskRect'), clip.mask.x, 1 - clip.mask.y - clip.mask.h, clip.mask.w, clip.mask.h);
    gl.uniform1f(U('uMaskFeather'), clip.mask.feather);

    this.drawQuad();
    gl.disable(gl.BLEND);
  }

  /**
   * UNPACK_FLIP_Y_WEBGL / UNPACK_PREMULTIPLY_ALPHA_WEBGL are set globally for
   * the 2D source uploads, but WebGL rejects them for texImage3D
   * (INVALID_OPERATION) — the 3D texture then stays incomplete. Turn them off
   * around every 3D upload and restore the 2D settings afterwards.
   */
  private upload3D(fn: () => void) {
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    try { fn(); } finally {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
  }

  private _dummyLut: WebGLTexture | null = null;
  private dummyLut(): WebGLTexture {
    if (this._dummyLut) return this._dummyLut;
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, tex);
    const px = new Uint8Array([255, 255, 255, 255]);
    this.upload3D(() => gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px));
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    this._dummyLut = tex;
    return tex;
  }

  /** Render a transition between two layers, composited onto the scene. */
  drawTransition(a: DrawItem, b: DrawItem, type: TransitionType, progress: number) {
    if (this.disposed || this.contextLost) return;
    this.clear(this.transA, 0, 0, 0, 0);
    this.clear(this.transB, 0, 0, 0, 0);
    this.drawClip(a, 'transA');
    this.drawClip(b, 'transB');
    const gl = this.gl;
    this.bindFBO(this.transOut);
    gl.disable(gl.BLEND);
    gl.useProgram(this.transProg);
    this.fullQuad();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.transA.tex);
    gl.uniform1i(this.u(this.transProg, 'uA'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.transB.tex);
    gl.uniform1i(this.u(this.transProg, 'uB'), 1);
    gl.uniform1i(this.u(this.transProg, 'uType'), TRANSITION_INDEX[type] ?? 0);
    gl.uniform1f(this.u(this.transProg, 'uProgress'), progress);
    this.drawQuad();
    // composite result onto scene
    this.bindFBO(this.scene);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.blitProg);
    this.fullQuad();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.transOut.tex);
    gl.uniform1i(this.u(this.blitProg, 'uTex'), 0);
    gl.uniform1f(this.u(this.blitProg, 'uOpacity'), 1);
    this.drawQuad();
    gl.disable(gl.BLEND);
  }

  /**
   * Read the composited frame back as RGBA. Uses gl.readPixels rather than
   * drawing the canvas into a 2D context, because the context ladder drops
   * preserveDrawingBuffer on some tiled GPUs and drawImage would then be blank.
   *
   * Rows come back bottom-up (GL origin). Every consumer here is a statistic
   * over all pixels, so row order does not matter; a spatial consumer would
   * need to flip.
   */
  readFrame(): { width: number; height: number; data: Uint8Array } | null {
    if (this.disposed || this.contextLost) return null;
    const gl = this.gl;
    const w = this.canvas.width, h = this.canvas.height;
    if (!w || !h) return null;
    const data = new Uint8Array(w * h * 4);
    try {
      this.bindFBO(null);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    } catch { return null; }
    return { width: w, height: h, data };
  }

  endFrame() {
    if (this.disposed || this.contextLost) return;
    const gl = this.gl;
    this.bindFBO(null);
    gl.disable(gl.BLEND);
    gl.useProgram(this.blitProg);
    this.fullQuad();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
    gl.uniform1i(this.u(this.blitProg, 'uTex'), 0);
    gl.uniform1f(this.u(this.blitProg, 'uOpacity'), 1);
    this.drawQuad();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.onContextChange = null;
    const gl = this.gl;
    for (const f of [this.scene, this.copy, this.transA, this.transB, this.transOut]) this.deleteFBO(f);
    gl.deleteProgram(this.clipProg);
    gl.deleteProgram(this.blitProg);
    gl.deleteProgram(this.transProg);
    gl.deleteBuffer(this.vbo);
    gl.deleteVertexArray(this.vao);
    for (const t of this.curveCache.values()) gl.deleteTexture(t);
    for (const l of this.lutCache.values()) gl.deleteTexture(l.tex);
    if (this._dummyLut) gl.deleteTexture(this._dummyLut);
  }
}

function rgbaFromRgb(rgb: Uint8Array, n: number): Uint8Array {
  const count = n * n * n;
  const out = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    out[i * 4] = rgb[i * 3];
    out[i * 4 + 1] = rgb[i * 3 + 1];
    out[i * 4 + 2] = rgb[i * 3 + 2];
    out[i * 4 + 3] = 255;
  }
  return out;
}
