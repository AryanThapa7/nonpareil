// Time that belongs to one scene. It only advances while that scene is being drawn,
// so a choreography pauses when you scroll away and can be skipped in one go.

export const ease = {
  out: (t) => 1 - (1 - t) ** 3,
  inOut: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  soft: (t) => t * t * (3 - 2 * t),
};

export class Clock {
  jobs = new Set();
  instant = false;

  tick(dt) {
    for (const job of [...this.jobs]) {
      job.t += dt;
      const k = Math.min(job.t / job.length, 1);
      job.step?.(k);
      if (k === 1) {
        this.jobs.delete(job);
        job.done();
      }
    }
  }

  // Call step(0…1) over `length` seconds. Resolves when finished.
  run(length, step) {
    if (this.instant || length <= 0) {
      step?.(1);
      return Promise.resolve();
    }
    return new Promise((done) => this.jobs.add({ t: 0, length, step, done }));
  }

  wait(length) {
    return this.run(length);
  }

  clear() {
    this.jobs.clear();
  }
}
