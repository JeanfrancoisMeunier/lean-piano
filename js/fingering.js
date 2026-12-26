// Doigté proposé : 1 = pouce, 5 = auriculaire. Cherche, pour chaque main, la suite de doigts la moins
// coûteuse d'après les écarts confortables entre doigts (modèle inspiré de Parncutt).
//
// Distances en demi-tons « physiques » : une touche blanche fait 12/7, une noire est au milieu de ses
// voisines. La main gauche est traitée comme une main droite en miroir.

const WHITE = 12 / 7;
const KEYS = [0, 0.5, 1, 1.5, 2, 3, 3.5, 4, 4.5, 5, 5.5, 6];
const BLACK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const keyX = (pitch) => (Math.floor(pitch / 12) * 7 + KEYS[pitch % 12]) * WHITE;

// Écart signé du doigt f au doigt g (f < g) : limite, confortable, détendu | détendu, confortable, limite.
const SPAN = {
  12: [-5, -3, 0.8, 3.6, 7, 10],
  13: [-5.3, -2.2, 2.5, 5.4, 8.8, 12],
  14: [-5.3, -1.8, 4.2, 7.2, 10.4, 13],
  15: [-1, 1, 6.7, 12.1, 12.9, 15.5],
  23: [0.5, 0.8, 0.8, 3.5, 4.4, 6],
  24: [0.8, 1.6, 2.5, 4.4, 5.3, 7],
  25: [1.6, 2.5, 4.2, 6.9, 9, 11.5],
  34: [0.5, 0.8, 0.8, 2.6, 3, 4.4],
  35: [0.8, 1.6, 2.5, 4.4, 5.3, 7],
  45: [0.5, 0.8, 0.8, 2.6, 3.5, 5.3],
};
const PAIR = Array.from({ length: 36 }, (_, i) => SPAN[Math.floor(i / 6) * 10 + (i % 6)]);
const REST = [0, 0, 1.7, 3.4, 5.1, 6.9]; // place de chaque doigt, main posée, depuis le pouce

const BEAM = 40; // solutions gardées à chaque pas
const MARGIN = 30; // au-delà de la meilleure, une solution n'a plus de chance de gagner
const HOLD_MAX = 4;
const RELEASE = 9; // coût de lâcher une note encore tenue

// Tous les choix de k doigts, du pouce vers l'auriculaire.
const CHOICES = [[[]]];
for (let k = 1; k <= 5; k++) {
  CHOICES.push(CHOICES[k - 1].flatMap((c) => [1, 2, 3, 4, 5].filter((f) => f > (c.at(-1) ?? 0)).map((f) => [...c, f])));
}

// Coût d'un écart d entre deux doigts différents (d > 0 : la note de g est du côté de l'auriculaire).
function spanCost(f, g, d) {
  if (f > g) return spanCost(g, f, -d);
  const [minPrac, minComf, minRel, maxRel, maxComf, maxPrac] = PAIR[f * 6 + g];
  if (d > maxRel) {
    let c = (f === 1 ? 0.5 : 1) * (d - maxRel);
    if (d > maxComf) c += 1.5 * (d - maxComf);
    if (d > maxPrac) c += 3 + 2 * (d - maxPrac);
    return c;
  }
  if (d >= minRel) return 0;
  if (d >= 0) return (f === 1 ? 0.5 : 1) * (minRel - d) + (d < minComf ? 1.5 * (minComf - d) : 0);
  if (f !== 1) return 14 - 2 * d; // seuls le pouce et ses voisins peuvent se croiser
  let c = g === 2 ? 3.4 : g === 3 ? 2.2 : 2.5;
  if (d < minComf) c += minComf - d;
  if (d < minPrac) c += 6 + 3 * (minPrac - d);
  return c;
}

const SOLO = [0, 0.1, 0, 0, 0.4, 0.3]; // doigts moins sûrs, note seule

