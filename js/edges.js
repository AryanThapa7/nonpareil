// The borders between sections are combed too. Their teeth stretch with scroll speed.

import { calm } from './ticker.js';

const REST = 30;

export class Edges {
  constructor(svgs) {
    this.edges = [...svgs].map((svg, i) => ({ svg, path: svg.querySelector('path'), seed: i * 17.3 }));
    this.pull = REST;
    this.speed = 0;
    this.last = scrollY;
    this.drawn = 0;
    addEventListener('resize', () => (this.drawn = 0));
  }

  frame(dt) {
    const moved = scrollY - this.last;
    this.last = scrollY;
    const want = calm ? REST : REST + Math.max(-22, Math.min(78, (moved / dt) * 0.028));
    this.speed += ((want - this.pull) * 130 - this.speed * 13) * dt;
    this.pull += this.speed * dt;
    if (Math.abs(this.pull - this.drawn) < 0.15) return;
    this.drawn = this.pull;
    for (const e of this.edges) this.draw(e);
  }

  draw({ svg, path, seed }) {
    const box = svg.parentElement.getBoundingClientRect();
    if (box.top > innerHeight + 160 || box.top < -20) {
      if (path.hasAttribute('d') && this.drawn) return;
    }
    const w = svg.clientWidth || innerWidth, base = svg.clientHeight;
    const count = Math.max(9, Math.round(w / 38)), gap = w / count, half = gap / 2, drag = gap * 0.17;
    const top = Math.cosh(half / drag) - 1;
    let d = `M0 ${base + 2}`;
    for (let i = 0; i <= count * 2; i++) {
      // Walk from tooth to valley to tooth, sampling more densely beside each tooth.
      const atTooth = i % 2 === 0, x0 = i * half, tall = this.pull * (0.72 + 0.28 * Math.sin((i >> 1) * 1.9 + seed) + 0.16 * Math.sin((i >> 1) * 0.7 + seed * 2));
      if (atTooth) d += `L${x0.toFixed(1)} ${(base - tall).toFixed(1)}`;
      if (i === count * 2) break;
      for (const f of atTooth ? [0.05, 0.12, 0.22, 0.38, 0.65, 1] : [0.35, 0.62, 0.78, 0.88, 0.95]) {
        const next = this.pull * (0.72 + 0.28 * Math.sin(((i + 1) >> 1) * 1.9 + seed) + 0.16 * Math.sin(((i + 1) >> 1) * 0.7 + seed * 2));
        const from = atTooth ? f * half : (1 - f) * half;
        const y = ((Math.cosh((half - from) / drag) - 1) / top) * (atTooth ? tall : next);
        d += `L${(x0 + f * half).toFixed(1)} ${(base - y).toFixed(1)}`;
      }
    }
    path.setAttribute('d', `${d}L${w} ${base + 2}Z`);
  }
}
