import { getGL, Pass, target, pair, texture, clear, release, refreshMips } from './gl.js';
import * as S from './bath.shaders.js';
import { Clock, ease } from './clock.js';
import { wordField, rowsFor } from './lettering.js';
import { scatter, seeded } from './moves.js';
import { thrown } from './pattern.js';
import { inks } from './inks.js';

const SEED = 4;          // radius of a drop the moment it lands, in CSS pixels
const CLEAR = 4;         // ink number for gall: it pushes colours apart and leaves water
const NO_COMB = { a: [1, 0, 1, 0], b: [0, 1, 0, 1], c: [0, 1, 0, 0], fade: [0, 0] };
const NO_CURL = [1, 0, 0, 1];

export class Bath {
  constructor(canvas, { calm = false } = {}) {
    const gl = getGL(canvas, { antialias: true });
    if (!gl) throw new Error('WebGL2 is not available');
    this.canvas = canvas;
    this.gl = gl;
    this.calm = calm;
    this.clock = new Clock();
    this.script = 0;
    this.scale = 1;
    this.time = 0;
    this.quiet = 99;        // seconds since the pattern last moved
    this.sinceBake = 99;
    this.held = false;      // a tool is pressed: movement is kept
    this.keepFor = 0;       // seconds left in which movement is still kept after release
    this.dirty = false;     // the flow map holds movement that should be kept
    this.pulls = [];
    this.tips = null;
    this.hits = [];
    this.air = [];
    this.landed = [];
    this.growing = [];
    this.live = [];
    this.wordGrow = 0;
    this.comb = NO_COMB;
    this.curl = NO_CURL;
    this.beforeFrame = [];
    this.busy = false;      // a sheet of paper is on the water
    this.touched = false;   // a visitor has changed the pattern

    this.pass = {
      flow: new Pass(gl, S.FLOW_FS),
      bake: new Pass(gl, S.BAKE_FS),
      stir: new Pass(gl, S.STIR_FS),
      diverge: new Pass(gl, S.DIVERGE_FS),
      pressure: new Pass(gl, S.PRESSURE_FS),
      project: new Pass(gl, S.PROJECT_FS),
      ripple: new Pass(gl, S.RIPPLE_FS),
      show: new Pass(gl, S.SHOW_FS),
      print: new Pass(gl, S.PRINT_FS),
      air: new Pass(gl, S.AIR_FS, S.AIR_VS),
    };
    this.vao = gl.createVertexArray();
    this.airVao = gl.createVertexArray();
    this.airBuffer = gl.createBuffer();
    gl.bindVertexArray(this.airVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.airBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 16);
    gl.bindVertexArray(this.vao);
    this.resize();
  }

  // A choreography is playing.
  get scripted() {
    return this.clock.jobs.size > 0;
  }

  // ---- size -------------------------------------------------------------------

  resize() {
    const { gl, canvas } = this;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return false;
    const first = !this.w;
    if (!first && Math.abs(w - this.w) < 2 && Math.abs(h - this.h) < 90) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.applyScale();

    const fine = Math.min(dpr, 2800 / w, 2800 / h);
    const old = this.ink;
    this.ink = pair(gl, Math.round(w * fine), Math.round(h * fine), 'rgba8', { mip: true });
    if (old) this.stretchFrom(old);
    for (const p of [this.flow, this.vel, this.pressure, this.ripple]) p?.free();
    release(gl, this.divergence);
    const mapScale = Math.min(1, 1500 / w, 1500 / h);
    this.flow = pair(gl, Math.round(w * mapScale), Math.round(h * mapScale), 'rg32f', { linear: false });
    const vw = Math.max(48, Math.round(w / 6)), vh = Math.max(48, Math.round(h / 6));
    this.vel = pair(gl, vw, vh, 'rg16f');
    this.pressure = pair(gl, vw, vh, 'rg16f');
    this.divergence = target(gl, vw, vh, 'rg16f');
    this.ripple = pair(gl, Math.round(w / 3), Math.round(h / 3), 'rg16f');
    this.live = [];
    this.growing = [];
    this.layWord();
    return true;
  }

  applyScale() {
    const k = this.dpr * this.scale;
    this.canvas.width = Math.round(this.w * k);
    this.canvas.height = Math.round(this.h * k);
    this.view = this.canvas.width / this.w;
  }