// Un accord tenu d'une seule main.
function chordCost(group, fingers) {
  const { x, black } = group;
  const n = x.length;
  let c = 0;
  let blacks = 0;
  for (const b of black) blacks += b;
  for (let i = 0; i < n; i++) {
    const f = fingers[i];
    if (n === 1) {
      c += SOLO[f];
      if (black[i]) c += f === 1 ? 1.6 : f === 5 ? 1 : 0;
    } else {
      if (f === 4) c += 0.7;
      if (black[i] && blacks < n) c += f === 1 ? 1.2 : f === 5 ? 0.5 : 0;
    }
    for (let j = i + 1; j < n; j++) {
      const d = x[j] - x[i];
      c += (j === i + 1 ? 1.2 : 0.8) * spanCost(f, fingers[j], d);
      if (d > PAIR[f * 6 + fingers[j]][5]) c += 10; // ne se plaque pas
    }
  }
  if (n > 2 && fingers[0] !== 1) c += 1.2; // la main s'ouvre mieux avec le pouce
  if (n > 2 && fingers[n - 1] !== 5 && x[n - 1] - x[0] > 6) c += 1.5;
  return c;
}

const place = (group, fingers) => {
  let s = 0;
  for (let i = 0; i < fingers.length; i++) s += group.x[i] - REST[fingers[i]];
  return s / fingers.length;
};

// Passage d'un groupe au suivant : main liée (écarts entre doigts) ou main déplacée d'un bloc.
function moveCost(a, fa, pa, b, fb, pb) {
  let linked = 0;
  let swaps = 0;
  const na = fa.length;
  const nb = fb.length;
  for (let i = 0; i < na; i++) {
    for (let j = 0; j < nb; j++) {
      const d = b.x[j] - a.x[i];
      const f = fa[i];
      const g = fb[j];
      if (d === 0) {
        // Même touche : changer de doigt n'aide que si la répétition est rapide.
        if (f !== g) swaps += b.dt < 0.14 ? 0.3 : 2;
        else if (b.dt < 0.14 && nb === 1) swaps += 0.6;
      } else if (f === g) {
        linked += na > 1 && nb > 1 ? 0.5 + 0.5 * Math.abs(d) : (7 + Math.abs(d)) * Math.max(1, b.haste);
      } else {
        linked += spanCost(f, g, d);
        if (na === 1 && nb === 1) {
          if (f === 1 || g === 1) {
            const low = f === 1 ? a.black[i] : b.black[j];
            const other = f === 1 ? b.black[j] : a.black[i];
            const crossed = f === 1 ? d < 0 : d > 0;
            if (low && !other) linked += crossed ? 3 : 0.8;
            if (crossed && Math.abs(a.keys[i].pitch - b.keys[j].pitch) > 1) linked += 0.3; // plus aisé sur un demi-ton
          } else if (f + g >= 7) {
            linked += 0.5; // 3-4 et 4-5 enchaînés : doigts peu indépendants
          }
        }
      }
    }
  }
  linked /= na * nb;
  let leap = b.haste * (6 + 0.35 * Math.abs(pb - pa));
  // Doigts qui s'inversent sur un petit intervalle : déroutant, même en déplaçant la main.
  if (na === 1 && nb === 1 && Math.abs(b.x[0] - a.x[0]) < 12 && (fb[0] - fa[0]) * (b.x[0] - a.x[0]) < 0) leap += 2;
  return Math.min(linked, leap) + (swaps / Math.min(na, nb)) * (na > 1 && nb > 1 ? 0.5 : 1);
}

// Deux groupes plus loin : la main doit rester à peu près en place.
function drift(a, fa, c, fc) {
  let s = 0;
  for (let i = 0; i < fa.length; i++) {
    for (let j = 0; j < fc.length; j++) {
      const d = c.x[j] - a.x[i];
      if (d === 0) s += fa[i] === fc[j] ? 0 : 1.2;
      else if (fa[i] === fc[j]) s += 1.5;
      else s += Math.min(2, 0.4 * spanCost(fa[i], fc[j], d));
    }
  }
  return (s / (fa.length * fc.length)) * Math.min(1, c.haste);
}

