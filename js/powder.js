import { getGL, Pass, Blur, pair, target, texture, release } from './gl.js';
import { SHAPES, pour } from './shapes.js';
import { calm } from './ticker.js';

// A quarter of a million grains of pigment. The GPU keeps each one's position and
// velocity in textures; every grain has a home on a shape, a spring pulling it there,
// and a short memory of having been disturbed, during which it simply falls.

export const PIGMENTS = [
  { name: 'Indigo', shape: 'sprig', tones: ['#0a1138', '#26388f', '#7d9bea'], origin: 'Leaves of Indigofera, steeped, beaten until the air turns them blue, then dried into cakes.' },
  { name: 'Madder', shape: 'root', tones: ['#4a0a12', '#c8372a', '#ffa27e'], origin: 'Roots of Rubia tinctorum, left three years in the ground, then dried and milled.' },
  { name: 'Orpiment', shape: 'crystals', tones: ['#9c4304', '#f2a912', '#fff1a6'], origin: 'A golden ore of arsenic. Brilliant and poisonous, so most studios now reach for a safer yellow.' },
  { name: 'Tyrian purple', shape: 'shell', tones: ['#26051e', '#83205c', '#eb9fcb'], origin: 'Drawn from murex snails. In 1909 a chemist needed twelve thousand of them for 1.4 grams.' },
  { name: 'Lamp black', shape: 'lamp', tones: ['#050407', '#24222b', '#a9a5b3'], origin: 'Soot from a smoky oil flame, caught on a cool plate and ground with glue.' },
];

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const PAPER = rgb('#fffdfa');
const SPAN = 0.85;        // seconds over which grains set off when the jars change
const FLY = 0.62;         // seconds each one takes to reach the old jar

const COMMON = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
const float FAR = 1400.0, SPAN = ${SPAN}, FLY = ${FLY};
uniform sampler2D uHomeA, uHomeB, uLookA, uLookB;
uniform vec3 uSwayA, uSwayB;
uniform vec3 uFigure;      // centre x, centre y, scale
uniform float uSwitch;     // seconds since the jars were changed
uniform float uTime, uDt, uTurn, uFloor;

// Four random numbers that belong to one grain for ever (pcg4d).
vec4 chance(ivec2 ij) {
  uvec4 v = uvec4(ij, ij.x * 7 + 3, ij.y * 13 + 5) * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v ^= v >> 16u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4(v) / 4294967295.0;
}

vec3 spin(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x);
}

// From the shape's own box to the page, in CSS pixels, with the air moving it.
vec3 place(vec3 p, float flex, vec3 sway, float turn, float time) {
  float lean = sway.x * flex, h = p.y * sway.y, t = time * sway.z;
  p.x += lean * (sin(h - t) + 0.5 * sin(h * 1.9 - t * 1.7 + 1.0));
  p.z += lean * 0.7 * cos(h * 1.3 - t * 1.2);
  return vec3(uFigure.xy, 0.0) + spin(p, turn) * uFigure.z;
}
`;

const VELOCITY_FS = `${COMMON}
uniform sampler2D uPos, uVel;
uniform float uTurnWas, uReset;
uniform vec4 uHand;        // where the hand was and is
uniform vec4 uPush;        // its velocity, its radius, 1 when it has just been pressed
uniform vec2 uJarA;
out vec4 o;                // velocity, and how long the grain stays loose

// Slow eddies. No component depends on its own axis, so the flow never bunches up.
vec3 eddy(vec3 p, float t) {
  p *= 0.011;
  return vec3(sin(p.y * 1.7 + t) + sin(p.z * 2.3 - t * 1.3), sin(p.z * 1.9 + t * 0.9) + sin(p.x * 2.1 + t * 1.1), sin(p.x * 1.5 - t) + sin(p.y * 2.7 + t * 0.7));
}

