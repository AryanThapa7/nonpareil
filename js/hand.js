import { ease } from './clock.js';

// Turns pointer movement into marbling. Passing by only brushes the surface;
// pressing leaves a mark. A click lets one drop fall, and holding still keeps pouring.

const TOOLS = {
  pin: {
    press: { reach: 10, strength: 1, stir: 0.5, stirReach: 24 },
    art: `
      <path d="M0 0 30-31" stroke="#8d8a95" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M1-2 30-32" stroke="#e9e7ee" stroke-width="1.1" stroke-linecap="round"/>
      <path d="M26-37c2-7 9-13 16-19l88-91c5-5 12-5 15-1 4 4 4 10-1 15l-90 89c-6 7-12 14-19 16-5 1-10-4-9-9Z" fill="#e3b983"/>
      <path d="M34-29c7-2 13-9 19-16l90-89c5-5 5-11 1-15 1 4-1 7-4 10L48-48C42-41 36-33 29-31c1 1 3 2 5 2Z" fill="#b98751"/>
      <path d="m52-67 14 14 9-9-14-14Z" fill="var(--c1)"/><path d="m61-58 5 5 9-9-5-5Z" fill="#000" opacity=".2"/>`,
  },
  comb: {
    press: { reach: 6.5, strength: 1, stir: 0.3, stirReach: 13 },
    art: '',
  },
  brush: {
    press: null,
    art: `
      <g stroke="#d9b06a" stroke-width="2.4" stroke-linecap="round">
        <path d="M0 0 34-44M-9-7 32-46M8 6 38-40M-15-15 30-49M16 13 42-37M-4-12 33-48M12-2 37-42"/></g>
      <g stroke="#a9793a" stroke-width="1.6" stroke-linecap="round"><path d="M5 2 37-41M-12-10 31-47M13 9 41-38"/></g>
      <path d="m26-47 19 16 7-10-17-15Z" fill="var(--c3)"/>
      <path d="m35-56 17 15 81-103c4-6 3-11-1-14-4-4-10-4-14 1Z" fill="#e3b983"/>
      <path d="m46-46 6 5 81-103c4-6 3-11-1-14Z" fill="#b98751"/>`,
  },
};

const COMB_TEETH = 9, COMB_GAP = 25;
const teethAt = [...Array(COMB_TEETH)].map((_, i) => (i - (COMB_TEETH - 1) / 2) * COMB_GAP);
const combEnd = teethAt.at(-1) + 17;
TOOLS.comb.art = `
  ${teethAt.map((x) => `<path d="M${x} 1V16" stroke="#8d8a95" stroke-width="3" stroke-linecap="round"/><path d="M${x - 0.6} 1V14" stroke="#f1eff5" stroke-width="1"/>`).join('')}
  <rect x="${-combEnd}" y="11" width="${combEnd * 2}" height="20" rx="3" fill="#e3b983"/>
  <rect x="${-combEnd}" y="24" width="${combEnd * 2}" height="7" rx="3" fill="#b98751"/>
  ${teethAt.map((x) => `<circle cx="${x}" cy="18" r="2.3" fill="#8f6236"/>`).join('')}`;

export class Hand {
  constructor(bath, surface, cursor) {
    Object.assign(this, { bath, surface, cursor });
    this.tool = 'pin';
    this.ink = null;        // null: take the next colour each time
    this.turn = 0;
    this.heading = -Math.PI / 2;
    this.at = null;
    this.path = [];
    this.down = null;
    this.cursor.innerHTML = '<svg width="1" height="1" overflow="visible" aria-hidden="true"><g></g></svg>';
    this.art = this.cursor.querySelector('g');
    this.pick('pin');

    const on = (type, fn) => surface.addEventListener(type, fn);
    on('pointerenter', (e) => this.enter(e));
    on('pointermove', (e) => this.move(e));
    on('pointerdown', (e) => this.press(e));
    for (const type of ['pointerup', 'pointercancel']) on(type, (e) => this.release(e));
    on('pointerleave', () => this.leave());
    bath.beforeFrame.push((dt) => this.frame(dt));
  }

  pick(tool) {
    this.tool = tool;
    this.art.innerHTML = TOOLS[tool].art;
  }

  nextInk() {
    if (this.ink !== null) return this.ink;
    const order = [1, 2, 0, 3, 4, 0, 1, 4, 2];
    return order[this.turn++ % order.length];
  }

  point(e) {
    const box = this.surface.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  }

  enter(e) {
    this.at = this.point(e);
    this.path = [this.at];
    this.cursor.hidden = e.pointerType !== 'mouse';
  }

  leave() {
    if (this.down) return;
    this.at = null;
    this.path = [];
    this.cursor.hidden = true;
  }

