import { MOVES_GLSL } from './moves.js';

export const LIVE = 32;   // drops drawn as exact circles since the last bake
export const GROW = 48;   // drops still spreading
export const PULLS = 96;  // small tooth movements undone per pass
export const TIPS = 13;   // teeth that stir the fluid
export const HITS = 16;   // new ripples per frame

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

// Shared by every shader that asks "what ink is at this point?"
const LOOKUP = /* glsl */ `
uniform vec2 uSize;
uniform sampler2D uFlow, uInk, uWord;
uniform vec4 uWordBox;
uniform float uWordGrow;
uniform int uLiveCount;
uniform vec4 uLive[${LIVE}];
uniform vec4 uCombA, uCombB, uCombC, uCurl;
uniform vec2 uFade;
${MOVES_GLSL}

vec2 flowAt(vec2 p) {
  vec2 res = vec2(textureSize(uFlow, 0));
  vec2 t = p / uSize * res - 0.5, f = fract(t);
  ivec2 i = ivec2(floor(t)), lo = ivec2(0), hi = ivec2(res) - 1;
  vec2 a = texelFetch(uFlow, clamp(i, lo, hi), 0).xy;
  vec2 b = texelFetch(uFlow, clamp(i + ivec2(1, 0), lo, hi), 0).xy;
  vec2 c = texelFetch(uFlow, clamp(i + ivec2(0, 1), lo, hi), 0).xy;
  vec2 d = texelFetch(uFlow, clamp(i + ivec2(1, 1), lo, hi), 0).xy;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Walk one point back to where its ink sat when the pattern was last baked.
vec2 sourceOf(vec2 p) {
  p = unCurl(unComb(p, uCombA, uCombB, uCombC, uFade), uCurl);
  return p + flowAt(p);
}

// Threads thinner than a pixel are averaged, not sampled at random. The GPU's
// anisotropic filter does this well once it is told how the map is stretched.
vec4 inkNear(vec2 q) {
  return textureGrad(uInk, q / uSize, 0.62 * dFdx(q) / uSize, 0.62 * dFdy(q) / uSize);
}

vec4 only(float ink) {
  return vec4(equal(ivec4(int(ink + 0.5)), ivec4(0, 1, 2, 3)));
}

// Push mixed weights towards whichever ink dominates, so edges stay one pixel wide.
vec4 crisp(vec4 w, float k) {
  float clear = pow(max(0.0, 1.0 - dot(w, vec4(1.0))), k);
  w = pow(max(w, 0.0), vec4(k));
  return w / (dot(w, vec4(1.0)) + clear + 1e-5);
}

// Does any of the newest drops reach this point? Most pixels are nowhere near one.
bool dropsNear(vec2 q) {
  float margin = 2.0 * length(fwidth(q)) + 0.5;
  for (int i = 0; i < uLiveCount; i++) {
    vec2 d = q - uLive[i].xy;
    float reach = uLive[i].z + margin;
    if (dot(d, d) < reach * reach) return true;
  }
  return false;
}

// Shapes that are still exact geometry: the lettering and, where asked for, the newest drops.
vec4 layers(vec2 q, vec4 w, bool drops) {
  if (uWordGrow > 0.0) {
    vec2 t = (q - uWordBox.xy) / uWordBox.zw;
    float grow = clamp(uWordGrow * 1.7 - clamp(t.x, 0.0, 1.0) * 0.7, 0.0, 1.0);
    float inside = texture(uWord, t).r - 90.0 * pow(1.0 - grow, 3.0);
    w = mix(w, only(3.0), clamp(inside / max(fwidth(inside), 1e-3) + 0.5, 0.0, 1.0));
  }
  float pixel = max(0.7 * length(fwidth(q)), 1e-4);
  if (!drops) return w;
  for (int i = 0; i < uLiveCount; i++) {
    w = mix(w, only(uLive[i].w), clamp((uLive[i].z - length(q - uLive[i].xy)) / pixel + 0.5, 0.0, 1.0));
  }
  return w;
}
`;

const CUBIC = /* glsl */ `
vec4 cubic(float t) {
  float t2 = t * t, t3 = t2 * t;
  return 0.5 * vec4(-t3 + 2.0 * t2 - t, 3.0 * t3 - 5.0 * t2 + 2.0, -3.0 * t3 + 4.0 * t2 + t, t3 - t2);
}
`;

