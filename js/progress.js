// Progression : paliers de tempo, étapes acquises, révisions espacées.

export const RUNGS = [0, 0.5, 0.65, 0.8, 0.9, 1]; // 0 = mode attente
export const STREAK = 3;
const INTERVALS = [1, 2, 4, 7, 14, 30];

export const targetRung = (type) => (type === 'R' || type === 'L' ? 3 : 5);
export const rungForSpeed = (speed) => RUNGS.findLastIndex((r) => r <= speed + 1e-9);
export const emptyEntry = () => ({ rung: 0, streak: 0, streakRung: 0, masteredOn: null, reviews: 0, due: null, plays: 0 });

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
  const e = { ...(entry ?? emptyEntry()) };
  e.plays++;
  const target = targetRung(type);

  if (e.masteredOn) {
    if (rung < target || e.due > today) return e;
    if (success) {
      e.reviews = Math.min(e.reviews + 1, INTERVALS.length - 1);
      e.due = addDays(today, INTERVALS[e.reviews]);
    } else {
      e.reviews = Math.max(0, e.reviews - 1);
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
  if (e.streak >= STREAK) {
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
  const bothDone = new Set(steps.filter((s) => s.type === 'B' && mastered(s)).map((s) => s.passage));
  const seen = new Set();
  const review = [];
  const learn = [];
  for (const s of steps) {
    if (seen.has(s.key)) continue;
    if (mastered(s)) {
      if ((s.type === 'R' || s.type === 'L') && bothDone.has(s.passage)) continue;
      seen.add(s.key);
      if (progress[s.key].due <= today) review.push(s);
    } else {
      seen.add(s.key);
      if (learn.length < 2) learn.push(s);
    }
  }
  review.sort((a, b) => progress[a.key].due.localeCompare(progress[b.key].due));
  return { review: review.slice(0, 6), learn };
}

export function completion(steps, progress) {
  if (!steps.length) return 0;
  const share = (s) => {
    const e = progress[s.key];
    if (!e) return 0;
    return e.masteredOn ? 1 : e.rung / (targetRung(s.type) + 1);
  };
  return steps.reduce((sum, s) => sum + share(s), 0) / steps.length;
}
