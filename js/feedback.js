// Retour après un essai : état de chaque note, conseils et endroit à retravailler. Sans DOM.

const LIMIT = 90; // ms d'écart acceptés
const LIMIT_HEARD = 140; // au micro, l'heure est moins précise
const SAME_SLIP = 0.3; // s : une note ratée et une note en trop si proches sont une seule erreur
const PAIR = 1.5; // deux mesures voisines doivent contenir 1,5 fois plus d'erreurs qu'une seule pour être préférées
const HANDS = { R: 'à la main droite', L: 'à la main gauche' };
const KINDS = ['missed', 'wrong', 'late', 'early'];

// result.details et result.wrongs : voir judge.js. Un même son aux deux mains compte pour une seule note.
export function analyseRun({ exercise, mode, heard = false, result }) {
  const details = result?.details ?? [];
  const wrongs = heard ? [] : (result?.wrongs ?? []);
  const run = mode === 'wait' ? readWait(details, heard) : readRhythm(details, wrongs, heard);
  const { marks, counts, slips, shift } = run;
  const locate = locator(exercise);
  for (const s of slips) s.at = locate(s.sec);
  if (mode !== 'wait' && details.length && !wrongs.length && details.every((d) => d.gap === null)) {
    const tip = heard
      ? 'Je n’ai entendu aucune note : rapproche l’appareil du piano et joue un peu plus fort.'
      : 'Aucune note n’a été jouée à temps : écoute d’abord le passage, puis essaie plus lentement.';
    return { marks, counts, tips: [tip], spot: null };
  }
  const zone = findZone(exercise, slips, locate);
  const tips = [];
  if (!heard && Math.abs(shift) > LIMIT) {
    tips.push(shift > 0
      ? 'Tu joues un peu après le clic : prépare tes doigts pour appuyer en même temps que lui.'
      : 'Tu joues un peu avant le clic : attends-le pour appuyer.');
  }
  tips.push(...slipTips({ exercise, mode, heard, counts, slips, zone }));
  return { marks, counts, tips: tips.slice(0, 2), spot: slips.length < 2 ? null : toSpot(exercise, zone) };
}

function readWait(details, heard) {
  const marks = new Map();
  const counts = { missed: 0, early: 0, late: 0, wrong: 0 };
  const slips = [];
  for (const g of details) {
    const wrong = heard ? [] : g.wrong;
    for (const n of g.notes) marks.set(n, wrong.length ? 'wrong' : 'good');
    if (!wrong.length) continue;
    counts.wrong += wrong.length;
    slips.push({ kind: 'wrong', sec: g.sec, hand: handOf(g.notes) ?? nearestHand(g.notes, wrong[0]) });
  }
  return { marks, counts, slips, shift: 0 };
}

function readRhythm(details, wrongs, heard) {
  const marks = new Map();
  const counts = { missed: 0, early: 0, late: 0, wrong: wrongs.length };
  const slips = [];
  const shift = commonShift(details.filter((d) => d.gap !== null).map((d) => d.gap));
  const limit = heard ? LIMIT_HEARD : LIMIT;
  for (const d of details) {
    const gap = d.gap === null ? null : d.gap - shift;
    const kind = gap === null ? 'missed' : gap > limit ? 'late' : gap < -limit ? 'early' : 'good';
    for (const n of d.notes) marks.set(n, kind);
    if (kind === 'good') continue;
    counts[kind]++;
    slips.push({ kind, sec: d.notes[0].sec, hand: handOf(d.notes) });
  }
  // une touche jouée à la place d'une autre ne compte pas deux fois
  const missed = new Set(slips.filter((s) => s.kind === 'missed'));
  for (const { sec } of wrongs) {
    const far = (s) => Math.abs(s.sec - sec);
    const twin = [...missed].sort((a, b) => far(a) - far(b))[0];
    if (twin && far(twin) <= SAME_SLIP) missed.delete(twin);
    else slips.push({ kind: 'wrong', sec, hand: null });
  }
  return { marks, counts, slips, shift };
}

// Décalage médian. À égalité, la valeur la plus prudente : [0, 200] donne 0, une seule note est en retard.
function commonShift(gaps) {
  if (!gaps.length) return 0;
  const sorted = [...gaps].sort((a, b) => a - b);
  const lo = sorted[(sorted.length - 1) >> 1];
  const hi = sorted[sorted.length >> 1];
  if (lo * hi <= 0) return 0;
  return lo > 0 ? lo : hi;
}

const handOf = (notes) => (notes.every((n) => n.hand === notes[0].hand) ? (notes[0].hand ?? null) : null);

function nearestHand(notes, pitch) {
  const far = (hand) => Math.min(...notes.filter((n) => n.hand === hand).map((n) => Math.abs(n.pitch - pitch)));
  const gap = far('R') - far('L');
  return gap < 0 ? 'R' : gap > 0 ? 'L' : null;
}

// Donne la position (dans exercise.measures) de la mesure d'un instant. Comme dans song.js,
// une note jouée un souffle avant la barre appartient à la mesure suivante.
function locator({ measures = [], beats = [], measureBeats = 4 }) {
  const starts = measures.map((m, i) => {
    if (!i) return -Infinity;
    const { startSec, endSec } = measures[i - 1];
    const count = beats.filter((b) => b.sec >= startSec && b.sec < endSec).length || measureBeats;
    return m.startSec - (endSec - startSec) / count / 16;
  });
  return (sec) => starts.findLastIndex((s) => sec >= s);
}

