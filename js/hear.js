// Reconnaît au micro les notes attendues. Ne cherche pas « toutes les notes jouées », bien plus
// incertain : pour chaque note attendue, vérifie que ses harmoniques viennent de surgir ensemble.

const HOP = 1024;
const LONG = 8192; // graves : il faut une fenêtre longue pour distinguer deux touches voisines
const SHORT = 4096;
const LOW = 52;
const HISTORY = 12;
const TOP = 5000; // Hz : au-dessus, un micro de téléphone est peu fiable, et le métronome y sonne

export const TUNING = { rise: 4, score: 0.6, scoreLow: 0.45, over: 3, peak: 1.15, refractory: 190, refractoryLow: 290, octave: 0.45 };

export class Ear {
  constructor(sampleRate, onNote, tuning = {}) {
    this.rate = sampleRate;
    this.onNote = onNote;
    this.t = { ...TUNING, ...tuning };
    this.buffer = new Float32Array(LONG);
    this.fresh = 0;
    this.long = new Spectrum(LONG);
    this.short = new Spectrum(SHORT);
    this.frames = [];
    this.partials = new Map();
    this.lastHeard = new Map();
    this.level = 0;
  }

  // samples : son capté ; at : heure (ms) du dernier échantillon ; candidates() : notes attendues maintenant
  push(samples, at, candidates) {
    for (let i = 0; i < samples.length; ) {
      const n = Math.min(HOP - this.fresh, samples.length - i);
      this.buffer.copyWithin(0, n);
      this.buffer.set(samples.subarray(i, i + n), LONG - n);
      this.fresh += n;
      i += n;
      if (this.fresh === HOP) {
        this.fresh = 0;
        this.frame(at - ((samples.length - i) / this.rate) * 1000, candidates);
      }
    }
  }

  frame(at, candidates) {
    const long = this.long.run(this.buffer);
    const short = this.short.run(this.buffer.subarray(LONG - SHORT));
    this.frames.unshift({ long, short, floorLong: median(long), floorShort: median(short) });
    if (this.frames.length > HISTORY) this.frames.pop();
    let sum = 0;
    for (let i = LONG - HOP; i < LONG; i++) sum += this.buffer[i] ** 2;
    this.level = Math.sqrt(sum / HOP);
    if (this.frames.length < 8) return;

    const wanted = candidates(at);
    for (const pitch of wanted) {
      if (at - (this.lastHeard.get(pitch) ?? -1e9) < (pitch < LOW ? this.t.refractoryLow : this.t.refractory)) continue;
      if (!this.risen(pitch, wanted)) continue;
      this.lastHeard.set(pitch, at);
      this.onNote(pitch, at);
    }
  }

  risen(pitch, wanted = []) {
    const f0 = 440 * 2 ** ((pitch - 69) / 12);
    if (pitch < LOW) {
      // Un petit micro entend mal les graves : on est plus tolérant, octaves comprises.
      return this.rising(f0, true, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) >= this.t.scoreLow;
    }
    if (this.rising(f0, false, [1, 2, 3, 4, 5, 6, 7]) < this.t.score) return false;
    // Une octave plus haut ne fait monter que les harmoniques paires.
    if (f0 * 3 < TOP && this.rising(f0, false, [1, 3, 5, 7]) < 0.5) return false;
    // Une octave ou une douzième plus bas contient les mêmes harmoniques : les siennes en plus la trahissent.
    if (!wanted.includes(pitch - 12) && this.rising(f0 / 2, false, [1, 3, 5, 7]) >= this.t.octave) return false;
    return wanted.includes(pitch - 19) || this.rising(f0 / 3, false, [1, 2, 4, 5]) < this.t.octave;
  }

  // Part (0 à 1) des harmoniques qui viennent de monter nettement et forment bien un pic à la bonne hauteur.
  rising(f0, low, orders) {
    const kind = low ? 'long' : 'short';
    const size = low ? LONG : SHORT;
    const lag = low ? 7 : 5;
    const now = this.frames[0][kind];
    const floor = this.frames[0][low ? 'floorLong' : 'floorShort'];
    let good = 0;
    let all = 0;
    let used = 0;
    for (const h of orders) {
      const f = h * f0 * Math.sqrt(1 + 0.0003 * h * h);
      if (f < 100) continue;
      if (f > TOP || used === 7) break;
      used++;
      const bin = (f * size) / this.rate;
      const a = peakAt(now, bin);
      let ref = Infinity;
      for (let k = 2; k <= lag; k++) ref = Math.min(ref, peakAt(this.frames[k][kind], bin));
      const w = 1 / Math.sqrt(h);
      all += w;
      const side = 2 ** (0.75 / 12);
      const beside = Math.max(at(now, bin * side), at(now, bin / side));
      const rise = 20 * Math.log10((a + floor) / (ref + floor));
      if (a > floor * this.t.over && rise > this.t.rise && a > beside * this.t.peak) good += w;
    }
    const enough = f0 * 3 < TOP ? 2 : 1; // tout en haut du clavier, il ne reste qu'une ou deux harmoniques
    return used < enough ? 0 : good / all;
  }
}

function at(spectrum, bin) {
  const i = Math.floor(bin);
  if (i + 1 >= spectrum.length) return 0;
  return spectrum[i] + (spectrum[i + 1] - spectrum[i]) * (bin - i);
}

function peakAt(spectrum, bin) {
  const spread = Math.max(0.5, bin * 0.008);
  let m = Math.max(at(spectrum, bin - spread), at(spectrum, bin + spread));
  for (let i = Math.ceil(bin - spread); i <= bin + spread; i++) m = Math.max(m, spectrum[i] ?? 0);
  return m;
}

function median(spectrum) {
  const some = [];
  for (let i = 8; i < spectrum.length / 2; i += 9) some.push(spectrum[i]);
  return some.sort((a, b) => a - b)[some.length >> 1] + 1e-7;
}

class Spectrum {
  constructor(size) {
    this.size = size;
    this.window = Float32Array.from({ length: size }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size)) * (4 / size));
    this.cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sin = Float32Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size));
    const bits = Math.log2(size);
    this.reversed = Uint16Array.from({ length: size }, (_, i) => {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      return r;
    });
    this.re = new Float32Array(size);
    this.im = new Float32Array(size);
  }

  run(samples) {
    const { size, re, im, cos, sin, reversed, window } = this;
    for (let i = 0; i < size; i++) re[reversed[i]] = samples[i] * window[i];
    im.fill(0);
    for (let half = 1; half < size; half *= 2) {
      const step = size / (half * 2);
      for (let i = 0; i < size; i += half * 2) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j;
          const b = a + half;
          const x = re[b] * cos[k] - im[b] * sin[k];
          const y = re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - x;
          im[b] = im[a] - y;
          re[a] += x;
          im[a] += y;
        }
      }
    }
    const out = new Float32Array(size / 2);
    for (let i = 0; i < size / 2; i++) out[i] = Math.hypot(re[i], im[i]);
    return out;
  }
}
