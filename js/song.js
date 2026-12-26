// Un morceau : mesures, mains, passages à apprendre et étapes de chaque passage.

const PASSAGE = 4;
const DENSE = 60; // notes par main au-delà desquelles un passage de 4 mesures est coupé en deux

export function buildSong(midi, { id, name }) {
  const warnings = [];
  const parts = [...midi.parts].sort((a, b) => b.notes.length - a.notes.length);
  let notes;
  if (parts.length === 1) {
    warnings.push('Le fichier ne sépare pas les mains : je les ai séparées au do central.');
    notes = parts[0].notes.map((n) => ({ ...n, hand: n.pitch >= 60 ? 'R' : 'L' }));
  } else {
    if (parts.length > 2) warnings.push('Le fichier contient plus de deux parties : seules les deux plus fournies sont gardées.');
    const two = parts.slice(0, 2).sort((a, b) => mean(b.notes) - mean(a.notes));
    notes = [
      ...two[0].notes.map((n) => ({ ...n, hand: 'R' })),
      ...two[1].notes.map((n) => ({ ...n, hand: 'L' })),
    ];
  }
  const inRange = notes.filter((n) => n.pitch >= 21 && n.pitch <= 108);
  if (inRange.length < notes.length) warnings.push('Des notes hors du clavier de 88 touches ont été retirées.');
  notes = inRange.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
  if (!notes.length) throw new Error('Ce fichier MIDI ne contient aucune note de piano.');

  const tempos = midi.tempos.length && midi.tempos[0].tick === 0 ? midi.tempos : [{ tick: 0, us: 500000 }, ...midi.tempos];
  const song = {
    id,
    name,
    ppq: midi.ppq,
    flats: midi.flats,
    tempos,
    measures: buildMeasures(midi.timeSigs, midi.ppq, notes.at(-1).tick),
    notes,
    starts: [],
    warnings,
  };
  song.starts = defaultStarts(song);
  return song;
}

const mean = (notes) => notes.reduce((s, n) => s + n.pitch, 0) / notes.length;

function buildMeasures(timeSigs, ppq, lastTick) {
  const sigs = timeSigs.length && timeSigs[0].tick === 0 ? timeSigs : [{ tick: 0, num: 4, den: 4 }, ...timeSigs];
  const measures = [];
  let start = 0;
  let i = 0;
  while (start <= lastTick) {
    while (i + 1 < sigs.length && sigs[i + 1].tick <= start) i++;
    const { num, den } = sigs[i];
    let end = start + Math.max(1, Math.round((num * ppq * 4) / den));
    if (i + 1 < sigs.length && sigs[i + 1].tick < end) end = sigs[i + 1].tick;
    measures.push({ start, end, num, den });
    start = end;
  }
  return measures;
}

// Une note jouée un souffle avant la barre de mesure appartient à la mesure suivante.
const slop = (song) => song.ppq / 24;
const within = (song, a, b) => song.notes.filter((n) => n.tick + slop(song) >= a && n.tick + slop(song) < b);

// Découpe chaque région de même mesure (3/4, 4/4...) en passages de 2 à 4 mesures. Parmi les
// alignements possibles, garde celui qui fait ressortir le plus de répétitions : moins à apprendre.
function defaultStarts(song) {
  const { measures } = song;
  const starts = [];
  const known = new Set();
  let from = 0;
  while (from < measures.length) {
    let to = from + 1;
    while (to < measures.length && measures[to].num === measures[from].num && measures[to].den === measures[from].den) to++;
    let best = null;
    for (const prefix of [[], [3, 2], [2], [3]]) {
      const cut = cutRegion(song, from, to, prefix);
      if (!cut) continue;
      const parts = cut.flatMap((first, i) => handParts(song, first, (cut[i + 1] ?? to) - 1));
      const fresh = new Map(parts.filter((x) => x.sig && !known.has(x.sig)).map((x) => [x.sig, x.count]));
      const cost = [...fresh.values()].reduce((s, n) => s + n, 0);
      if (!best || cost < best.cost) best = { cut, cost, fresh };
    }
    starts.push(...best.cut);
    for (const sig of best.fresh.keys()) known.add(sig);
    from = to;
  }
  return starts;
}

function cutRegion(song, from, to, prefix) {
  const sizes = [...prefix];
  let left = to - from - prefix.reduce((s, n) => s + n, 0);
  if (prefix.length && left < 2) return null;
  while (left > 0) {
    const size = left === PASSAGE + 1 ? 3 : Math.min(PASSAGE, left);
    sizes.push(size);
    left -= size;
  }
  const starts = [];
  let m = from;
  for (const size of sizes) {
    starts.push(m);
    if (size === PASSAGE && handParts(song, m, m + size - 1).some((x) => x.count > DENSE)) starts.push(m + 2);
    m += size;
  }
  return starts;
}