  stretchFrom(old) {
    const { gl } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, old.read.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.ink.read.fbo);
    gl.blitFramebuffer(0, 0, old.w, old.h, 0, 0, this.ink.w, this.ink.h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    refreshMips(gl, this.ink.read);
    old.free();
  }

  // Where the lettering sits, in page orientation (y down).
  wordArea() {
    const { w, h } = this;
    const side = Math.max(16, w * 0.035);
    const top = Math.max(84, h * 0.12);
    const foot = this.footroom ?? 170;
    const free = Math.max(160, h - top - foot);
    const wide = w - side * 2;
    const rows = rowsFor(wide, free);
    const tall = rows.length === 1 ? Math.min(free, wide * 0.42) : Math.min(free, wide * 1.15);
    return { x: side, y: top + (free - tall) * 0.5, w: wide, h: tall, rows };
  }

  layWord() {
    const a = (this.word = this.wordArea());
    const f = wordField(a.w, a.h, a.rows);
    release(this.gl, this.wordTex);
    this.wordTex = texture(this.gl, f.w, f.h, 'r16f', { data: f.data });
    this.wordBox = [a.x - f.pad, this.h - (a.y + a.h) - f.pad, f.w, f.h];
  }

  // ---- things people and scripts can do (all take page coordinates, y down) -----

  // Let a drop fall from above and spread to radius r.
  drop(x, y, { r = 50, ink = 0, from = 420, time = 0.34, delay = 0 } = {}) {
    if (this.clock.instant) return this.land({ x, y: this.h - y, r, ink });
    this.air.push({ x, y: this.h - y, z: from, vx: 0, vy: 0, vz: 0, g: (2 * from) / time ** 2, r, ink, delay });
  }

  // Flick a droplet sideways.
  fling(x, y, vx, vy, { r = 10, ink = 0, z = 70, vz = 160 } = {}) {
    this.air.push({ x, y: this.h - y, z, vx, vy: -vy, vz, g: 1500, r, ink, delay: 0 });
  }

  // Pull one or more teeth through the bath from one point to another.
  drag(from, to, { teeth = [[0, 0]], reach = 11, strength = 1, stir = 0.5, stirReach = 30 } = {}) {
    const dx = to.x - from.x, dy = -(to.y - from.y), len = Math.hypot(dx, dy);
    if (len < 0.01) return;
    const room = Math.floor((S.PULLS * 2) / teeth.length);
    const steps = Math.min(Math.max(1, Math.ceil(len / (reach * 0.6))), room);
    for (let i = 1; i <= steps; i++) {
      const x = from.x + (dx * i) / steps, y = this.h - from.y + (dy * i) / steps;
      for (const [ox, oy] of teeth) {
        this.pulls.push(x + ox, y - oy, (dx / steps) * strength, (dy / steps) * strength);
      }
    }
    this.reach = reach;
    this.tips = {
      grip: stir,
      reach: stirReach,
      move: [dx * strength, dy * strength],
      at: teeth.flatMap(([ox, oy]) => [from.x + ox, this.h - from.y - oy, to.x + ox, this.h - to.y - oy]),
    };
    this.ripplesAt(to.x, to.y, 12, -Math.min(0.05, len * 0.0025) * strength);
    this.quiet = 0;
  }

  ripplesAt(x, y, radius, height) {
    if (this.hits.length < S.HITS * 4) this.hits.push(x, this.h - y, radius, height);
  }

  // ---- landing drops ------------------------------------------------------------

  land(d) {
    this.onLand?.(d);
    this.landed.push(d);
    this.hits.push(d.x, d.y, 5 + d.r * 0.16, -Math.min(0.75, 0.12 + d.r * 0.006));
    if (this.clock.instant) {
      this.plant();
      this.spread(99);
      this.stepFlow(0);
    }
  }

