// Four tins of ink. Each set is the water's own tint plus four floating colours.
// The last colour is always the dark one: it carries the lettering and the page text.

export const SETS = [
  { id: 'madder', name: 'Madder', size: '#f8efe9', inks: ['#f5a6b8', '#e2402b', '#f6b62c', '#231a4f'] },
  { id: 'verdigris', name: 'Verdigris', size: '#f3f4ea', inks: ['#9fdcc7', '#0f8a70', '#f3c93f', '#0b2c33'] },
  { id: 'smalt', name: 'Smalt', size: '#eef2fa', inks: ['#a8c6f7', '#2f52d6', '#f6a79b', '#0f1746'] },
  { id: 'sumi', name: 'Sumi', size: '#f5f3ee', inks: ['#d2cec5', '#cf3a2c', '#aaa498', '#16151a'] },
];

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const flat = (set) => [set.size, ...set.inks].flatMap(rgb);

// The colours every scene reads each frame. A swap fades over the same time as the CSS.
const FADE = 0.7;
let from = flat(SETS[0]), to = from, t = 1;

export const inks = {
  set: SETS[0],
  version: 0,
  ground: from.slice(0, 3),
  four: new Float32Array(from.slice(3)),
};

export function useSet(set) {
  from = [...inks.ground, ...inks.four];
  to = flat(set);
  t = 0;
  inks.set = set;
  const { style } = document.documentElement;
  style.setProperty('--size', set.size);
  set.inks.forEach((c, i) => style.setProperty(`--c${i}`, c));
}

export function stepInks(dt) {
  if (t >= 1) return;
  t = Math.min(1, t + dt / FADE);
  const k = t * t * (3 - 2 * t);
  const now = from.map((a, i) => a + (to[i] - a) * k);
  inks.ground = now.slice(0, 3);
  inks.four.set(now.slice(3));
  inks.version++;
}
