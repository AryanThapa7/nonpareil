import { SETS, stepInks, useSet } from './inks.js';
import { Bath } from './bath.js';
import { Hand } from './hand.js';
import { Sheet } from './sheet.js';
import { Rope } from './rope.js';
import { Edges } from './edges.js';
import { Recipe } from './recipe.js';
import { Line } from './line.js';
import { Powder } from './powder.js';
import { Book } from './book.js';
import { Sound } from './sound.js';
import { getGL } from './gl.js';
import { calm, everyFrame, scene, whenSlow } from './ticker.js';

const $ = (id) => document.getElementById(id);

// ---- inks -----------------------------------------------------------------------

let tin = 0;
$('reink').addEventListener('click', () => {
  tin = (tin + 1) % SETS.length;
  useSet(SETS[tin]);
  $('set-name').textContent = SETS[tin].name;
});
everyFrame(stepInks);

// ---- the string -----------------------------------------------------------------

const rope = new Rope($('string'));
everyFrame((dt) => rope.frame(dt));

if (!getGL(document.createElement('canvas'))) {
  document.documentElement.classList.add('flat');
  $('say').innerHTML = '<strong>Marbled paper, made on water.</strong> <span>The water needs WebGL 2, which this browser does not offer. Another one will.</span>';
  throw new Error('WebGL 2 is not available');
}

const sound = new Sound();
$('sound').addEventListener('click', () => $('sound').setAttribute('aria-pressed', sound.toggle()));

// ---- the bath -------------------------------------------------------------------

const bench = $('bench');
const bath = new Bath($('bath-view'), { calm });

let openedAt = 0;
function openBath(instant) {
  openedAt = performance.now();
  bath.empty();
  bath.open({ instant });
}
function fitBath() {
  bath.footroom = bench.offsetHeight + 34;
  return bath.resize();
}
fitBath();
openBath(calm);
new ResizeObserver(() => {
  if (fitBath() && !bath.touched) openBath(calm || performance.now() - openedAt > 1500);
}).observe($('bath'));

const hand = new Hand(bath, $('bath-view'), $('tool'));
bath.onLand = (d) => sound.plip(d.r, d.x / bath.w);
hand.onMove = (speed, pressed) => sound.rub(hand.tool, pressed ? speed : speed * 0.3);
bench.addEventListener('change', (e) => {
  if (e.target.name === 'tool') hand.pick(e.target.value);
  if (e.target.name === 'ink') hand.ink = e.target.value === '' ? null : Number(e.target.value);
});
$('wash').addEventListener('click', () => {
  bath.touched = true;
  bath.empty();
});

// ---- pulling a print ------------------------------------------------------------

const sheet = new Sheet(bath);
const say = $('say');
if (matchMedia('(pointer: coarse)').matches) say.innerHTML = say.innerHTML.replace('click', 'tap');
const prints = [];
const lines = {
  lay: ['Lay the paper.', 'From one edge to the other, so no air is trapped.'],
  soak: ['Let it drink.', 'The ink would rather be on paper than on water.'],
  peel: ['Now pull.', 'It all comes off at once, and the water is clean again.'],
};
function tell([title, rest]) {
  say.innerHTML = `<strong>${title}</strong> <span>${rest}</span>`;
}

async function pullPrint() {
  if (bath.busy) return;
  $('pull').disabled = $('wash').disabled = true;
  $('tool').hidden = true;
  const print = await sheet.pull((step) => {
    tell(lines[step]);
    sound.paper(step);
  });
  prints.push(print);
  hangOnString(print);
  line.addPrint(print, prints.length);
  book.setPrint(print);
  $('book-say').textContent = `Sheet ${prints.length}, the one you just pulled, is on the boards.`;
  tell([`Sheet ${prints.length} is on the line.`, 'The bath is yours again. Throw, comb, pull another.']);
  $('pull').disabled = $('wash').disabled = false;
  await bath.clock.wait(0.35);
  if (!bath.busy && !hand.down) bath.throwInk(bath.agates(Math.random, { sites: 20, rings: 6, spread: 2.1 }), 1.8);
}
$('pull').addEventListener('click', pullPrint);

// A small copy swings from the string. Only the last three stay up.
const hanging = [];
function hangOnString(print) {
  const a = document.createElement('a');
  a.className = 'pegged';
  a.href = '#line';
  a.setAttribute('aria-label', `Sheet ${prints.length}, see it on the line`);
  const small = document.createElement('canvas');
  small.width = 186;
  small.height = 132;
  const k = Math.max(small.width / print.width, small.height / print.height);
  small.getContext('2d').drawImage(print, (small.width - print.width * k) / 2, (small.height - print.height * k) / 2, print.width * k, print.height * k);
  a.append(small);
  const spots = innerWidth < 1100 ? [] : [0.62, 0.71, 0.8];
  if (!spots.length) return;
  const at = spots[(prints.length - 1) % 3];
  hanging.filter((h) => h.at === at).forEach((h) => rope.unpeg(h.tag));
  hanging.push({ at, tag: rope.peg(a, at) });
}

scene($('bath'), (dt) => bath.frame(dt));

// ---- the rest of the page ---------------------------------------------------------

const edges = new Edges(document.querySelectorAll('.edge'));
everyFrame((dt) => edges.frame(dt));

const recipe = new Recipe($('recipe-view'), [...document.querySelectorAll('#recipe li')]);
scene($('recipe'), (dt) => recipe.frame(dt));

const line = new Line($('line-view'), $('pegs'), {
  async onMake(recipe) {
    $('bath').scrollIntoView();
    if (bath.busy) return;
    tell([`Making a ${recipe.noun}.`, recipe.how]);
    if (await bath.perform(recipe)) tell([`One ${recipe.noun}, still wet.`, 'Pull it as it is, or spoil it with a pin first.']);
  },
  onBind: () => $('book').scrollIntoView(),
});
scene($('line'), (dt) => line.frame(dt));

const powder = new Powder($('pigment-view'), { area: $('pigment'), spot: $('spot'), jars: $('jars'), origin: $('origin') });
scene($('pigment'), (dt) => powder.frame(dt));

const book = new Book($('book-view'));
scene($('book'), (dt) => book.frame(dt));
$('open-book').addEventListener('click', (e) => {
  const open = book.toggle();
  e.target.textContent = open ? 'Close the book' : 'Open the book';
  e.target.setAttribute('aria-expanded', open);
  sound.pages();
});

// Sand and cloth make a noise when you brush against them.
for (const [id, kind] of [['pigment', 'sand'], ['line-view', 'cloth']]) {
  let last = null;
  $(id).addEventListener('pointermove', (e) => {
    if (last && e.timeStamp > last.at) sound.rub(kind, (Math.hypot(e.clientX - last.x, e.clientY - last.y) / (e.timeStamp - last.at)) * 1000);
    last = { x: e.clientX, y: e.clientY, at: e.timeStamp };
  });
}

whenSlow(() => {
  if (bath.scale > 0.5) {
    bath.scale *= 0.8;
    bath.applyScale();
  }
  recipe.coarse = Math.max(0.7, recipe.coarse * 0.8);
  powder.thin();
});