  // Newly landed drops start as small exact discs on a freshly baked pattern. Baking is
  // the costly part, so in a downpour the drops go in a few at a time.
  plant() {
    if (!this.landed.length || (this.sinceBake < 0.08 && !this.clock.instant)) return;
    const batch = this.landed.splice(0, S.GROW - this.growing.length);
    if (!batch.length) return;
    this.bake();
    // A drop that is still small would be magnified many times over, so it stays an
    // exact circle for as long as nothing has landed on top of it.
    for (const g of this.growing) {
      if (batch.some((d) => Math.hypot(d.x - g.x, d.y - g.y) < g.now + SEED)) g.covered = true;
      if (!g.covered && g.now < 60 && this.live.length < (S.LIVE - batch.length) * 4) this.live.push(g.x, g.y, g.now, g.ink);
    }
    for (const d of batch) {
      this.live.push(d.x, d.y, SEED, d.ink);
      this.growing.push({ x: d.x, y: d.y, was: SEED, now: SEED, end: Math.max(d.r, SEED + 1), t: 0, time: 0.35 + d.r * 0.005, ink: d.ink, pour: d.pour });
    }
    this.quiet = 0;
  }

  spread(dt) {
    for (const g of this.growing) {
      g.was = g.now;
      g.t += dt;
      if (g.pour) g.end = g.pour.radius;
      const k = Math.min(g.t / g.time, 1);
      g.now = Math.max(g.was, SEED + (g.end - SEED) * ease.out(k));
      g.over = k === 1 && !g.pour?.open;
    }
    // Each spreading drop also shoves its neighbours' centres along.
    for (const a of this.growing) {
      const area = a.now ** 2 - a.was ** 2;
      if (!area) continue;
      for (const b of this.growing) {
        if (a === b) continue;
        const dx = b.x - a.x, dy = b.y - a.y, q = dx * dx + dy * dy || 1;
        const k = Math.sqrt(1 + area / q);
        b.x = a.x + dx * k;
        b.y = a.y + dy * k;
      }
    }
  }

  // ---- simulation ---------------------------------------------------------------

  lookup() {
    return {
      uSize: [this.w, this.h],
      uFlow: this.flow.read,
      uInk: this.ink.read,
      uWord: this.wordTex,
      uWordBox: this.wordBox,
      uWordGrow: this.wordGrow,
      uLiveCount: this.live.length / 4,
      uLive: this.live.length ? this.live : [0, 0, 0, 0],
      uCombA: this.comb.a,
      uCombB: this.comb.b,
      uCombC: this.comb.c,
      uFade: this.comb.fade,
      uCurl: this.curl,
    };
  }

  // Draw the pattern as it looks now into the ink texture and reset the map.
  bake() {
    this.pass.bake.run(this.ink.write, this.lookup());
    this.ink.swap();
    refreshMips(this.gl, this.ink.read);
    clear(this.gl, this.flow.read);
    this.live = [];
    this.wordGrow = 0;
    this.comb = NO_COMB;
    this.curl = NO_CURL;
    this.dirty = false;
    this.sinceBake = 0;
  }

  stepFlow(dt, heal = 1) {
    const grow = this.growing.flatMap((g) => [g.x, g.y, g.was, g.now]);
    do {
      const chunk = this.pulls.splice(0, S.PULLS * 4);
      this.pass.flow.run(this.flow.write, {
        uSize: [this.w, this.h],
        uFlow: this.flow.read,
        uVel: this.vel.read,
        uDt: this.pulls.length ? 0 : dt,
        uHeal: heal,
        uReach: this.reach || 11,
        uPullCount: chunk.length / 4,
        uPulls: chunk.length ? chunk : [0, 0, 0, 0],
        uGrowCount: this.pulls.length ? 0 : grow.length / 4,
        uGrow: grow.length ? grow : [0, 0, 0, 1],
      });
      this.flow.swap();
    } while (this.pulls.length);
    this.growing = this.growing.filter((g) => !g.over);
  }

  stepFluid(dt) {
    const { pass, vel, pressure } = this;
    const tips = this.tips;
    const limit = 1600;
    let move = tips ? tips.move.map((m) => m / dt) : [0, 0];
    const speed = Math.hypot(...move);
    if (speed > limit) move = move.map((m) => (m * limit) / speed);
    pass.stir.run(vel.write, {
      uSize: [this.w, this.h],
      uVel: vel.read,
      uDt: dt,
      uCalm: 1.9,
      uTipCount: tips ? tips.at.length / 4 : 0,
      uTips: tips ? tips.at : [0, 0, 0, 0],
      uTipVel: move,
      uTipReach: tips?.reach || 1,
      uTipGrip: tips?.grip || 0,
    });
    vel.swap();
    this.tips = null;
    pass.diverge.run(this.divergence, { uVel: vel.read });
    for (let i = 0; i < 18; i++) {
      pass.pressure.run(pressure.write, { uPressure: pressure.read, uDivergence: this.divergence, uKeep: i ? 1 : 0.8 });
      pressure.swap();
    }
    pass.project.run(vel.write, { uVel: vel.read, uPressure: pressure.read });
    vel.swap();
  }

