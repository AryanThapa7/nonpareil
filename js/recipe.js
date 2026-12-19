import { getGL } from './gl.js';
import { Pattern, RECIPES, combStep, thrown } from './pattern.js';
import { ease } from './clock.js';
import { inks } from './inks.js';

const clamp = (x) => Math.min(1, Math.max(0, x));
const REST = 0.1;       // seconds without scrolling before the sheet is drawn sharp

// The page's scroll position drives one sheet through the four moves of a nonpareil.
export class Recipe {
  constructor(canvas, steps) {
    // The last drawing is kept, so the loupe can repaint a small patch of it.
    const gl = getGL(canvas, { preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 is not available');
    this.canvas = canvas;
    this.gl = gl;
    this.steps = steps;
    this.pattern = new Pattern(gl);
    this.combs = RECIPES.find((r) => r.id === 'nonpareil').combs;
    this.loupe = { x: 0, y: 0, r: 0, want: 0 };
    this.coarse = 1.25;   // pixels per CSS pixel while the sheet is moving
    this.still = 0;
    this.sharp = false;
    this.sheet = this.lens = '';
    this.round = null;    // the patch the loupe was last drawn in
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);

    const aim = (e) => {
      const box = canvas.getBoundingClientRect();
      this.loupe.x = e.clientX - box.left;
      this.loupe.y = box.bottom - e.clientY;
      this.loupe.want = 1;
    };
    canvas.addEventListener('pointermove', aim);
    canvas.addEventListener('pointerdown', aim);
    for (const type of ['pointerleave', 'pointercancel']) canvas.addEventListener(type, () => (this.loupe.want = 0));
  }

  resize() {
    const { canvas } = this;
    this.w = canvas.clientWidth;
    this.h = canvas.clientHeight;
    this.drops = thrown(21, this.w, this.h, 84);
  }

  // Set how many pixels the sheet gets for each CSS pixel.
  fit(density) {
    const { canvas } = this, dpr = Math.min(devicePixelRatio || 1, density);
    const w = Math.round(this.w * dpr), h = Math.round(this.h * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }

  // How far each move has got, read from where its text sits in the window.
  progress() {
    // On narrow screens the text soon slides under the sheet, so each move is quicker.
    const span = innerHeight * (innerWidth <= 820 ? 0.5 : 0.86);
    return this.steps.map((li) => clamp((innerHeight * 0.96 - li.getBoundingClientRect().top) / span));
  }

  frame(dt) {
    const { loupe } = this;
    loupe.r += (loupe.want - loupe.r) * (1 - Math.exp(-dt * 12));
    if (loupe.r < 0.004 && !loupe.want) loupe.r = 0;
    const t = this.progress();
    const sheet = [...t.map((x) => x.toFixed(4)), inks.version, this.w, this.h].join();
    const lens = [loupe.r.toFixed(3), loupe.x | 0, loupe.y | 0].join();
    const moved = sheet !== this.sheet;
    this.still = moved ? 0 : this.still + dt;
    const sharp = this.still > REST;

    // Working out every pixel from scratch is slow, so a moving sheet is drawn a little
    // coarser, then once more at full sharpness when it comes to rest.
    if (moved || sharp !== this.sharp) {
      this.fit(sharp ? 2 : this.coarse);
      this.steps.forEach((li, i) => li.classList.toggle('on', t[i] > 0.35 && !(t[i + 1] > 0.35)));
      this.draw(t);
    } else if (lens !== this.lens) {
      this.draw(t, this.round);
    }
    Object.assign(this, { sheet, lens, sharp });
  }

  // Draw the sheet, or only the patch where the loupe was and is now.
  draw([thrownBy, ...combedBy], was = null) {
    const { gl, w, h, drops, loupe } = this, k = this.canvas.width / w;
    const radius = Math.max(1, Math.min(118, w * 0.22) * loupe.r), rim = radius * 1.14 + 2;
    const now = [loupe.x - rim, loupe.y - rim, loupe.x + rim, loupe.y + rim];
    this.round = now;
    if (was) {
      const [x0, y0] = [0, 1].map((i) => Math.max(0, Math.floor(Math.min(was[i], now[i]) * k)));
      const [x1, y1] = [2, 3].map((i) => Math.max(0, Math.ceil(Math.max(was[i], now[i]) * k)));
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
    }
    // Each drop has its own short window in which it lands and spreads.
    const window = 14, reach = thrownBy * (drops.length + window);
    const landed = drops
      .map(([x, y, r, ink], i) => [x, y, r * ease.out(clamp((reach - i) / window)), ink])
      .filter((d) => d[2] > 0.5);
    const combs = this.combs.map((c, i) => combStep(c, w, h, ease.soft(combedBy[i])));
    const busy = combs.findIndex((_, i) => combedBy[i] > 0.01 && combedBy[i] < 0.99);
    const c = combs[busy];
    const thick = Math.max(16, Math.min(w, h) * 0.034);
    this.pattern.draw(null, {
      size: [w, h],
      px: w / this.canvas.width,
      drops: landed,
      combs: combs.filter((_, i) => combedBy[i] > 0),
      colours: inks,
      loupe: [loupe.x, loupe.y, radius, loupe.r > 0.02 ? 1 : 0],
      bar: c ? [c.front, c.a[2], c.a[3], thick] : [0, 0, 0, 1],
      barDir: c ? c.dir : [1, 0],
    });
    gl.disable(gl.SCISSOR_TEST);
  }
}