// Une note encore tenue garde son doigt : les autres jouent autour.
function heldCost(f, xf, group, fingers) {
  let c = 0;
  for (let j = 0; j < fingers.length; j++) {
    const g = fingers[j];
    c += g === f ? RELEASE : spanCost(f, g, group.x[j] - xf);
  }
  return Math.min(RELEASE, c);
}

// Temps disponible entre deux groupes : plus il est court, plus un déplacement coûte.
function pace(a, b, sec) {
  const dt = Math.max(0.03, (b.tick - a.tick) * sec);
  const rest = (b.tick - Math.max(...a.keys.map((k) => k.end))) * sec;
  return { dt, haste: Math.min(2, Math.max(dt > 1.5 ? 0.35 : 0.7, 0.35 / dt)) * (rest > 0.25 ? 0.6 : 1) };
}

function prepare(notes, hand, ppq, beatSec) {
  const side = hand === 'L' ? -1 : 1;
  const groups = [];
  notes.forEach((n, index) => {
    let g = groups.at(-1);
    if (!g || n.tick - g.tick > ppq / 16) groups.push((g = { tick: n.tick, keys: [] }));
    const same = g.keys.find((k) => k.pitch === n.pitch);
    const end = n.tick + (n.dur ?? 0);
    if (same) {
      same.end = Math.max(same.end, end);
      same.index.push(index);
    } else {
      g.keys.push({ pitch: n.pitch, x: side * keyX(n.pitch), end, index: [index] });
    }
  });
  const sounding = new Map();
  for (const g of groups) {
    g.keys.sort((a, b) => a.x - b.x);
    // Plus de cinq touches : garde les extrêmes, laisse sans doigt les notes intérieures les plus serrées.
    while (g.keys.length > 5) {
      let k = 1;
      for (let i = 2; i < g.keys.length - 1; i++) {
        if (g.keys[i + 1].x - g.keys[i - 1].x < g.keys[k + 1].x - g.keys[k - 1].x) k = i;
      }
      g.keys.splice(k, 1);
    }
    g.x = g.keys.map((k) => k.x);
    g.black = g.keys.map((k) => BLACK[k.pitch % 12]);
    for (const k of g.keys) {
      const last = sounding.get(k.pitch);
      if (last) last.end = Math.min(last.end, g.tick);
      sounding.set(k.pitch, k);
    }
  }

  groups.forEach((g, i) => {
    const prev = groups[i - 1];
    g.recall = []; // les groupes passés dont le doigt servira encore
    if (prev) {
      const sec = beatSec / ppq;
      Object.assign(g, pace(prev, g, sec));
      const before = [
        ...prev.held.map((h, at) => ({ key: h.key, from: 'held', at })),
        ...prev.keys.map((key, at) => ({ key, from: 'last', at })),
      ];
      g.held = before.filter((h) => h.key.end > g.tick + ppq / 8).slice(-HOLD_MAX);
    } else {
      g.held = [];
    }
    // La même note, ou la même une octave plus loin (gamme, arpège) : même doigt de préférence.
    g.twin = 0;
    if (g.keys.length === 1) {
      const find = (gap) => {
        for (let k = 3; k <= 8 && groups[i - k]; k++) {
          const { keys } = groups[i - k];
          if (keys.length === 1 && Math.abs(keys[0].pitch - g.keys[0].pitch) === gap) return k;
        }
        return 0;
      };
      g.twin = find(0) || find(12);
      for (let k = 1; k < g.twin; k++) groups[i - k].recall.push(g.twin - k);
    }
    g.choices = CHOICES[g.keys.length].map((fingers) => ({
      fingers,
      place: place(g, fingers),
      cost: chordCost(g, fingers),
      code: fingers.reduce((s, f) => s * 6 + f, 0),
    }));
  });
  return groups;
}