  stepRipples() {
    for (let i = 0; i < 2; i++) {
      const hits = this.hits.splice(0, S.HITS * 4);
      this.pass.ripple.run(this.ripple.write, {
        uSize: [this.w, this.h],
        uRipple: this.ripple.read,
        uHitCount: hits.length / 4,
        uHits: hits.length ? hits : [0, 0, 1, 0],
      });
      this.ripple.swap();
    }
  }

  stepAir(dt) {
    for (const d of this.air) {
      if (d.delay > 0) {
        d.delay -= dt;
        continue;
      }
      d.vz -= d.g * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      if (d.z <= 0) this.land(d);
    }
    this.air = this.air.filter((d) => d.z > 0);
  }

  frame(dt) {
    const { gl } = this;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    this.time += dt;
    this.sinceBake += dt;
    this.clock.tick(dt);
    for (const fn of this.beforeFrame) fn(dt);
    this.stepAir(dt);
    this.plant();
    this.spread(dt);

    this.keepFor = this.held ? 0.7 : this.keepFor - dt;
    const keeping = this.held || this.keepFor > 0 || this.growing.length > 0;
    if (this.held) this.dirty = true;
    // Movement made while pressing is kept. Movement from merely passing by relaxes away.
    if (this.dirty && !keeping) this.bake();
    this.quiet += dt;
    if (this.quiet < 7 || this.pulls.length || this.growing.length) {
      this.stepFluid(dt);
      const heal = keeping || this.dirty || this.live.length ? 1 : Math.exp(-dt * (this.quiet > 0.25 ? 1.5 : 0.5));
      this.stepFlow(dt, heal);
    }
    this.stepRipples();
    this.draw();
  }

  draw() {
    const { gl } = this;
    this.pass.show.run(null, {
      ...this.lookup(),
      uRipple: this.ripple.read,
      uDpr: this.view,
      uTime: this.time,
      uSwell: this.calm ? 0 : 1.5,
      uGround: inks.ground,
      uInks: inks.four,
    });
    const flying = this.air.filter((d) => d.delay <= 0);
    if (flying.length) this.drawAir(flying);
    this.afterDraw?.();
  }

  drawAir(flying) {
    const { gl } = this;
    const data = new Float32Array(flying.flatMap((d) => [d.x, d.y, d.z, Math.min(11, 2.2 + d.r * 0.13), d.ink]));
    gl.bindVertexArray(this.airVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.airBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const shadow of [1, 0]) {
      this.pass.air.set({ uSize: [this.w, this.h], uDpr: this.view, uShadow: shadow, uInks: inks.four, uGround: inks.ground });
      gl.drawArrays(gl.POINTS, 0, flying.length);
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
  }

  // ---- choreography ---------------------------------------------------------------

  // Draw a comb across the whole bath. Lengths are in CSS pixels.
  async combAcross({ angle = 0, gap = 40, pull = 80, drag = gap * 0.16, phase = 0, sway = 0, swayLength = 1, alternate = 0, fade = [0, 0], time = 1.2 }) {
    const dir = [Math.cos(angle), Math.sin(angle)];
    const corners = [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h]].map(([x, y]) => x * dir[0] + y * dir[1]);
    const soft = Math.max(60, Math.abs(pull) * 2.2);
    const start = Math.min(...corners), end = Math.max(...corners) + soft;
    const set = (k) => {
      this.comb = { a: [...dir, gap, phase], b: [pull, drag, start + (end - start) * k, soft], c: [sway, swayLength, alternate, 0], fade };
    };
    this.bake();
    set(0);
    await this.clock.run(time, (k) => set(ease.inOut(k)));
    this.bake();
  }

  async curlAcross({ gap = 150, turn = 5, time = 1.6 }) {
    this.bake();
    await this.clock.run(time, (k) => (this.curl = [gap, turn, -gap + (this.w + gap * 4) * ease.inOut(k), gap * 3]));
    this.bake();
  }