  move(e) {
    const events = e.getCoalescedEvents?.() ?? [];
    for (const step of events.length ? events : [e]) this.path.push(this.point(step));
    this.at = this.path.at(-1);
  }

  press(e) {
    if (e.button || this.bath.busy) return;
    try { this.surface.setPointerCapture(e.pointerId); } catch { /* the pointer has already gone */ }
    this.at = this.point(e);
    this.path = [this.at];
    this.down = { ...this.at, time: 0, moved: false, carry: 0 };
    this.bath.touched = true;
    this.bath.interrupt();
    this.onPress?.();
  }

  release(e) {
    if (!this.down) return;
    const { down } = this;
    this.down = null;
    this.bath.held = false;
    if (down.pour) down.pour.open = false;
    else if (!down.moved && e.type === 'pointerup') {
      this.bath.drop(this.at.x, this.at.y, { r: 34 + Math.random() * 26, ink: this.nextInk(), from: 130, time: 0.16 });
    }
    if (e.pointerType !== 'mouse') this.leave();
  }

  frame(dt) {
    const { bath, at, down } = this;
    if (!at) return;
    const path = this.path;
    this.path = [at];

    if (down) {
      down.time += dt;
      if (Math.hypot(at.x - down.x, at.y - down.y) > 6) {
        down.moved = true;
        if (down.pour) down.pour.open = false;
      } else if (!down.moved && down.time > 0.22 && this.tool !== 'brush') {
        this.pour(down, dt);
      }
      if (down.moved) bath.held = this.tool !== 'brush';
      if (this.tool === 'brush') this.sprinkle(down, path, dt);
    }

    if (path.length > 1 && !bath.busy) {
      const from = path[0], to = path.at(-1);
      const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy);
      if (len > 1.5) this.turnTo(Math.atan2(dy, dx), Math.min(1, len / 26));
      if (down?.moved && this.tool !== 'brush') this.stroke(path);
      else if (!down && !bath.scripted) bath.drag(from, to, { reach: 22, strength: 0.34, stir: 0.2, stirReach: 34 });
      else bath.ripplesAt(to.x, to.y, 10, -Math.min(0.04, len * 0.002));
      this.onMove?.(len / dt, Boolean(down));
    }
    this.cursor.style.transform = `translate(${at.x}px, ${at.y}px)`;
    this.art.setAttribute('transform', this.tool === 'comb' ? `rotate(${(this.heading * 180) / Math.PI + 90})` : down ? '' : 'translate(3 -4)');
  }

  stroke(path) {
    const press = TOOLS[this.tool].press;
    const ax = -Math.sin(this.heading), ay = Math.cos(this.heading);
    const teeth = this.tool === 'comb' ? teethAt.map((t) => [ax * t, ay * t]) : [[0, 0]];
    // A comb's long stroke is followed point by point so it can curve.
    const stride = this.tool === 'comb' ? 3 : 1;
    for (let i = 0; i < path.length - 1; i += stride) {
      this.bath.drag(path[i], path[Math.min(i + stride, path.length - 1)], { ...press, teeth });
    }
  }

  turnTo(angle, amount) {
    const diff = Math.atan2(Math.sin(angle - this.heading), Math.cos(angle - this.heading));
    this.heading += diff * amount * 0.5;
  }

  pour(down, dt) {
    const { bath } = this;
    if (!down.pour) {
      down.pour = { open: true, radius: 16 };
      bath.land({ x: down.x, y: bath.h - down.y, r: 16, ink: this.nextInk(), pour: down.pour });
    }
    const most = Math.min(bath.w, bath.h) * 0.24;
    down.pour.radius += (most - down.pour.radius) * (1 - Math.exp(-dt * 0.9));
    this.onPour?.(down.pour.radius / most);
  }

  sprinkle(down, path, dt) {
    const { bath, at } = this;
    const from = path[0];
    const vx = (at.x - from.x) / dt, vy = (at.y - from.y) / dt, speed = Math.hypot(vx, vy);
    down.carry += dt * (24 + Math.min(speed, 2400) * 0.05);
    const ink = (down.ink ??= this.nextInk());
    while (down.carry > 1 && bath.air.length < 90) {
      down.carry--;
      const spread = 50 + speed * 0.16, angle = Math.random() * Math.PI * 2, far = Math.sqrt(Math.random()) * spread;
      const big = ease.out(Math.random());
      bath.fling(at.x, at.y, vx * 0.3 + Math.cos(angle) * far * 1.5, vy * 0.3 + Math.sin(angle) * far * 1.5, {
        r: 4.5 + 17 * (1 - big),
        ink: this.ink ?? (Math.random() < 0.6 ? ink : this.nextInk()),
        z: 60,
        vz: 120 + Math.random() * 160,
      });
    }
  }
}
