// Jouer plus long : des sections de 3 à 5 passages (S), puis le morceau entier (M).

import { makeClock, stepsFor } from './song.js';

const MIN = 3;
const MAX = 5;
const METER_COST = 4; // enjamber un changement de mesure coûte plus cher que n'importe quelle taille de section
const TEMPO_COST = 5; // par unité de log : une rupture de 25 % pèse autant qu'un passage de plus ou de moins

export function longSteps(song, passages) {
  const last = passages.length - 1;
  if (last < 1) return [];
  const sections = passages.length < MIN ? [] : cutSections(song, passages)
    .filter(([from, to]) => to - from < last) // une section unique ferait doublon avec le morceau entier
    .filter(([from, to]) => passages.slice(from, to + 1).some((p) => p.sigR || p.sigL))
    .map(([from, to]) => longStep('S', `${passages[from].first}-${passages[to].last}`, from, to, partNeeds(passages, from, to)));
  const needs = sections.length ? sections.map((s) => s.key) : partNeeds(passages, 0, last);
  return [...sections, longStep('M', 'tout', 0, last, needs)];
}

// La clé repose sur les mesures, pas sur les passages : couper un passage ne fait pas perdre une section acquise.
function longStep(type, name, from, to, needs) {
  return { type, key: `${type}:${name}`, passage: to, from, needs: [...new Set(needs)] };
}

function linkNeeds(passages, from, to) {
  const keys = [];
  for (let i = from + 1; i <= to; i++) {
    for (const s of stepsFor(passages, i)) if (s.type === 'E') keys.push(s.key);
  }
  return keys;
}

function partNeeds(passages, from, to) {
  const keys = [];
  for (let i = from; i <= to; i++) {
    const own = stepsFor(passages, i).filter((s) => s.type !== 'E');
    const both = own.filter((s) => s.type === 'B');
    keys.push(...(both.length ? both : own).map((s) => s.key));
  }
  return [...keys, ...linkNeeds(passages, from, to)];
}

// Le découpage le moins coûteux : sections proches de 4 passages, coupées là où la mesure ou le tempo change.
function cutSections(song, passages) {
  const inside = breakCosts(song, passages);
  const best = [{ cost: 0, cuts: [] }]; // best[n] : meilleur découpage des n premiers passages
  for (let end = MIN; end <= passages.length; end++) {
    for (let size = MIN; size <= MAX; size++) {
      const from = end - size;
      const before = best[from];
      if (!before) continue;
      let cost = before.cost + Math.abs(size - 4);
      for (let i = from + 1; i < end; i++) cost += inside[i];
      if (!best[end] || cost < best[end].cost - 1e-9) best[end] = { cost, cuts: [...before.cuts, [from, end - 1]] };
    }
  }
  return best[passages.length].cuts;
}

// Pour chaque passage, ce qu'il en coûte de ne pas couper juste avant lui.
function breakCosts(song, passages) {
  const clock = makeClock(song);
  const pace = passages.map((p) => (clock(p.endTick) - clock(p.startTick)) / (p.endTick - p.startTick));
  return passages.map((p, i) => {
    if (!i) return 0;
    const a = song.measures[passages[i - 1].last];
    const b = song.measures[p.first];
    const meter = a.num !== b.num || a.den !== b.den ? METER_COST : 0;
    return meter + TEMPO_COST * Math.min(0.5, Math.abs(Math.log(pace[i] / pace[i - 1])));
  });
}
