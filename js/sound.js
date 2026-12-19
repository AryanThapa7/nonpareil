// All sound is made on the spot: drops are short rising tones, and water, sand, cloth
// and paper are the same strip of white noise heard through different filters.

const FEEL = {
  pin: { type: 'bandpass', at: 620, q: 1.1, loud: 0.16 },
  comb: { type: 'bandpass', at: 1500, q: 0.8, loud: 0.2 },
  brush: { type: 'bandpass', at: 3200, q: 0.7, loud: 0.07 },
  sand: { type: 'highpass', at: 4200, q: 0.5, loud: 0.1 },
  cloth: { type: 'lowpass', at: 420, q: 0.4, loud: 0.3 },
};

export class Sound {
  on = false;
  crowd = 0;

  // Browsers only allow audio to start from a click, so everything is built here.
  toggle() {
    this.on = !this.on;
    if (this.on && !this.ctx) this.build();
    const { ctx, out } = this;
    ctx.resume();
    out.gain.setTargetAtTime(this.on ? 0.85 : 0, ctx.currentTime, 0.05);
    if (this.on) this.plip(44, 0.8);
    return this.on;
  }

  build() {
    const ctx = (this.ctx = new AudioContext());
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    const limit = ctx.createDynamicsCompressor();
    this.out.connect(limit).connect(ctx.destination);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const strip = this.noise.getChannelData(0);
    for (let i = 0; i < strip.length; i++) strip[i] = Math.random() * 2 - 1;

    // One endless rub, turned up by however fast something is being stroked.
    this.rubbing = { filter: ctx.createBiquadFilter(), gain: ctx.createGain() };
    this.rubbing.gain.gain.value = 0;
    this.hiss(true).connect(this.rubbing.filter).connect(this.rubbing.gain).connect(this.out);
  }

  hiss(loop = false) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = loop;
    source.start(0, Math.random() * 1.5);
    return source;
  }

  // A drop meeting water: a bubble rings, and its pitch climbs as it closes.
  plip(radius, across = 0.5) {
    if (!this.on || this.crowd > 5) return;
    this.crowd++;
    setTimeout(() => this.crowd--, 70);
    const { ctx } = this, now = ctx.currentTime, tone = ctx.createOscillator(), gain = ctx.createGain(), pan = ctx.createStereoPanner();
    const base = (520 + Math.random() * 260) * Math.sqrt(40 / Math.max(8, radius));
    tone.frequency.setValueAtTime(base, now);
    tone.frequency.exponentialRampToValueAtTime(base * 2.3, now + 0.09);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.13, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    pan.pan.value = Math.max(-0.8, Math.min(0.8, across * 2 - 1));
    tone.connect(gain).connect(pan).connect(this.out);
    tone.start(now);
    tone.stop(now + 0.2);
  }

  rub(kind, speed) {
    if (!this.on) return;
    const { ctx, rubbing } = this, feel = FEEL[kind], now = ctx.currentTime, much = Math.min(1, speed / 1500);
    rubbing.filter.type = feel.type;
    rubbing.filter.Q.value = feel.q;
    rubbing.filter.frequency.setTargetAtTime(feel.at * (0.75 + 0.7 * much), now, 0.03);
    rubbing.gain.gain.cancelScheduledValues(now);
    rubbing.gain.gain.setTargetAtTime(feel.loud * much ** 1.3, now, 0.03);
    rubbing.gain.gain.setTargetAtTime(0, now + 0.07, 0.09);
  }

  // A breath of filtered noise that swells and fades: paper laid, paper pulled, pages.
  sweep(length, from, to, loud, delay = 0) {
    if (!this.on) return;
    const { ctx } = this, now = ctx.currentTime + delay, source = this.hiss(true), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    filter.type = 'bandpass';
    filter.Q.value = 0.7;
    filter.frequency.setValueAtTime(from, now);
    filter.frequency.exponentialRampToValueAtTime(to, now + length);
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(loud, now + length * 0.4);
    gain.gain.linearRampToValueAtTime(0, now + length);
    source.connect(filter).connect(gain).connect(this.out);
    source.stop(now + length + 0.05);
  }

  paper(step) {
    if (step === 'lay') this.sweep(1, 260, 900, 0.16);
    if (step === 'peel') this.sweep(1.7, 900, 3400, 0.2);
  }

  pages() {
    this.sweep(0.5, 300, 700, 0.2);
    for (let i = 0; i < 6; i++) this.sweep(0.16, 1800, 3600, 0.07, 0.16 + i * 0.07);
  }
}
