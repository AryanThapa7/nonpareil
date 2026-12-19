// Five things that colours come from, as clouds of points on their surfaces.
// Each is built in a box from -1 to 1 with the floor at y = -1. A shape is a list of
// parts; every part knows its area and how to put one grain somewhere on itself.

import { seeded } from './moves.js';

const TAU = Math.PI * 2;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const d = Math.hypot(...a) || 1;
  return [a[0] / d, a[1] / d, a[2] / d];
};
// Two directions at right angles to d.
function frame(d) {
  const u = unit(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  return [u, cross(d, u)];
}

// ---- parts: put(rand, g) fills g with x y z, normal x y z, tone ---------------------

function tube(a, b, ra, rb, tone = 1) {
  const axis = add(b, a, -1), [u, v] = frame(unit(axis));
  return {
    area: Math.PI * (ra + rb) * Math.hypot(...axis),
    put(rand, g) {
      const t = rand(), w = rand() * TAU, c = Math.cos(w), s = Math.sin(w), r = ra + (rb - ra) * t;
      for (let k = 0; k < 3; k++) {
        const n = u[k] * c + v[k] * s;
        g[k] = a[k] + axis[k] * t + n * r;
        g[k + 3] = n;
      }
      g[6] = tone;
    },
  };
}

// A flat four-cornered face. Repeat the last corner for a triangle.
function facet(a, b, c, d, tone) {
  const n = unit(cross(add(b, a, -1), add(c, a, -1)));
  const half = (p, q, r) => Math.hypot(...cross(add(q, p, -1), add(r, p, -1))) / 2;
  const one = half(a, b, c), two = half(a, c, d);
  return {
    area: one + two,
    put(rand, g) {
      const first = rand() * (one + two) < one, q = first ? b : c, r = first ? c : d;
      let s = rand(), t = rand();
      if (s + t > 1) [s, t] = [1 - s, 1 - t];
      for (let k = 0; k < 3; k++) {
        g[k] = a[k] + (q[k] - a[k]) * s + (r[k] - a[k]) * t;
        g[k + 3] = n[k];
      }
      // Catch the light along the edges.
      const edge = Math.min(first ? t : 1, first ? 1 : s, 1);
      g[6] = tone * (edge < 0.05 || s + t > 0.965 && first ? 1.3 : 1);
    },
  };
}

function leaflet(base, along, facing, length) {
  const side = unit(cross(facing, along)), n = cross(along, side), width = length * 0.25;
  const outline = (u) => Math.sin(Math.PI * u ** 0.82) ** 0.72;
  return {
    area: length * width * 1.5,
    put(rand, g) {
      let u, v, w;
      do {
        u = rand();
        v = rand() * 2 - 1;
        w = outline(u);
      } while (Math.abs(v) > w);
      const out = Math.abs(v), bend = u * u * 0.17 * length, fold = out * width * 0.34;
      for (let k = 0; k < 3; k++) {
        g[k] = base[k] + along[k] * length * (0.05 + u) + side[k] * v * width + n[k] * (fold - bend);
        g[k + 3] = n[k] - side[k] * Math.sign(v) * 0.36 + along[k] * u * 0.34;
      }
      const vein = (((u - out * 0.3) * 9) % 1 + 1) % 1;
      g[6] = out < 0.045 ? 1.6 : vein < 0.13 ? 1.26 : out > w - 0.06 ? 0.78 : 0.98;
    },
  };
}

// ---- the five ---------------------------------------------------------------------

function sprig(rand) {
  const parts = [];
  const stem = (t) => [0.15 * Math.sin(t * 2.5) - 0.05, -1 + 1.62 * t, 0.07 * Math.sin(t * 3.1)];
  for (let i = 0; i < 24; i++) parts.push(tube(stem(i / 24), stem((i + 1) / 24), 0.02 - i * 0.0005, 0.0195 - i * 0.0005, 0.9));
  const pairs = 8;
  for (let i = 0; i < pairs; i++) {
    const k = i / (pairs - 1), at = stem(0.27 + 0.68 * k), size = 0.4 + 0.24 * Math.sin(Math.PI * (0.12 + 0.72 * k));
    for (const way of [-1, 1]) {
      const lift = 0.12 + 0.55 * k + (rand() - 0.5) * 0.22, swing = (i % 2 ? 0.4 : -0.4) + (rand() - 0.5) * 0.5;
      const along = unit([way * Math.cos(lift) * Math.cos(swing), Math.sin(lift), Math.cos(lift) * Math.sin(swing)]);
      parts.push(leaflet(at, along, [-way * 0.2, 0.55 + (rand() - 0.5) * 0.4, 1], size));
    }
  }
  parts.push(leaflet(stem(1), unit([0.12, 1, 0]), [0.15, 0.1, 1], 0.5));
  return parts;
}

function root(rand) {
  const parts = [], crown = [0, 0.66, 0];
  const grow = (p, d, r, steps, depth) => {
    for (let i = 0; i < steps; i++) {
      // Wander, sink, and turn back before straying too far from the middle.
      const far = Math.max(0, Math.hypot(p[0], p[2]) - 0.42) * 0.62;
      d = unit([d[0] + (rand() - 0.5) * 0.5 - p[0] * far, d[1] + (rand() - 0.5) * 0.36 - 0.06, d[2] + (rand() - 0.5) * 0.5 - p[2] * far]);
      if (p[1] < -0.95) break;
      const q = add(p, d, 0.05), thin = r * 0.957;
      parts.push(tube(p, q, r, thin, 0.82 + rand() * 0.36));
      if (i > 2 && depth < 3 && rand() < 0.2) {
        grow(q, unit([d[0] + (rand() - 0.5) * 2.2, d[1] * 0.6 - 0.25, d[2] + (rand() - 0.5) * 2.2]), thin * 0.6, Math.round(steps * 0.5), depth + 1);
      }
      p = q;
      r = thin;
    }
  };
  for (let i = 0; i < 5; i++) {
    const a = i * (TAU / 5) + 0.4;
    grow(add(crown, [Math.cos(a) * 0.05, -0.02, Math.sin(a) * 0.05]), unit([Math.cos(a) * 0.62, -1, Math.sin(a) * 0.5]), 0.062, 42, 0);
  }
  // The cut stems it was pulled up by.
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4, lean = 0.16 + 0.1 * rand(), top = add(crown, [Math.cos(a) * lean, 0.2 + rand() * 0.14, Math.sin(a) * lean]);
    parts.push(tube(crown, top, 0.045, 0.02, 1.12));
  }
  return parts;
}

