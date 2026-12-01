/**
 * GLSL ES 3.00 shaders for the compositor.
 * One uber-shader handles crop/transform (via quad + UVs), color grading,
 * curves, 3D LUTs, chroma key, masks, vignette, blur, sharpen and advanced
 * blend modes (by sampling a copy of the destination). A second shader
 * implements transitions between two rendered layers.
 */

export const QUAD_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;      // clip-space destination quad
layout(location=1) in vec2 aUV;
out vec2 vUV;
out vec2 vScreenUV;
uniform vec2 uResolution;
void main() {
  vUV = aUV;
  gl_Position = vec4(aPos, 0.0, 1.0);
  vScreenUV = aPos * 0.5 + 0.5;
}`;

export const CLIP_FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUV;
in vec2 vScreenUV;
out vec4 outColor;

uniform sampler2D uTex;
uniform sampler2D uDest;
uniform sampler2D uCurves;
uniform sampler3D uLut;
uniform vec2 uTexel;          // 1/sourceSize
uniform int uHasCurves;
uniform int uHasLut;
uniform float uLutSize;
uniform float uExposure;
uniform float uContrast;
uniform float uSaturation;
uniform float uTemperature;
uniform float uTint;
uniform float uGamma;
uniform float uVignette;
uniform float uBlur;          // px radius in source space
uniform float uSharpen;
uniform float uOpacity;
uniform int uBlend;           // 0 normal 1 screen 2 multiply 3 overlay 4 add 5 darken 6 lighten
uniform int uChromaOn;
uniform vec3 uKeyColor;
uniform float uChromaSim;
uniform float uChromaSmooth;
uniform int uMaskOn;
uniform int uMaskShape;       // 0 rect 1 ellipse 2 linear 3 mirror
uniform int uMaskInvert;
uniform vec4 uMaskRect;       // x,y,w,h in uv
uniform float uMaskFeather;
uniform float uMaskRot;       // radians, about the mask centre

vec3 rgb2ycc(vec3 c) {
  return vec3(
    0.299*c.r + 0.587*c.g + 0.114*c.b,
    -0.168736*c.r - 0.331264*c.g + 0.5*c.b,
    0.5*c.r - 0.418688*c.g - 0.081312*c.b
  );
}

vec3 sampleBlur(vec2 uv) {
  if (uBlur < 0.01) return texture(uTex, uv).rgb;
  vec2 r = uTexel * uBlur;
  vec3 c = texture(uTex, uv).rgb * 0.2;
  c += texture(uTex, uv + vec2( r.x, 0.0)).rgb * 0.1;
  c += texture(uTex, uv + vec2(-r.x, 0.0)).rgb * 0.1;
  c += texture(uTex, uv + vec2(0.0,  r.y)).rgb * 0.1;
  c += texture(uTex, uv + vec2(0.0, -r.y)).rgb * 0.1;
  c += texture(uTex, uv + vec2( r.x,  r.y)*0.7).rgb * 0.1;
  c += texture(uTex, uv + vec2(-r.x,  r.y)*0.7).rgb * 0.1;
  c += texture(uTex, uv + vec2( r.x, -r.y)*0.7).rgb * 0.1;
  c += texture(uTex, uv + vec2(-r.x, -r.y)*0.7).rgb * 0.1;
  return c;
}

vec3 blendOverlay(vec3 b, vec3 s) {
  return mix(2.0*b*s, 1.0 - 2.0*(1.0-b)*(1.0-s), step(0.5, b));
}

void main() {
  vec4 src = texture(uTex, vUV);
  vec3 c = sampleBlur(vUV);

  // sharpen (unsharp mask)
  if (uSharpen > 0.001) {
    vec2 r = uTexel * 1.5;
    vec3 around = (texture(uTex, vUV+vec2(r.x,0)).rgb + texture(uTex, vUV-vec2(r.x,0)).rgb
                 + texture(uTex, vUV+vec2(0,r.y)).rgb + texture(uTex, vUV-vec2(0,r.y)).rgb) * 0.25;
    c += (c - around) * uSharpen * 2.0;
  }

  // exposure / contrast
  c *= pow(2.0, uExposure);
  c = (c - 0.5) * (1.0 + uContrast) + 0.5;

  // temperature / tint (predictable channel mix)
  c.r *= 1.0 + 0.18 * uTemperature;
  c.b *= 1.0 - 0.18 * uTemperature;
  c.g *= 1.0 + 0.12 * uTint;
  c.r *= 1.0 + 0.06 * uTint;
  c.b *= 1.0 + 0.06 * uTint;

  // saturation
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, 1.0 + uSaturation);

  // gamma
  c = pow(max(c, vec3(0.0)), vec3(1.0 / max(uGamma, 0.05)));

  // curves
  if (uHasCurves == 1) {
    c.r = texture(uCurves, vec2(clamp(c.r,0.0,1.0), 0.5)).r;
    c.g = texture(uCurves, vec2(clamp(c.g,0.0,1.0), 0.5)).g;
    c.b = texture(uCurves, vec2(clamp(c.b,0.0,1.0), 0.5)).b;
  }

  // 3D LUT
  if (uHasLut == 1) {
    float s = uLutSize;
    vec3 uvw = clamp(c, 0.0, 1.0) * ((s - 1.0) / s) + 0.5 / s;
    c = texture(uLut, uvw).rgb;
  }

  c = clamp(c, 0.0, 1.0);

  // vignette (in screen space of the drawn quad)
  if (uVignette > 0.001) {
    vec2 d = vUV - 0.5;
    float v = smoothstep(0.75, 0.25, length(d) * (1.0 + uVignette));
    c *= mix(1.0, v, uVignette);
  }

  float alpha = src.a * uOpacity;

  // chroma key
  if (uChromaOn == 1) {
    vec3 ycc = rgb2ycc(c);
    vec3 key = rgb2ycc(uKeyColor);
    float dist = length(ycc.yz - key.yz);
    float a = smoothstep(uChromaSim, uChromaSim + max(uChromaSmooth, 0.005), dist);
    alpha *= a;
    // despill
    float spill = max(0.0, c.g - max(c.r, c.b));
    c.g -= spill * 0.5 * (1.0 - a);
  }

  // mask
  if (uMaskOn == 1) {
    vec2 center = uMaskRect.xy + uMaskRect.zw * 0.5;
    vec2 p = vUV;
    // Rotate the sample into the mask's own frame, so one SDF per shape serves
    // every angle instead of needing a rotated variant of each.
    if (uMaskRot != 0.0) {
      float cs = cos(uMaskRot), sn = sin(uMaskRot);
      vec2 r = p - center;
      p = center + vec2(r.x * cs + r.y * sn, -r.x * sn + r.y * cs);
    }
    float d;
    if (uMaskShape == 0) {
      // NB: "half" is a reserved word in GLSL ES 3.00 - strict mobile GPU
      // compilers reject it, so this must stay named halfSize.
      vec2 halfSize = uMaskRect.zw * 0.5;
      vec2 q = abs(p - center) - halfSize;
      d = max(q.x, q.y); // negative inside
    } else if (uMaskShape == 1) {
      vec2 q = (p - center) / (uMaskRect.zw * 0.5 + 1e-5);
      d = (length(q) - 1.0) * min(uMaskRect.z, uMaskRect.w) * 0.5;
    } else if (uMaskShape == 2) {
      // linear: a soft half-plane split across the centre line
      d = p.y - center.y;
    } else {
      // mirror: a symmetric band about the centre line
      d = abs(p.y - center.y) - uMaskRect.w * 0.5;
    }
    float feather = max(uMaskFeather, 0.002);
    float a = 1.0 - smoothstep(-feather, feather, d);
    if (uMaskInvert == 1) a = 1.0 - a;
    alpha *= a;
  }

  // advanced blend modes: read destination copy
  if (uBlend != 0 && uBlend != 4 && alpha > 0.001) {
    vec3 dest = texture(uDest, vScreenUV).rgb;
    vec3 blended;
    if (uBlend == 1) blended = 1.0 - (1.0 - dest) * (1.0 - c);        // screen
    else if (uBlend == 2) blended = dest * c;                          // multiply
    else if (uBlend == 3) blended = blendOverlay(dest, c);             // overlay
    else if (uBlend == 5) blended = min(dest, c);                      // darken
    else blended = max(dest, c);                                       // lighten
    outColor = vec4(mix(dest, blended, alpha), 1.0);
    return;
  }

  outColor = vec4(c, alpha);
}`;