// Advance the map of where everything came from by one frame.
export const FLOW_FS = HEAD + /* glsl */ `
uniform vec2 uSize;
uniform sampler2D uFlow, uVel;
uniform float uDt, uHeal, uReach;
uniform int uGrowCount, uPullCount;
uniform vec4 uGrow[${GROW}], uPulls[${PULLS}];
out vec2 oFlow;
${MOVES_GLSL}${CUBIC}

vec2 flowCubic(vec2 p) {
  vec2 res = vec2(textureSize(uFlow, 0));
  vec2 t = p / uSize * res - 0.5, f = fract(t);
  ivec2 i = ivec2(floor(t)), hi = ivec2(res) - 1;
  vec4 wx = cubic(f.x), wy = cubic(f.y);
  vec2 sum = vec2(0.0);
  for (int y = 0; y < 4; y++)
    for (int x = 0; x < 4; x++)
      sum += wx[x] * wy[y] * texelFetch(uFlow, clamp(i + ivec2(x - 1, y - 1), ivec2(0), hi), 0).xy;
  return sum;
}

// Flow around a thin rod that moves by m, seen at offset r from it. It comes from a
// stream function, so it never squeezes or stretches the water.
vec2 around(vec2 r, vec2 m) {
  float s2 = uReach * uReach;
  float k = 1.0 / (1.0 + dot(r, r) / s2);
  float side = m.x * r.y - m.y * r.x;
  return k * (m - 2.0 * k * side / s2 * vec2(r.y, -r.x));
}

void main() {
  vec2 p = gl_FragCoord.xy / vec2(textureSize(uFlow, 0)) * uSize;
  vec2 b = p;
  for (int i = uPullCount - 1; i >= 0; i--) b -= around(b - uPulls[i].xy, uPulls[i].zw);
  b -= uDt * texture(uVel, b / uSize).xy;
  for (int i = uGrowCount - 1; i >= 0; i--) b = unDrop(b, uGrow[i].xy, uGrow[i].z, uGrow[i].w);
  b = clamp(b, vec2(0.0), uSize);
  oFlow = (b + flowCubic(b) - p) * uHeal;
}
`;

// Redraw the ink through the map, after which the map starts again from zero.
export const BAKE_FS = HEAD + LOOKUP + /* glsl */ `
out vec4 oInk;

vec4 inkCubic(vec2 uv) {
  vec2 res = vec2(textureSize(uInk, 0));
  vec2 pos = uv * res, c = floor(pos - 0.5) + 0.5, f = pos - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 a = (c - 1.0) / res, b = (c + w2 / w12) / res, d = (c + 2.0) / res;
  vec4 s = texture(uInk, vec2(b.x, b.y)) * w12.x * w12.y;
  s += texture(uInk, vec2(a.x, b.y)) * w0.x * w12.y + texture(uInk, vec2(d.x, b.y)) * w3.x * w12.y;
  s += texture(uInk, vec2(b.x, a.y)) * w12.x * w0.y + texture(uInk, vec2(b.x, d.y)) * w12.x * w3.y;
  s += texture(uInk, vec2(a.x, a.y)) * w0.x * w0.y + texture(uInk, vec2(d.x, a.y)) * w3.x * w0.y;
  s += texture(uInk, vec2(a.x, d.y)) * w0.x * w3.y + texture(uInk, vec2(d.x, d.y)) * w3.x * w3.y;
  return clamp(s, 0.0, 1.0);
}

void main() {
  vec2 px = uSize / vec2(textureSize(uInk, 0));
  vec2 q = sourceOf(gl_FragCoord.xy * px);
  vec2 jx = dFdx(q), jy = dFdy(q);
  vec4 w;
  if (max(length(jx), length(jy)) < 1.3 * px.x) {
    w = inkCubic(q / uSize);
  } else {
    w = inkNear(q);
  }
  // Only the inside of a growing drop is truly enlarged, so only there do edges need
  // tightening. Anywhere else it would chop fine threads into dots.
  float area = abs(jx.x * jy.y - jx.y * jy.x) / (px.x * px.y);
  oInk = layers(q, crisp(w, 1.02 + 0.5 * (1.0 - smoothstep(0.5, 0.93, area))), true);
}
`;

// Velocity: carry the current along itself, then let the teeth grip it.
export const STIR_FS = HEAD + /* glsl */ `
uniform vec2 uSize;
uniform sampler2D uVel;
uniform float uDt, uCalm, uTipReach, uTipGrip;
uniform int uTipCount;
uniform vec4 uTips[${TIPS}];
uniform vec2 uTipVel;
out vec2 oVel;

void main() {
  vec2 p = gl_FragCoord.xy / vec2(textureSize(uVel, 0)) * uSize;
  vec2 b = p - uDt * texture(uVel, p / uSize).xy;
  vec2 v = texture(uVel, b / uSize).xy * exp(-uCalm * uDt);
  float grip = 0.0;
  for (int i = 0; i < uTipCount; i++) {
    vec2 a = uTips[i].xy, ab = uTips[i].zw - a, ap = p - a;
    vec2 d = ap - ab * clamp(dot(ap, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
    grip = max(grip, exp(-dot(d, d) / (uTipReach * uTipReach)));
  }
  v = mix(v, uTipVel, grip * uTipGrip);
  vec2 wall = smoothstep(vec2(0.0), vec2(20.0), p) * smoothstep(vec2(0.0), vec2(20.0), uSize - p);
  oVel = v * wall;
}
`;