function crystals(rand) {
  const parts = [];
  const prism = (foot, dir, length, radius) => {
    const d = unit(dir), [u, v] = frame(d), spin = rand() * TAU;
    const ring = (h, r) => [...Array(6)].map((_, i) => {
      const a = spin + (i * TAU) / 6, k = r * (i % 2 ? 1 : 0.84);
      return add(add(add(foot, d, h), u, Math.cos(a) * k), v, Math.sin(a) * k);
    });
    const low = ring(0, radius * 0.9), neck = ring(length, radius);
    const tip = add(add(foot, d, length + radius * 1.35), u, radius * (rand() - 0.5) * 0.6);
    for (let i = 0; i < 6; i++) {
      const j = (i + 1) % 6, tone = 1 + rand() * 0.42;
      parts.push(facet(low[j], low[i], neck[i], neck[j], tone), facet(neck[j], neck[i], tip, tip, tone * 1.14));
    }
  };
  prism([0, -0.94, 0], [0.05, 1, 0.08], 1.5, 0.2);
  for (let i = 0; i < 13; i++) {
    const k = i / 12, tilt = 0.34 + k * 0.96, a = i * 2.39996 + 0.5;
    const dir = [Math.sin(tilt) * Math.cos(a), Math.cos(tilt), Math.sin(tilt) * Math.sin(a)];
    prism(add([0, -0.9, 0], [Math.cos(a), 0, Math.sin(a)], 0.06 + 0.1 * k), dir, 1.22 - 0.74 * k, 0.15 - 0.055 * k);
  }
  for (let i = 0; i < 12; i++) {
    const a = rand() * TAU, far = 0.5 + rand() * 0.42;
    prism([Math.cos(a) * far, -0.975, Math.sin(a) * far], [rand() - 0.5, rand() * 0.5, rand() - 0.5], 0.05 + rand() * 0.08, 0.03 + rand() * 0.02);
  }
  return parts;
}