export const BLIT_FS = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 outColor;
uniform sampler2D uTex;
uniform float uOpacity;
void main() {
  vec4 c = texture(uTex, vUV);
  outColor = vec4(c.rgb, c.a * uOpacity);
}`;

export const TRANSITION_FS = `#version 300 es
precision highp float;
in vec2 vUV;
out vec4 outColor;
uniform sampler2D uA;
uniform sampler2D uB;
uniform int uType;
uniform float uProgress;
void main() {
  float p = clamp(uProgress, 0.0, 1.0);
  vec2 uv = vUV;
  vec4 a = texture(uA, uv);
  vec4 b = texture(uB, uv);
  vec4 outc;
  if (uType == 0) {              // crossfade
    outc = mix(a, b, p);
  } else if (uType == 1) {       // fade through black
    outc = p < 0.5 ? mix(a, vec4(0,0,0,1), p*2.0) : mix(vec4(0,0,0,1), b, (p-0.5)*2.0);
  } else if (uType == 2) {       // fade through white
    outc = p < 0.5 ? mix(a, vec4(1), p*2.0) : mix(vec4(1), b, (p-0.5)*2.0);
  } else if (uType == 3) {       // wipe left
    outc = uv.x > 1.0 - p ? b : a;
  } else if (uType == 4) {       // wipe right
    outc = uv.x < p ? b : a;
  } else if (uType == 5) {       // slide left
    vec2 ua = vec2(uv.x + p, uv.y);
    vec2 ub = vec2(uv.x - (1.0 - p), uv.y);
    outc = uv.x > 1.0 - p ? texture(uB, ub) : texture(uA, ua);
  } else if (uType == 6) {       // slide right
    vec2 ua = vec2(uv.x - p, uv.y);
    vec2 ub = vec2(uv.x + (1.0 - p), uv.y);
    outc = uv.x < p ? texture(uB, ub) : texture(uA, ua);
  } else if (uType == 7) {       // circle open
    float d = length(uv - 0.5) / 0.7071;
    outc = d < p ? b : a;
  } else if (uType == 8) {       // zoom in
    float s = mix(1.6, 1.0, p);
    vec2 ub = (uv - 0.5) / s + 0.5;
    vec4 bb = texture(uB, ub);
    outc = mix(a, bb, p);
  } else {                       // pixelize
    float cells = mix(60.0, 1.0, p < 0.5 ? p*2.0 : (1.0-p)*2.0);
    cells = max(cells, 1.0);
    vec2 quv = (floor(uv * cells) + 0.5) / cells;
    outc = p < 0.5 ? texture(uA, quv) : texture(uB, quv);
  }
  outColor = outc;
}`;