// La mesure, ou les deux mesures voisines, qui réunissent le plus d'erreurs : { from, to, count }.
function findZone({ measures = [], groups }, slips, locate) {
  if (measures.length < 2 || !slips.length) return null;
  const errors = measures.map((_, i) => slips.filter((s) => s.at === i).length);
  const playable = new Set(groups.flatMap((g) => g.notes.map((n) => locate(n.sec))));
  let best = null;
  const tryZone = (from, to, count, score) => {
    if (count && (playable.has(from) || playable.has(to)) && (!best || score > best.score)) best = { from, to, count, score };
  };
  errors.forEach((n, i) => tryZone(i, i, n, n));
  // sur deux mesures en tout, proposer les deux reviendrait à tout rejouer
  if (measures.length > 2) for (let i = 1; i < errors.length; i++) tryZone(i - 1, i, errors[i - 1] + errors[i], (errors[i - 1] + errors[i]) / PAIR);
  return best;
}

function toSpot({ measures }, zone) {
  if (!zone) return null;
  const a = measures[zone.from];
  const b = measures[zone.to];
  return { fromSec: a.startSec, toSec: b.endSec, first: a.index, last: b.index };
}

function slipTips({ exercise, mode, heard, counts, slips, zone }) {
  const groups = KINDS.map((kind) => ({ kind, list: slips.filter((s) => s.kind === kind) }))
    .filter((g) => g.list.length)
    .sort((a, b) => b.list.length - a.list.length);
  let said = '';
  return groups.filter((g, i) => !i || g.list.length > 1).slice(0, 2).map(({ kind, list }) => {
    const place = where(exercise, list, zone);
    const shown = place === said ? '' : place; // ne pas répéter le même endroit
    said = place;
    return sentence(kind, list.length, shown, { mode, heard, extras: counts.wrong });
  });
}

function sentence(kind, n, place, { mode, heard, extras }) {
  const one = n === 1;
  if (kind === 'missed') {
    return heard
      ? `Je n’ai pas entendu ${one ? 'une note' : `${n} notes`}${place} : joue-${one ? 'la' : 'les'} plus nettement, ou ralentis.`
      : `Tu as raté ${one ? 'une note' : `${n} notes`}${place} : rejoue ${place ? 'cet endroit' : 'le passage'} plus lentement.`;
  }
  if (kind === 'late') return `${one ? 'Une note est' : `${n} notes sont`} en retard sur les autres${place} : prépare tes doigts à l’avance.`;
  if (kind === 'early') return `${one ? 'Une note est' : `${n} notes sont`} en avance sur les autres${place} : ne te presse pas.`;
  if (mode === 'wait') return `Tu as appuyé à côté ${one ? 'à un endroit' : `à ${n} endroits`}${place} : repère les touches avant de jouer.`;
  return `Tu as joué ${extras === 1 ? 'une note' : 'des notes'} en trop${place} : vérifie la position de ta main.`;
}

// « , surtout à la main gauche, mesure 3 » quand les erreurs s'y concentrent, sinon rien.
function where(exercise, list, zone) {
  const inZone = (s) => zone && s.at >= zone.from && s.at <= zone.to;
  const share = (test) => list.filter(test).length / list.length;
  const hand = weakHand(exercise, list);
  const byHand = (s) => s.hand === hand;
  const tests = [];
  if (hand) tests.push(byHand);
  if (share(inZone) >= 0.6) tests.push(inZone);
  // main et mesure ne sont citées ensemble que si elles désignent bien les mêmes erreurs
  if (tests.length === 2 && share((s) => byHand(s) && inZone(s)) < 0.6) tests.shift();
  if (!tests.length) return '';
  const words = [];
  if (tests.includes(byHand)) words.push(HANDS[hand]);
  if (tests.includes(inZone)) {
    const [a, b] = [zone.from, zone.to].map((i) => exercise.measures[i].index + 1);
    words.push(a === b ? `mesure ${a}` : `mesures ${a} et ${b}`);
  }
  return `, ${list.every((s) => tests.every((t) => t(s))) ? '' : 'surtout '}${words.join(', ')}`;
}

// Main nettement plus fautive que l'autre, en tenant compte du nombre de notes de chacune.
function weakHand({ groups }, list) {
  const notes = groups.flatMap((g) => g.notes);
  const total = (hand) => notes.filter((n) => n.hand === hand).length;
  if (!total('R') || !total('L')) return null;
  const errors = (hand) => list.filter((s) => s.hand === hand).length;
  const rate = (hand) => errors(hand) / total(hand);
  for (const [hand, other] of [['R', 'L'], ['L', 'R']]) {
    if (errors(hand) / list.length >= 0.7 && rate(hand) >= 1.5 * rate(other)) return hand;
  }
  return null;
}

// Le même exercice, limité aux mesures de spot. Les objets note sont partagés avec l'original.
export function focusExercise(exercise, spot) {
  const measures = exercise.measures.filter((m) => m.startSec >= spot.fromSec && m.startSec < spot.toSec);
  if (!measures.length) return exercise;
  const locate = locator(exercise);
  const kept = (n) => measures.includes(exercise.measures[locate(n.sec)]);
  const startSec = measures[0].startSec;
  const endSec = measures.at(-1).endSec;
  const beats = exercise.beats.filter((b) => b.sec >= startSec && b.sec < endSec);
  const groups = exercise.groups.map((g) => {
    const notes = g.notes.filter(kept);
    return notes.length === g.notes.length ? g : { ...g, sec: notes[0]?.sec, pitches: [...new Set(notes.map((n) => n.pitch))], notes };
  });
  return {
    ...exercise,
    notes: exercise.notes.filter(kept),
    groups: groups.filter((g) => g.notes.length),
    beats,
    measures,
    startSec,
    endSec,
    measureSec: measures[0].endSec - startSec,
    measureBeats: beats.filter((b) => b.sec < measures[0].endSec).length || exercise.measureBeats,
  };
}
