import { getGL, Pass, Blur, target, imageTexture, refreshMips, release } from './gl.js';
import { Pattern, RECIPES, combStep, thrown } from './pattern.js';
import { drawWord } from './lettering.js';
import { inks } from './inks.js';
import { calm } from './ticker.js';

// A half-bound book: cloth spine and corners, marbled paper on the boards. The same
// sheet wraps both covers, and lies whole across the endpapers when the book is open.

// All sizes are in book units. The spine runs up the y axis and the front faces +z.
const W = 1.5, H = 2.1, THICK = 0.34, BOARD = 0.045, LEAVES = 9, BENDS = 18;
const OPEN = 3.02;          // radians the front board swings through
const DEPTH = 8.5;          // distance from the eye to the book
const TABLE = -1.2;         // where the shadow falls

// Materials, as numbers the shader can read.
const CLOTH = 0, COVER = 1, LINING = 2, EDGES = 3, LEAF = 4, SPINE = 5, BAND = 6;

const VIEW = /* glsl */ `
uniform mat4 uModel;
uniform vec4 uFit;          // scale xy, shift xy
uniform float uShadow;
vec4 project(vec3 p) {
  if (uShadow > 0.5) p = vec3(p.xy + (p.z - ${TABLE}) * vec2(0.3, -0.42), ${TABLE});
  float w = 1.0 - p.z / ${DEPTH};
  return vec4(p.xy * uFit.xy + uFit.zw * w, -p.z * 0.2, w);
}
`;

const SOLID_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aFace;   // u, v, material, side of the sheet
uniform float uSettle;                // how far the lid's hinge has sunk
${VIEW}
out vec3 vNormal, vLocal;
out vec4 vFace;
void main() {
  vLocal = aPos;
  vFace = aFace;
  vNormal = mat3(uModel) * aNormal;
  vec3 p = aPos;
  if (aFace.z > ${SPINE - 0.5} && aFace.z < ${SPINE + 0.5}) p.z -= uSettle * max(0.0, p.z) / ${THICK / 2};
  gl_Position = project((uModel * vec4(p, 1.0)).xyz);
}`;

// One loose leaf. It turns about the spine by uLeaf.x and curls evenly by uLeaf.y.
const LEAF_VS = `#version 300 es
layout(location = 0) in vec2 aAt;     // along the leaf, up the leaf
uniform vec3 uLeaf;                   // angle, curl, height in the block
${VIEW}
out vec3 vNormal, vLocal;
out vec4 vFace;
void main() {
  float s = aAt.x * ${W - 0.08}, curl = abs(uLeaf.y) < 1e-3 ? 1e-3 : uLeaf.y, end = uLeaf.x + curl * s;
  vec3 p = vec3((sin(end) - sin(uLeaf.x)) / curl, aAt.y * ${H / 2 - 0.055}, (cos(uLeaf.x) - cos(end)) / curl);
  p += vec3(0.02, 0.0, uLeaf.z);
  vLocal = p;
  vFace = vec4(aAt.x, aAt.y * 0.5 + 0.5, ${LEAF}.0, 1.0);
  vNormal = mat3(uModel) * vec3(-sin(end), 0.0, cos(end));
  gl_Position = project((uModel * vec4(p, 1.0)).xyz);
}`;

const BOOK_FS = `#version 300 es
precision highp float;
uniform sampler2D uPrint, uArt;
uniform vec4 uCrop;         // how the sheet is trimmed, 1 if it spans both pages
uniform vec3 uCloth, uAccent;
uniform float uShadow, uAjar, uFirst;
in vec3 vNormal, vLocal;
in vec4 vFace;
out vec4 o;

float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }

// The marbled sheet at a point on a page. side: 1 for a right-hand page, -1 for a left.
vec3 sheet(vec2 at, float side) {
  vec2 p = uCrop.w > 0.5 ? vec2(0.5 + side * 0.5 * at.x, at.y) : vec2(side > 0.0 ? at.x : 1.0 - at.x, at.y);
  return texture(uPrint, (p - 0.5) * uCrop.xy + 0.5).rgb;
}

