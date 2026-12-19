import { Pass } from './gl.js';
import { MOVES_GLSL, scatter, seeded } from './moves.js';

// A whole sheet as one pure function: pixel in, colour out. Nothing is stored between
// frames, so it can run forwards, backwards, or at any magnification.

const MAX_DROPS = 96, MAX_COMBS = 5;

const PATTERN_FS = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uSize;              // sheet size in its own units
uniform float uPx;               // sheet units per pixel
uniform int uDropCount, uCombCount;
uniform vec4 uDrops[${MAX_DROPS}];
uniform vec4 uCombA[${MAX_COMBS}], uCombB[${MAX_COMBS}], uCombC[${MAX_COMBS}];
uniform vec4 uCurl;
uniform vec3 uGround, uInks[4];
uniform vec4 uLoupe;             // xy, radius, 1 when shown
uniform vec4 uBar;               // along, gap, phase, thickness of the comb being drawn
uniform vec2 uBarDir;
uniform float uTooth;            // paper grain, 0 for wet ink
out vec4 o;
${MOVES_GLSL}

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}

vec3 inkAt(vec2 p) {
  p = unCurl(p, uCurl);
  for (int i = uCombCount - 1; i >= 0; i--) p = unComb(p, uCombA[i], uCombB[i], uCombC[i], vec2(0.0));
  for (int i = uDropCount - 1; i >= 0; i--) {
    vec4 d = uDrops[i];
    vec2 v = p - d.xy;
    float q = dot(v, v), r2 = d.z * d.z;
    if (q < r2) return d.w > 3.5 ? uGround : uInks[int(d.w + 0.5)];
    p = d.xy + v * sqrt(1.0 - r2 / q);
  }
  return uGround;
}

