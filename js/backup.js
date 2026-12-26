// Sauvegarde dans un fichier : morceaux, progression et réglages, à restaurer sur n'importe quel appareil.
import { RUNGS, dayString, addDays, emptyEntry, completion } from './progress.js';
import { getPassages, allSteps } from './song.js';
import { longSteps } from './sections.js';
import { isDay, emptyHistory, cleanHistory, mergeHistory } from './history.js';

const APP = 'lean-piano';
const FORMAT = 1;
const DEVICE_ONLY = new Set(['mic', 'micDelay', 'zoom', 'savedAt']); // propres à chaque appareil
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
const isCount = (x) => Number.isSafeInteger(x) && x >= 0;
const increasing = (list) => list.every((x, i) => !i || x > list[i - 1]);

// Reconstruit un objet clé par clé ; « keep » renvoie undefined pour écarter une valeur.
const rebuild = (object, keep) => Object.fromEntries(Object.entries(isObject(object) ? object : {})
  .filter(([key]) => !UNSAFE.has(key))
  .map(([key, value]) => [key, keep(value, key)])
  .filter(([, value]) => value !== undefined));

export function makeBackup({ songs, progress, settings, history }, now = new Date()) {
  return {
    app: APP,
    format: FORMAT,
    rungs: [...RUNGS],
    savedAt: now.toISOString(),
    songs,
    progress,
    settings: rebuild(settings, (value, key) => (DEVICE_ONLY.has(key) ? undefined : value)),
    ...(history && { history }),
  };
}

// ---------- lecture ----------

const NOT_A_BACKUP = "Ce fichier n'est pas une sauvegarde de Lean Piano.";
const BROKEN = 'Cette sauvegarde est incomplète ou abîmée.';
const TOO_NEW = "Cette sauvegarde vient d'une version plus récente de Lean Piano. Recharge la page, puis réessaie.";

// « ignored » compte les morceaux illisibles laissés de côté ; il est absent quand tout est bon.
export function readBackup(text) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(/^\s*\{\s*"app"\s*:\s*"lean-piano"/.test(text) ? BROKEN : NOT_A_BACKUP);
  }
  if (!isObject(data) || data.app !== APP) throw new Error(NOT_A_BACKUP);
  if (data.format > FORMAT) throw new Error(TOO_NEW);
  if (data.format !== FORMAT || !Array.isArray(data.songs) || !isObject(data.progress) || !validRungs(data.rungs)) throw new Error(BROKEN);

  const songs = new Map();
  let ignored = 0;
  for (const raw of data.songs) {
    const song = readSong(raw);
    if (!song) ignored++;
    else if (!songs.has(song.id)) songs.set(song.id, song);
  }
  const progress = rebuild(data.progress, (entries, id) => {
    if (!isId(id) || !isObject(entries)) return undefined;
    return rebuild(entries, (e, key) => (/^[RLBESM]:/.test(key) ? readEntry(e, data.rungs) : undefined));
  });
  if (ignored && !songs.size) throw new Error(BROKEN);
  return {
    app: APP,
    format: FORMAT,
    rungs: data.rungs,
    savedAt: typeof data.savedAt === 'string' && !Number.isNaN(Date.parse(data.savedAt)) ? data.savedAt : null,
    songs: [...songs.values()],
    progress,
    settings: rebuild(data.settings, (v, key) => (!DEVICE_ONLY.has(key) && ['boolean', 'number', 'string'].includes(typeof v) ? v : undefined)),
    ...(isObject(data.history) && { history: cleanHistory(data.history) }), // absent des anciennes sauvegardes
    ...(ignored && { ignored }),
  };
}

const validRungs = (r) => Array.isArray(r) && r[0] === 0 && r.every(Number.isFinite) && increasing(r);

// L'identifiant sert de clé de rangement et d'adresse de page.
const isId = (id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id) && !UNSAFE.has(id);

function readSong(s) {
  if (!isObject(s) || !isId(s.id) || typeof s.name !== 'string' || !isCount(s.ppq) || !s.ppq) return null;
  if (![s.tempos, s.measures, s.notes, s.starts].every((list) => Array.isArray(list) && list.length)) return null;

  const tempoOk = (t, i) => isObject(t) && isCount(t.tick) && Number.isFinite(t.us) && t.us > 0
    && (i ? t.tick >= s.tempos[i - 1].tick : t.tick === 0);
  const measureOk = (m, i) => isObject(m) && isCount(m.start) && isCount(m.end) && m.end > m.start
    && m.start === (i ? s.measures[i - 1].end : 0)
    && Number.isFinite(m.num) && m.num > 0 && Number.isFinite(m.den) && m.den > 0
    && ((m.end - m.start) * m.den) / (s.ppq * 4) <= 1000; // le métronome compte chaque temps
  const noteOk = (n) => isObject(n) && isCount(n.tick) && isCount(n.dur) && n.dur > 0
    && Number.isInteger(n.pitch) && n.pitch >= 21 && n.pitch <= 108 && (n.hand === 'R' || n.hand === 'L');
  const startsOk = s.starts[0] === 0 && s.starts.every((m) => isCount(m) && m < s.measures.length) && increasing(s.starts);
  if (!s.tempos.every(tempoOk) || !s.measures.every(measureOk) || !s.notes.every(noteOk) || !startsOk) return null;

  const song = {
    id: s.id,
    name: s.name,
    ppq: s.ppq,
    flats: s.flats === true,
    tempos: s.tempos.map(({ tick, us }) => ({ tick, us })),
    measures: s.measures.map(({ start, end, num, den }) => ({ start, end, num, den })),
    notes: s.notes.map(readNote).sort((a, b) => a.tick - b.tick || a.pitch - b.pitch),
    starts: [...s.starts],
    warnings: Array.isArray(s.warnings) ? s.warnings.filter((w) => typeof w === 'string') : [],
  };
  if (isObject(s.fingers)) song.fingers = rebuild(s.fingers, (f) => (Number.isInteger(f) && f >= 1 && f <= 5 ? f : undefined));
  return song;
}