// A murex: a tube that winds down its own axis, growing by the same factor each turn,
// with a row of spines every third of the way round.
function shell() {
  const parts = [], end = 5 * TAU, rate = Math.log(1.66) / TAU, apex = 0.98;
  const WIND = 0.27, TUBE = 0.31, DROP = 0.86;
  const grown = (u) => Math.exp(rate * (u - end));
  const at = (u, v, swell = 1) => {
    const g = grown(u), r = g * (WIND + TUBE * swell * Math.cos(v));
    return [r * Math.cos(u), apex - g * DROP + g * TUBE * 1.16 * swell * Math.sin(v), r * Math.sin(u)];
  };
  const smallest = Math.exp(-2 * rate * end);
  parts.push({
    area: 3.6,
    put(rand, g) {
      // Pick turns in proportion to their area, which grows with the square of size,
      // and favour the outside of the tube, where there is more surface to cover.
      const u = end + Math.log(Math.max(rand(), smallest)) / (2 * rate);
      let v;
      do v = rand() * TAU; while (rand() > (WIND + TUBE * Math.cos(v)) / (WIND + TUBE));
      const turn = ((u - end) * 3) / TAU, off = turn - Math.round(turn), ridge = Math.exp(-((off / 0.06) ** 2));
      const p = at(u, v, 1 + 0.12 * ridge), c = Math.cos(v), slope = -Math.sign(off) * ridge * 1.1;
      g[0] = p[0];
      g[1] = p[1];
      g[2] = p[2];
      g[3] = c * Math.cos(u) + Math.sin(u) * slope;
      g[4] = Math.sin(v);
      g[5] = c * Math.sin(u) - Math.cos(u) * slope;
      g[6] = 1.02 + 0.2 * Math.cos(v * 17) + 0.25 * ridge;
    },
  });
  const spine = (from, dir, length, thick) => {
    const mid = add(from, dir, length * 0.5), tip = add(add(mid, dir, length * 0.5), [0, 1, 0], length * 0.2);
    parts.push(tube(from, mid, thick, thick * 0.55, 1.12), tube(mid, tip, thick * 0.55, 0.002, 1.4));
  };
  for (let k = 1; k < 12; k++) {
    const u = end - (k * TAU) / 3, g = grown(u);
    for (const v of [0.95, 0.35, -0.25]) {
      const out = unit([Math.cos(v) * Math.cos(u), Math.sin(v) * 0.9 + 0.1, Math.cos(v) * Math.sin(u)]);
      spine(at(u, v, 1.08), out, g * (v === 0.95 ? 0.52 : 0.36), g * 0.045);
    }
  }
  // The body narrows into the long canal the animal breathes through.
  const canal = (t) => [0.09 * (1 - t) + 0.06 * Math.sin(t * 2.6), 0.06 - 1.04 * t, 0.05 * Math.sin(t * 3)];
  const thick = (t) => 0.035 + 0.3 * (1 - t) ** 1.7;
  for (let i = 0; i < 22; i++) parts.push(tube(canal(i / 22), canal((i + 1) / 22), thick(i / 22), thick((i + 1) / 22), i % 2 ? 1.12 : 0.94));
  for (const t of [0.42, 0.58, 0.74]) {
    for (const a of [0.5, 2.6, 4.7]) spine(add(canal(t), [Math.cos(a), 0, Math.sin(a)], thick(t) * 0.8), unit([Math.cos(a), 0.2, Math.sin(a)]), 0.36 - t * 0.22, 0.024);
  }
  // The mouth faces out at the end of the last turn: a pale lip around a dark throat.
  const rim = (v, k) => {
    const [x, y] = at(end, v, k);
    return [x, y - 0.06 * k * Math.max(0, -Math.sin(v)), 0.02];
  };
  parts.push({
    area: 0.5,
    put(rand, g) {
      const k = Math.sqrt(rand()), p = rim(rand() * TAU, k * 1.02);
      g.set([p[0], p[1], p[2] - 0.1 * (1 - k * k), 0, 0.2, 1, 0.22 + 1.2 * k ** 6]);
    },
  });
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * TAU, b = ((i + 1) / 40) * TAU;
    parts.push(tube(rim(a, 1.1), rim(b, 1.1), 0.035, 0.035, 1.5));
  }
  return parts;
}