void main() {
  vec2 p = gl_FragCoord.xy * uPx;
  float px = uPx;
  float lens = uLoupe.w > 0.0 ? length(p - uLoupe.xy) / uLoupe.z : 2.0;
  vec2 at = p;
  if (lens < 1.0) {
    // Five times closer, flattening towards the rim as a real lens does.
    float zoom = mix(0.19, 0.34, pow(lens, 6.0));
    at = uLoupe.xy + (p - uLoupe.xy) * zoom;
    px *= zoom;
  }
  vec3 col = (inkAt(at + px * vec2(-0.125, -0.375)) + inkAt(at + px * vec2(0.375, -0.125))
            + inkAt(at + px * vec2(0.125, 0.375)) + inkAt(at + px * vec2(-0.375, 0.125))) * 0.25;

  if (uTooth > 0.0) col *= 1.0 - uTooth * (noise(p * 0.9) * 0.6 + noise(p * 0.23) * 0.4 - 0.5);

  // The comb in use: a wooden bar, its pins, and its shadow on the water.
  if (uBar.y > 0.0 && lens > 1.0) {
    vec2 n = vec2(-uBarDir.y, uBarDir.x);
    float a = dot(p, uBarDir) - uBar.x, c = dot(p, n) - uBar.z;
    float d = abs(mod(c + 0.5 * uBar.y, uBar.y) - 0.5 * uBar.y);
    float thick = uBar.w;
    float shade = smoothstep(thick * 1.5, 0.0, abs(a - thick * 0.55)) * 0.3;
    col *= 1.0 - shade;
    float pin = smoothstep(uPx, -uPx, d - thick * 0.085) * step(-thick * 0.05, a) * step(a, thick * 0.6);
    col = mix(col, vec3(0.78, 0.77, 0.82), pin);
    float bar = smoothstep(uPx, -uPx, abs(a - thick) - thick * 0.5);
    vec3 wood = mix(vec3(0.91, 0.75, 0.53), vec3(0.72, 0.52, 0.32), smoothstep(0.62, 0.78, (a - thick * 0.5) / thick));
    wood *= 0.96 + 0.06 * noise(vec2(a * 1.6, c * 0.05));
    float peg = smoothstep(uPx, -uPx, length(vec2(d, a - thick * 0.9)) - thick * 0.12);
    col = mix(col, mix(wood, vec3(0.5, 0.35, 0.2), peg), bar);
  }

  if (lens < 1.12) {
    float w = uPx / uLoupe.z;
    vec2 dir = (p - uLoupe.xy) / (uLoupe.z * max(lens, 1e-3));
    float glare = smoothstep(0.5, 1.0, dot(dir, normalize(vec2(-0.6, 0.8)))) * smoothstep(0.55, 0.95, lens);
    if (lens < 1.0) col = mix(col, vec3(1.0), glare * 0.28) * (1.0 - 0.16 * pow(lens, 9.0));
    float rim = smoothstep(1.0 - w, 1.0 + w, lens) * (1.0 - smoothstep(1.07 - w, 1.07 + w, lens));
    vec3 brass = mix(vec3(0.42, 0.28, 0.12), vec3(1.0, 0.87, 0.55), 0.5 + 0.5 * dot(dir, normalize(vec2(-0.6, 0.8))));
    col = mix(col, brass, rim);
    col *= 1.0 - 0.35 * step(1.07, lens) * smoothstep(1.12, 1.07, lens);
  }
  o = vec4(col, 1.0);
}`;

export class Pattern {
  constructor(gl) {
    this.gl = gl;
    this.pass = new Pass(gl, PATTERN_FS);
  }

  draw(into, { size, px, drops, combs = [], curl = [1, 0, 0, 1], colours, loupe = [0, 0, 1, 0], bar = [0, 0, 0, 1], barDir = [1, 0], tooth = 0 }) {
    const used = combs.slice(0, MAX_COMBS);
    const fill = (key) => (used.length ? used.flatMap((c) => c[key]) : [1, 0, 1, 0]);
    this.pass.run(into, {
      uSize: size, uPx: px, uDropCount: drops.length, uDrops: drops.length ? drops.flat() : [0, 0, 0, 0],
      uCombCount: used.length, uCombA: fill('a'), uCombB: fill('b'), uCombC: fill('c'),
      uCurl: curl, uGround: colours.ground, uInks: colours.four,
      uLoupe: loupe, uBar: bar, uBarDir: barDir, uTooth: tooth,
    });
  }
}

// ---- recipes ----------------------------------------------------------------------
// Lengths are thousandths of the sheet's size (the square root of its area), so the
// same recipe suits a postcard and a whole window.

const UP = Math.PI / 2, DOWN = -Math.PI / 2;
const rake = { angle: UP, gap: 158, pull: 300, drag: 27 };
const back = { ...rake, angle: DOWN, phase: 79 };
const fine = { angle: 0, gap: 23, pull: 92, drag: 4.6 };

export const RECIPES = [
  { id: 'stone', name: 'Stone', noun: 'stone pattern', how: 'Thrown, then left alone.', seed: 5, combs: [] },
  { id: 'gelgit', name: 'Gel-git', noun: 'gel-git', how: 'Raked up, then back, half a gap over.', seed: 11, combs: [rake, back] },
  { id: 'nonpareil', name: 'Nonpareil', noun: 'nonpareil', how: 'Gel-git, then one pass of a fine comb.', seed: 21, combs: [rake, back, fine] },
  { id: 'bouquet', name: 'Bouquet', noun: 'bouquet', how: 'Nonpareil, then a wide rake that sways.', seed: 8, combs: [rake, back, fine, { angle: UP, gap: 176, pull: 150, drag: 34, sway: 44, swayLength: 330 }] },
  { id: 'curl', name: 'French curl', noun: 'French curl', how: 'Gel-git, then pins turned in place.', seed: 3, combs: [rake, back], curl: { gap: 190, turn: 6.2 } },
];

// Ink thrown over a w × h sheet: a few dark veins first, colour on top.
export function thrown(seed, w, h, count = 78) {
  const rand = seeded(seed), unit = Math.sqrt(w * h);
  const order = [3, 1, 4, 2, 0, 1, 4, 0, 2, 1, 0, 4, 3, 0, 2];
  return scatter(rand, count, w, h, unit * 0.082, order).map((d) => [d.x, d.y, d.r, d.ink]);
}

// Turn one recipe step into shader numbers. `k` is how far the comb has got, 0 to 1.
export function combStep(step, w, h, k = 1) {
  const unit = Math.sqrt(w * h) / 1000;
  const { angle, gap, pull, drag, phase = 0, sway = 0, swayLength = 1 } = step;
  const dir = [Math.round(Math.cos(angle) * 1e6) / 1e6, Math.round(Math.sin(angle) * 1e6) / 1e6];
  const ends = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => x * dir[0] + y * dir[1]);
  const soft = pull * unit * 2.2, near = Math.min(...ends), far = Math.max(...ends) + soft;
  const front = k >= 1 ? far + soft : near + (far - near) * k;
  return {
    a: [...dir, gap * unit, phase * unit],
    b: [k > 0 ? pull * unit : 0, drag * unit, front, soft],
    c: [sway * unit, swayLength * unit, 0, 0],
    dir,
    front: front - soft * 0.35,
  };
}