function readNote({ tick, dur, pitch, vel, hand, ring }) {
  const note = { tick, dur, pitch, vel: Number.isInteger(vel) && vel >= 1 && vel <= 127 ? vel : 64, hand };
  if (isCount(ring) && ring > tick + dur) note.ring = ring;
  return note;
}

function readEntry(raw, rungs) {
  if (!isObject(raw)) return undefined;
  const { rung, streak, streakRung, masteredOn, reviews, due, plays } = { ...emptyEntry(), ...raw };
  if (![rung, streak, streakRung, reviews, plays].every(isCount) || rung >= rungs.length || streakRung >= rungs.length) return undefined;
  if (masteredOn === null) return { rung, streak, streakRung, masteredOn, reviews, due: null, plays };
  if (!isDay(masteredOn) || !isDay(due)) return undefined;
  const latest = addDays(dayString(), 31); // aucune révision n'est prévue plus loin
  return { rung, streak, streakRung, masteredOn, reviews, due: due > latest ? latest : due, plays };
}

// ---------- fusion ----------

// Du critère le plus important au moins important. Les derniers ne servent qu'à départager toujours pareil.
const rank = (e) => (e.masteredOn
  ? [1, e.reviews, e.due ?? '', e.plays, e.masteredOn, e.rung, e.streak, e.streakRung]
  : [0, e.rung, e.streak, e.plays, e.streakRung, e.reviews]);

function compare(a, b) {
  const x = rank(a);
  const y = rank(b);
  const i = x.findIndex((v, k) => v !== y[k]);
  return i < 0 ? 0 : x[i] > y[i] ? 1 : -1;
}

const further = (a, b) => (!isObject(a) ? b : !isObject(b) || compare(a, b) >= 0 ? a : b);
const own = (object, key) => (isObject(object) && Object.hasOwn(object, key) ? object[key] : undefined);

export function mergeProgress(mine, theirs) {
  return rebuild({ ...mine, ...theirs }, (_, key) => further(own(mine, key), own(theirs, key)));
}

export function convertRungs(progress, fromRungs, toRungs) {
  const convert = (rung) => {
    const speed = fromRungs[Math.min(rung, fromRungs.length - 1)] ?? 0;
    return Math.max(0, toRungs.findLastIndex((r) => r <= speed + 1e-9));
  };
  return rebuild(progress, (e) => (isObject(e) ? { ...e, rung: convert(e.rung), streakRung: convert(e.streakRung) } : undefined));
}

export function mergeBackup(current, backup) {
  const songs = new Map(current.songs.map((s) => [s.id, s]));
  const progress = rebuild(current.progress, (p) => p);
  const changed = new Set();
  let added = 0;

  for (const song of backup.songs) {
    const mine = songs.get(song.id);
    if (!mine) {
      songs.set(song.id, song);
      added++;
    } else if (Object.keys(song.fingers ?? {}).some((key) => !Object.hasOwn(mine.fingers ?? {}, key))) {
      songs.set(song.id, { ...mine, fingers: { ...song.fingers, ...mine.fingers } });
      changed.add(song.id);
    }
  }
  // La progression d'un morceau absent est gardée : elle resservira si son fichier MIDI est importé.
  for (const [id, entries] of Object.entries(backup.progress)) {
    if (UNSAFE.has(id)) continue;
    const mine = own(progress, id);
    const merged = mergeProgress(mine, convertRungs(entries, backup.rungs, RUNGS));
    if (Object.keys(merged).some((key) => merged[key] !== own(mine, key))) changed.add(id);
    progress[id] = merged;
  }
  // La progression dépend du découpage : on garde celui des deux qui montre le plus d'acquis.
  for (const song of backup.songs) {
    const mine = songs.get(song.id);
    if (mine === song || song.starts.join() === mine.starts.join() || song.starts.at(-1) >= mine.measures.length) continue;
    const learned = (starts) => {
      const passages = getPassages({ ...mine, starts });
      return completion([...allSteps(passages), ...longSteps({ ...mine, starts }, passages)], progress[song.id] ?? {});
    };
    if (learned(song.starts) > learned(mine.starts)) {
      songs.set(song.id, { ...mine, starts: song.starts });
      changed.add(song.id);
    }
  }
  const updated = current.songs.filter((s) => changed.has(s.id)).length;
  const known = current.history || backup.history;
  return { songs: [...songs.values()], progress, added, updated, ...(known && { history: restoreHistory(current.history, backup.history) }) };
}

// Un objectif réglé sur cet appareil n'est pas remplacé par celui d'une sauvegarde.
function restoreHistory(mine, theirs) {
  const { goal } = cleanHistory(mine);
  const merged = mergeHistory(mine, theirs);
  return goal === emptyHistory().goal ? merged : { ...merged, goal };
}

// ---------- fichier ----------

export const backupFileName = (now = new Date()) => `${APP}-${dayString(now)}.json`;

export async function shareOrDownload(backup, fileName) {
  const file = new File([JSON.stringify(backup)], fileName, { type: 'application/json' });
  if (/Android/.test(navigator.userAgent)) {
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return 'shared';
      }
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'downloaded';
}
