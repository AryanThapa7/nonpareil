// One animation loop for the whole page. A scene only runs while it is on screen.

export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const scenes = new Map();
const always = new Set();
let last = 0, slow = 0, onSlow = null;

// Sections can be exactly one screen tall, and an observer counts touching the edge as
// visible, so the inset stops the neighbours above and below from running as well.
const watch = new IntersectionObserver((entries) => {
  for (const e of entries) scenes.get(e.target).on = e.isIntersecting;
}, { rootMargin: '-2px 0px' });

export function scene(el, frame) {
  scenes.set(el, { frame, on: false });
  watch.observe(el);
}

export const everyFrame = (fn) => always.add(fn);

// Called when the page has been missing frames for a while.
export const whenSlow = (fn) => (onSlow = fn);

function loop(now) {
  const gap = (now - last) / 1000;
  const dt = Math.min(Math.max(gap, 1 / 240), 1 / 30);
  last = now;
  slow = gap > 1 / 38 && gap < 0.25 ? slow + 1 : Math.max(0, slow - 2);
  if (slow > 45) {
    slow = 0;
    onSlow?.();
  }
  for (const fn of always) fn(dt, now);
  for (const s of scenes.values()) if (s.on) s.frame(dt, now);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
