import { getGL, Pass, Blur, target, imageTexture, refreshMips, release } from './gl.js';
import { Pattern, RECIPES, combStep, thrown } from './pattern.js';
import { inks } from './inks.js';
import { calm } from './ticker.js';

// Sheets of paper on a washing line. Each is a grid of points joined by sticks that
// refuse to change length; gravity, gusts and your hand do the rest.

const COLS = 15, ROWS = 21, COUNT = COLS * ROWS;
const WALL = 100, FAR = 1500, STEP = 1 / 90, GRAVITY = 1500;
const HEADROOM = 130;     // empty wall above the line, so a sheet can fly up
const PALM = 140;         // how far a moving hand pushes the air around it

// Every stick as [point, point, cells across, cells down, stiffness]. Shared by all sheets.
const STICKS = [];
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    const i = r * COLS + c;
    if (c + 1 < COLS) STICKS.push([i, i + 1, 1, 0, 1]);
    if (r + 1 < ROWS) STICKS.push([i, i + COLS, 0, 1, 1]);
    if (c + 1 < COLS && r + 1 < ROWS) STICKS.push([i, i + COLS + 1, 1, 1, 0.7], [i + 1, i + COLS, 1, 1, 0.7]);
    // Longer sticks resist folding, which is what makes it paper and not silk.
    if (c + 3 < COLS) STICKS.push([i, i + 3, 3, 0, 0.16]);
    if (r + 3 < ROWS) STICKS.push([i, i + COLS * 3, 0, 3, 0.1]);
  }
}
// The same again as flat arrays of numbers, for the solver, which visits every stick of
// every sheet about a dozen times a frame.
const ENDS = new Uint16Array(STICKS.flatMap(([i, j]) => [i * 3, j * 3]));
const STIFF = new Float32Array(STICKS.map((stick) => stick[4]));
const PINS = [1, COLS - 2];

const LIGHT = /* glsl */ `
uniform vec2 uSize;
uniform float uTime;
// Daylight from a window, falling across the wall and whatever hangs in front of it.
float daylight(vec3 p) {
  float unit = max(420.0, uSize.y);
  vec2 q = p.xy - (p.z + ${WALL}.0) * vec2(0.35, 0.5);
  q = (q - vec2(uSize.x * 0.56, uSize.y * 0.58)) / unit;
  q.x += q.y * 0.42 + 0.012 * sin(uTime * 0.23);
  vec2 cell = vec2(0.44, 0.40), g = q / cell;
  vec2 f = abs(fract(g) - 0.5), e = vec2(0.085);
  float bars = smoothstep(vec2(0.5), vec2(0.5) - e, f).x * smoothstep(vec2(0.5), vec2(0.5) - e, f).y;
  vec2 box = smoothstep(vec2(2.1, 1.1), vec2(1.94, 0.9), abs(g));
  return bars * box.x * box.y;
}
`;

