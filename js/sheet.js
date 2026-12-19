import { Pass, target, clear, refreshMips, release } from './gl.js';
import { ease } from './clock.js';
import { inks } from './inks.js';

// A sheet of paper over the bath: lowered on, left to drink, then peeled away.
// It bends by wrapping around an invisible roller that travels across the water.

const COLS = 96, ROWS = 64;
const LAYERS = 26;        // faint copies that add up to one soft shadow

const SHEET_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aUv;
uniform vec2 uSize, uDir, uJitter;
uniform float uFront, uRadius, uLimit, uShadow, uTime;
out vec2 vUv;
out vec3 vNormal, vPos;
out float vAhead;
void main() {
  vec2 p = aUv * uSize;
  float along = dot(p, uDir), behind = uFront - along;
  vec3 q = vec3(p, 0.0);
  float turn = 0.0;
  if (behind > 0.0) {
    turn = min(behind / uRadius, uLimit);
    float rest = behind - turn * uRadius;
    float to = uFront - uRadius * sin(turn) - rest * cos(turn);
    q.xy += uDir * (to - along);
    q.z = uRadius * (1.0 - cos(turn)) + rest * sin(turn);
    q.z += 9.0 * sin(along * 0.011 + uTime * 5.0) * smoothstep(0.0, 500.0, rest);
  }
  vUv = aUv;
  vPos = q;
  vNormal = vec3(uDir * sin(turn), cos(turn));
  vAhead = -behind / uRadius;
  vec2 c = uSize * 0.5;
  if (uShadow > 0.5) {
    vec2 s = q.xy + q.z * (vec2(0.22, -0.34) + uJitter * 0.2) + uJitter * 9.0;
    gl_Position = vec4((s - c) / c, 0.0, 1.0);
  } else {
    float far = max(uSize.x, uSize.y) * 1.9;
    float w = max(0.12, 1.0 - q.z / far);
    gl_Position = vec4((q.xy - c) / c, -0.9 * q.z / far * w, w);
  }
}`;

const SHEET_FS = `#version 300 es
precision highp float;
uniform sampler2D uPrint;
uniform float uShadow, uSoak, uFrontOn;
in vec2 vUv;
in vec3 vNormal, vPos;
in float vAhead;
out vec4 o;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}

