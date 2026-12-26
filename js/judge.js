// Évalue ce qui est joué. Une petite erreur est toujours permise dès que le passage dépasse 3 notes.

const allowance = (total, ratio) => Math.max(total > 3 ? 1 : 0, Math.floor(total * ratio));

export class WaitJudge {
  constructor(groups) {
    this.groups = groups;
    this.index = 0;
    this.played = new Set();
    this.early = new Set();
    this.wrong = new Set();
  }

  get done() {
    return this.index >= this.groups.length;
  }

  get expected() {
    return this.done ? [] : this.groups[this.index].pitches.filter((p) => !this.played.has(p));
  }

  noteOn(pitch) {
    if (this.done) return 'ignored';
    const group = this.groups[this.index];
    if (group.pitches.includes(pitch) && !this.played.has(pitch)) {
      this.played.add(pitch);
      if (this.expected.length === 0) this.advance();
      return 'good';
    }
    if (this.groups[this.index + 1]?.pitches.includes(pitch) && !this.early.has(pitch)) {
      this.early.add(pitch);
      return 'good';
    }
    if (group.pitches.includes(pitch)) return 'ignored';
    this.wrong.add(this.index);
    return 'wrong';
  }

  advance() {
    do {
      this.index++;
      this.played = this.early;
      this.early = new Set();
    } while (!this.done && this.expected.length === 0);
  }

  result() {
    const total = this.groups.length;
    const errors = this.wrong.size;
    return {
      total,
      errors,
      accuracy: total ? 1 - errors / total : 1,
      success: this.done && errors <= allowance(total, 0.1),
    };
  }
}

export class RhythmJudge {
  // expected : [{pitch, at}] avec « at » en millisecondes
  constructor(expected, windowMs = 180) {
    this.windowMs = windowMs;
    this.expected = expected.map((e) => ({ ...e, hit: false }));
    this.first = Math.min(...expected.map((e) => e.at));
    this.extras = 0;
  }

  noteOn(pitch, at) {
    let best = null;
    for (const e of this.expected) {
      if (e.hit || e.pitch !== pitch) continue;
      const gap = Math.abs(e.at - at);
      if (gap <= this.windowMs && (!best || gap < Math.abs(best.at - at))) best = e;
    }
    if (best) {
      best.hit = true;
      return { status: 'good', expected: best };
    }
    if (at < this.first - this.windowMs) return { status: 'ignored' };
    this.extras++;
    return { status: 'wrong' };
  }

  result() {
    const total = this.expected.length;
    const missed = this.expected.filter((e) => !e.hit).length;
    const max = allowance(total, 0.15);
    return {
      total,
      errors: missed + this.extras,
      missed,
      extras: this.extras,
      accuracy: total ? (total - missed) / total : 1,
      success: missed <= max && this.extras <= max,
    };
  }
}