export const DIVERGE_FS = HEAD + /* glsl */ `
uniform sampler2D uVel;
out vec2 o;
void main() {
  vec2 px = 1.0 / vec2(textureSize(uVel, 0)), uv = gl_FragCoord.xy * px;
  float l = texture(uVel, uv - vec2(px.x, 0)).x, r = texture(uVel, uv + vec2(px.x, 0)).x;
  float b = texture(uVel, uv - vec2(0, px.y)).y, t = texture(uVel, uv + vec2(0, px.y)).y;
  o = vec2(0.5 * (r - l + t - b), 0.0);
}
`;

export const PRESSURE_FS = HEAD + /* glsl */ `
uniform sampler2D uPressure, uDivergence;
uniform float uKeep;
out vec2 o;
void main() {
  vec2 px = 1.0 / vec2(textureSize(uPressure, 0)), uv = gl_FragCoord.xy * px;
  float n = texture(uPressure, uv - vec2(px.x, 0)).x + texture(uPressure, uv + vec2(px.x, 0)).x
          + texture(uPressure, uv - vec2(0, px.y)).x + texture(uPressure, uv + vec2(0, px.y)).x;
  o = vec2((n * uKeep - texture(uDivergence, uv).x) * 0.25, 0.0);
}
`;

// Subtract the pressure gradient: what remains is flow that neither piles up nor thins out.
export const PROJECT_FS = HEAD + /* glsl */ `
uniform sampler2D uVel, uPressure;
out vec2 oVel;
void main() {
  vec2 px = 1.0 / vec2(textureSize(uPressure, 0)), uv = gl_FragCoord.xy * px;
  vec2 grad = 0.5 * vec2(
    texture(uPressure, uv + vec2(px.x, 0)).x - texture(uPressure, uv - vec2(px.x, 0)).x,
    texture(uPressure, uv + vec2(0, px.y)).x - texture(uPressure, uv - vec2(0, px.y)).x);
  oVel = texture(uVel, uv).xy - grad;
}
`;

// Surface waves: x holds height, y holds how fast it is rising.
export const RIPPLE_FS = HEAD + /* glsl */ `
uniform vec2 uSize;
uniform sampler2D uRipple;
uniform int uHitCount;
uniform vec4 uHits[${HITS}];
out vec2 o;
void main() {
  vec2 px = 1.0 / vec2(textureSize(uRipple, 0)), uv = gl_FragCoord.xy * px;
  vec2 s = texture(uRipple, uv).xy;
  float side = texture(uRipple, uv + vec2(px.x, 0)).x + texture(uRipple, uv - vec2(px.x, 0)).x
             + texture(uRipple, uv + vec2(0, px.y)).x + texture(uRipple, uv - vec2(0, px.y)).x;
  float diag = texture(uRipple, uv + px).x + texture(uRipple, uv - px).x
             + texture(uRipple, uv + vec2(px.x, -px.y)).x + texture(uRipple, uv + vec2(-px.x, px.y)).x;
  float v = (s.y + (side * 0.2 + diag * 0.05 - s.x) * 0.95) * 0.982;
  float h = (s.x + v) * 0.998;
  vec2 p = uv * uSize;
  for (int i = 0; i < uHitCount; i++) {
    vec2 d = p - uHits[i].xy;
    h += uHits[i].w * exp(-dot(d, d) / (uHits[i].z * uHits[i].z));
  }
  o = vec2(h, v);
}
`;

const COLOUR = /* glsl */ `
uniform vec3 uGround, uInks[4];
vec3 colour(vec4 w) {
  return uGround * max(0.0, 1.0 - dot(w, vec4(1.0))) + uInks[0] * w.x + uInks[1] * w.y + uInks[2] * w.z + uInks[3] * w.w;
}
const vec2 TAPS[4] = vec2[4](vec2(-0.125, -0.375), vec2(0.375, -0.125), vec2(0.125, 0.375), vec2(-0.375, 0.125));
`;