void main() {
  if (uShadow > 0.5) {
    o = vec4(1.0 / ${LAYERS}.0);
    return;
  }
  // The sheet is a little larger than the bath, so its border stays unprinted.
  vec2 in2 = smoothstep(vec2(-0.0015), vec2(0.0015), vUv) * smoothstep(vec2(-0.0015), vec2(0.0015), 1.0 - vUv);
  vec3 print = mix(vec3(0.985, 0.975, 0.955), texture(uPrint, vUv).rgb, in2.x * in2.y);
  vec3 n = normalize(vNormal);
  vec3 light = normalize(vec3(-0.45, 0.55, 0.85));
  float fibre = noise(vUv * vec2(900.0, 620.0)) * 0.5 + noise(vUv * vec2(260.0, 190.0)) * 0.5;
  vec3 col;
  if (gl_FrontFacing) {
    // The back of the paper. Wet patches let the pattern glow through.
    float damp = noise(vUv * 7.0) * 0.6 + noise(vUv * 23.0) * 0.4;
    float wet = smoothstep(damp - 0.18, damp + 0.18, uSoak * 1.4 - 0.2);
    col = mix(vec3(0.985, 0.98, 0.965), vec3(0.93, 0.915, 0.89), wet);
    col = mix(col, print, wet * 0.2);
    float lit = 0.84 + 0.21 * max(0.0, dot(n, light));
    lit *= 1.0 - 0.3 * uFrontOn * exp(-max(0.0, vAhead) * 2.0);
    col *= mix(vec3(0.62, 0.56, 0.72), vec3(1.0), lit);
  } else {
    n = -n;
    col = print * (0.74 + 0.36 * max(0.0, dot(n, light)));
    float shine = pow(max(0.0, dot(n, normalize(light + vec3(0.0, 0.0, 1.0)))), 26.0);
    col += shine * 0.28;
  }
  o = vec4(col * (0.975 + 0.04 * fibre), 1.0);
}`;

// Lay the finished shadow over the water, stretched up from its small texture.
const SHADE_FS = `#version 300 es
precision highp float;
uniform sampler2D uShade;
uniform vec2 uRes;
uniform float uDark;
out vec4 o;
void main() {
  float a = 1.0 - pow(1.0 - uDark, ${LAYERS}.0 * texture(uShade, gl_FragCoord.xy / uRes).r);
  o = vec4(vec3(0.10, 0.04, 0.16) * a, a);
}`;

export class Sheet {
  constructor(bath) {
    this.bath = bath;
    const { gl } = bath;
    this.pass = new Pass(gl, SHEET_FS, SHEET_VS);
    this.shade = new Pass(gl, SHADE_FS);
    const uv = [];
    // Slightly oversized, so the paper's edges start outside the window.
    const at = (i, n) => -0.03 + (1.06 * i) / n;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const [a, b, d, e] = [at(c, COLS), at(c + 1, COLS), at(r, ROWS), at(r + 1, ROWS)];
        uv.push(a, d, b, d, b, e, a, d, b, e, a, e);
      }
    }
    this.count = uv.length / 2;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(bath.vao);
    bath.afterDraw = () => this.draw();
    this.state = null;
  }

  // Copy the pattern off the water, once for the GPU and once as a canvas for other scenes.
  capture() {
    const { bath } = this, { gl } = bath;
    const k = Math.min(1, 1500 / Math.max(bath.w, bath.h)) * Math.min(bath.dpr, 1.5);
    const w = Math.round(bath.w * k), h = Math.round(bath.h * k);
    release(gl, this.print);
    this.print = target(gl, w, h, 'rgba8', { mip: true });
    bath.pass.print.run(this.print, { ...bath.lookup(), uGround: inks.ground, uInks: inks.four, uOut: [w, h] });
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    refreshMips(gl, this.print);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d'), image = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) image.data.set(px.subarray(y * w * 4, (y + 1) * w * 4), (h - 1 - y) * w * 4);
    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  async pull(tell) {
    const { bath } = this;
    bath.interrupt();
    bath.busy = true;
    bath.held = false;
    bath.bake();
    const print = this.capture();
    const { w, h, clock } = bath;
    const reach = (dir) => {
      const all = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => (x * 1.06 - w * 0.03) * dir[0] + (y * 1.06 - h * 0.03) * dir[1]);
      return [Math.min(...all), Math.max(...all)];
    };
    const unit = (x, y) => [x / Math.hypot(x, y), y / Math.hypot(x, y)];
    const big = Math.max(w, h);

    tell?.('lay');
    let dir = unit(1, 0.3), [near, far] = reach(dir);
    const lay = { dir, radius: big * 0.5, limit: 1.15, soak: 0, dark: 0.019, frontOn: 1 };
    const start = far + (far - near) * 0.55;
    await clock.run(1.05, (k) => (this.state = { ...lay, frontOn: 1 - k ** 3, front: start - (start - near) * (1 - (1 - k) ** 1.6) }));

    // Everything on the water is now on the paper.
    for (const t of [bath.ink.read, bath.ink.write, bath.vel.read, bath.flow.read]) clear(bath.gl, t);
    refreshMips(bath.gl, bath.ink.read);
    bath.growing = [];
    tell?.('soak');
    await clock.run(0.85, (k) => (this.state = { ...lay, front: near - 1, frontOn: 0, soak: k }));

    tell?.('peel');
    dir = unit(-0.42, 1);
    [near, far] = reach(dir);
    let wet = near;
    await clock.run(1.75, (k) => {
      const t = ease.inOut(k) * 0.82 + k * 0.18;
      const radius = big * (0.07 + 0.1 * t);
      const front = near + (far - near + radius * 2.6) * t;
      this.state = { dir, radius, limit: 2.72, front, soak: 1, dark: 0.019, frontOn: Math.min(1, k * 5) };
      // The lifting edge disturbs the clean water under it.
      if (front - wet > 46 && front < far) {
        wet = front;
        for (let i = 0; i < 3; i++) {
          const s = (Math.random() - 0.5) * big;
          bath.ripplesAt(w / 2 + dir[0] * (front - (far + near) / 2) - dir[1] * s, h / 2 - dir[1] * (front - (far + near) / 2) - dir[0] * s, 12, -0.14);
        }
      }
    });
    this.state = null;
    bath.busy = false;
    bath.touched = true;
    return print;
  }

  draw() {
    const s = this.state;
    if (!s) return;
    const { bath } = this, { gl, canvas } = bath;
    const common = {
      uSize: [bath.w, bath.h], uDir: s.dir, uFront: s.front, uRadius: s.radius, uLimit: s.limit,
      uSoak: s.soak, uFrontOn: s.frontOn, uTime: bath.time, uPrint: this.print,
    };
    // A soft shadow is many faint ones, spread over a disc by the golden angle. It has no
    // fine detail, so the layers are gathered in a small texture and laid down once.
    const small = [Math.ceil(bath.w / 4), Math.ceil(bath.h / 4)];
    if (this.shadow?.w !== small[0] || this.shadow.h !== small[1]) {
      release(gl, this.shadow);
      this.shadow = target(gl, ...small, 'rgba8');
    }
    clear(gl, this.shadow);
    gl.viewport(0, 0, ...small);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = 0; i < LAYERS; i++) {
      const a = i * 2.39996, r = Math.sqrt((i + 0.5) / LAYERS);
      this.pass.set({ ...common, uShadow: 1, uJitter: [Math.cos(a) * r, Math.sin(a) * r] });
      gl.drawArrays(gl.TRIANGLES, 0, this.count);
    }
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(bath.vao);
    this.shade.run(null, { uShade: this.shadow, uRes: [canvas.width, canvas.height], uDark: s.dark });
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.pass.set({ ...common, uShadow: 0, uJitter: [0, 0] });
    gl.drawArrays(gl.TRIANGLES, 0, this.count);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(bath.vao);
  }
}
