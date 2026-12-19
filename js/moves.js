// The marbler's moves as geometry. Every one is stored as its inverse:
// "the ink now at p: where was it before the move?"
// A pixel answers by walking the moves backwards until it lands on a drop.

export const MOVES_GLSL = /* glsl */ `
// A drop landing at c spreads from radius r0 to r1 and shoves everything else
// outwards by exactly the area it takes up.
vec2 unDrop(vec2 p, vec2 c, float r0, float r1) {
  vec2 d = p - c;
  float q = dot(d, d);
  float k = q < r1 * r1 ? r0 / r1 : sqrt(1.0 - (r1 * r1 - r0 * r0) / q);
  return c + d * k;
}

// How far ink is dragged at distance s across a row of teeth: 1 at a tooth, 0 midway.
// This is the profile of slow viscous flow between moving lines.
float tooth(float s, float gap, float drag) {
  float h = 0.5 * gap;
  float d = abs(mod(s + h, gap) - h);
  return (cosh((h - d) / drag) - 1.0) / (cosh(h / drag) - 1.0);
}

// a: direction xy, gap between teeth, phase
// b: pull length, drag width, how far the comb has travelled, softness of its front
// c: sway of the path, sway wavelength, alternate directions?, unused
// d: the pull fades in across the comb from d.x to d.y
vec2 unComb(vec2 p, vec4 a, vec4 b, vec4 c, vec2 fade) {
  if (b.x == 0.0) return p;
  vec2 e = a.xy, n = vec2(-e.y, e.x);
  float along = dot(p, e), across = dot(p, n);
  float k = 6.2831853 / max(c.y, 1.0);
  float lane = across - c.x * sin(k * along);
  float pull = b.x * tooth(lane - a.w, a.z, b.y);
  if (c.z > 0.5) pull *= 1.0 - 2.0 * mod(floor((lane - a.w) / a.z + 0.5), 2.0);
  if (fade.x != fade.y) pull *= smoothstep(0.0, 1.0, clamp((lane - fade.x) / (fade.y - fade.x), 0.0, 1.0));
  pull *= 1.0 - smoothstep(b.z - b.w, b.z, along);
  float before = along - pull;
  return e * before + n * (lane + c.x * sin(k * before));
}

// A staggered grid of small whirls, as made with a board of pins turned in circles.
// s: gap, turn in radians, how far the board has travelled, softness
vec2 unCurl(vec2 p, vec4 s) {
  if (s.y == 0.0) return p;
  vec2 g = vec2(s.x, s.x * 0.8660254);
  float row = floor(p.y / g.y);
  float off = 0.5 * s.x * mod(row, 2.0);
  vec2 c = vec2((floor((p.x - off) / g.x) + 0.5) * g.x + off, (row + 0.5) * g.y);
  vec2 d = p - c;
  float t = clamp(1.0 - length(d) / (0.433 * s.x), 0.0, 1.0);
  float turn = -s.y * t * t * (3.0 - 2.0 * t) * (1.0 - smoothstep(s.z - s.w, s.z, c.x));
  float co = cos(turn), si = sin(turn);
  return c + vec2(co * d.x - si * d.y, si * d.x + co * d.y);
}
`;

// Small seeded random generator, so a recipe always makes the same sheet.
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Scatter drops so they cover a w × h bath evenly: each new drop tries several spots
// and keeps the one farthest from its neighbours (Mitchell's best candidate).
export function scatter(rand, count, w, h, size, inks) {
  const drops = [];
  for (let i = 0; i < count; i++) {
    let best = null, bestGap = -1;
    for (let t = 0; t < 14; t++) {
      const x = (rand() * 1.12 - 0.06) * w, y = (rand() * 1.12 - 0.06) * h;
      let gap = 1e9;
      for (const d of drops.slice(-26)) gap = Math.min(gap, Math.hypot(d.x - x, d.y - y) - d.r * 0.4);
      if (gap > bestGap) [best, bestGap] = [{ x, y }, gap];
    }
    drops.push({ ...best, r: size * (0.7 + rand() * 0.65), ink: inks[i % inks.length] });
  }
  return drops;
}
