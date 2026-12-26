// Morceaux dans IndexedDB, progression et réglages dans localStorage. Rien ne quitte l'appareil.
import { convertRungs } from './backup.js';
import { RUNGS } from './progress.js';
import { cleanHistory } from './history.js';

let opening;
function db() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('lean-piano', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('songs', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run(mode, action) {
  const store = (await db()).transaction('songs', mode).objectStore('songs');
  return new Promise((resolve, reject) => {
    const req = action(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const listSongs = () => run('readonly', (s) => s.getAll());
export const getSong = (id) => run('readonly', (s) => s.get(id));
export const saveSong = (song) => run('readwrite', (s) => s.put(song));
// Relit le morceau avant de le changer : un autre onglet a pu le modifier entre-temps.
export async function updateSong(id, change) {
  const store = (await db()).transaction('songs', 'readwrite').objectStore('songs');
  return new Promise((resolve, reject) => {
    const req = store.get(id);
    let next;
    req.onsuccess = () => {
      try {
        if (!req.result) throw new Error("Ce morceau n'est plus sur cet appareil.");
        next = change(req.result);
        store.put(next);
      } catch (e) {
        reject(e);
      }
    };
    store.transaction.oncomplete = () => resolve(next);
    store.transaction.onerror = store.transaction.onabort = () => reject(store.transaction.error);
  });
}
export async function deleteSong(id) {
  await run('readwrite', (s) => s.delete(id));
  localStorage.removeItem(keyOf(id));
  localStorage.removeItem(oldKeyOf(id));
  const history = getHistory();
  if (history.learned[id]) {
    delete history.learned[id]; // les jours joués, eux, restent
    saveHistory(history);
  }
}

const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};

// Chaque progression est rangée avec sa liste de paliers : si la liste change, on retrouve le bon tempo à la lecture.
// L'ancien format (sans liste) n'est jamais modifié ; il sert de copie de secours.
const keyOf = (id) => `lean-piano:steps:${id}`;
const oldKeyOf = (id) => `lean-piano:progress:${id}`;
export function getProgress(id) {
  const kept = read(keyOf(id), null);
  if (kept?.steps && Array.isArray(kept.rungs)) return convertRungs(kept.steps, kept.rungs, RUNGS);
  return convertRungs(read(oldKeyOf(id), {}), read('lean-piano:rungs', [0, 0.5, 0.65, 0.8, 0.9, 1]), RUNGS);
}
export const saveProgress = (id, steps) => localStorage.setItem(keyOf(id), JSON.stringify({ rungs: RUNGS, steps }));
export const getSettings = () => ({ metronome: true, otherHand: true, zoom: null, fingers: true, savedAt: null, mic: false, micDelay: 40, ...read('lean-piano:settings', {}) });
export const saveSettings = (s) => localStorage.setItem('lean-piano:settings', JSON.stringify(s));
export const getHistory = () => cleanHistory(read('lean-piano:history', null));
export const saveHistory = (h) => localStorage.setItem('lean-piano:history', JSON.stringify(h));
