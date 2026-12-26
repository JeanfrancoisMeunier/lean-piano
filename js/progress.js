// Progression : paliers de tempo, étapes acquises, révisions espacées.

export const RUNGS = [0, 0.35, 0.5, 0.65, 0.8, 0.9, 1]; // 0 = mode attente
export const STREAK = 3;
const INTERVALS = [1, 2, 4, 7, 14, 30];

const LONG_SHARE = 0.1; // part des sections et du morceau entier dans le pourcentage appris

// S (section) et M (morceau entier) sont longs à jouer : moins de répétitions, et pas de mode attente.
const isLong = (type) => type === 'S' || type === 'M';
export const targetRung = (type) => RUNGS.indexOf(type === 'R' || type === 'L' ? 0.8 : 1);
export const startRung = (type) => (isLong(type) ? RUNGS.indexOf(0.5) : 0);
export const streakFor = (type) => (isLong(type) ? 2 : STREAK);
export const rungForSpeed = (speed) => RUNGS.findLastIndex((r) => r <= speed + 1e-9);
export const emptyEntry = (type) => ({ rung: startRung(type), streak: 0, streakRung: 0, masteredOn: null, reviews: 0, due: null, plays: 0 });

export function dayString(date = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function record(entry, type, { rung, success }, today) {
  const e = { ...(entry ?? emptyEntry(type)) };
  e.plays++;
  const target = targetRung(type);

  if (e.masteredOn) {
    if (rung < target || e.due > today) return e;
    if (success) {
      e.reviews = Math.min(e.reviews + 1, INTERVALS.length - 1);
      e.due = addDays(today, INTERVALS[e.reviews]);
    } else if (e.failedOn !== today) {
      // plusieurs essais ratés le même jour ne comptent qu'une fois
      e.reviews = Math.max(0, e.reviews - 1);
      e.failedOn = today;
    }
    return e;
  }

  if (rung < e.rung) return e;
  if (!success) {
    e.streak = 0;
    return e;
  }
  e.streakRung = e.streak ? Math.min(e.streakRung, rung) : rung;
  e.streak++;
  if (e.streak >= streakFor(type)) {
    e.streak = 0;
    if (e.streakRung >= target) {
      e.rung = target;
      e.masteredOn = today;
      e.due = addDays(today, INTERVALS[0]);
    } else {
      e.rung = e.streakRung + 1;
    }
  }
  return e;
}

export function dailyPlan(steps, progress, today) {
  const mastered = (s) => Boolean(progress[s.key]?.masteredOn);
  const whole = steps.find((s) => s.type === 'M' && mastered(s));
  if (whole) return { review: progress[whole.key].due <= today ? [whole] : [], learn: [] };

  const bothDone = new Set(steps.filter((s) => s.type === 'B' && mastered(s)).map((s) => s.passage));
  const sections = steps.filter((s) => s.type === 'S' && mastered(s));
  const covered = new Set(steps
    .filter((s) => !isLong(s.type) && sections.some((x) => (s.from ?? s.passage) >= x.from && s.passage <= x.passage))
    .map((s) => s.key));
  const seen = new Set();
  const review = [];
  const long = [];
  const short = [];
  for (const s of steps) {
    if (seen.has(s.key)) continue;
    if (mastered(s)) {
      if (covered.has(s.key)) continue;
      if ((s.type === 'R' || s.type === 'L') && bothDone.has(s.passage)) continue;
      seen.add(s.key);
      if (progress[s.key].due <= today) review.push(s);
    } else {
      seen.add(s.key);
      if (!isLong(s.type)) short.push(s);
      else if ((s.needs ?? []).every((key) => progress[key]?.masteredOn)) long.push(s);
    }
  }
  review.sort((a, b) => progress[a.key].due.localeCompare(progress[b.key].due));
  return { review: review.slice(0, 6), learn: [...long, ...short].slice(0, 2) };
}

// Les étapes longues pèsent au plus 10 % ; le morceau entier acquis vaut 100 %.
export function completion(steps, progress) {
  if (steps.some((s) => s.type === 'M' && progress[s.key]?.masteredOn)) return 1;
  const share = (s) => {
    const e = progress[s.key];
    if (!e) return 0;
    const start = startRung(s.type);
    return e.masteredOn ? 1 : Math.max(0, e.rung - start) / (targetRung(s.type) + 1 - start);
  };
  const average = (list) => list.reduce((sum, s) => sum + share(s), 0) / list.length;
  const long = steps.filter((s) => isLong(s.type));
  const short = steps.filter((s) => !isLong(s.type));
  if (!long.length || !short.length) return steps.length ? average(steps) : 0;
  const weight = Math.min(LONG_SHARE, long.length / steps.length);
  return (1 - weight) * average(short) + weight * average(long);
}
