// The wordmark. Each letter is a solid block of ink with cusp-shaped cuts, the same
// shape a comb tooth leaves. Widths are free, so the word can fill any window.

const WIDTH = { N: 1, O: 1, P: 0.94, A: 1.04, R: 1, E: 0.86, I: 0.5, L: 0.82 };

// A cut that starts wide at the letter's edge and closes to a point inside it.
function cusp(p, x0, y0, x1, y1, width) {
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * width * 0.5, ny = (dx / len) * width * 0.5;
  const at = (t, k) => [x0 + dx * t + nx * k, y0 + dy * t + ny * k];
  p.moveTo(...at(-0.2, 1.25));
  p.lineTo(...at(0, 1));
  p.quadraticCurveTo(...at(0.42, 0.5), x1, y1);
  p.quadraticCurveTo(...at(0.42, -0.5), ...at(0, -1));
  p.lineTo(...at(-0.2, -1.25));
  p.closePath();
}

// A counter pointed at both ends.
function flame(p, x, y0, y1, width) {
  const m = (y0 + y1) / 2, w = width * 0.5;
  p.moveTo(x, y0);
  p.bezierCurveTo(x + w * 0.5, y0 + (m - y0) * 0.45, x + w, m - (m - y0) * 0.35, x + w, m);
  p.bezierCurveTo(x + w, m + (y1 - m) * 0.35, x + w * 0.5, y1 - (y1 - m) * 0.45, x, y1);
  p.bezierCurveTo(x - w * 0.5, y1 - (y1 - m) * 0.45, x - w, m + (y1 - m) * 0.35, x - w, m);
  p.bezierCurveTo(x - w, m - (m - y0) * 0.35, x - w * 0.5, y0 + (m - y0) * 0.45, x, y0);
  p.closePath();
}

const DRAW = {
  N(b, c, w, h, s) {
    b.rect(0, 0, w, h);
    // One upright side and one slanted side, so the block reads as a diagonal.
    const open = Math.min(s * 2.5, 0.34 * w), deep = 0.6 * h;
    c.moveTo(0.68 * w, -1);
    c.lineTo(0.68 * w, deep);
    c.quadraticCurveTo(0.68 * w - open * 0.42, deep * 0.5, 0.68 * w - open, -1);
    c.closePath();
    c.moveTo(0.32 * w, h + 1);
    c.lineTo(0.32 * w, h - deep);
    c.quadraticCurveTo(0.32 * w + open * 0.42, h - deep * 0.5, 0.32 * w + open, h + 1);
    c.closePath();
  },
  O(b, c, w, h, s) {
    const rx = w / 2, ry = Math.min(h / 2, w * 0.72), k = 0.62;
    b.moveTo(0, ry);
    b.bezierCurveTo(0, ry * (1 - k), rx * (1 - k), 0, rx, 0);
    b.bezierCurveTo(rx * (1 + k), 0, w, ry * (1 - k), w, ry);
    b.lineTo(w, h - ry);
    b.bezierCurveTo(w, h - ry * (1 - k), rx * (1 + k), h, rx, h);
    b.bezierCurveTo(rx * (1 - k), h, 0, h - ry * (1 - k), 0, h - ry);
    b.closePath();
    flame(c, rx, 0.2 * h, 0.8 * h, s * 1.7);
  },
  P(b, c, w, h, s) {
    const r = Math.min(0.46 * w, 0.3 * h), bowl = 0.64 * h, stem = 0.54 * w;
    b.moveTo(0, 0);
    b.lineTo(w - r, 0);
    b.bezierCurveTo(w - r * 0.4, 0, w, r * 0.4, w, r);
    b.lineTo(w, bowl - r);
    b.bezierCurveTo(w, bowl - r * 0.4, w - r * 0.4, bowl, w - r, bowl);
    b.quadraticCurveTo(stem, bowl, stem, bowl + 0.09 * h);
    b.lineTo(stem, h);
    b.lineTo(0, h);
    b.closePath();
    flame(c, 0.55 * w, 0.15 * h, 0.49 * h, s * 1.5);
  },
  A(b, c, w, h, s) {
    const top = 0.27 * w, r = 0.16 * w;
    b.moveTo(0, h);
    b.lineTo(top - 0.02 * w, r);
    b.quadraticCurveTo(top, 0, top + r, 0);
    b.lineTo(w - top - r, 0);
    b.quadraticCurveTo(w - top, 0, w - top + 0.02 * w, r);
    b.lineTo(w, h);
    b.closePath();
    cusp(c, 0.5 * w, h, 0.5 * w, 0.7 * h, s * 1.7);
    flame(c, 0.5 * w, 0.2 * h, 0.56 * h, s * 1.3);
  },
  R(b, c, w, h, s) {
    const r = Math.min(0.46 * w, 0.27 * h);
    b.moveTo(0, 0);
    b.lineTo(w - r, 0);
    b.bezierCurveTo(w - r * 0.4, 0, w, r * 0.4, w, r);
    b.lineTo(w, h);
    b.lineTo(0, h);
    b.closePath();
    flame(c, 0.54 * w, 0.14 * h, 0.43 * h, s * 1.5);
    cusp(c, w, 0.57 * h, 0.66 * w, 0.57 * h, s * 1.7);
    cusp(c, 0.5 * w, h, 0.5 * w, 0.64 * h, s * 1.7);
  },
  E(b, c, w, h, s) {
    b.rect(0, 0, w, h);
    cusp(c, w, 0.33 * h, 0.3 * w, 0.33 * h, s * 1.9);
    cusp(c, w, 0.67 * h, 0.3 * w, 0.67 * h, s * 1.9);
  },
  I(b, c, w, h) {
    b.rect(0, 0, w, h);
  },
  L(b, c, w, h) {
    const stem = 0.6 * w, foot = Math.min(0.26 * h, 0.5 * w);
    b.moveTo(0, 0);
    b.lineTo(stem, 0);
    b.lineTo(stem, h - foot - 0.12 * h);
    b.quadraticCurveTo(stem, h - foot, w, h - foot);
    b.lineTo(w, h);
    b.lineTo(0, h);
    b.closePath();
  },
};