void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec4 luck = chance(ij), V = texelFetch(uVel, ij, 0);
  if (uReset > 0.5) { o = vec4(0.0, 0.0, 0.0, uReset > 1.5 ? -2.0 : 0.9 * luck.y - 0.1); return; }
  vec3 p = texelFetch(uPos, ij, 0).xyz, v = V.xyz;
  float wake = V.w, t = uSwitch - luck.x * SPAN;

  if (t >= FLY && t - uDt < FLY) {
    // Out of the new jar in a spray.
    o = vec4((luck.y - 0.5) * 300.0, 380.0 + luck.z * 520.0, (luck.w - 0.5) * 300.0, -0.02);
    return;
  }
  bool leaving = t >= 0.0 && t < FLY;
  vec4 home = t < FLY ? texelFetch(uHomeA, ij, 0) : texelFetch(uHomeB, ij, 0);
  float flex = (t < FLY ? texelFetch(uLookA, ij, 0) : texelFetch(uLookB, ij, 0)).a;
  vec3 sway = t < FLY ? uSwayA : uSwayB;

  if (leaving) {
    float k = t / FLY, w = mix(3.0, 30.0, k * k);
    vec3 gap = vec3(uJarA, 0.0) - p;
    v += (w * w * gap - 1.7 * w * v + cross(vec3(0.0, 1.0, 0.0), gap) * w * 2.0 * (1.0 - k)) * uDt;
    wake = -2.0;
  } else if (wake > 0.0) {
    v *= exp(-uDt * 1.3);
    v += (vec3(0.0, -980.0, 0.0) + 330.0 * eddy(p, uTime)) * uDt;
    if (p.y <= uFloor + 0.5) {
      v.xz *= exp(-uDt * 11.0);
      v.y = abs(v.y) * 0.18;
    }
  } else {
    // Going home. The spring starts slack, with a twist, and tightens; it follows the
    // speed of its target, so a settled figure turns without smearing.
    float set = smoothstep(0.0, -1.35, wake), w = mix(1.5, 17.0, set * set);
    vec3 to = place(home.xyz, flex, sway, uTurn, uTime);
    vec3 was = place(home.xyz, flex, sway, uTurnWas, uTime - uDt);
    vec3 gap = to - p;
    v += (w * w * gap + 1.9 * w * ((to - was) / uDt - v)) * uDt;
    v += (cross(vec3(0.0, 1.0, 0.0), gap) * 2.6 + eddy(p, uTime) * 190.0) * (1.0 - set) * uDt;
  }

  // The hand sweeps a capsule from where it was to where it is.
  if (!leaving) {
    vec2 at = p.xy * FAR / (FAR - p.z), along = uHand.zw - uHand.xy;
    float k = clamp(dot(at - uHand.xy, along) / max(dot(along, along), 1e-4), 0.0, 1.0);
    vec2 off = at - uHand.xy - along * k;
    float d = length(off) / uPush.z, speed = length(uPush.xy);
    if (d < 1.0 && speed > 30.0) {
      float f = (1.0 - d) * (1.0 - d) * (0.35 + 1.1 * luck.y);
      v.xy += (uPush.xy * 0.55 + normalize(off + 1e-3) * speed * 0.45) * f;
      v.z += (luck.z - 0.5) * speed * f * 1.2;
      if (f * speed > 60.0) wake = max(wake, 0.35 + 1.9 * luck.w);
    }
    if (uPush.w > 0.5) {
      float b = length(off) / (uPush.z * 2.6);
      if (b < 1.0) {
        float f = (1.0 - b) * (0.5 + luck.y);
        v += vec3(normalize(off + 1e-3) * 900.0, (luck.z - 0.35) * 800.0) * f + vec3(0.0, 260.0 * f, 0.0);
        wake = max(wake, 0.5 + 1.9 * luck.w);
      }
    }
  }
  o = vec4(v, max(wake - uDt, -2.0));
}`;

const POSITION_FS = `${COMMON}
uniform sampler2D uPos, uVel;
uniform float uReset;
uniform vec2 uJarB;
out vec4 o;
void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy);
  vec4 luck = chance(ij), V = texelFetch(uVel, ij, 0);
  if (uReset > 1.5) {
    o = vec4(place(texelFetch(uHomeB, ij, 0).xyz, texelFetch(uLookB, ij, 0).a, uSwayB, uTurn, uTime), 1.0);
    return;
  }
  if (uReset > 0.5) {
    // Spilt on the floor in a low heap.
    float far = sqrt(-2.0 * log(max(luck.x, 1e-5))) * 0.36 * uFigure.z, a = luck.z * 6.2831853;
    float heap = 0.2 * uFigure.z * exp(-far * far / (0.12 * uFigure.z * uFigure.z)) * luck.w;
    o = vec4(uFigure.x + cos(a) * far, uFloor + heap, sin(a) * far, 1.0);
    return;
  }
  float t = uSwitch - luck.x * SPAN;
  if (t >= FLY && t - uDt < FLY) {
    o = vec4(uJarB + (luck.yz - 0.5) * 12.0, (luck.w - 0.5) * 12.0, 1.0);
    return;
  }
  vec3 p = texelFetch(uPos, ij, 0).xyz + V.xyz * uDt;
  if (V.w > 0.0) p.y = max(p.y, uFloor + luck.w * 2.0);
  o = vec4(p, 1.0);
}`;

const GRAIN_VS = `${COMMON}
uniform sampler2D uPos, uVel;
uniform vec2 uSize;
uniform float uDpr, uGrain, uShadow;
uniform int uSide;
uniform vec3 uTonesA[3], uTonesB[3];
flat out vec3 vCol;
void main() {
  // Walk the grains in a scattered order, so drawing fewer thins the whole figure evenly.
  uint i = (uint(gl_VertexID) * 7919u) % uint(uSide * uSide);
  ivec2 ij = ivec2(int(i) % uSide, int(i) / uSide);
  vec4 luck = chance(ij);
  vec3 p = texelFetch(uPos, ij, 0).xyz;
  float wake = texelFetch(uVel, ij, 0).w, t = uSwitch - luck.x * SPAN;
  bool old = t < FLY;
  float size = uGrain * (0.72 + 0.56 * luck.z) * (t > 0.0 && old ? 1.0 - 0.75 * smoothstep(0.7, 1.0, t / FLY) : 1.0);

  if (uShadow > 0.5) {
    float h = max(0.0, p.y - uFloor);
    p = vec3(p.x + h * 0.2, uFloor, p.z - h * 0.2);
  }
  float near = FAR / (FAR - p.z);
  gl_Position = vec4(p.xy * near / (uSize * 0.5), clamp(-p.z / 1200.0, -1.0, 1.0), 1.0);
  gl_PointSize = max(1.0, size * near * uDpr);

  float tone = old ? texelFetch(uHomeA, ij, 0).w : texelFetch(uHomeB, ij, 0).w;
  vec3 n = normalize((old ? texelFetch(uLookA, ij, 0) : texelFetch(uLookB, ij, 0)).xyz * 2.0 - 1.0);
  n = spin(n, uTurn);
  // Thin things are lit from both sides; tumbling grains catch the light at random.
  float lit = dot(n, normalize(vec3(-0.5, 0.72, 0.52)));
  lit = lit > 0.0 ? lit : -0.28 * lit;
  if (tone < 0.0) {
    lit = pow(max(n.z, 0.0), 1.4);
    tone = -tone;
  }
  float loose = smoothstep(-1.0, 0.0, wake);
  if (t > 0.0 && t < FLY + 0.5) loose = 1.0;
  lit = mix(lit, 0.5 + 0.5 * sin(uTime * (6.0 + 9.0 * luck.y) + luck.w * 40.0), loose * 0.75);
  float shade = (0.42 + 0.95 * lit) * tone * (0.8 + 0.4 * luck.y);
  vec3 a = old ? uTonesA[0] : uTonesB[0], b = old ? uTonesA[1] : uTonesB[1], c = old ? uTonesA[2] : uTonesB[2];
  vCol = shade < 1.0 ? mix(a, b, max(shade, 0.0)) : mix(b, c, min(1.0, (shade - 1.0) * 0.9));
  vCol = mix(vCol, vec3(1.0, 0.99, 0.98), clamp(-p.z / 2600.0, 0.0, 0.25));
}`;

const GRAIN_FS = `#version 300 es
precision highp float;
uniform float uShadow;
flat in vec3 vCol;
out vec4 o;
void main() {
  if (uShadow > 0.5) { o = vec4(uShadow - 1.0); return; }
  vec2 c = gl_PointCoord - 0.5;
  if (dot(c, c) > 0.25) discard;
  o = vec4(vCol * (1.1 - 0.3 * gl_PointCoord.y), 1.0);
}`;

const FLOOR_FS = `#version 300 es
precision highp float;
uniform sampler2D uShadowMap;
uniform vec3 uPaper, uTint;
uniform vec2 uRes;
out vec4 o;
void main() {
  float s = 1.0 - exp(-1.6 * texture(uShadowMap, gl_FragCoord.xy / uRes).r);
  o = vec4(mix(uPaper, uTint, s), 1.0);
}`;

export class Powder {
  constructor(canvas, { area, spot, jars, origin }) {
    const gl = getGL(canvas);
    if (!gl) throw new Error('WebGL2 is not available');
    Object.assign(this, { canvas, gl, area, spot, jars, origin });
    this.side = innerWidth < 760 ? 384 : 512;
    this.count = this.side ** 2;
    this.pass = {
      velocity: new Pass(gl, VELOCITY_FS),
      position: new Pass(gl, POSITION_FS),
      grains: new Pass(gl, GRAIN_FS, GRAIN_VS),
      floor: new Pass(gl, FLOOR_FS),
    };
    this.blur = new Blur(gl, 5);
    this.vao = gl.createVertexArray();
    this.pos = pair(gl, this.side, this.side, 'rgba32f', { linear: false });
    this.vel = pair(gl, this.side, this.side, 'rgba32f', { linear: false });
    this.figures = new Map();
    this.pouring = new Map();
    this.hand = { x: 0, y: 1e5, px: 0, py: 1e5, pressed: false };
    this.time = 0;
    this.turn = 0;
    this.lean = 0;
    this.switch = 99;
    this.now = this.was = 0;
    this.next = null;
    this.reset = calm ? 2 : 1;
    this.resting = !calm;       // a heap on the floor until someone comes to look
    this.stock();
    this.describe();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.listen();
    this.prepare();
  }

  // ---- jars ------------------------------------------------------------------------

  stock() {
    PIGMENTS.forEach((p, i) => {
      const label = document.createElement('label');
      label.style.setProperty('--p', p.tones[1]);
      label.innerHTML = `
        <input type="radio" name="pigment" value="${i}"${i ? '' : ' checked'}>
        <svg viewBox="0 0 64 92" aria-hidden="true">
          ${i ? '' : '<clipPath id="jar-in"><path d="M21 22v7q0 5-6 8-6 4-6 11v32q0 8 8 8h30q8 0 8-8V48q0-7-6-11-6-3-6-8v-7z"/></clipPath>'}
          <g clip-path="url(#jar-in)"><path class="powder" d="M0 54q12-5 22-3t18-3 24 4v48H0z"/></g>
          <path class="glass" d="M19 22h26M21 22v7q0 5-6 8-6 4-6 11v32q0 8 8 8h30q8 0 8-8V48q0-7-6-11-6-3-6-8v-7"/>
          <path class="shine" d="M15 50v26"/>
          <g class="cork"><path d="M20 5h24l-2.5 17h-19z" fill="#e3b983"/><path d="M34 5h10l-2.5 17H34z" fill="#b98751"/></g>
        </svg>
        <span>${p.name}</span>`;
      this.jars.append(label);
    });
    this.jars.addEventListener('change', (e) => this.pick(Number(e.target.value)));
  }

  describe() {
    const { name, origin, tones } = PIGMENTS[this.now];
    this.origin.style.setProperty('--p', tones[1]);
    this.origin.style.setProperty('--deep', tones[0]);
    this.origin.innerHTML = `<h3>${name}</h3><p>${origin}</p>`;
  }

  pick(i) {
    // Let the grains already in the air land before changing jars again.
    if (this.switch < SPAN + FLY) {
      this.next = i;
      return;
    }
    if (i === this.now) return;
    this.was = this.now;
    this.now = i;
    this.describe();
    if (calm || this.resting) this.reset = calm ? 2 : 1;
    else this.switch = 0;
  }

  // The textures for one pigment. If they are not ready yet, finish them now.
  figure(i) {
    while (!this.figures.has(i)) this.build(i);
    return this.figures.get(i);
  }

  // Do one slice of the work on a figure, and store it when it is complete.
  build(i) {
    const { gl, side } = this, shape = SHAPES[PIGMENTS[i].shape];
    if (!this.pouring.has(i)) this.pouring.set(i, pour(shape, side ** 2));
    const { done, value } = this.pouring.get(i).next();
    if (!done) return;
    this.pouring.delete(i);
    this.figures.set(i, {
      home: texture(gl, side, side, 'rgba32f', { data: value.home, linear: false }),
      look: texture(gl, side, side, 'rgba8', { data: value.look, linear: false }),
      sway: calm ? [0, 1, 1] : shape.sway,
      area: value.area,
      tones: PIGMENTS[i].tones.flatMap(rgb),
    });
  }

  // Work through the shelf while the page has nothing better to do.
  prepare() {
    const idle = window.requestIdleCallback ?? ((fn) => setTimeout(fn, 30));
    const step = () => {
      const next = PIGMENTS.findIndex((_, i) => !this.figures.has(i));
      if (next < 0) return;
      this.build(next);
      idle(step);
    };
    idle(step);
  }

  // The mouth of a jar, in the scene's coordinates.
  mouth(i) {
    const jar = this.jars.querySelectorAll('svg')[i].getBoundingClientRect();
    return this.toScene(jar.left + jar.width / 2, jar.top + jar.height * 0.22);
  }

  // ---- sizes and hands -----------------------------------------------------------------

  // Page pixels to scene units: origin in the middle of the canvas, y up.
  toScene(x, y) {
    const box = this.canvas.getBoundingClientRect();
    return [x - box.left - this.w / 2, this.h / 2 - (y - box.top)];
  }

  resize() {
    const { canvas, gl } = this;
    this.w = canvas.clientWidth;
    this.h = canvas.clientHeight;
    if (!this.w || !this.h) return;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(this.w * this.dpr);
    canvas.height = Math.round(this.h * this.dpr);
    for (const t of this.shadow ?? []) release(gl, t);
    this.shadow = [0, 1].map(() => target(gl, Math.ceil(this.w / 4), Math.ceil(this.h / 4), 'rgba8'));
    const spot = this.spot.getBoundingClientRect();
    const [x, y] = this.toScene(spot.left + spot.width / 2, spot.top + spot.height * 0.49);
    this.centre = [x, y, Math.min(spot.height * 0.45, spot.width * 0.5)];
  }

  listen() {
    const { area, hand } = this;
    const move = (e) => {
      [hand.x, hand.y] = this.toScene(e.clientX, e.clientY);
      if (hand.py > 9e4) [hand.px, hand.py] = [hand.x, hand.y];
    };
    area.addEventListener('pointermove', move);
    area.addEventListener('pointerdown', (e) => {
      move(e);
      if (e.target.closest('label, p, h2, h3')) return;
      hand.pressed = true;
    });
    for (const type of ['pointerleave', 'pointercancel']) area.addEventListener(type, () => (hand.y = hand.py = 1e5));
  }

  // ---- one frame --------------------------------------------------------------------

  frame(dt) {
    if (!this.w) return;
    const { pass, pos, vel, hand, side } = this;
    dt = Math.min(dt, 1 / 50);
    this.time += dt;
    if (this.resting && this.spot.getBoundingClientRect().top < innerHeight * 0.62) this.resting = false;
    if (this.next !== null && this.switch > SPAN + FLY) {
      const i = this.next;
      this.next = null;
      this.pick(i);
    }
    const turnWas = this.turn;
    if (!calm) {
      const want = hand.y < 9e4 ? (hand.x / this.w) * 0.9 : 0;
      this.lean += (want - this.lean) * (1 - Math.exp(-dt * 1.6));
      this.turn = 0.5 * Math.sin(this.time * 0.32) + this.lean;
    }

    const a = this.figure(this.was), b = this.figure(this.now);
    const shared = {
      uHomeA: a.home, uLookA: a.look, uSwayA: a.sway, uHomeB: b.home, uLookB: b.look, uSwayB: b.sway,
      uFigure: this.centre, uFloor: this.centre[1] - this.centre[2], uSwitch: this.switch, uTime: this.time, uDt: dt, uTurn: this.turn,
    };
    const limit = 2600, vx = (hand.x - hand.px) / dt, vy = (hand.y - hand.py) / dt, k = Math.min(1, limit / (Math.hypot(vx, vy) || 1));
    if (this.reset || !this.resting) {
      pass.velocity.run(vel.write, {
        ...shared, uPos: pos.read, uVel: vel.read, uTurnWas: turnWas, uReset: this.reset,
        uHand: [hand.px, hand.py, hand.x, hand.y], uPush: [vx * k, vy * k, Math.min(64, this.w * 0.1), hand.pressed ? 1 : 0], uJarA: this.mouth(this.was),
      });
      vel.swap();
      pass.position.run(pos.write, { ...shared, uPos: pos.read, uVel: vel.read, uReset: this.reset, uJarB: this.mouth(this.now) });
      pos.swap();
    }
    this.reset = 0;
    this.switch += dt;
    [hand.px, hand.py, hand.pressed] = [hand.x, hand.y, false];
    this.draw({ ...shared, uPos: pos.read, uVel: vel.read, uSize: [this.w, this.h], uSide: side, uTonesA: a.tones, uTonesB: b.tones }, b);
  }

  draw(shared, { tones, area }) {
    const { gl, pass, shadow, canvas } = this;
    // Big shapes get bigger grains, so every figure is covered about equally well.
    const want = Math.max(1.5, Math.min(2.9, Math.sqrt((3.4 * area * this.centre[2] ** 2) / this.count)));
    this.grain = (this.grain ?? want) + (want - (this.grain ?? want)) * 0.05;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.DEPTH_TEST);

    // Every grain drops a faint speck on the floor; blurred together they are a shadow.
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow[0].fbo);
    gl.viewport(0, 0, shadow[0].w, shadow[0].h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    pass.grains.set({ ...shared, uShadow: 1 + (0.055 * 262144) / this.count / Math.max(1, (this.centre[2] / 300) ** 2), uDpr: 0.25, uGrain: 5 });
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.disable(gl.BLEND);
    this.blur.run(shadow);

    const tint = PAPER.map((c, i) => c * 0.62 + tones[3 + i] * 0.2);
    pass.floor.run(null, { uShadowMap: shadow[0], uPaper: PAPER, uTint: tint, uRes: [canvas.width, canvas.height] });
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    pass.grains.set({ ...shared, uShadow: 0, uDpr: this.dpr, uGrain: this.grain });
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.disable(gl.DEPTH_TEST);
  }

  // Drop to fewer grains if the page is struggling.
  thin() {
    this.count = Math.max(40000, Math.round(this.count * 0.7));
  }
}