// What you see: the ink through a moving, wet surface.
export const SHOW_FS = HEAD + LOOKUP + COLOUR + /* glsl */ `
uniform sampler2D uRipple;
uniform float uDpr, uTime, uSwell;
out vec4 o;

float window4(vec2 p, float blur) {
  vec2 a = 1.0 - smoothstep(vec2(1.0 - blur), vec2(1.0 + blur), abs(p));
  float bars = smoothstep(0.015, 0.03 + blur, abs(p.x)) * smoothstep(0.015, 0.03 + blur, abs(abs(p.y) - 0.36));
  return a.x * a.y * bars;
}

void main() {
  vec2 p = gl_FragCoord.xy / uDpr, uv = p / uSize;
  vec2 px = 1.0 / vec2(textureSize(uRipple, 0));
  float h = texture(uRipple, uv).x;
  float l = texture(uRipple, uv - vec2(px.x, 0)).x, r = texture(uRipple, uv + vec2(px.x, 0)).x;
  float b = texture(uRipple, uv - vec2(0, px.y)).x, t = texture(uRipple, uv + vec2(0, px.y)).x;
  vec2 slope = vec2(r - l, t - b);
  float bend = l + r + b + t - 4.0 * h;

  // A slow swell keeps the bath alive when nobody touches it.
  vec2 swell = vec2(
    sin(p.y * 0.0071 + uTime * 0.53) + 0.6 * sin(p.x * 0.0052 - p.y * 0.0043 + uTime * 0.37),
    sin(p.x * 0.0064 - uTime * 0.47) + 0.6 * sin(p.x * 0.0039 + p.y * 0.0057 + uTime * 0.31));
  vec2 q = p - slope * 26.0 + swell * uSwell;

  // Four samples per pixel keep edges smooth. One check covers all four.
  vec2 s[4], mid = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    s[i] = sourceOf(q + TAPS[i] / uDpr);
    mid += s[i] * 0.25;
  }
  bool drops = dropsNear(mid);
  vec4 w = vec4(0.0);
  for (int i = 0; i < 4; i++) w += layers(s[i], crisp(inkNear(s[i]), 1.8), drops);
  vec3 col = colour(w * 0.25);

  // Light: ripples focus it on the tray floor and tilt the window's reflection.
  float clearWater = max(0.0, 1.0 - dot(w * 0.25, vec4(1.0)));
  col *= 1.0 - bend * mix(0.5, 1.4, clearWater);
  col += dot(slope, vec2(-0.5, 0.8)) * 0.55;

  float unit = min(uSize.x, uSize.y);
  vec2 glass = (p - uSize * vec2(0.83, 0.80)) / (unit * vec2(0.2, 0.31));
  glass = vec2(glass.x + glass.y * 0.28, glass.y - glass.x * 0.1) + slope * 9.0 + swell * 0.018;
  col += window4(glass, 0.14) * 0.07 * smoothstep(1.5, -0.6, glass.y);
  o = vec4(col, 1.0);
}
`;

export const AIR_VS = `#version 300 es
layout(location = 0) in vec4 aDrop;
layout(location = 1) in float aInk;
uniform vec2 uSize;
uniform float uDpr, uShadow;
uniform vec3 uInks[4], uGround;
out vec3 vInk;
void main() {
  float lift = 1.0 + aDrop.z / 800.0;
  vec2 c = uSize * 0.5;
  vec2 p = uShadow > 0.5 ? aDrop.xy + aDrop.z * vec2(0.16, -0.22) : c + (aDrop.xy - c) * lift;
  gl_Position = vec4(p / uSize * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 2.0 * aDrop.w * uDpr * (uShadow > 0.5 ? 1.4 + aDrop.z / 260.0 : lift);
  int i = int(aInk + 0.5);
  vInk = i > 3 ? uGround * 0.96 : uInks[i];
}`;

export const AIR_FS = HEAD + /* glsl */ `
in vec3 vInk;
uniform float uShadow;
out vec4 o;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (uShadow > 0.5) {
    float a = 0.26 * pow(max(0.0, 1.0 - r), 1.5);
    o = vec4(vec3(0.13, 0.06, 0.16) * a, a);
    return;
  }
  float edge = clamp((1.0 - r) / fwidth(r), 0.0, 1.0);
  vec3 col = vInk * (1.06 - 0.3 * r * r) + 0.6 * smoothstep(0.34, 0.1, length(p - vec2(-0.34, -0.4)));
  o = vec4(col * edge, edge);
}
`;

// A flat, dry copy of the pattern for the sheet of paper.
export const PRINT_FS = HEAD + LOOKUP + COLOUR + /* glsl */ `
uniform vec2 uOut;
out vec4 o;
void main() {
  vec2 px = uSize / uOut;
  vec4 w = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 s = sourceOf((gl_FragCoord.xy + TAPS[i]) * px);
    w += layers(s, crisp(inkNear(s), 1.8), true);
  }
  o = vec4(colour(w * 0.25), 1.0);
}
`;