// L'état d'il y a k groupes, vu depuis celui qui précède le groupe en cours.
function ago(state, k) {
  let s = state;
  while (--k > 0) s = s.prev;
  return s;
}

// `groups` vient de prepare. `edges` : ce qui précède et ce qui suit, une entrée par endroit où le
// passage revient ({ group, fingers, sec, shift, before }) ; leur coût est moyenné.
function solve(groups, edges = []) {
  if (!groups.length) return [];
  const edgeCost = (g, before) => {
    const near = edges.filter((e) => e.before === before);
    return g.choices.map((c) => near.reduce((sum, e) => {
      const other = { ...e.group, tick: e.group.tick + e.shift };
      return sum + (before
        ? moveCost(other, e.fingers, place(other, e.fingers), { ...g, ...pace(other, g, e.sec) }, c.fingers, c.place)
        : moveCost(g, c.fingers, c.place, { ...other, ...pace(g, other, e.sec) }, e.fingers, place(other, e.fingers)));
    }, 0) / (near.length || 1));
  };
  const entry = edgeCost(groups[0], true);
  const exit = edgeCost(groups.at(-1), false);
  let states = [{ cost: 0, choice: null, prev: null, held: [] }];
  groups.forEach((g, i) => {
    const last = groups[i - 1];
    const older = groups[i - 2];
    const next = groups[i + 1];
    const best = new Map();
    const moves = new Map();
    for (const s of states) {
      const twin = g.twin && ago(s, g.twin).choice.fingers[0];
      let memory = 0;
      for (const back of g.recall) memory = memory * 6 + ago(s, back).choice.fingers[0];
      for (let c = 0; c < g.choices.length; c++) {
        const choice = g.choices[c];
        let cost = s.cost + choice.cost + (last ? 0 : entry[c]) + (next ? 0 : exit[c]) + (twin && twin !== choice.fingers[0] ? 0.8 : 0);
        if (s.choice) {
          const id = s.choice.code * 8000 + choice.code;
          let move = moves.get(id);
          if (move === undefined) {
            move = moveCost(last, s.choice.fingers, s.choice.place, g, choice.fingers, choice.place);
            moves.set(id, move);
          }
          cost += move;
          if (s.prev.choice) cost += drift(older, s.prev.choice.fingers, g, choice.fingers);
        }
        const held = g.held.map((h) => (h.from === 'held' ? s.held[h.at] : s.choice.fingers[h.at]));
        held.forEach((f, k) => { cost += heldCost(f, g.held[k].key.x, g, choice.fingers); });
        let key = (s.choice?.code ?? 0) * 8000 + choice.code;
        if (next?.held.length) for (const h of next.held) if (h.from === 'held') key = key * 6 + held[h.at];
        key = key * 6 ** g.recall.length + memory;
        const known = best.get(key);
        if (!known || cost < known.cost) best.set(key, { cost, choice, prev: s, held });
      }
    }
    states = [...best.values()].sort((a, b) => a.cost - b.cost).slice(0, BEAM);
    const limit = states[0].cost + MARGIN;
    states = states.filter((s) => s.cost <= limit);
  });
  const path = [];
  for (let s = states[0]; s.choice; s = s.prev) path.unshift(s.choice.fingers);
  return path;
}

function spread(groups, path, count) {
  const out = new Array(count).fill(null);
  groups.forEach((g, i) => g.keys.forEach((k, j) => { for (const index of k.index) out[index] = path[i][j]; }));
  return out;
}

export function suggestFingers(notes, hand, ppq) {
  const groups = prepare(notes, hand, ppq, 0.5);
  return spread(groups, solve(groups), notes.length);
}

export const fingerKey = (note) => `${note.hand}:${note.tick}:${note.pitch}`;

const valid = (finger) => Number.isInteger(finger) && finger >= 1 && finger <= 5;