const CLOTH_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
uniform vec2 uSize;
uniform float uShadow;
out vec2 vUv;
out vec3 vNormal, vPos;
void main() {
  vec3 p = aPos;
  if (uShadow > 0.5) p = vec3(p.xy + (p.z + ${WALL}.0) * vec2(0.35, 0.5), -${WALL}.0);
  float w = 1.0 - p.z / ${FAR}.0;
  vec2 c = (p.xy - uSize * 0.5) / (uSize * 0.5);
  gl_Position = vec4(c.x, -c.y, -p.z / ${FAR}.0 * w, w);
  vUv = aUv;
  vNormal = aNormal;
  vPos = aPos;
}`;

const CLOTH_FS = `#version 300 es
precision highp float;
${LIGHT}
uniform sampler2D uPrint;
uniform float uShadow, uWet;
in vec2 vUv;
in vec3 vNormal, vPos;
out vec4 o;
void main() {
  if (uShadow > 0.5) { o = vec4(1.0); return; }
  vec3 n = normalize(vNormal);
  bool front = n.z > 0.0;
  vec2 uv = vUv;
  vec2 m = smoothstep(vec2(0.034, 0.026), vec2(0.037, 0.029), uv) * smoothstep(vec2(0.034, 0.026), vec2(0.037, 0.029), 1.0 - uv);
  vec3 paper = vec3(0.99, 0.98, 0.955);
  vec3 print = mix(paper, texture(uPrint, vec2(uv.x, 1.0 - uv.y)).rgb, m.x * m.y);
  vec3 base = front ? print : mix(paper * 0.96, print, 0.16 + 0.2 * uWet);
  if (!front) n = -n;
  vec3 light = normalize(vec3(-0.55, -0.6, 0.72));
  float lit = daylight(vPos);
  float lambert = max(0.0, dot(n, light));
  float shade = 0.42 + 0.62 * lambert * (0.86 + 0.3 * lit);
  // Daylight also soaks through from the far side of thin paper.
  shade += 0.1 * max(0.0, -dot(n, light));
  vec3 col = base * mix(vec3(0.78, 0.72, 0.9), vec3(1.04, 1.02, 0.99), clamp(shade, 0.0, 1.15));
  float shine = pow(max(0.0, dot(reflect(-light, n), vec3(0.0, 0.0, 1.0))), 22.0);
  col += shine * (0.05 + 0.25 * uWet);
  o = vec4(col, 1.0);
}`;

const WALL_FS = `#version 300 es
precision highp float;
${LIGHT}
uniform sampler2D uShadowMap;
uniform vec3 uWall;
uniform float uDpr;
out vec4 o;
void main() {
  vec2 p = gl_FragCoord.xy / uDpr;
  float shadow = texture(uShadowMap, p / uSize).r;
  p.y = uSize.y - p.y;
  float lit = daylight(vec3(p, -${WALL}.0));
  // Fade to the plain page colour at top and bottom, so the canvas has no visible edge.
  float blend = smoothstep(0.0, 70.0, p.y) * smoothstep(uSize.y, uSize.y - 90.0, p.y);
  vec3 col = uWall * (1.0 + 0.055 * lit * blend);
  col = mix(col, uWall * vec3(0.66, 0.55, 0.66), shadow * (0.34 + 0.3 * lit) * blend);
  o = vec4(col, 1.0);
}`;

// Twine, pegs and drips are small flat shapes built fresh each frame.
const BITS_VS = `#version 300 es
layout(location = 0) in vec4 aPos;    // x, y, u, v
layout(location = 1) in vec4 aLook;   // kind, colour
uniform vec2 uSize;
uniform float uShadow;
out vec2 vUv;
out vec4 vLook;
void main() {
  vec2 p = aPos.xy;
  if (uShadow > 0.5) p += ${WALL}.0 * vec2(0.35, 0.5);
  vec2 c = (p - uSize * 0.5) / (uSize * 0.5);
  gl_Position = vec4(c.x, -c.y, -0.08, 1.0);
  vUv = aPos.zw;
  vLook = aLook;
}`;
const BITS_FS = `#version 300 es
precision highp float;
uniform float uShadow;
in vec2 vUv;
in vec4 vLook;
out vec4 o;
void main() {
  vec3 col;
  if (vLook.x < 0.5) {
    float twist = 0.5 + 0.5 * sin(vUv.x * 0.9 + vUv.y * 3.0);
    col = mix(vec3(0.82, 0.72, 0.56), vec3(1.0, 0.96, 0.88), twist) * (1.06 - 0.34 * smoothstep(-0.2, 1.0, vUv.y));
  } else if (vLook.x < 1.5) {
    float gap = smoothstep(0.06, 0.02, abs(vUv.x)) * step(-0.1, vUv.y);
    float spring = step(abs(vUv.y + 0.22), 0.09);
    col = mix(vec3(0.93, 0.78, 0.56), vec3(0.74, 0.54, 0.33), smoothstep(-0.2, 1.0, vUv.x));
    col = mix(col * (1.0 - 0.45 * gap), vec3(0.72, 0.72, 0.77), spring);
  } else {
    float r = length(vUv);
    if (r > 1.0) discard;
    col = vLook.yzw * (1.0 - 0.2 * r) + 0.5 * smoothstep(0.4, 0.1, length(vUv - vec2(-0.3, -0.35)));
  }
  o = uShadow > 0.5 ? vec4(1.0) : vec4(col, 1.0);
}`;

class Paper {
  constructor(line, slot, { recipe = null, print = null }) {
    const { gl } = line;
    Object.assign(this, { slot, recipe, print });
    this.p = new Float32Array(COUNT * 3);
    this.was = new Float32Array(COUNT * 3);
    this.normal = new Float32Array(COUNT * 3);
    this.vertex = new Float32Array(COUNT * 6);
    this.wet = print ? 1 : 0;
    this.drip = 0;
    this.phase = Math.random() * 10;
    this.vao = gl.createVertexArray();
    this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.vertex.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ARRAY_BUFFER, line.uvBuffer);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, line.indexBuffer);
    gl.bindVertexArray(null);
  }

  // Put the sheet straight down from its pegs.
  reset(x, y, w, h) {
    this.cell = [w / (COLS - 1), h / (ROWS - 1)];
    this.rest = new Float32Array(STICKS.map(([, , c, r]) => Math.hypot(c * this.cell[0], r * this.cell[1])));
    for (let i = 0; i < COUNT; i++) {
      const c = i % COLS, r = (i / COLS) | 0;
      this.p.set([x - w / 2 + c * this.cell[0], y + r * this.cell[1], Math.sin(r * 0.35 + this.phase) * 5], i * 3);
    }
    this.was.set(this.p);
  }
}

export class Line {
  constructor(canvas, list, { onMake, onBind }) {
    const gl = getGL(canvas, { antialias: true });
    if (!gl) throw new Error('WebGL2 is not available');
    Object.assign(this, { canvas, gl, list, onMake, onBind });
    this.pass = { cloth: new Pass(gl, CLOTH_FS, CLOTH_VS), wall: new Pass(gl, WALL_FS), bits: new Pass(gl, BITS_FS, BITS_VS) };
    this.blur = new Blur(gl, 7);
    this.pattern = new Pattern(gl);
    this.empty = gl.createVertexArray();

    const uv = [], index = [];
    for (let i = 0; i < COUNT; i++) uv.push((i % COLS) / (COLS - 1), ((i / COLS) | 0) / (ROWS - 1));
    for (let r = 0; r < ROWS - 1; r++) {
      for (let c = 0; c < COLS - 1; c++) {
        const i = r * COLS + c;
        index.push(i, i + COLS, i + 1, i + 1, i + COLS, i + COLS + 1);
      }
    }
    this.indexCount = index.length;
    this.uvBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
    this.indexBuffer = gl.createBuffer();
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);

    this.bitsVao = gl.createVertexArray();
    this.bitsBuffer = gl.createBuffer();
    gl.bindVertexArray(this.bitsVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bitsBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.bindVertexArray(null);

    this.hand = { x: -999, y: -999, dx: 0, dy: 0, vx: 0, vy: 0, held: null };
    this.time = 0;
    this.spare = 0;
    this.drips = [];
    this.sheets = [];
    this.inkVersion = -1;
    this.lastScroll = scrollY;
    for (const recipe of RECIPES) this.hang({ recipe });
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.listen();
  }

  // ---- sheets and their captions ---------------------------------------------------

  hang({ recipe = null, print = null, number = 0 }, first = false) {
    const slot = document.createElement('div');
    slot.className = 'peg';
    const name = document.createElement('h3'), how = document.createElement('p'), act = document.createElement('button');
    act.type = 'button';
    act.className = 'plain';
    if (recipe) {
      name.textContent = recipe.name;
      how.textContent = recipe.how;
      act.textContent = 'Make this one';
      act.setAttribute('aria-label', `Make a ${recipe.name} in the bath`);
      act.addEventListener('click', () => this.onMake(recipe));
    } else {
      slot.classList.add('yours');
      name.textContent = `Sheet ${number}`;
      how.textContent = 'Pulled by you, still dripping.';
      act.textContent = 'See it bound';
      act.addEventListener('click', () => this.onBind());
    }
    slot.append(name, how, act);
    const sheet = new Paper(this, slot, { recipe, print });
    if (print) sheet.tex = imageTexture(this.gl, print);
    if (first) {
      this.list.prepend(slot);
      this.sheets.unshift(sheet);
      this.list.scrollTo({ left: 0 });
      const mine = this.sheets.filter((s) => s.print);
      if (mine.length > 1) this.takeDown(mine.at(-1));
    } else {
      this.list.append(slot);
      this.sheets.push(sheet);
    }
    this.list.style.setProperty('--n', this.sheets.length);
    if (this.w) this.settle();
  }

  takeDown(sheet) {
    sheet.slot.remove();
    release(this.gl, sheet.tex);
    this.sheets = this.sheets.filter((s) => s !== sheet);
  }

  addPrint(print, number) {
    // Sheets hang by their short edge, so a wide bath is turned to fit the paper whole.
    const c = document.createElement('canvas'), ctx = c.getContext('2d');
    const wide = print.width > print.height, w = wide ? print.height : print.width, h = wide ? print.width : print.height;
    c.width = 750;
    c.height = 1000;
    ctx.fillStyle = '#fcfaf4';
    ctx.fillRect(0, 0, c.width, c.height);
    const k = Math.min(c.width / w, c.height / h);
    ctx.translate(c.width / 2, c.height / 2);
    if (wide) ctx.rotate(Math.PI / 2);
    ctx.drawImage(print, (-print.width * k) / 2, (-print.height * k) / 2, print.width * k, print.height * k);
    this.hang({ print: c, number }, true);
  }

  resize() {
    const { canvas, gl } = this;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    this.w = w;
    this.h = h;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * this.dpr);
    canvas.height = Math.round(h * this.dpr);
    for (const t of this.shadow ?? []) release(gl, t);
    this.shadow = [0, 1].map(() => target(gl, Math.ceil(w / 4), Math.ceil(h / 4), 'rgba8'));
    this.settle();
  }

  // Work out sizes and let every sheet fall from a straight start.
  settle() {
    const slot = this.sheets[0].slot.offsetWidth;
    this.paperW = Math.min(slot * 0.88, (this.h - HEADROOM - 130) / 1.34, 320);
    this.paperH = this.paperW * 1.333;
    for (const s of this.sheets) {
      const x = this.centre(s);
      s.x = x;
      s.reset(x, this.twine(x) + 6, this.paperW, this.paperH);
    }
    this.inkVersion = -1;
  }

  centre(sheet) {
    return sheet.slot.getBoundingClientRect().left - this.canvas.getBoundingClientRect().left + sheet.slot.offsetWidth / 2;
  }

  // Height of the line at x: a shallow curve from wall to wall.
  twine(x) {
    const t = x / this.w;
    return HEADROOM + 34 + Math.min(34, this.w * 0.03) * 4 * t * (1 - t);
  }

  print() {
    const { gl } = this;
    const w = 600, h = 800;
    gl.bindVertexArray(this.empty);
    for (const s of this.sheets) {
      if (!s.recipe) continue;
      s.tex ??= target(gl, w, h, 'rgba8', { mip: true });
      const { recipe } = s;
      const unit = Math.sqrt(w * h) / 1000;
      this.pattern.draw(s.tex, {
        size: [w, h], px: 1, drops: (s.drops ??= thrown(recipe.seed, w, h, 70)),
        combs: recipe.combs.map((c) => combStep(c, w, h)),
        curl: recipe.curl ? [recipe.curl.gap * unit, recipe.curl.turn, w * 4, 1] : undefined,
        colours: inks, tooth: 0.07,
      });
      refreshMips(gl, s.tex);
    }
  }

  // ---- hands -----------------------------------------------------------------------

  listen() {
    const { canvas, hand } = this;
    const at = (e) => {
      const box = canvas.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top];
    };
    canvas.addEventListener('pointermove', (e) => {
      const [x, y] = at(e);
      if (hand.x > -900) {
        hand.dx += x - hand.x;
        hand.dy += y - hand.y;
      }
      hand.x = x;
      hand.y = y;
    });
    canvas.addEventListener('pointerdown', (e) => {
      const [x, y] = at(e);
      hand.x = x;
      hand.y = y;
      let best = 34 ** 2;
      for (const s of this.sheets) {
        for (let i = 0; i < COUNT; i++) {
          const k = FAR / (FAR - s.p[i * 3 + 2]);
          const sx = this.w / 2 + (s.p[i * 3] - this.w / 2) * k, sy = this.h / 2 + (s.p[i * 3 + 1] - this.h / 2) * k;
          const d = (sx - x) ** 2 + (sy - y) ** 2;
          if (d < best) {
            best = d;
            hand.held = { sheet: s, i };
          }
        }
      }
      if (hand.held) try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    });
    const drop = () => (hand.held = null);
    canvas.addEventListener('pointerup', drop);
    canvas.addEventListener('pointercancel', drop);
    canvas.addEventListener('pointerleave', () => {
      if (!hand.held) hand.x = hand.y = -999;
    });
  }

  // ---- physics ---------------------------------------------------------------------

  step(s, dt) {
    const { p, was, normal, rest } = s, { hand, time } = this;
    const gust = (calm ? 0.12 : 1) * (0.55 + 0.45 * Math.sin(time * 0.61 + s.x * 0.0021)) * (0.6 + 0.4 * Math.sin(time * 1.37 - s.x * 0.004 + 1));
    const blow = this.blow, speed = Math.hypot(hand.vx, hand.vy);
    const dt2 = dt * dt;
    const grip = hand.held?.sheet === s ? this.reachable(s, hand) : null;
    for (let i = 0; i < COUNT; i++) {
      const a = i * 3, x = p[a], y = p[a + 1], z = p[a + 2];
      const vx = (x - was[a]) * 0.988, vy = (y - was[a + 1]) * 0.988, vz = (z - was[a + 2]) * 0.985;
      const flutter = Math.sin(time * 3.1 + y * 0.013 + x * 0.008 + s.phase) + 0.5 * Math.sin(time * 5.3 - y * 0.021 + s.phase * 2);
      let ax = 110 * gust + blow * 14, ay = GRAVITY, az = gust * (170 + 260 * flutter) + blow * (60 + 40 * flutter);
      // Wind only pushes on paper it meets face on.
      const nx = normal[a], ny = normal[a + 1], nz = normal[a + 2];
      const face = ax * nx + az * nz;
      ax = face * nx * 1.6;
      ay += face * ny * 1.2;
      az = face * nz * 1.6;
      const dx = x - hand.x, dy = y - hand.y, near = (dx * dx + dy * dy) / (PALM * PALM);
      if (near < 1 && speed > 20 && !hand.held) {
        // Drag: paper near the hand is carried towards the hand's own speed.
        const k = (1 - near) ** 2 * 8;
        ax += (hand.vx - vx / dt) * k;
        ay += (hand.vy - vy / dt) * k * 0.6;
        az -= speed * k * 0.8;
      }
      // Keep clear of the wall.
      if (z < 22 - WALL) az += (22 - WALL - z) * 900;
      was[a] = x;
      was[a + 1] = y;
      was[a + 2] = z;
      p[a] = x + vx + ax * dt2;
      p[a + 1] = y + vy + ay * dt2;
      p[a + 2] = z + vz + az * dt2;
    }
    const pegY = this.twine(s.x) + 6;
    for (let n = 0; n < 9; n++) {
      for (let m = 0; m < rest.length; m++) {
        const a = ENDS[m * 2], b = ENDS[m * 2 + 1], stiff = STIFF[m];
        const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        // Long sticks only push back when paper is folded up short.
        if (stiff < 0.5 && d > rest[m]) continue;
        const k = ((d - rest[m]) / d) * 0.5 * stiff;
        p[a] += dx * k; p[a + 1] += dy * k; p[a + 2] += dz * k;
        p[b] -= dx * k; p[b + 1] -= dy * k; p[b + 2] -= dz * k;
      }
      for (const c of PINS) {
        p[c * 3] = s.x + (c / (COLS - 1) - 0.5) * this.paperW * 0.985;
        p[c * 3 + 1] = pegY + this.dip(s);
        p[c * 3 + 2] = 0;
      }
      if (grip) {
        const a = hand.held.i * 3;
        p[a] += (grip[0] - p[a]) * 0.5;
        p[a + 1] += (grip[1] - p[a + 1]) * 0.5;
        p[a + 2] += (50 - p[a + 2]) * 0.4;
      }
    }
  }

  // Paper does not stretch, so a held corner can only go as far from each peg as it
  // lies on the flat sheet.
  reachable(s, hand) {
    const c = hand.held.i % COLS, r = (hand.held.i / COLS) | 0, [cw, ch] = s.cell;
    let { x, y } = hand;
    for (let n = 0; n < 3; n++) {
      for (const pin of PINS) {
        const px = s.p[pin * 3], py = s.p[pin * 3 + 1];
        const most = Math.hypot((c - pin) * cw, r * ch) * 1.02, d = Math.hypot(x - px, y - py);
        if (d > most) [x, y] = [px + ((x - px) * most) / d, py + ((y - py) * most) / d];
      }
    }
    return [x, y];
  }

  // The twine gives a little when a sheet is tugged.
  dip(s) {
    if (this.hand.held?.sheet !== s) return (s.tug = (s.tug ?? 0) * 0.995);
    const want = Math.max(-10, Math.min(16, (this.hand.y - HEADROOM - this.paperH * 0.7) * 0.05));
    return (s.tug = (s.tug ?? 0) + (want - (s.tug ?? 0)) * 0.01);
  }

  normals(s) {
    const { p, normal, vertex } = s;
    for (let i = 0; i < COUNT; i++) {
      const c = i % COLS, r = (i / COLS) | 0;
      const l = (c > 0 ? i - 1 : i) * 3, e = (c < COLS - 1 ? i + 1 : i) * 3;
      const u = (r > 0 ? i - COLS : i) * 3, d = (r < ROWS - 1 ? i + COLS : i) * 3;
      const ax = p[e] - p[l], ay = p[e + 1] - p[l + 1], az = p[e + 2] - p[l + 2];
      const bx = p[d] - p[u], by = p[d + 1] - p[u + 1], bz = p[d + 2] - p[u + 2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const k = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1), a = i * 3, v = i * 6;
      normal[a] = nx * k;
      normal[a + 1] = ny * k;
      normal[a + 2] = nz * k;
      vertex[v] = p[a];
      vertex[v + 1] = p[a + 1];
      vertex[v + 2] = p[a + 2];
      vertex[v + 3] = normal[a];
      vertex[v + 4] = normal[a + 1];
      vertex[v + 5] = normal[a + 2];
    }
  }

  stepDrips(dt) {
    for (const s of this.sheets) {
      if (!s.print || s.wet <= 0) continue;
      s.wet = Math.max(0, s.wet - dt / 26);
      s.drip -= dt;
      if (s.drip < 0) {
        s.drip = 0.12 + Math.random() * 0.5 + (1 - s.wet) * 1.4;
        const i = (COUNT - 1 - ((Math.random() * COLS) | 0)) * 3;
        const tint = (Math.random() * 4) | 0;
        this.drips.push({ x: s.p[i], y: s.p[i + 1] + 3, v: 0, r: 2 + Math.random() * 2.4, c: [...inks.four.slice(tint * 3, tint * 3 + 3)], hang: 0.3 });
      }
    }
    for (const d of this.drips) {
      if ((d.hang -= dt) > 0) continue;
      d.v += GRAVITY * dt;
      d.y += d.v * dt;
    }
    this.drips = this.drips.filter((d) => d.y < this.h + 20);
  }

  // ---- drawing ---------------------------------------------------------------------

  bits() {
    const data = [];
    const quad = (a, b, c, d, look) => {
      for (const v of [a, b, c, b, d, c]) data.push(...v, ...look);
    };
    const marks = this.sheets.flatMap((s) => PINS.map((c) => [s.p[c * 3], s.p[c * 3 + 1] - 6]));
    marks.sort((a, b) => a[0] - b[0]);
    const line = [[-30, this.twine(-30)], ...marks.filter(([x]) => x > -30 && x < this.w + 30), [this.w + 30, this.twine(this.w + 30)]];
    let run = 0;
    for (let i = 0; i < line.length - 1; i++) {
      const [x0, y0] = line[i], [x1, y1] = line[i + 1], n = Math.max(2, Math.ceil((x1 - x0) / 24)), sag = (x1 - x0) * 0.012;
      for (let j = 0; j < n; j++) {
        const at = (t) => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + sag * 4 * t * (1 - t)];
        const [ax, ay] = at(j / n), [bx, by] = at((j + 1) / n);
        quad([ax, ay - 2.4, run, -1], [bx, by - 2.4, run + bx - ax, -1], [ax, ay + 2.4, run, 1], [bx, by + 2.4, run + bx - ax, 1], [0, 0, 0, 0]);
        run += bx - ax;
      }
    }
    for (const [x, y] of marks) quad([x - 4.6, y - 12, -1, -1], [x + 4.6, y - 12, 1, -1], [x - 4.6, y + 21, -1, 1], [x + 4.6, y + 21, 1, 1], [1, 0, 0, 0]);
    for (const d of this.drips) {
      const long = d.r * (1 + Math.min(2.2, d.v / 420));
      quad([d.x - d.r, d.y - long, -1, -1], [d.x + d.r, d.y - long, 1, -1], [d.x - d.r, d.y + long, -1, 1], [d.x + d.r, d.y + long, 1, 1], [2, ...d.c]);
    }
    return new Float32Array(data);
  }

  frame(dt) {
    const { gl, hand } = this;
    if (!this.w) return;
    this.time += dt;
    const scrolled = scrollY - this.lastScroll;
    this.lastScroll = scrollY;
    this.blow = (this.blow ?? 0) * Math.exp(-dt * 4) + Math.max(-14, Math.min(14, scrolled * 0.12));
    if (this.inkVersion !== inks.version) {
      this.inkVersion = inks.version;
      this.print();
    }
    for (const s of this.sheets) s.x = this.centre(s);
    const follow = 1 - Math.exp(-dt * 20), cap = (v) => Math.max(-900, Math.min(900, v));
    hand.vx += (cap(hand.dx / dt) - hand.vx) * follow;
    hand.vy += (cap(hand.dy / dt) - hand.vy) * follow;
    hand.dx = hand.dy = 0;
    this.spare = Math.min(this.spare + dt, STEP * 3);
    while (this.spare >= STEP) {
      this.spare -= STEP;
      for (const s of this.sheets) if (s.x > -this.paperW && s.x < this.w + this.paperW) this.step(s, STEP);
    }
    this.stepDrips(dt);
    for (const s of this.sheets) {
      this.normals(s);
      gl.bindBuffer(gl.ARRAY_BUFFER, s.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, s.vertex);
    }
    const bits = this.bits();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bitsBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, bits, gl.DYNAMIC_DRAW);
    this.draw(bits.length / 8);
  }

  draw(bitCount) {
    const { gl, pass, shadow } = this;
    const size = [this.w, this.h];
    // 1. Everything as a flat silhouette on the wall, blurred, is the shadow.
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadow[0].fbo);
    gl.viewport(0, 0, shadow[0].w, shadow[0].h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    pass.cloth.set({ uSize: size, uShadow: 1 });
    for (const s of this.sheets) {
      gl.bindVertexArray(s.vao);
      gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
    }
    gl.bindVertexArray(this.bitsVao);
    pass.bits.set({ uSize: size, uShadow: 1 });
    gl.drawArrays(gl.TRIANGLES, 0, bitCount);
    gl.bindVertexArray(this.empty);
    this.blur.run(shadow);

    // 2. The wall, then paper, then twine and pegs in front.
    pass.wall.run(null, { uSize: size, uTime: this.time, uShadowMap: shadow[0], uWall: inks.four.slice(0, 3), uDpr: this.canvas.width / this.w });
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    for (const s of this.sheets) {
      if (!s.tex) continue;
      pass.cloth.set({ uSize: size, uTime: this.time, uShadow: 0, uPrint: s.tex, uWet: s.wet });
      gl.bindVertexArray(s.vao);
      gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.bitsVao);
    pass.bits.set({ uSize: size, uShadow: 0 });
    gl.drawArrays(gl.TRIANGLES, 0, bitCount);
    gl.bindVertexArray(null);
  }
}
