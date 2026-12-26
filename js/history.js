// Historique de travail : temps par jour, objectif de la semaine, part apprise. Pur : ni page, ni stockage.
import { addDays } from './progress.js';

const GOAL = 4; // jours visés par semaine, avant tout réglage
const MAX_RUN = 15 * 60000; // un essai plus long, c'est un appareil oublié
const MAX_DAY = 24 * 3600000;
const MAX_COUNT = 9999;
const HARD = 6; // essais à partir desquels un passage non acquis « résiste »
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
const isId = (id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id) && !UNSAFE.has(id);
const isPart = (x) => Number.isFinite(x) && x >= 0 && x <= 1;
const isGoal = (n) => Number.isInteger(n) && n >= 1 && n <= 7;
const within = (x, max) => (Number.isFinite(x) && x > 0 ? Math.min(Math.round(x), max) : 0);
const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);
export const isDay = (x) => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x) && !Number.isNaN(Date.parse(`${x}T00:00:00Z`)) && addDays(x, 0) === x;
const isRecent = (x) => isDay(x) && x >= '2000' && x < '2100';

export const emptyHistory = () => ({ goal: GOAL, days: {}, learned: {} });

// ---------- écriture ----------

export function addRun(history, { day, ms, success, mastered, reviewed, songId, learned }) {
  const next = { ...history, days: { ...history.days }, learned: { ...history.learned } };
  if (!isRecent(day)) return next;
  const d = own(next.days, day) ?? { ms: 0, plays: 0, wins: 0, mastered: 0, reviewed: 0 };
  next.days[day] = {
    ms: Math.min(d.ms + within(ms, MAX_RUN), MAX_DAY),
    plays: d.plays + 1,
    wins: d.wins + (success ? 1 : 0),
    mastered: d.mastered + (mastered ? 1 : 0),
    reviewed: d.reviewed + (reviewed ? 1 : 0),
  };
  if (isId(songId) && isPart(learned)) next.learned[songId] = { ...own(next.learned, songId), [day]: Math.round(learned * 1000) / 1000 };
  return next;
}

export const setGoal = (history, n) => ({ ...history, goal: isGoal(n) ? n : history.goal });

// ---------- semaines, du lundi au dimanche ----------

const mondayOf = (day) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const toMinutes = (ms) => (ms > 0 ? Math.max(1, Math.round(ms / 60000)) : 0);

// Pour chaque jour, « when » vaut past, today ou future. Un jour daté du futur (horloge déréglée) ne compte pas encore.
export function week(history, today) {
  const start = mondayOf(today);
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(start, i);
    const d = day <= today ? own(history.days, day) : undefined;
    return { day, ms: d?.ms ?? 0, minutes: toMinutes(d?.ms), played: d?.plays > 0, when: day < today ? 'past' : day === today ? 'today' : 'future' };
  });
  const played = days.filter((d) => d.played).length;
  return { start, days, played, goal: history.goal, kept: played >= history.goal, minutes: toMinutes(days.reduce((sum, d) => sum + d.ms, 0)) };
}

const weekBefore = (history, today, n) => week(history, n ? addDays(mondayOf(today), 6 - 7 * n) : today);

export function weeksKept(history, today) {
  let kept = weekBefore(history, today, 0).kept ? 1 : 0;
  for (let n = 1; weekBefore(history, today, n).kept; n++) kept++;
  return kept;
}

// De la plus ancienne à la semaine en cours.
export function lastWeeks(history, today, n = 8) {
  return Array.from({ length: n }, (_, i) => {
    const { start, played, minutes, kept } = weekBefore(history, today, n - 1 - i);
    return { start, played, minutes, kept };
  });
}

// ---------- morceaux ----------

export const learnedCurve = (history, songId) => Object.entries(own(history.learned, songId) ?? {})
  .map(([day, value]) => ({ day, value }))
  .sort((a, b) => a.day.localeCompare(b.day));

// Chaque étape renvoyée porte en plus son nombre d'essais. Deux passages identiques partagent leur clé : on n'en garde qu'un.
export function hardSteps(steps, progress, max = 3) {
  const seen = new Set();
  return steps
    .filter((s) => {
      const e = progress[s.key];
      if (seen.has(s.key) || !e || e.masteredOn || !(e.plays >= HARD)) return false;
      return seen.add(s.key);
    })
    .map((s) => ({ ...s, plays: progress[s.key].plays }))
    .sort((a, b) => b.plays - a.plays)
    .slice(0, max);
}

// ---------- contenu non sûr et fusion ----------

const rebuild = (object, keep) => Object.fromEntries(Object.entries(isObject(object) ? object : {})
  .map(([key, value]) => [key, keep(key, value)])
  .filter(([, value]) => value !== undefined));

export function cleanHistory(raw) {
  if (!isObject(raw)) return emptyHistory();
  return {
    goal: isGoal(raw.goal) ? raw.goal : GOAL,
    days: rebuild(raw.days, (day, d) => {
      if (!isRecent(day) || !isObject(d)) return undefined;
      const plays = within(d.plays, MAX_COUNT);
      if (!plays) return undefined;
      return { ms: within(d.ms, MAX_DAY), plays, wins: within(d.wins, plays), mastered: within(d.mastered, plays), reviewed: within(d.reviewed, plays) };
    }),
    learned: rebuild(raw.learned, (id, curve) => {
      if (!isId(id)) return undefined;
      const points = rebuild(curve, (day, part) => (isRecent(day) && isPart(part) ? part : undefined));
      return Object.keys(points).length ? points : undefined;
    }),
  };
}

const mergeKeys = (a, b, join) => rebuild({ ...a, ...b }, (key) => {
  const [x, y] = [own(a, key), own(b, key)];
  return x === undefined ? y : y === undefined ? x : join(x, y);
});
const highest = (a, b) => mergeKeys(a, b, Math.max);

// Un objectif réglé l'emporte sur celui de départ ; entre deux réglages, le plus grand, pour que l'ordre ne change rien.
export function mergeHistory(a, b) {
  const [x, y] = [cleanHistory(a), cleanHistory(b)];
  return {
    goal: x.goal === GOAL ? y.goal : y.goal === GOAL ? x.goal : Math.max(x.goal, y.goal),
    days: mergeKeys(x.days, y.days, highest),
    learned: mergeKeys(x.learned, y.learned, highest),
  };
}