// Notes d'une main dans un passage, avec la même règle que song.js : une note jouée un souffle avant la
// barre de mesure appartient au passage suivant.
function handNotes(song, passage, hand) {
  const slop = song.ppq / 24;
  return song.notes.filter((n) => n.hand === hand && n.tick + slop >= passage.startTick && n.tick + slop < passage.endTick);
}

// L'ordre qui sert à la signature : la k-ième note d'un passage répond à la k-ième de ses jumeaux.
function ranked(song, passage, hand) {
  const grid = song.ppq / 12;
  return handNotes(song, passage, hand)
    .map((n) => ({ n, at: Math.round((n.tick - passage.startTick) / grid) }))
    .sort((a, b) => a.at - b.at || a.n.pitch - b.n.pitch)
    .map((x) => x.n);
}

const sigOf = (passage, hand) => (hand === 'R' ? passage.sigR : passage.sigL);

function beatAt(song, tick) {
  let us = 500000;
  for (const t of song.tempos ?? []) {
    if (t.tick > tick) break;
    us = t.us;
  }
  return us / 1e6;
}

export function fingersFor(song, passages) {
  const result = new Map();
  for (const hand of ['R', 'L']) {
    const parts = new Map(); // un seul calcul par signature, sur sa première apparition
    const at = passages.map((passage) => {
      const sig = sigOf(passage, hand);
      if (!sig) return null;
      if (!parts.has(sig)) {
        const notes = ranked(song, passage, hand);
        const sorted = [...notes].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
        const groups = prepare(sorted, hand, song.ppq, beatAt(song, sorted[0].tick));
        parts.set(sig, { start: passage.startTick, notes, sorted, groups, path: null, places: [] });
      }
      const part = parts.get(sig);
      part.places.push(passage.index);
      return part;
    });
    // Deux tours : au second, chaque passage tient compte de la fin du précédent et du début du suivant,
    // en moyenne sur tous les endroits où il revient. Il garde ainsi partout le même doigté.
    for (let round = 0; round < 2; round++) {
      for (const part of parts.values()) {
        const edges = part.places.flatMap((k) => [k - 1, k + 1].flatMap((o) => {
          const other = at[o];
          if (!other?.path) return [];
          const before = o < k;
          const shift = passages[o].startTick - other.start - (passages[k].startTick - part.start);
          const sec = beatAt(song, passages[Math.max(o, k)].startTick) / song.ppq;
          return [{ group: other.groups.at(before ? -1 : 0), fingers: other.path.at(before ? -1 : 0), sec, shift, before }];
        }));
        part.path = solve(part.groups, edges);
      }
    }
    for (const part of parts.values()) {
      const fingers = spread(part.groups, part.path, part.sorted.length);
      const byNote = new Map(part.sorted.map((n, k) => [n, fingers[k]]));
      for (const k of part.places) {
        ranked(song, passages[k], hand).forEach((n, rank) => {
          const finger = byNote.get(part.notes[rank]);
          if (finger) result.set(fingerKey(n), finger);
        });
      }
    }
  }
  for (const n of song.notes) {
    const finger = song.fingers?.[fingerKey(n)];
    if (valid(finger)) result.set(fingerKey(n), finger);
  }
  return result;
}

// Enregistre la correction de l'élève pour cette note et ses équivalentes ; null la retire.
export function setFinger(song, passages, note, finger) {
  if (finger !== null && !valid(finger)) throw new RangeError('Un doigt va de 1 à 5.');
  const wanted = fingerKey(note);
  const targets = [];
  for (const passage of passages) {
    const rank = ranked(song, passage, note.hand).findIndex((n) => fingerKey(n) === wanted);
    if (rank < 0) continue;
    const sig = sigOf(passage, note.hand);
    for (const twin of passages) {
      if (sigOf(twin, note.hand) === sig) targets.push(fingerKey(ranked(song, twin, note.hand)[rank]));
    }
    break;
  }
  const fingers = { ...song.fingers };
  for (const key of targets) {
    if (finger === null) delete fingers[key];
    else fingers[key] = finger;
  }
  return { ...song, fingers };
}
