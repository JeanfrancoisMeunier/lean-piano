// Morceaux dans IndexedDB, progression et réglages dans localStorage. Rien ne quitte l'appareil.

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
export async function deleteSong(id) {
  await run('readwrite', (s) => s.delete(id));
  localStorage.removeItem(`lean-piano:progress:${id}`);
}

const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
export const getProgress = (id) => read(`lean-piano:progress:${id}`, {});
export const saveProgress = (id, p) => localStorage.setItem(`lean-piano:progress:${id}`, JSON.stringify(p));
export const getSettings = () => ({ metronome: true, otherHand: true, zoom: null, mic: false, micDelay: 40, ...read('lean-piano:settings', {}) });
export const saveSettings = (s) => localStorage.setItem('lean-piano:settings', JSON.stringify(s));
