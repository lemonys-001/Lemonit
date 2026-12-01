import { errorMessage } from '../lib/utils';
/**
 * WebGL2 context creation and diagnostics.
 *
 * Mobile GPUs are picky: some drivers refuse a context when a particular
 * attribute combination is requested (a `high-performance` power hint with no
 * discrete GPU, `preserveDrawingBuffer` on tiled renderers, ...), and some
 * reject GLSL that desktop drivers accept. Rather than giving up on the first
 * refusal we retry with progressively plainer attributes, and we keep the real
 * driver error so the UI can explain what happened instead of just saying
 * "WebGL unavailable".
 */

export interface GLOptions { alpha?: boolean }

/** Attribute sets to try, most desirable first. */
function attempts(alpha: boolean): WebGLContextAttributes[] {
  return [
    {
      alpha,
      antialias: false,
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: false,
    },
    // No power hint: some mobile drivers fail the request outright with it.
    { alpha, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false },
    // No preserveDrawingBuffer: costly/unsupported on some tiled renderers.
    { alpha, antialias: false, premultipliedAlpha: false },
    // Bare minimum, then browser defaults.
    { alpha },
    {},
  ];
}

export class GPUError extends Error {
  constructor(message: string, readonly detail?: string) {
    super(message);
    this.name = 'GPUError';
  }
}

/**
 * Create a WebGL2 context, retrying with plainer attributes if the driver
 * refuses. Throws a GPUError carrying the reason when none work.
 */
export function createGL(canvas: HTMLCanvasElement, opts: GLOptions = {}): WebGL2RenderingContext {
  const alpha = opts.alpha ?? false;
  let sawLost = false;
  for (const attrs of attempts(alpha)) {
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl2', attrs) as WebGL2RenderingContext | null;
    } catch {
      gl = null;
    }
    if (gl) {
      if (!gl.isContextLost()) return gl;
      sawLost = true;
    }
  }
  if (typeof WebGL2RenderingContext === 'undefined') {
    throw new GPUError(
      'This browser has no WebGL2 support.',
      'Lemonit needs WebGL2. On iPhone/iPad use Safari 15+; on Android update Chrome and Android System WebView.',
    );
  }
  throw new GPUError(
    sawLost ? 'The graphics context was lost and could not be recreated.' : 'The browser refused a WebGL2 context.',
    sawLost
      ? 'The GPU reset (common when switching apps or under memory pressure). Close other tabs/apps and press Retry.'
      : 'Hardware acceleration may be switched off, or the GPU driver is blocklisted. Check chrome://gpu, enable hardware acceleration, or update the browser/WebView.',
  );
}

/**
 * Probe what the browser can do, independent of the app's own canvas. Used to
 * tell "this device has no WebGL2 at all" apart from "our shader/context was
 * rejected", which is what the diagnostics panel needs to say.
 */
export function gpuProbe(): string {
  try {
    const c = document.createElement('canvas');
    c.width = 2; c.height = 2;
    const gl = c.getContext('webgl2') as WebGL2RenderingContext | null;
    if (!gl) return 'A test canvas could not get a WebGL2 context either.';
    const info = gpuSummary(gl);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return `WebGL2 works on a test canvas ${info ? `· ${info}` : ''}`;
  } catch (e) {
    return `Probe failed: ${errorMessage(e)}`;
  }
}

/** Human-readable GPU description for the diagnostics panel. */
export function gpuSummary(gl: WebGL2RenderingContext): string {
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const vendor = dbg ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) : '';
    const version = String(gl.getParameter(gl.VERSION));
    return [renderer || vendor, version].filter(Boolean).join(' · ');
  } catch {
    return 'unknown GPU';
  }
}

/**
 * Rewrite a shader for drivers with a stricter/older GLSL front end.
 * `highp` samplers are the usual sticking point on mobile: sampler precision
 * does not affect sampling of normalized textures, so dropping to mediump is
 * safe and widely accepted.
 */
export function compatShader(src: string): string {
  return src
    .replace(/precision\s+highp\s+sampler3D\s*;/g, 'precision mediump sampler3D;')
    .replace(/precision\s+highp\s+sampler2D\s*;/g, 'precision mediump sampler2D;');
}