// Plain-woven cloth, brighter where a thread passes over its neighbour.
float weave(vec2 p) {
  vec2 f = abs(fract(p) - 0.5) * 2.0, i = floor(p);
  float over = mod(i.x + i.y, 2.0), t = 1.0 - (over > 0.5 ? f.x * f.x : f.y * f.y);
  return mix(0.62, t, smoothstep(0.9, 0.35, fwidth(p.x) + fwidth(p.y)));
}

void main() {
  if (uShadow > 0.5) { o = vec4(1.0); return; }
  int kind = int(vFace.z + 0.5);
  vec2 at = vFace.xy;
  vec3 n = normalize(vNormal), paper = vec3(0.985, 0.965, 0.92), col;
  float shine = 0.0, ao = 1.0;
  if (kind == ${LEAF}) {
    bool top = gl_FrontFacing;
    if (!top) n = -n;
    col = uFirst > 0.5 && top ? sheet(at, 1.0) : paper;
    ao = 1.0 - 0.4 * exp(-at.x * 13.0);
    if (top) ao *= mix(0.4, 1.0, smoothstep(0.0, 1.3, uAjar));
    shine = uFirst > 0.5 && top ? 0.5 : 0.0;
  } else if (kind == ${COVER}) {
    vec2 q = at * vec2(${W}, ${H});
    float corner = min(q.y, ${H} - q.y) + (${W} - q.x);
    float seam = max(0.3 - q.x, 0.34 - corner), px = fwidth(seam);
    vec3 cloth = uCloth * (0.72 + 0.5 * weave(vLocal.xy * 74.0));
    col = mix(sheet(at, vFace.w), cloth, smoothstep(-px, px, seam));
    // The paper stands a hair proud of the cloth, and the board has a hinge groove.
    ao = 1.0 - 0.35 * smoothstep(-0.012, 0.0, -abs(seam - 0.004));
    ao *= 1.0 - 0.45 * exp(-pow((q.x - 0.075) / 0.022, 2.0));
    shine = seam > 0.0 ? 0.1 : 0.8;
    if (vFace.w > 0.0) {
      // The pasted label, with the name printed in the cloth's own colour.
      vec2 l = (q - vec2(0.87, 1.36)) / vec2(0.62, 0.66), d = abs(l) - 0.5;
      float in1 = max(d.x, d.y), w = fwidth(in1);
      ao *= 1.0 - 0.3 * smoothstep(0.045, 0.0, in1) * step(0.0, in1);
      if (in1 < w) {
        vec3 label = paper * 1.01;
        float rule = smoothstep(w, 0.0, abs(in1 + 0.045) - 0.004);
        float word = texture(uArt, vec2(l.x * 0.5 + 0.25, l.y * 0.5 + 0.75)).r;
        label = mix(label, uCloth, max(rule, word));
        col = mix(col, label, smoothstep(w, -w, in1));
        shine = 0.15;
      }
    }
  } else if (kind == ${LINING}) {
    vec2 q = at * vec2(${W}, ${H});
    float rim = min(${W} - q.x, min(q.y, ${H} - q.y)), px = fwidth(rim);
    col = mix(uCloth * (0.72 + 0.5 * weave(vLocal.xy * 74.0)), sheet(at, -1.0), smoothstep(0.045 - px, 0.045 + px, rim));
    ao = (1.0 - 0.4 * exp(-at.x * 15.0)) * mix(0.35, 1.0, smoothstep(0.0, 1.3, uAjar));
    shine = 0.4;
  } else if (kind == ${EDGES}) {
    float z = vLocal.z * 170.0;
    float line = mix(0.5, hash(floor(z)), smoothstep(1.4, 0.5, fwidth(z)));
    col = paper * (0.8 + 0.2 * line);
    ao = smoothstep(0.0, 0.05, ${THICK / 2 - BOARD} - abs(vLocal.z)) * 0.45 + 0.55;
  } else if (kind == ${BAND}) {
    col = mix(uAccent, paper, step(0.5, fract(vLocal.z * 26.0)));
  } else {
    col = uCloth * (0.72 + 0.5 * weave((kind == ${SPINE} ? vec2(at.x * 0.5, vLocal.y) : vLocal.xy + vLocal.z) * 74.0));
    shine = 0.1;
    if (kind == ${SPINE}) {
      // The name again, stamped down the spine.
      vec2 s = vec2((${H / 2} - vLocal.y - 0.28) / 1.1, 0.5 - (at.x - 0.5) * 1.9);
      if (all(greaterThan(s, vec2(0.0))) && all(lessThan(s, vec2(1.0)))) col = mix(col, paper * 0.96, texture(uArt, vec2(s.x, 1.0 - (0.75 + (1.0 - s.y) * 0.25))).r);
    }
  }
  vec3 light = normalize(vec3(-0.4, 0.6, 0.7));
  // A single leaf lets light through from behind. Boards do not.
  float lambert = dot(n, light), through = kind == ${LEAF} ? 0.42 : 0.1;
  float lit = 0.54 + 0.58 * max(lambert, 0.0) + through * max(-lambert, 0.0);
  vec3 shaded = col * mix(vec3(0.72, 0.64, 0.86), vec3(1.0, 0.995, 0.98), clamp(lit * ao, 0.0, 1.0)) * clamp(lit * ao + 0.12, 0.0, 1.06);
  float gloss = pow(max(0.0, dot(n, normalize(light + vec3(0.0, 0.0, 1.0)))), 42.0);
  o = vec4(shaded + gloss * shine * 0.3, 1.0);
}`;

const TABLE_FS = `#version 300 es
precision highp float;
uniform sampler2D uShadowMap;
uniform vec3 uGround;
uniform vec2 uRes;
out vec4 o;
void main() {
  float s = texture(uShadowMap, gl_FragCoord.xy / uRes).r;
  o = vec4(uGround * mix(vec3(1.0), vec3(0.74, 0.6, 0.56), s * 0.8), 1.0);
}`;

// ---- geometry ---------------------------------------------------------------------

const face = (out, corners, n, uv, kind, side = 1) => {
  for (const i of [0, 1, 2, 0, 2, 3]) out.push(...corners[i], ...n, ...uv[i], kind, side);
};

// An upright slab. `front` and `back` say what its two large faces are made of.
function slab(out, [x0, y0, z0], [x1, y1, z1], rim, front, back) {
  const flat = [[0, 0], [1, 0], [1, 1], [0, 1]];
  if (front) face(out, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], flat, ...front);
  if (back) face(out, [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, -1], flat, ...back);
  face(out, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], flat, rim);
  face(out, [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0], flat, rim);
  face(out, [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0], flat, rim);
}

function buildBody() {
  const out = [], half = THICK / 2, y = H / 2, inner = half - BOARD;
  slab(out, [0, -y, -half], [W, y, -inner], CLOTH, [LINING, 1], [COVER, -1]);
  // The page block, with the hollow fore edge of a rounded book.
  const py = y - 0.055, n = 10, fore = (t) => W - 0.06 - 0.045 * (1 - t * t), z = (i) => inner * (-1 + (2 * i) / n);
  for (let i = 0; i < n; i++) {
    const a = fore(-1 + (2 * i) / n), b = fore(-1 + (2 * (i + 1)) / n), slope = (b - a) / (z(1) - z(0));
    face(out, [[a, -py, z(i)], [a, py, z(i)], [b, py, z(i + 1)], [b, -py, z(i + 1)]], [1, 0, -slope], [[0, 0], [0, 1], [1, 1], [1, 0]], EDGES);
    for (const s of [-1, 1]) {
      face(out, [[0, s * py, z(i)], [a, s * py, z(i)], [b, s * py, z(i + 1)], [0, s * py, z(i + 1)]], [0, s, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], EDGES);
      face(out, [[-0.03, s * (py + 0.012), z(i)], [0.035, s * (py + 0.012), z(i)], [0.035, s * (py + 0.012), z(i + 1)], [-0.03, s * (py + 0.012), z(i + 1)]], [0, s, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], BAND);
    }
  }
  // The rounded spine.
  const steps = 16, at = (i) => -Math.PI / 2 + (Math.PI * i) / steps, bulge = 0.1;
  for (let i = 0; i < steps; i++) {
    const [a, b] = [at(i), at(i + 1)], mid = (a + b) / 2;
    const p = (t, yy) => [-bulge * Math.cos(t), yy, half * Math.sin(t)];
    const normal = [-Math.cos(mid) * half, 0, Math.sin(mid) * bulge], len = Math.hypot(...normal);
    face(out, [p(a, -y), p(b, -y), p(b, y), p(a, y)], normal.map((c) => c / len), [[i / steps, 0], [(i + 1) / steps, 0], [(i + 1) / steps, 1], [i / steps, 1]], SPINE);
  }
  return new Float32Array(out);
}

// The front board is built round its own hinge, so it only has to turn.
function buildLid() {
  const out = [];
  slab(out, [0, -H / 2, -BOARD], [W, H / 2, 0], CLOTH, [COVER, 1], [LINING, -1]);
  return new Float32Array(out);
}

// Column-major 4 × 4 matrices, just the few needed here.
const times = (a, b) => {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
};
const move = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const turnX = (a) => [1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1];
const turnY = (a) => [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
const turnZ = (a) => [Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export class Book {
  constructor(canvas) {
    const gl = getGL(canvas, { antialias: true });
    if (!gl) throw new Error('WebGL2 is not available');
    Object.assign(this, { canvas, gl });
    this.pass = { solid: new Pass(gl, BOOK_FS, SOLID_VS), leaf: new Pass(gl, BOOK_FS, LEAF_VS), table: new Pass(gl, TABLE_FS) };
    this.blur = new Blur(gl, 8);
    this.pattern = new Pattern(gl);
    this.empty = gl.createVertexArray();
    this.body = this.mesh(buildBody(), [3, 3, 4]);
    this.lid = this.mesh(buildLid(), [3, 3, 4]);
    const strip = [];
    for (let i = 0; i < BENDS; i++) {
      const [a, b] = [i / BENDS, (i + 1) / BENDS];
      strip.push(a, -1, b, -1, b, 1, a, -1, b, 1, a, 1);
    }
    this.page = this.mesh(new Float32Array(strip), [2]);
    this.art = this.drawArt();

    this.ajar = { at: 0, v: 0, want: 0 };
    this.leaves = [...Array(LEAVES)].map(() => ({ at: 0, v: 0 }));
    this.pose = { yaw: -0.62, pitch: 0.3, vy: 0, vp: 0, held: false, free: false, idle: 0 };
    this.time = 0;
    this.version = -1;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.listen();
  }

  mesh(data, parts) {
    const { gl } = this, stride = parts.reduce((a, b) => a + b) * 4, vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    parts.reduce((offset, size, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset);
      return offset + size * 4;
    }, 0);
    gl.bindVertexArray(null);
    return { vao, count: (data.length * 4) / stride };
  }

  // Both printings of the name: stacked for the label (top left), in one line for the spine.
  drawArt() {
    const size = 1024, ink = document.createElement('canvas'), page = document.createElement('canvas');
    ink.width = ink.height = page.width = page.height = size;
    const ctx = ink.getContext('2d');
    ctx.fillStyle = '#fff';
    drawWord(ctx, ['NON', 'PAR', 'EIL'], 76, 76, size / 2 - 152, size / 2 - 152);
    drawWord(ctx, ['NONPAREIL'], 10, size * 0.75 + 40, size - 20, size * 0.25 - 80);
    const flat = page.getContext('2d');
    flat.fillRect(0, 0, size, size);
    flat.drawImage(ink, 0, 0);
    return imageTexture(this.gl, page);
  }

  setPrint(canvas) {
    release(this.gl, this.print);
    this.print = imageTexture(this.gl, canvas);
    this.own = true;
  }

  // Until a visitor pulls a sheet, the studio's bouquet pattern is on the boards.
  printOurs() {
    const { gl } = this, w = 1500, h = 1050, recipe = RECIPES.find((r) => r.id === 'bouquet');
    this.print ??= target(gl, w, h, 'rgba8', { mip: true });
    gl.bindVertexArray(this.empty);
    this.pattern.draw(this.print, {
      size: [w, h], px: 1, drops: (this.drops ??= thrown(17, w, h, 84)), combs: recipe.combs.map((c) => combStep(c, w, h)), colours: inks, tooth: 0.05,
    });
    refreshMips(gl, this.print);
  }

  toggle() {
    this.ajar.want = this.ajar.want ? 0 : OPEN;
    this.pose.free = false;
    return this.ajar.want > 0;
  }

  resize() {
    const { canvas, gl } = this;
    this.w = canvas.clientWidth;
    this.h = canvas.clientHeight;
    if (!this.w || !this.h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(this.w * dpr);
    canvas.height = Math.round(this.h * dpr);
    for (const t of this.shadow ?? []) release(gl, t);
    this.shadow = [0, 1].map(() => target(gl, Math.ceil(this.w / 4), Math.ceil(this.h / 4), 'rgba8'));
  }

  listen() {
    const { canvas, pose } = this;
    let last = null;
    canvas.addEventListener('pointerdown', (e) => {
      last = [e.clientX, e.clientY];
      pose.held = pose.free = true;
      try { canvas.setPointerCapture(e.pointerId); } catch { /* the pointer has already gone */ }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!pose.held) return;
      const dx = (e.clientX - last[0]) * 0.0095, dy = (e.clientY - last[1]) * 0.0075;
      last = [e.clientX, e.clientY];
      pose.yaw += dx;
      pose.pitch = Math.max(-1.1, Math.min(1.1, pose.pitch + dy));
      pose.dx = (pose.dx ?? 0) + dx;
      pose.dy = (pose.dy ?? 0) + dy;
    });
    for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => (pose.held = false));
  }

  // ---- motion ------------------------------------------------------------------------

  turn(dt) {
    const { pose, ajar } = this;
    if (pose.held) {
      // Remember the throw, so letting go carries it on.
      const k = 1 - Math.exp(-dt * 22);
      pose.vy += ((pose.dx ?? 0) / dt - pose.vy) * k;
      pose.vp += ((pose.dy ?? 0) / dt - pose.vp) * k;
      pose.dx = pose.dy = 0;
      return;
    }
    if (pose.free) {
      pose.yaw += pose.vy * dt;
      pose.pitch += pose.vp * dt;
      if (Math.abs(pose.pitch) > 1.1) {
        pose.pitch = Math.sign(pose.pitch) * 1.1;
        pose.vp *= -0.3;
      }
      const drag = Math.exp(-dt * (calm ? 8 : 1.3));
      pose.vy *= drag;
      pose.vp *= drag;
      return;
    }
    // Left alone it drifts, and turns to face you when it is opened.
    const still = calm ? 0 : 1, open = ajar.want > 0;
    const yaw = open ? 0.1 + 0.08 * still * Math.sin(this.time * 0.5) : -0.62 + 0.3 * still * Math.sin(this.time * 0.42);
    const pitch = open ? -0.36 + 0.04 * still * Math.sin(this.time * 0.37) : 0.3 + 0.06 * still * Math.sin(this.time * 0.31);
    const near = yaw + Math.round((pose.yaw - yaw) / (Math.PI * 2)) * Math.PI * 2;
    pose.vy += ((near - pose.yaw) * 9 - pose.vy * 6) * dt;
    pose.vp += ((pitch - pose.pitch) * 9 - pose.vp * 6) * dt;
    pose.yaw += pose.vy * dt;
    pose.pitch += pose.vp * dt;
  }

  flutter(dt) {
    const { ajar, leaves } = this;
    if (calm) {
      ajar.at = ajar.want;
      return;
    }
    ajar.v += ((ajar.want - ajar.at) * 13 - ajar.v * 5.2) * dt;
    ajar.at = Math.max(0, ajar.at + ajar.v * dt);
    if (ajar.at > OPEN + 0.04) {
      ajar.at = OPEN + 0.04;
      ajar.v *= -0.2;
    }
    let above = ajar.at;
    leaves.forEach((leaf, i) => {
      // The board drags air, and the air lifts the leaves behind it; then they fall back.
      const lift = Math.max(0, ajar.v) * 15 * Math.exp(-i * 0.3) * Math.exp(-Math.max(0, above - leaf.at) * 0.55);
      leaf.v += (lift - 16 * Math.cos(leaf.at * 0.5) * Math.min(1, leaf.at * 5) - leaf.v * 2.6) * dt;
      leaf.at += leaf.v * dt;
      const most = above * 0.94;
      if (leaf.at < 0 || leaf.at > most) {
        leaf.at = Math.max(0, Math.min(most, leaf.at));
        leaf.v *= -0.12;
      }
      above = leaf.at;
    });
  }

  frame(dt) {
    if (!this.w) return;
    this.time += dt;
    if (!this.own && this.version !== inks.version) {
      this.version = inks.version;
      this.printOurs();
    }
    this.turn(Math.min(dt, 1 / 40));
    for (let i = 0; i < 2; i++) this.flutter(dt / 2);
    this.draw();
  }

  draw() {
    const { gl, pass, shadow, pose, ajar, canvas } = this;
    const open = Math.min(1, ajar.at / OPEN), wide = W * (1 + 0.96 * open);
    const fit = Math.min(this.h / (H * 1.62), this.w / (wide * (1.4 - 0.17 * open)));
    const rest = times(times(turnZ(-0.07 * (1 - open)), turnX(pose.pitch)), times(turnY(pose.yaw), move((-W / 2) * (1 - open), 0, 0)));
    // The lid settles as it opens, until its lining is level with the first leaf.
    const settle = 2 * BOARD * open * open;
    const hinge = times(rest, times(move(0, 0, THICK / 2 - settle), turnY(-ajar.at)));
    const aspect = this.print.w / this.print.h, across = aspect > 1, want = (across ? 2 * W : W) / H;
    const shared = {
      uFit: [(2 * fit) / this.w, (2 * fit) / this.h, -0.04, 0.05], uPrint: this.print, uArt: this.art, uAjar: ajar.at, uSettle: settle,
      uCrop: [Math.min(1, want / aspect), Math.min(1, aspect / want), 0, across ? 1 : 0],
      uCloth: inks.four.slice(9, 12), uAccent: inks.four.slice(3, 6),
    };

    const everything = (uShadow) => {
      pass.solid.set({ ...shared, uShadow, uModel: rest });
      gl.bindVertexArray(this.body.vao);
      gl.drawArrays(gl.TRIANGLES, 0, this.body.count);
      pass.solid.set({ ...shared, uShadow, uModel: hinge });
      gl.bindVertexArray(this.lid.vao);
      gl.drawArrays(gl.TRIANGLES, 0, this.lid.count);
      gl.bindVertexArray(this.page.vao);
      this.leaves.forEach((leaf, i) => {
        const curl = Math.max(-1.1, Math.min(1.1, -leaf.v * 0.17)) * Math.min(1, leaf.at * 3) - 0.22 * Math.sin(leaf.at);
        pass.leaf.set({ ...shared, uShadow, uModel: rest, uFirst: i ? 0 : 1, uLeaf: [leaf.at, curl, THICK / 2 - BOARD - 0.001 - i * 0.0022] });
        gl.drawArrays(gl.TRIANGLES, 0, this.page.count);
      });
    };

    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow[0].fbo);
    gl.viewport(0, 0, shadow[0].w, shadow[0].h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    everything(1);
    gl.bindVertexArray(this.empty);
    this.blur.run(shadow);
    pass.table.run(null, { uShadowMap: shadow[0], uGround: inks.four.slice(6, 9), uRes: [canvas.width, canvas.height] });
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    everything(0);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
  }
}
