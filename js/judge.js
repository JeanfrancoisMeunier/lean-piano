// Évalue ce qui est joué. Une petite erreur est toujours permise dès que le passage dépasse 3 notes.

const allowance = (total, ratio) => Math.max(total > 3 ? 1 : 0, Math.floor(total * ratio));

export class WaitJudge {
  // share : part d'un accord à entendre pour avancer (1 = toutes les notes)
  constructor(groups, share = 1) {
    this.groups = groups;
    this.share = share;
    this.index = 0;
    this.played = new Set();
    this.early = new Set();
    this.wrong = new Map(); // groupe -> hauteurs jouées par erreur
  }

  get done() {
    return this.index >= this.groups.length;
  }

  get expected() {
    return this.done ? [] : this.groups[this.index].pitches.filter((p) => !this.played.has(p));
  }

  get complete() {
    const { pitches } = this.groups[this.index];
    return pitches.length - this.expected.length >= Math.ceil(pitches.length * this.share);
  }

  noteOn(pitch) {
    if (this.done) return 'ignored';
    const group = this.groups[this.index];
    if (group.pitches.includes(pitch) && !this.played.has(pitch)) {
      this.played.add(pitch);
      if (this.complete) this.advance();
      return 'good';
    }
    if (this.groups[this.index + 1]?.pitches.includes(pitch) && !this.early.has(pitch)) {
      this.early.add(pitch);
      return 'good';
    }
    if (group.pitches.includes(pitch)) return 'ignored';
    this.wrong.set(this.index, [...(this.wrong.get(this.index) ?? []), pitch]);
    return 'wrong';
  }

  advance() {
    do {
      this.index++;
      this.played = this.early;
      this.early = new Set();
    } while (!this.done && this.complete);
  }

  result() {
    const total = this.groups.length;
    const errors = this.wrong.size;
    return {
      total,
      errors,
      accuracy: total ? 1 - errors / total : 1,
      success: this.done && errors <= allowance(total, 0.1),
      details: this.groups.map((g, i) => ({ sec: g.sec, pitches: g.pitches, notes: g.notes, wrong: this.wrong.get(i) ?? [] })),
    };
  }
}

export class RhythmJudge {
  // expected : [{pitch, at}] avec « at » en millisecondes
  constructor(expected, windowMs = 180, missRatio = 0.15) {
    this.windowMs = windowMs;
    this.missRatio = missRatio;
    this.expected = expected.map((e) => ({ ...e, hit: false }));
    this.first = Math.min(...expected.map((e) => e.at));
    this.wrongs = []; // notes en trop : { pitch, at }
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
      best.gap = at - best.at;
      return { status: 'good', expected: best };
    }
    if (at < this.first - this.windowMs) return { status: 'ignored' };
    this.wrongs.push({ pitch, at });
    return { status: 'wrong' };
  }

  result() {
    const total = this.expected.length;
    const extras = this.wrongs.length;
    const missed = this.expected.filter((e) => !e.hit).length;
    const max = allowance(total, this.missRatio);
    const gaps = this.expected.filter((e) => e.hit).map((e) => e.gap).sort((a, b) => a - b);
    return {
      total,
      errors: missed + extras,
      missed,
      extras,
      gap: gaps[gaps.length >> 1] ?? 0, // retard habituel, en ms
      accuracy: total ? (total - missed) / total : 1,
      success: missed <= max && extras <= max,
      details: this.expected.map((e) => ({ pitch: e.pitch, notes: e.notes ?? [], gap: e.hit ? e.gap : null })),
      wrongs: this.wrongs,
    };
  }
}