  // Rings inside rings: the same few spots are fed again and again, in waves.
  agates(rand, { sites = 24, rings = 7, spread = 2.5 } = {}) {
    const { w, h } = this;
    const unit = Math.sqrt(w * h);
    const r = unit * Math.sqrt(spread / (sites * rings * Math.PI));
    const spots = scatter(rand, sites, w, h, r, [0]);
    const order = [1, 0, CLEAR, 2, 0, 1, 2, 0, CLEAR, 1, 0, 2];
    const drops = [];
    for (let k = 0; k < rings; k++) {
      spots.forEach((s, i) => {
        const first = k === 0;
        drops.push({
          x: s.x + (rand() - 0.5) * r * 0.5,
          y: s.y + (rand() - 0.5) * r * 0.5,
          r: first ? r * 0.72 : r * (0.65 + rand() * 0.7),
          ink: first ? 3 : order[(k + i * 3) % order.length],
        });
      });
    }
    return drops;
  }

  async throwInk(drops, length) {
    drops.forEach((d, i) => this.drop(d.x, d.y, { ...d, delay: (i / drops.length) * length }));
    await this.clock.wait(length + 0.9);
  }

  // The opening: throw a ground of colour, float the name on it, comb its feet.
  async open({ instant = false } = {}) {
    const mine = ++this.script;
    this.clock.instant = instant;
    const go = () => mine === this.script;
    const { w, h } = this;
    await this.throwInk(this.agates(seeded(7)), 2.1);
    if (!go()) return;
    this.bake();
    await this.clock.run(1.25, (k) => (this.wordGrow = Math.max(0.001, k)));
    if (!go()) return;
    // The comb grips hardest at the letters' feet and lets go halfway up the last row.
    const a = this.word, foot = h - a.y - a.h, hold = (a.h * (a.rows.length > 1 ? 0.6 : 0.44)) / a.rows.length;
    const gap = Math.max(16, Math.min(a.h * 0.055, 30));
    await this.combAcross({ gap, pull: Math.min(90, a.w * 0.07), fade: [foot + hold, foot], time: 1.5 });
    if (go()) this.clock.instant = this.calm;
  }

  // Make one of the studio's patterns from scratch, move by move. Resolves to true if
  // nobody interrupted.
  async perform(recipe) {
    this.empty();
    this.touched = true;
    this.clock.instant = this.calm;
    const mine = ++this.script;
    const { w, h } = this, unit = Math.sqrt(w * h) / 1000;
    const drops = thrown(recipe.seed, w, h, 90).map(([x, y, r, ink]) => ({ x, y: h - y, r, ink }));
    await this.throwInk(drops, 1.6);
    for (const c of recipe.combs) {
      if (mine !== this.script) return false;
      await this.combAcross({
        angle: c.angle, gap: c.gap * unit, pull: c.pull * unit, drag: c.drag * unit, phase: (c.phase ?? 0) * unit,
        sway: (c.sway ?? 0) * unit, swayLength: (c.swayLength ?? 1) * unit, time: c.gap < 40 ? 1.5 : 1.15,
      });
    }
    if (recipe.curl && mine === this.script) await this.curlAcross({ gap: recipe.curl.gap * unit, turn: recipe.curl.turn });
    return mine === this.script;
  }

  // Empty the bath: clean water, nothing in the air, no script running.
  empty() {
    this.script++;
    this.clock.clear();
    this.air = [];
    this.landed = [];
    this.growing = [];
    this.pulls = [];
    this.tips = null;
    this.bake();
    for (const t of [this.ink.read, this.ink.write, this.vel.read, this.ripple.read]) clear(this.gl, t);
    refreshMips(this.gl, this.ink.read);
  }

  // Finish whatever is in progress at once, so a visitor can take over.
  interrupt() {
    if (!this.clock.jobs.size && !this.air.length) return;
    this.script++;
    this.clock.clear();
    for (const d of this.air) d.delay = Math.min(d.delay, 0);
    if (this.comb !== NO_COMB || this.curl !== NO_CURL || (this.wordGrow > 0 && this.wordGrow < 1)) {
      if (this.wordGrow > 0) this.wordGrow = 1;
      this.bake();
    }
  }
}