function handParts(song, first, last) {
  const start = song.measures[first].start;
  const end = song.measures[last].end;
  const notes = within(song, start, end);
  return ['R', 'L'].map((hand) => ({
    sig: signature(song, notes, hand, start, end),
    count: notes.filter((n) => n.hand === hand).length,
  }));
}

export function getPassages(song) {
  const seen = new Map();
  return song.starts.map((first, index) => {
    const last = (song.starts[index + 1] ?? song.measures.length) - 1;
    const startTick = song.measures[first].start;
    const endTick = song.measures[last].end;
    const notes = within(song, startTick, endTick);
    const sigR = signature(song, notes, 'R', startTick, endTick);
    const sigL = signature(song, notes, 'L', startTick, endTick);
    const both = `${sigR}|${sigL}`;
    const twinOf = seen.has(both) && notes.length ? seen.get(both) : null;
    if (!seen.has(both)) seen.set(both, index);
    return { index, first, last, startTick, endTick, sigR, sigL, twinOf };
  });
}

function signature(song, notes, hand, start, end) {
  const grid = song.ppq / 12;
  const own = notes.filter((n) => n.hand === hand).map((n) => [Math.round((n.tick - start) / grid), n.pitch]);
  if (!own.length) return '';
  own.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return hash(`${Math.round((end - start) / grid)}:${own.map((x) => x.join('.')).join(' ')}`);
}

function hash(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

// R main droite, L main gauche, B deux mains, E enchaînement avec le passage précédent.
export function stepsFor(passages, i) {
  const p = passages[i];
  const steps = [];
  const add = (type, key, from = i) => steps.push({ type, key, passage: i, from });
  if (p.sigR) add('R', `R:${p.sigR}`);
  if (p.sigL) add('L', `L:${p.sigL}`);
  if (p.sigR && p.sigL) add('B', `B:${p.sigR}|${p.sigL}`);
  const prev = passages[i - 1];
  if (steps.length && prev && (prev.sigR || prev.sigL)) {
    add('E', `E:${prev.sigR}|${prev.sigL}>${p.sigR}|${p.sigL}`, i - 1);
  }
  return steps;
}

export const allSteps = (passages) => passages.flatMap((_, i) => stepsFor(passages, i));

export function splitPassage(song, i) {
  const p = getPassages(song)[i];
  if (p.last === p.first) return song;
  const middle = p.first + Math.ceil((p.last - p.first + 1) / 2);
  return { ...song, starts: [...song.starts, middle].sort((a, b) => a - b) };
}

export function mergePassage(song, i) {
  if (i + 1 >= song.starts.length) return song;
  return { ...song, starts: song.starts.filter((_, k) => k !== i + 1) };
}

export function makeClock(song) {
  const marks = [];
  let sec = 0;
  song.tempos.forEach((t, i) => {
    if (i) sec += ((t.tick - song.tempos[i - 1].tick) / song.ppq) * (song.tempos[i - 1].us / 1e6);
    marks.push({ ...t, sec });
  });
  return (tick) => {
    let m = marks[0];
    for (const x of marks) {
      if (x.tick > tick) break;
      m = x;
    }
    return m.sec + ((tick - m.tick) / song.ppq) * (m.us / 1e6);
  };
}

// Tout ce qu'il faut pour jouer une étape : notes en secondes, groupes à jouer ensemble, temps de la mesure.
export function buildExercise(song, passages, step) {
  const clock = makeClock(song);
  const { startTick } = passages[step.from];
  const { endTick } = passages[step.passage];
  const notes = within(song, startTick, endTick).map((n) => ({
    ...n,
    sec: clock(n.tick),
    end: clock(n.tick + n.dur),
    ringEnd: clock(n.ring ?? n.tick + n.dur),
    mine: (step.type !== 'R' && step.type !== 'L') || step.type === n.hand,
  }));
  const beats = [];
  const measures = [];
  for (let m = passages[step.from].first; m <= passages[step.passage].last; m++) {
    const { start, end, den } = song.measures[m];
    measures.push({ index: m, startSec: clock(start), endSec: clock(end) });
    for (let t = start, k = 0; t < end; t += (song.ppq * 4) / den, k++) beats.push({ sec: clock(t), accent: k === 0 });
  }
  const { start, end, num } = song.measures[passages[step.from].first];
  return {
    notes,
    groups: groupNotes(notes.filter((n) => n.mine), song.ppq),
    beats,
    measures,
    startSec: clock(startTick),
    endSec: clock(endTick),
    measureSec: clock(end) - clock(start),
    measureBeats: num,
  };
}

function groupNotes(notes, ppq) {
  const groups = [];
  for (const n of notes) {
    const g = groups.at(-1);
    if (g && n.tick - g.tick <= ppq / 16) {
      if (!g.pitches.includes(n.pitch)) g.pitches.push(n.pitch);
      g.notes.push(n);
    } else {
      groups.push({ tick: n.tick, sec: n.sec, pitches: [n.pitch], notes: [n] });
    }
  }
  return groups;
}
