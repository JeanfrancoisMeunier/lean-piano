// Déroule un exercice. L'heure est toujours passée en paramètre (en ms), ce qui rend le tout testable.
import { WaitJudge, RhythmJudge } from './judge.js';

const AHEAD = 120; // ms d'avance pour programmer les sons
const TAIL = 250; // ms laissées après la dernière mesure

export class Session {
  // mode : 'wait' | 'rhythm' | 'listen'
  constructor(exercise, { mode, speed = 1, onNote, onClick, onEnd }) {
    Object.assign(this, { exercise, mode, speed: mode === 'wait' ? 1 : speed, onNote, onClick, onEnd });
    this.running = false;
    this.marks = new Map(); // note -> 'good' | 'missed'
  }

  start(now) {
    const { exercise: x, mode, speed } = this;
    this.marks.clear();
    const bars = mode === 'rhythm' ? Math.max(1, Math.ceil((1.5 * speed) / x.measureSec)) : 0;
    this.lead = bars ? bars * x.measureSec : 0.8 * speed;
    this.t0 = now;
    this.last = now;
    this.pos = x.startSec - this.lead;
    this.running = true;

    if (mode === 'wait') this.judge = new WaitJudge(x.groups);
    if (mode === 'rhythm') {
      const expected = x.groups.flatMap((g) =>
        g.pitches.map((pitch) => ({ pitch, at: this.at(g.sec), notes: g.notes.filter((n) => n.pitch === pitch) })),
      );
      this.judge = new RhythmJudge(expected);
    }

    this.queue = [];
    if (mode !== 'wait') {
      for (const n of x.notes) this.queue.push({ at: this.at(n.sec), note: n });
    }
    if (mode === 'rhythm') {
      const n = bars * x.measureBeats;
      for (let k = 0; k < n; k++) {
        const sec = x.startSec - this.lead + (k * this.lead) / n;
        this.queue.push({ at: this.at(sec), click: true, accent: k % x.measureBeats === 0, countIn: true });
      }
      for (const b of x.beats) this.queue.push({ at: this.at(b.sec), click: true, accent: b.accent });
    }
    this.queue.sort((a, b) => a.at - b.at);
  }

  at(sec) {
    return this.t0 + ((sec - this.exercise.startSec + this.lead) / this.speed) * 1000;
  }

  update(now) {
    if (!this.running) return;
    const { exercise: x } = this;
    if (this.mode === 'wait') {
      const target = this.judge.done ? x.endSec : x.groups[this.judge.index].sec;
      this.pos = Math.min(target, this.pos + (now - this.last) / 1000);
      this.last = now;
      if (this.judge.done) this.finish();
      return;
    }
    this.pos = x.startSec - this.lead + ((now - this.t0) / 1000) * this.speed;
    while (this.queue.length && this.queue[0].at <= now + AHEAD) {
      const e = this.queue.shift();
      if (e.click) this.onClick?.(e);
      else this.onNote?.(e.note, e.at, ((e.note.end - e.note.sec) / this.speed) * 1000);
    }
    if (this.mode === 'rhythm') {
      for (const e of this.judge.expected) {
        if (!e.hit && now > e.at + this.judge.windowMs) for (const n of e.notes) this.marks.set(n, 'missed');
      }
    }
    if (now >= this.at(x.endSec) + TAIL) this.finish();
  }

  noteOn(pitch, now) {
    if (!this.running || this.mode === 'listen') return 'ignored';
    if (this.mode === 'rhythm') {
      const { status, expected } = this.judge.noteOn(pitch, now);
      if (expected) for (const n of expected.notes) this.marks.set(n, 'good');
      return status;
    }
    const before = this.judge.index;
    const status = this.judge.noteOn(pitch);
    for (let i = before; i < this.judge.index; i++) {
      const g = this.exercise.groups[i];
      for (const n of g.notes) this.marks.set(n, 'good');
      this.pos = Math.max(this.pos, g.sec);
    }
    return status;
  }

  get expected() {
    return this.running && this.mode === 'wait' ? this.judge.expected : [];
  }

  finish() {
    this.running = false;
    this.onEnd?.(this.mode === 'listen' ? null : this.judge.result());
  }

  stop() {
    this.running = false;
  }
}