function lamp() {
  const bowl = (q) => {
    // Foot, belly, rim, then down inside to the oil.
    const r = q < 0.75 ? 0.2 + 0.4 * Math.sin((q / 0.75) * 1.85) : 0.6 - (q - 0.75) * 2.2;
    const y = q < 0.75 ? -0.98 + 0.36 * (q / 0.75) ** 1.5 : -0.62 - (q - 0.75) * 0.14;
    return [r, y];
  };
  const radius = (h) => 0.31 * Math.sin(Math.PI * h ** 0.5) ** 0.95 * (1 - h) ** 0.45 * 1.25;
  return [
    {
      area: 2.3,
      put(rand, g) {
        const q = rand(), a = rand() * TAU, [r, y] = bowl(q), [r2, y2] = bowl(q + 0.01);
        // Pinched on one side into a lip for the wick.
        const lip = 1 + 0.3 * Math.exp(-((Math.atan2(Math.sin(a), Math.cos(a)) / 0.4) ** 2)) * Math.min(1, q * 1.6);
        const dr = r2 - r, dy = y2 - y, d = Math.hypot(dr, dy) || 1;
        g[0] = r * lip * Math.cos(a) - 0.04;
        g[1] = y;
        g[2] = r * Math.sin(a) * 0.9;
        g[3] = (dy / d) * Math.cos(a);
        g[4] = -dr / d;
        g[5] = (dy / d) * Math.sin(a);
        g[6] = q > 0.72 && q < 0.79 ? 1.6 : 0.96 + 0.14 * Math.sin(q * 46);
      },
    },
    {
      // A negative tone marks grains lit from inside the flame, not by the window.
      area: 2.1,
      put(rand, g) {
        const h = rand() ** 0.75, a = rand() * TAU, r = radius(h) * (0.9 + 0.1 * rand());
        g.set([r * Math.cos(a), -0.63 + h * 1.42, r * Math.sin(a), Math.cos(a), 0, Math.sin(a), -(2.3 - 1.75 * h ** 0.7)]);
      },
    },
    {
      area: 0.2,
      put(rand, g) {
        const h = 1 - Math.sqrt(rand()), w = 0.008 + 0.1 * h * h;
        g.set([(rand() + rand() - 1) * w, 0.76 + h * 0.46, (rand() + rand() - 1) * w, 0, 0, 1, 1 + h * 0.8]);
      },
    },
  ];
}

const tall = (y, from, to) => Math.min(1, Math.max(0, (y - from) / (to - from)));

// `flex` says how much each grain gives to moving air, `sway` is how that air moves:
// reach, ripples per unit height, speed.
export const SHAPES = {
  sprig: { seed: 12, parts: sprig, flex: (y) => tall(y, -1, 1) ** 1.6, sway: [0.05, 1.3, 1.4] },
  root: { seed: 31, parts: root, flex: () => 0, sway: [0, 1, 1] },
  crystals: { seed: 9, parts: crystals, flex: () => 0, sway: [0, 1, 1] },
  shell: { seed: 2, parts: shell, flex: () => 0, sway: [0, 1, 1] },
  lamp: { seed: 5, parts: lamp, flex: (y) => tall(y, -0.55, 1.1) ** 1.5, sway: [0.085, 4.6, 8.5] },
};

// Share `count` grains out over a shape in proportion to area, plus a little spilt dust.
// This is a generator: it pauses after every few thousand grains, so the caller can
// spread the work over idle moments and never hold up a frame.
export function* pour({ seed, parts, flex }, count) {
  const SLICE = 12000;
  const rand = seeded(seed), list = parts(rand), dust = Math.round(count * 0.06);
  const area = list.reduce((sum, p) => sum + p.area, 0);
  const home = new Float32Array(count * 4), look = new Uint8Array(count * 4), g = new Float64Array(7);
  const write = (i) => {
    const d = Math.hypot(g[3], g[4], g[5]) || 1, at = i * 4;
    home[at] = g[0];
    home[at + 1] = Math.max(g[1], -1);
    home[at + 2] = g[2];
    home[at + 3] = g[6];
    for (let k = 0; k < 3; k++) look[at + k] = Math.round(((g[3 + k] / d) * 0.5 + 0.5) * 255);
    look[at + 3] = Math.round(flex(g[1]) * 255);
  };
  let i = 0, share = 0;
  for (const part of list) {
    share += part.area;
    const until = Math.round(((count - dust) * share) / area);
    for (; i < until; i++) {
      part.put(rand, g);
      write(i);
      if (i % SLICE === SLICE - 1) yield;
    }
  }
  for (; i < count; i++) {
    const a = rand() * TAU, far = Math.sqrt(-2 * Math.log(rand() || 1e-6)) * 0.3;
    g.set([Math.cos(a) * far, -1, Math.sin(a) * far, 0, 1, 0, 0.9 + rand() * 0.3]);
    write(i);
  }
  return { home, look, area };
}
