// The navigation hangs from a string. The string is a chain of points held at fixed
// distances (Verlet integration), and each tag is a small pendulum tied to one of them.

import { calm } from './ticker.js';

const POINTS = 30, GRAVITY = 1100, SAG = 27, LOW = 6, HIGH = -165;

export class Rope {
  constructor(nav) {
    this.nav = nav;
    this.lines = [...nav.querySelectorAll('path')];
    this.tags = [...nav.querySelectorAll('[data-at]')].map((el) => this.hang(el));
    this.mouse = { x: -999, y: -999, vx: 0, vy: 0 };
    this.lastScroll = scrollY;
    this.hook = LOW;        // height of the two nails the string is tied to
    this.up = false;
    this.resize();
    addEventListener('resize', () => this.resize());
    addEventListener('pointermove', (e) => {
      const m = this.mouse;
      m.vx = e.clientX - m.x;
      m.vy = e.clientY - m.y;
      m.x = e.clientX;
      m.y = e.clientY;
    }, { passive: true });
    for (let i = 0; i < 240; i++) this.step(1 / 60);
    this.paint();
  }

  hang(el) {
    return { el, at: Number(el.dataset.at), angle: 0, spin: 0, vx: 0 };
  }

  resize() {
    const w = innerWidth;
    const span = w + 40;
    this.p = [...Array(POINTS)].map((_, i) => {
      const t = i / (POINTS - 1), x = -20 + span * t, y = this.hook + 4 * SAG * t * (1 - t);
      return { x, y, px: x, py: y };
    });
    // Length of a shallow arc that dips by SAG, shared out between the points.
    this.rest = (span * (1 + (8 / 3) * (SAG / span) ** 2)) / (POINTS - 1);
    this.narrow = w < 1100;
    this.asleep = 0;
  }

  // Where along the string a tag hangs. Phones get their own spacing.
  node(tag) {
    const at = this.narrow && tag.el.dataset.atNarrow ? Number(tag.el.dataset.atNarrow) : tag.at;
    return Math.round(1 + at * (POINTS - 3));
  }

  // The string is hauled up out of the way as you scroll down, and let out again when
  // you scroll back, reach for the top of the window, or tab into it.
  reel(scrolled, dt) {
    const { mouse, p } = this;
    if (scrollY < innerHeight * 0.45 || (mouse.y >= 0 && mouse.y < 40) || this.nav.querySelector(':focus-visible')) this.up = false;
    else if (scrolled > 2) this.up = true;
    else if (scrolled < -5) this.up = false;
    const want = this.up ? HIGH : LOW;
    if (Math.abs(want - this.hook) < 0.3) return;
    this.hook += (want - this.hook) * (calm ? 1 : 1 - Math.exp(-dt * 8));
    this.asleep = 0;
    for (const end of [p[0], p.at(-1)]) end.y = end.py = this.hook;
  }

  step(dt) {
    const { p, mouse } = this;
    const scrolled = scrollY - this.lastScroll;
    this.lastScroll = scrollY;
    this.reel(scrolled, dt);
    const push = Math.max(-26, Math.min(26, scrolled)) * -0.16;
    if (Math.abs(scrolled) > 0.5 || Math.hypot(mouse.vx, mouse.vy) > 0.5) this.asleep = 0;
    this.asleep += dt;
    const loaded = new Set(this.tags.map((t) => this.node(t)));
    for (let i = 1; i < POINTS - 1; i++) {
      const a = p[i];
      let vx = (a.x - a.px) * 0.985, vy = (a.y - a.py) * 0.985 + push * 0.35;
      const d = Math.hypot(a.x - mouse.x, a.y - mouse.y);
      if (d < 70) {
        const k = (1 - d / 70) * 0.16;
        vx += mouse.vx * k;
        vy += mouse.vy * k;
      }
      a.px = a.x;
      a.py = a.y;
      a.x += vx;
      a.y += vy + GRAVITY * dt * dt * (loaded.has(i) ? 1.6 : 0.8);
    }
    for (let n = 0; n < 36; n++) {
      for (let i = 0; i < POINTS - 1; i++) {
        const a = p[i], b = p[i + 1];
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
        const k = ((d - this.rest) / d) * 0.5;
        if (i > 0) { a.x += dx * k; a.y += dy * k; }
        if (i < POINTS - 2) { b.x -= dx * k; b.y -= dy * k; }
      }
    }
    for (const tag of this.tags) {
      const a = p[this.node(tag)];
      const vx = (a.x - a.px) / dt, ax = (vx - tag.vx) / dt;
      tag.vx = vx;
      const below = mouse.y - a.y, near = Math.abs(mouse.x - a.x) < 60 && below > 0 && below < 60;
      const nudge = near ? mouse.vx * 0.9 : 0;
      tag.spin += (-46 * Math.sin(tag.angle) - tag.spin * 2.6 + Math.max(-60, Math.min(60, -ax * 0.012))) * dt + nudge * dt;
      tag.angle += tag.spin * dt;
    }
    mouse.vx *= 0.6;
    mouse.vy *= 0.6;
  }

  paint() {
    const { p } = this;
    let d = `M${p[0].x.toFixed(1)} ${p[0].y.toFixed(1)}`;
    for (let i = 1; i < POINTS - 1; i++) {
      const mx = (p[i].x + p[i + 1].x) / 2, my = (p[i].y + p[i + 1].y) / 2;
      d += `Q${p[i].x.toFixed(1)} ${p[i].y.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
    }
    for (const line of this.lines) line.setAttribute('d', d);
    for (const tag of this.tags) {
      const a = p[this.node(tag)];
      tag.el.style.transform = `translate(${a.x.toFixed(1)}px, ${a.y.toFixed(1)}px) translateX(-50%) rotate(${tag.angle.toFixed(4)}rad)`;
    }
  }

  frame(dt) {
    if (this.asleep > 5 && !this.nav.matches(':focus-within')) {
      const { mouse } = this;
      if (Math.abs(scrollY - this.lastScroll) < 0.5 && Math.hypot(mouse.vx, mouse.vy) < 0.5) return;
    }
    if (calm) this.mouse.vx = this.mouse.vy = 0;
    this.step(Math.min(dt, 1 / 60));
    this.paint();
  }

  // Peg a little copy of a pulled sheet between the tags.
  peg(el, at) {
    this.nav.append(el);
    const tag = this.hang(el);
    tag.at = at;
    tag.spin = 5;
    this.tags.push(tag);
    this.asleep = 0;
    this.p[this.node(tag)].py -= 7;
    return tag;
  }

  unpeg(tag) {
    tag.el.remove();
    this.tags = this.tags.filter((t) => t !== tag);
  }
}