// Split the word into rows that suit the box: one long line, or a 3 × 3 block.
export function rowsFor(w, h) {
  return w / h > 1.5 ? ['NONPAREIL'] : ['NON', 'PAR', 'EIL'];
}

export function drawWord(ctx, rows, x, y, w, h) {
  const gapY = rows.length > 1 ? h * 0.035 : 0;
  const rowH = (h - gapY * (rows.length - 1)) / rows.length;
  rows.forEach((row, r) => {
    const letters = [...row];
    const gap = Math.min(rowH * 0.08, (w / letters.length) * 0.085);
    const unit = (w - gap * (letters.length - 1)) / letters.reduce((sum, l) => sum + WIDTH[l], 0);
    const slit = Math.min(unit * 0.13, rowH * 0.1);
    let at = x;
    for (const l of letters) {
      const lw = unit * WIDTH[l];
      const block = new Path2D(), cuts = new Path2D();
      DRAW[l](block, cuts, lw, rowH, slit);
      ctx.save();
      ctx.translate(at, y + r * (rowH + gapY));
      ctx.globalCompositeOperation = 'source-over';
      ctx.fill(block);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fill(cuts);
      ctx.restore();
      at += lw + gap;
    }
  });
}

// Felzenszwalb & Huttenlocher's distance transform: exact distance from every pixel to
// the nearest edge in linear time, done as two passes of a 1-D problem.
function distance1d(f, d, v, z, n, offset, stride) {
  let k = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;
  for (let q = 1; q < n; q++) {
    let s;
    do {
      const r = v[k];
      s = (f[offset + q * stride] - f[offset + r * stride] + q * q - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    d[q] = f[offset + r * stride] + (q - r) * (q - r);
  }
  for (let q = 0; q < n; q++) f[offset + q * stride] = d[q];
}

function distance2d(grid, w, h) {
  const n = Math.max(w, h);
  const d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) distance1d(grid, d, v, z, h, x, w);
  for (let y = 0; y < h; y++) distance1d(grid, d, v, z, w, y * w, 1);
}

function soften(src, w, h, r) {
  const tmp = new Float32Array(src.length), size = 2 * r + 1;
  const pass = (from, to, count, n, step, stride) => {
    for (let i = 0; i < count; i++) {
      const o = i * step;
      let sum = from[o] * (r + 1);
      for (let j = 1; j <= r; j++) sum += from[o + Math.min(j, n - 1) * stride];
      for (let j = 0; j < n; j++) {
        to[o + j * stride] = sum / size;
        sum += from[o + Math.min(j + r + 1, n - 1) * stride] - from[o + Math.max(j - r, 0) * stride];
      }
    }
  };
  pass(src, tmp, h, w, w, 1);
  pass(tmp, src, w, h, 1, w);
}

// The word as a field of signed distances in CSS pixels: positive inside the letters.
// Row 0 of the result is the bottom row, to match the GPU.
export function wordField(w, h, rows) {
  w = Math.round(w);
  h = Math.round(h);
  const pad = 24, W = w + pad * 2, H = h + pad * 2;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  drawWord(ctx, rows, pad, pad, w, h);
  const px = ctx.getImageData(0, 0, W, H).data;

  const outer = new Float32Array(W * H), inner = new Float32Array(W * H);
  for (let i = 0; i < outer.length; i++) {
    const a = px[i * 4 + 3] / 255, d = 0.5 - a;
    outer[i] = a === 0 ? 1e12 : d > 0 ? d * d : 0;
    inner[i] = a === 1 ? 1e12 : d < 0 ? d * d : 0;
  }
  distance2d(outer, W, H);
  distance2d(inner, W, H);

  const field = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      field[(H - 1 - y) * W + x] = Math.sqrt(inner[i]) - Math.sqrt(outer[i]);
    }
  }
  // Blurring distances rounds the corners, the way surface tension would.
  soften(field, W, H, 3);
  soften(field, W, H, 2);
  return { data: field, w: W, h: H, pad };
}
