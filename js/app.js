import { h } from './dom.js';
import { parseMidi } from './midi.js';
import { buildSong, getPassages, allSteps, stepsFor, splitPassage, mergePassage, makeClock, buildExercise } from './song.js';
import { Session } from './session.js';
import { longSteps } from './sections.js';
import { RUNGS, streakFor, startRung, targetRung, rungForSpeed, emptyEntry, record, dailyPlan, completion, dayString } from './progress.js';
import { analyseRun, focusExercise } from './feedback.js';
import { drawErrorMap } from './errormap.js';
import { fingersFor, fingerKey, setFinger } from './fingering.js';
import { makeBackup, readBackup, mergeBackup, backupFileName, shareOrDownload } from './backup.js';
import { addRun, setGoal, hardSteps } from './history.js';
import { progressView, weekStrip } from './progressview.js';
import { catalogueBox, loadPiece, songId } from './catalogue.js';
import * as store from './store.js';
import * as audio from './audio.js';
import { Piano, supported } from './piano.js';
import { Mic, supported as micSupported } from './mic.js';
import { Roll, zoomRange, noteName } from './roll.js';

const app = document.getElementById('app');
const HANDS = { R: 'Main droite', L: 'Main gauche', B: 'Deux mains', E: 'Enchaîner', S: 'Section', M: 'Morceau entier' };

// ---------- petits outils ----------

let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 6000);
}

const percent = (x) => `${Math.round(x * 100)} %`;
const time = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const rungLabel = (r) => (r === 0 ? 'mode attente' : `rythme à ${percent(RUNGS[r])}`);
const measures = (p) => (p.first === p.last ? `mesure ${p.first + 1}` : `mesures ${p.first + 1} ${p.last - p.first === 1 ? 'et' : 'à'} ${p.last + 1}`);
const songSteps = (song, passages) => [...allSteps(passages), ...longSteps(song, passages)];
const place = (s) => {
  if (s.type === 'M') return 'Du début à la fin';
  if (s.type === 'S') return `Passages ${s.from + 1} à ${s.passage + 1}`;
  if (s.type === 'E') return `Passages ${s.from + 1} et ${s.passage + 1}`;
  return `Passage ${s.passage + 1}`;
};
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const link = (id, step) => `#/${id}${step ? `/${step.passage}/${step.type}` : ''}`;

// ---------- piano ----------

let view = null; // écran d'exercice en cours
const piano = new Piano({
  onNote: (pitch, on, at) => view?.key(pitch, on, at),
  onChange: () => {
    for (const el of document.querySelectorAll('.piano-chip')) el.replaceWith(pianoChip());
    view?.pianoChanged();
  },
});

function pianoChip() {
  if (piano.connected) return h('span', { className: 'piano-chip on' }, `Piano connecté : ${piano.name}`);
  if (!supported) return h('span', { className: 'piano-chip' }, 'Piano : utilise Chrome ou Edge pour le connecter');
  return h('button', { className: 'piano-chip', onclick: connectPiano }, 'Connecter le piano');
}

async function connectPiano() {
  await piano.connect();
  if (piano.denied) toast("L'accès au piano est refusé. Autorise les appareils MIDI dans les réglages du site, puis recharge la page.");
  else if (!piano.connected) toast("Aucun piano trouvé. Allume le P-45, branche son port USB TO HOST, et ferme les autres logiciels de musique.");
}

// ---------- navigation ----------

let token = 0;
async function route() {
  const mine = ++token;
  view?.close();
  view = null;
  const [, id, passage, type] = location.hash.split('/');
  if (id === 'progres') {
    const songs = await sortedSongs();
    if (mine !== token) return;
    window.scrollTo(0, 0);
    return showProgress(songs);
  }
  const song = id ? await store.getSong(id) : null;
  if (mine !== token) return;
  window.scrollTo(0, 0);
  if (!song) return showSongs();
  const step = type && songSteps(song, getPassages(song)).find((s) => s.type === type && s.passage === Number(passage));
  if (step) view = new Practice(song, step);
  else showSong(song);
}

function header(...content) {
  return h('header', { className: 'top' }, h('div', { className: 'crumbs' }, content), pianoChip());
}

// ---------- écran : morceaux ----------

const sortedSongs = async () => (await store.listSongs()).sort((a, b) => a.name.localeCompare(b.name));

async function showSongs() {
  const songs = await sortedSongs();
  const input = h('input', {
    type: 'file',
    // le sélecteur d'Android grise souvent les .mid quand on filtre par type
    accept: /Android/.test(navigator.userAgent) ? '' : '.mid,.midi,audio/midi',
    hidden: true, onchange: () => input.files[0] && importFile(input.files[0]) });
  const drop = h('button', { className: `drop${songs.length ? ' small' : ''}`, onclick: () => input.click() },
    h('strong', {}, songs.length ? 'Ajouter un morceau' : 'Choisis un fichier MIDI'),
    h('span', {}, songs.length ? 'fichier .mid' : 'Il sera découpé en courts passages, à apprendre une main après l’autre.'));

  app.replaceChildren(
    header(h('h1', {}, 'Lean Piano')),
    h('main', { className: 'page' },
      songs.length > 0 && h('section', { className: 'rhythm' },
        weekStrip({ history: store.getHistory(), today: dayString() }),
        h('a', { href: '#/progres' }, 'Voir ma progression')),
      songs.length > 0 && h('ul', { className: 'songs' }, songs.map((song) => {
        const done = completion(songSteps(song, getPassages(song)), store.getProgress(song.id));
        return h('li', {},
          h('a', { href: link(song.id) },
            h('strong', {}, song.name),
            h('span', { className: 'bar' }, h('i', { style: `width:${done * 100}%` })),
            h('span', { className: 'quiet' }, `${percent(done)} appris`)),
          h('button', {
            className: 'text',
            ariaLabel: `Supprimer ${song.name}`,
            onclick: async () => {
              if (!confirm(`Supprimer « ${song.name} » et toute sa progression ?`)) return;
              await store.deleteSong(song.id);
              showSongs();
            },
          }, 'Supprimer'));
      })),
      drop, input,
      catalogueBox({ have: new Set(songs.map((s) => s.id)), open: !songs.length, href: link, onAdd: addPiece }),
      backupBox(songs),
      h('p', { className: 'quiet credit' }, 'Sons de piano : ',
        h('a', { href: 'https://archive.org/details/SalamanderGrandPianoV3' }, 'Salamander Grand Piano'), ', Alexander Holm, ',
        h('a', { href: 'https://creativecommons.org/licenses/by/3.0/deed.fr' }, 'CC BY 3.0'), ' (sons raccourcis et adaptés).'),
      h('p', { className: 'quiet credit' }, '© 2026 Lean Piano. Tous droits réservés, sauf les sons et les morceaux du catalogue.')),
  );
}

async function addPiece(piece) {
  try {
    // un autre onglet a pu l'ajouter : on ne touche pas à son découpage ni à ses doigtés
    if (!(await store.getSong(songId(piece)))) await store.saveSong(await loadPiece(piece));
    location.hash = link(songId(piece));
  } catch {
    toast("Ce morceau n'a pas pu être ajouté. Vérifie ta connexion, puis réessaie.");
  }
}

// La progression ne vit que dans ce navigateur : un fichier la met à l'abri ou la porte sur un autre appareil.
function backupBox(songs) {
  const { savedAt } = store.getSettings();
  const input = h('input', { type: 'file', accept: /Android/.test(navigator.userAgent) ? '' : '.json,application/json', hidden: true,
    onchange: () => input.files[0] && restore(input.files[0]) });
  return h('section', { className: 'backup' },
    h('h2', {}, 'Sauvegarde'),
    h('p', { className: 'quiet' }, 'Tes morceaux et ta progression restent sur cet appareil. Un fichier de sauvegarde les protège, et permet de continuer sur un autre.'),
    h('div', { className: 'chips' },
      songs.length > 0 && h('button', { onclick: () => save(songs) }, 'Enregistrer une sauvegarde'),
      h('button', { onclick: () => input.click() }, 'Restaurer une sauvegarde'), input),
    songs.length > 0 && h('p', { className: 'quiet' }, savedAt
      ? `Dernière sauvegarde : ${new Date(savedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}.`
      : 'Aucune sauvegarde pour le moment.'));
}

async function save(songs) {
  const settings = store.getSettings();
  const progress = Object.fromEntries(songs.map((s) => [s.id, store.getProgress(s.id)]));
  const now = new Date();
  try {
    const how = await shareOrDownload(makeBackup({ songs, progress, settings, history: store.getHistory() }, now), backupFileName(now));
    if (how === 'cancelled') return;
    store.saveSettings({ ...settings, savedAt: now.toISOString() });
    toast(how === 'shared' ? 'Sauvegarde envoyée.' : 'Sauvegarde enregistrée dans tes téléchargements.');
    if (!view) route();
  } catch {
    toast("La sauvegarde n'a pas pu être créée. Réessaie.");
  }
}

async function restore(file) {
  try {
    const backup = readBackup(await file.text());
    const songs = await store.listSongs();
    const ids = [...songs.map((s) => s.id), ...Object.keys(backup.progress)];
    const progress = Object.fromEntries(ids.map((id) => [id, store.getProgress(id)]));
    const merged = mergeBackup({ songs, progress, history: store.getHistory() }, backup);
    for (const song of merged.songs) await store.saveSong(song);
    for (const [id, p] of Object.entries(merged.progress)) store.saveProgress(id, p);
    if (merged.history) store.saveHistory(merged.history);
    if (!songs.length) {
      // appareil neuf : on reprend aussi les réglages
      const kept = Object.entries(backup.settings).filter(([k, v]) => ['metronome', 'otherHand', 'fingers'].includes(k) && typeof v === 'boolean');
      store.saveSettings({ ...store.getSettings(), ...Object.fromEntries(kept) });
    }
    toast([
      'Sauvegarde restaurée.',
      merged.added && `${merged.added} ${merged.added > 1 ? 'morceaux ajoutés' : 'morceau ajouté'}.`,
      'La progression la plus avancée est gardée.',
      backup.ignored && `${backup.ignored} ${backup.ignored > 1 ? 'morceaux illisibles ont été laissés' : 'morceau illisible a été laissé'} de côté.`,
    ].filter(Boolean).join(' '));
    if (!view) route();
  } catch (e) {
    toast(e.message);
  }
}

async function importFile(file) {
  if (/\.json$/i.test(file.name)) return restore(file);
  try {
    const bytes = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const id = [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const known = await store.getSong(id);
    if (known) {
      // relire le fichier apporte les nouveautés (la pédale, par exemple) sans toucher au découpage
      const { notes } = buildSong(parseMidi(bytes), known);
      await store.saveSong({ ...known, notes });
      toast('Ce morceau était déjà là : ta progression est conservée.');
    } else {
      const song = buildSong(parseMidi(bytes), { id, name: file.name.replace(/\.midi?$/i, '') });
      await store.saveSong(song);
      if (song.warnings.length) toast(song.warnings.join(' '));
    }
    if (location.hash === link(id)) route();
    else location.hash = link(id);
  } catch (e) {
    toast(e.message);
  }
}

addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files[0];
  if (file) importFile(file);
});

// ---------- écran : progression ----------

function showProgress(songs) {
  app.replaceChildren(
    header(h('a', { href: '#/' }, 'Morceaux')),
    h('main', { className: 'page' },
      h('h1', {}, 'Ta progression'),
      progressView({
        history: store.getHistory(),
        today: dayString(),
        onGoal: (n) => store.saveHistory(setGoal(store.getHistory(), n)),
        songs: songs.map((song) => {
          const steps = songSteps(song, getPassages(song));
          const progress = store.getProgress(song.id);
          return {
            id: song.id, name: song.name, done: completion(steps, progress), href: link(song.id),
            hard: hardSteps(steps, progress).map((s) => ({ label: `${place(s)}, ${HANDS[s.type].toLowerCase()}`, plays: s.plays, href: link(song.id, s) })),
          };
        }),
      })));
}

// ---------- écran : un morceau ----------

function showSong(song, editing = false) {
  const passages = getPassages(song);
  const long = longSteps(song, passages);
  const steps = [...allSteps(passages), ...long];
  const progress = store.getProgress(song.id);
  const today = dayString();
  const plan = dailyPlan(steps, progress, today);
  const clock = makeClock(song);
  const todo = [...plan.review.map((s) => [s, 'À réviser']), ...plan.learn.map((s) => [s, 'À apprendre'])];

  const stepState = (s) => {
    const e = progress[s.key];
    if (e?.masteredOn) return e.due <= today ? ['due', 'à réviser'] : ['done', 'acquis'];
    if (e?.plays) return ['doing', e.rung === 0 ? 'attente' : percent(RUNGS[e.rung])];
    return ['new', ''];
  };
  const change = async (action) => {
    try {
      showSong(await store.updateSong(song.id, action), true);
    } catch (e) {
      toast(e.message);
    }
  };

  app.replaceChildren(
    header(h('a', { href: '#/' }, 'Morceaux')),
    h('main', { className: 'page' },
      h('h1', {}, song.name),
      h('p', { className: 'quiet' }, `${passages.length} passages, ${song.measures.length} mesures, ${percent(completion(steps, progress))} appris`),

      h('section', { className: 'today' },
        h('h2', {}, "Aujourd'hui"),
        todo.length
          ? [
              h('ol', {}, todo.map(([s, why]) => h('li', {},
                h('a', { href: link(song.id, s) },
                  h('span', { className: 'why' }, why),
                  h('strong', {}, place(s)),
                  h('span', { className: `hand ${s.type}` }, HANDS[s.type]))))),
              h('a', { className: 'primary', href: link(song.id, todo[0][0]) }, 'Commencer'),
            ]
          : h('p', {}, 'Tout est appris et rien n’est à réviser. Rejoue ce que tu veux ci-dessous.')),

      long.length > 0 && !editing && h('details', {},
        h('summary', {}, 'Jouer plus long : sections et morceau entier'),
        h('p', { className: 'quiet' }, 'Proposé dans « Aujourd’hui » quand ses passages sont acquis, mais tu peux essayer avant.'),
        h('ul', { className: 'passages' }, long.map((s) => {
          const [state, text] = stepState(s);
          const ready = s.needs.filter((key) => progress[key]?.masteredOn).length;
          return h('li', {},
            h('div', { className: 'which wide' }, h('strong', {}, place(s)),
              h('span', { className: 'quiet' }, `Étapes acquises : ${ready} sur ${s.needs.length}`)),
            h('div', { className: 'chips' },
              h('a', { className: `chip ${state}`, href: link(song.id, s) }, HANDS[s.type], text && h('small', {}, text))));
        }))),

      h('section', {},
        h('div', { className: 'row' },
          h('h2', {}, 'Tous les passages'),
          h('button', { className: 'text', onclick: () => showSong(song, !editing) }, editing ? 'Terminer' : 'Ajuster le découpage')),
        h('ul', { className: 'passages' }, passages.map((p, i) => h('li', {},
          h('div', { className: 'which' },
            h('strong', {}, `${i + 1}`),
            h('span', {}, `${measures(p)}, à ${time(clock(p.startTick))}`),
            p.twinOf != null && h('span', { className: 'quiet' }, `identique au passage ${p.twinOf + 1}`)),
          editing
            ? h('div', { className: 'chips' },
                h('button', { disabled: p.first === p.last, onclick: () => change((s) => splitPassage(s, i)) }, 'Couper en deux'),
                h('button', { disabled: i === passages.length - 1, onclick: () => change((s) => mergePassage(s, i)) }, 'Fusionner avec le suivant'))
            : h('div', { className: 'chips' }, stepsFor(passages, i).map((s) => {
                const [state, text] = stepState(s);
                return h('a', { className: `chip ${state}`, href: link(song.id, s) }, HANDS[s.type], text && h('small', {}, text));
              }))))))),
  );
}

// ---------- écran : exercice ----------

const FOCUS_WINS = 3;

class Practice {
  constructor(song, step) {
    Object.assign(this, { song, step });
    this.passages = getPassages(song);
    this.whole = this.exercise = buildExercise(song, this.passages, step);
    this.spot = null; // mesures retravaillées à part
    this.offset = 0; // défilement à la main, à l'arrêt (s)
    audio.load();
    this.settings = store.getSettings();
    this.pressed = new Map();
    this.fails = 0;
    this.spent = 0; // temps joué depuis le dernier essai noté (ms)
    this.wasReview = Boolean(this.entry.masteredOn);
    this.wasConnected = piano.connected;
    this.mic = new Mic({
      candidates: (at) => this.session?.candidates(at - this.settings.micDelay) ?? [],
      onNote: (pitch, at) => {
        this.key(pitch, true, at - this.settings.micDelay);
        setTimeout(() => this.key(pitch, false), 250);
      },
      onLost: () => {
        this.stop();
        toast('Le micro a été coupé. Touche « Jouer avec le micro » pour le relancer.');
      },
    });
    this.build();
    this.followRung();
    this.roll = new Roll(this.canvas);
    this.applyZoom();
    setTimeout(() => !this.closed && this.loadFingers());
    this.observer = new ResizeObserver(() => {
      this.roll.resize();
      this.applyZoom();
    });
    this.observer.observe(this.canvas);
    this.abort = new AbortController();
    const { signal } = this.abort;
    addEventListener('keydown', (e) => this.shortcut(e), { signal });
    document.addEventListener('visibilitychange', () => document.hidden && this.stop(), { signal });
    this.loop = (now) => {
      this.frame = requestAnimationFrame(this.loop);
      this.tick(now);
    };
    this.frame = requestAnimationFrame(this.loop);
    if (this.settings.mic && !piano.connected) this.startMic();
  }

  get entry() {
    return store.getProgress(this.song.id)[this.step.key] ?? emptyEntry(this.step.type);
  }

  get oneHand() {
    return this.step.type === 'R' || this.step.type === 'L';
  }

  get active() {
    return Boolean(this.session?.running || this.waiting);
  }

  get verified() {
    return piano.connected || this.mic.on;
  }

  // ----- construction de l'écran -----

  build() {
    const { step, passages } = this;
    const p = passages[step.passage];
    const from = passages[step.from];
    const where = place(step).toLowerCase();
    const toggle = (label, key) => {
      const box = h('input', { type: 'checkbox', checked: this.settings[key], onchange: () => {
        this.settings[key] = box.checked;
        store.saveSettings(this.settings);
        this.choose(null);
        this.refresh();
      } });
      return h('label', { className: 'check' }, box, label);
    };

    this.canvas = h('canvas', { className: 'roll', tabIndex: 0, role: 'application',
      ariaLabel: 'Notes à jouer et clavier. À l’arrêt : flèches haut et bas pour défiler, gauche et droite pour choisir une note, Entrée pour changer son doigt.' });
    this.message = h('div', { className: 'message', role: 'status', hidden: true });
    // dès qu'on s'intéresse à la carte des erreurs, l'essai suivant attend
    for (const name of ['pointermove', 'pointerdown', 'focusin']) this.message.addEventListener(name, () => this.holdReport());
    this.playButton = h('button', { className: 'primary', onclick: () => (this.active ? this.stop() : this.play()) });
    this.listenButton = h('button', { onclick: () => this.play('listen') }, 'Écouter');
    this.waitButton = h('button', { onclick: () => this.setMode('wait') }, 'Attente');
    this.rhythmButton = h('button', { onclick: () => this.setMode('rhythm') }, 'Rythme');
    this.slider = h('input', { type: 'range', min: 30, max: 120, step: 5, ariaLabel: 'Tempo', oninput: () => {
      this.speed = this.slider.value / 100;
      if (this.session?.running) this.stop();
      this.refresh();
    } });
    this.tempo = h('output', {});
    this.tempoBox = h('label', { className: 'tempo' }, 'Tempo', this.slider, this.tempo);
    this.goal = h('p', { className: 'goal' });
    this.micButton = h('button', { onclick: () => this.toggleMic() });
    this.meter = h('i', {});
    this.micBox = h('div', { className: 'mic' }, this.micButton,
      this.micInfo = h('span', { className: 'quiet' }, h('span', { className: 'meter' }, this.meter),
        'Pose l’appareil près du piano. Les fausses notes ne sont pas toujours repérées.'));
    this.selfCheck = h('div', { className: 'self', hidden: true },
      h('span', {}, 'Sans piano connecté, juge toi-même :'),
      ...(this.answers = [
        h('button', { onclick: () => this.selfReport(true) }, 'Réussi'),
        h('button', { onclick: () => this.selfReport(false) }, 'À refaire'),
      ]));
    this.zoomButton = h('button', { className: 'text', onclick: () => {
      this.settings.zoom = !this.zoomed;
      store.saveSettings(this.settings);
      this.applyZoom();
    } });

    this.fingerBar = h('div', { className: 'fingerbar', role: 'group', ariaLabel: 'Choisir le doigt', hidden: true });
    this.reportButton = h('button', { onclick: () => {
      this.stop();
      this.showReport();
    } }, 'Voir mes erreurs');
    this.wholeButton = h('button', { onclick: () => this.focus(null) }, 'Reprendre en entier');

    this.canvas.addEventListener('pointerdown', (e) => this.touch(e, true));
    for (const name of ['pointerup', 'pointercancel']) this.canvas.addEventListener(name, (e) => this.touch(e, false));
    this.canvas.addEventListener('pointermove', (e) => this.dragTo(e));
    this.canvas.addEventListener('wheel', (e) => !this.active && this.scroll(this.offset - this.roll.seconds(e.deltaY)), { passive: true });
    this.touches = new Map();

    // tempo, métronome et accompagnement n'ont pas de sens quand le morceau attend
    this.rhythmOptions = h('div', { className: 'options' },
      toggle('Métronome', 'metronome'),
      this.otherHand = h('span', {}, toggle("Jouer l'autre main", 'otherHand')));

    this.screen = h('div', { className: 'practice' },
      header(
        h('a', { href: link(this.song.id) }, 'Passages'),
        h('h1', {}, HANDS[step.type], h('span', {}, `${where}, ${measures({ first: from.first, last: p.last })}`))),
      h('div', { className: 'stage' }, this.canvas, this.message, this.fingerBar),
      h('div', { className: 'controls' },
        h('div', { className: 'main' }, this.playButton, this.listenButton,
          h('div', { className: 'segmented', role: 'group', ariaLabel: 'Mode' }, this.waitButton, this.rhythmButton),
          this.tempoBox),
        h('div', { className: 'options' },
          this.reportButton, this.wholeButton,
          this.rhythmOptions,
          toggle('Doigtés proposés', 'fingers'),
          this.fingerHint = h('span', { className: 'quiet hint' }, 'Touche une note pour changer son doigt'),
          this.zoomButton),
        this.goal, this.micBox, this.selfCheck));
    app.replaceChildren(this.screen);
  }

  applyZoom() {
    this.zoomed = this.settings.zoom ?? this.canvas.clientWidth < 900;
    this.roll.setRange(this.zoomed ? zoomRange(this.exercise.notes) : [21, 108]);
    this.zoomButton.textContent = this.zoomed ? 'Voir les 88 touches' : 'Zoomer sur le passage';
  }

  // Place le mode et le tempo sur le palier à travailler.
  followRung() {
    const e = this.entry;
    const rung = e.masteredOn ? targetRung(this.step.type) : e.rung;
    this.mode = rung === 0 ? 'wait' : 'rhythm';
    this.speed = RUNGS[rung || 1];
    this.slider.value = this.speed * 100;
    this.refresh();
  }

  async startMic() {
    try {
      await this.mic.start();
      if (this.closed || piano.connected) this.mic.stop();
      else if (this.session?.running && this.session.mode !== 'listen') this.play(); // l'essai commencé sans micro ne vaut rien
    } catch (e) {
      this.settings.mic = false;
      store.saveSettings(this.settings);
      toast(e.name === 'NotAllowedError'
        ? "L'accès au micro est refusé. Autorise-le dans les réglages du site, puis réessaie."
        : 'Aucun micro utilisable sur cet appareil.');
    }
    if (!this.closed) this.refresh();
  }

  async toggleMic() {
    this.stop();
    if (this.mic.on) this.mic.stop();
    else await this.startMic();
    this.settings.mic = this.mic.on;
    store.saveSettings(this.settings);
    this.refresh();
  }

  setMode(mode) {
    this.stop();
    this.mode = mode;
    this.refresh();
  }

  refresh() {
    const { active } = this;
    this.screen.classList.toggle('playing', active);
    this.reportButton.hidden = !this.last;
    this.wholeButton.hidden = !this.spot;
    this.fingerHint.hidden = !this.settings.fingers || !this.fingers;
    this.playButton.textContent = active ? 'Arrêter' : 'Commencer';
    this.waitButton.ariaPressed = String(this.mode === 'wait');
    this.rhythmButton.ariaPressed = String(this.mode === 'rhythm');
    this.tempo.textContent = percent(this.speed);
    this.tempoBox.hidden = this.rhythmOptions.hidden = this.mode === 'wait';
    this.micBox.hidden = !micSupported || piano.connected;
    this.micInfo.hidden = !this.mic.on;
    this.micButton.textContent = this.mic.on ? 'Couper le micro' : 'Jouer avec le micro';
    // l'autre main jouée par l'appareil serait entendue par le micro
    this.otherHand.hidden = this.mic.on || !this.oneHand;
    this.selfCheck.hidden = this.verified || this.mode === 'wait';
    for (const b of this.answers) b.disabled = !this.canAnswer;

    const e = this.entry;
    const target = targetRung(this.step.type);
    const first = startRung(this.step.type);
    const streak = streakFor(this.step.type);
    const goal = [];
    if (this.spot) {
      goal.push(h('strong', {}, `Tu retravailles ${this.spotName(this.spot)}`), `${FOCUS_WINS} réussites de suite, puis on reprend en entier.`);
    } else if (e.masteredOn) {
      goal.push(e.due <= dayString() ? `Révision : une réussite en ${rungLabel(target)} suffit.` : 'Étape acquise. Tu peux la rejouer librement.');
    } else {
      const played = this.mode === 'wait' ? 0 : rungForSpeed(this.speed);
      goal.push(h('strong', {}, `Palier ${e.rung - first + 1} sur ${target - first + 1} : ${rungLabel(e.rung)}`),
        h('span', { className: 'dots', role: 'img', ariaLabel: `${e.streak} réussites de suite sur ${streak}` },
          Array.from({ length: streak }, (_, i) => h('i', { className: i < e.streak ? 'on' : '' }))),
        played < e.rung ? 'Échauffement : à ce réglage, tes essais ne comptent pas.' : `${streak} réussites de suite pour passer au suivant`);
    }
    this.goal.replaceChildren(...goal);
  }

  say(title, detail = '', ...extra) {
    this.message.classList.remove('report');
    this.message.replaceChildren(h('strong', {}, title), ...(detail ? [h('span', {}, detail)] : []), ...extra);
    this.message.hidden = false;
  }

  // ----- retour sur les erreurs -----

  spotName(spot) {
    return `${spot.first === spot.last ? 'la' : 'les'} ${measures(spot)}`;
  }

  showReport(title = 'Tes erreurs', detail = '') {
    const { exercise, analysis } = this.last;
    const { marks, tips, spot } = analysis;
    if (!this.waiting) this.stop();
    const map = h('canvas', { className: 'map', role: 'img', ariaLabel: tips.join(' ') || 'Carte des erreurs' });
    this.say(title, detail,
      ...tips.map((tip) => h('span', {}, tip)),
      map,
      h('span', { className: 'legend' }, this.legend(analysis.counts)),
      h('div', { className: 'chips' },
        spot && !this.spot && h('button', { className: 'primary', onclick: () => this.focus(spot) }, `Retravailler ${this.spotName(spot)}`),
        h('button', { onclick: () => this.play() }, 'Recommencer'),
        h('button', { onclick: () => this.stop() }, 'Fermer')));
    this.message.classList.add('report');
    drawErrorMap(map, { exercise, marks, spot });
  }

  holdReport() {
    if (!this.waiting || !this.message.classList.contains('report')) return;
    clearTimeout(this.waiting);
    this.waiting = null;
    this.refresh();
  }

  legend(counts) {
    return [
      counts.missed && `Croix : ${plural(counts.missed, 'note')} ratée${counts.missed > 1 ? 's' : ''}`,
      // en rythme, les notes en trop ne sont pas dessinées : le résultat les compte déjà
      counts.wrong && this.last.mode === 'wait' && 'Pastille : fausse note jouée ici',
      counts.early && 'Pointe à gauche : trop tôt',
      counts.late && 'Pointe à droite : trop tard',
    ].filter(Boolean).join('. ');
  }

  // Limite l'exercice à quelques mesures (ou revient au passage entier). Ces essais ne comptent pas.
  focus(spot) {
    this.stop();
    if (spot) {
      this.before = { mode: this.mode, speed: this.speed };
    } else if (this.before) {
      // le ralenti choisi pour l'endroit difficile ne vaut pas pour le passage entier
      Object.assign(this, this.before);
      this.slider.value = this.speed * 100;
      this.before = null;
    }
    this.spot = spot;
    this.exercise = spot ? focusExercise(this.whole, spot) : this.whole;
    this.last = null;
    this.offset = this.wins = 0;
    this.choose(null);
    this.placeFingers();
    this.applyZoom();
    this.refresh();
    if (spot) this.play();
  }

  // ----- doigtés -----

  loadFingers() {
    this.fingers = fingersFor(this.song, this.passages);
    this.placeFingers();
    this.refresh();
  }

  placeFingers() {
    this.noteFingers = new Map(this.exercise.notes.filter((n) => n.mine).map((n) => [n, this.fingers?.get(fingerKey(n))]));
  }

  choose(note) {
    this.chosen = note;
    this.fingerBar.hidden = !note;
    if (!note) return;
    this.hideReport();
    const current = this.noteFingers.get(note);
    const set = async (finger) => {
      try {
        this.song = await store.updateSong(this.song.id, (s) => setFinger(s, this.passages, note, finger));
      } catch (e) {
        return toast(e.message);
      }
      if (this.closed || this.active) return;
      this.loadFingers();
      this.choose(note);
      this.fingerBar.querySelector('[aria-pressed=true]')?.focus();
    };
    this.fingerBar.replaceChildren(
      h('span', {}, `${noteName(note.pitch, this.song.flats)}, ${HANDS[note.hand].toLowerCase()}`),
      h('div', { className: 'segmented' }, [1, 2, 3, 4, 5].map((f) =>
        h('button', { ariaPressed: String(f === current), ariaLabel: `Doigt ${f}`, onclick: () => set(f) }, String(f)))),
      ...(this.song.fingers?.[fingerKey(note)] ? [h('button', { onclick: () => set(null) }, 'Doigté proposé')] : []),
      h('button', { onclick: () => this.choose(null) }, 'Fermer'));
  }

  // ----- déroulement -----

  play(mode = this.mode) {
    this.stop();
    this.choose(null);
    this.offset = 0;
    audio.wake();
    this.mic.wake();
    this.message.hidden = true;
    const listening = mode === 'listen';
    this.source = piano.connected ? 'piano' : this.mic.on ? 'mic' : null; // qui juge cet essai
    this.received = 0;
    this.hint = false;
    if (!listening) this.canAnswer = true;
    this.startedAt = listening ? null : performance.now();
    this.session = new Session(this.exercise, {
      mode,
      speed: listening && this.mode === 'wait' ? 1 : this.speed,
      heard: this.mic.on,
      onNote: (n, at, ms) => {
        if (listening || (!n.mine && this.settings.otherHand && !this.mic.on)) audio.playNote(n.pitch, n.vel, at, ms);
      },
      onClick: (c) => (c.countIn || this.settings.metronome) && audio.playClick(c.accent, c.at, this.mic.on),
      onEnd: (result) => this.ended(result),
    });
    this.session.start(performance.now());
    navigator.wakeLock?.request('screen').then((lock) => {
      if (this.session?.running) this.lock = lock;
      else lock.release();
    }, () => {});
    this.refresh();
    this.hint = mode === 'wait' && !this.verified;
    if (this.hint) this.say('Le morceau attend tes notes', "Connecte le piano, utilise le micro, ou joue sur le clavier à l'écran.");
  }

  countTime() {
    if (this.startedAt != null) this.spent += performance.now() - this.startedAt;
    this.startedAt = null;
  }

  // Garde une trace de l'essai pour l'écran de progression.
  log(run) {
    this.countTime();
    store.saveHistory(addRun(store.getHistory(), { day: dayString(), ms: this.spent, ...run }));
    this.spent = 0;
  }

  stop() {
    this.countTime();
    clearTimeout(this.waiting);
    this.waiting = null;
    this.session?.stop();
    this.session = null;
    this.lock?.release();
    this.lock = null;
    audio.silence();
    this.message.hidden = true;
    this.refresh();
  }

  ended(result) {
    if (!result) return this.stop();
    this.last = null;
    if (!this.received) {
      if (!this.source) return this.again(900); // piano non connecté : on boucle, l'élève se juge
      // personne n'a joué : l'essai ne compte pas
      this.stop();
      this.spent = 0;
      return this.say('Aucune note reçue', this.source === 'mic'
        ? 'Rapproche l’appareil du piano. Cet essai ne compte pas.'
        : 'Cet essai ne compte pas. Relance quand tu es prêt.');
    }
    if (this.source === 'mic' && this.mode === 'rhythm' && result.total >= 6 && result.accuracy >= 0.7) {
      // le retard du micro dépend de l'appareil : on l'apprend en jouant
      this.settings.micDelay = Math.round(Math.min(350, Math.max(0, this.settings.micDelay + result.gap * 0.7)));
      store.saveSettings(this.settings);
    }
    const heard = this.source === 'mic';
    const analysis = analyseRun({ exercise: this.exercise, mode: this.mode, heard, result });
    const { missed, early, late, wrong } = analysis.counts;
    this.last = missed + early + late + wrong ? { exercise: this.exercise, analysis, mode: this.mode } : null;
    if (this.spot) this.focusReport(result.success, this.describe(result));
    else this.report(result.success, this.describe(result));
  }

  focusReport(success, detail) {
    this.log({ success });
    this.wins = success ? this.wins + 1 : 0;
    if (this.wins >= FOCUS_WINS) {
      this.focus(null);
      this.say('C’est en place', 'On reprend en entier.');
      return this.again(2600);
    }
    if (success) {
      this.say('Réussi', `${detail} ${this.wins} sur ${FOCUS_WINS}.`);
      return this.again(1500);
    }
    this.retry(detail);
  }

  retry(detail) {
    this.again(this.last ? 9000 : 2200);
    if (this.last) this.showReport('Encore une fois', detail);
    else this.say('Encore une fois', detail);
  }

  describe(r) {
    if (this.source === 'mic') return this.mode === 'wait' ? "Passage joué jusqu'au bout." : `${r.total - r.missed} notes entendues sur ${r.total}.`;
    if (this.mode === 'wait') return r.errors === 0 ? 'Aucune fausse note.' : `${r.errors} hésitation${r.errors > 1 ? 's' : ''} sur ${r.total}.`;
    const extra = r.extras ? `, ${r.extras} en trop` : '';
    return `${r.total - r.missed} notes sur ${r.total}${extra}.`;
  }

  selfReport(success) {
    if (!this.canAnswer) return;
    this.stop();
    this.canAnswer = false; // une seule réponse par essai
    this.last = null;
    if (this.spot) return this.focusReport(success, '');
    this.report(success, '');
  }

  report(success, detail) {
    const before = this.entry;
    const rung = this.mode === 'wait' ? 0 : rungForSpeed(this.speed);
    const after = record(before, this.step.type, { rung, success }, dayString());
    const progress = store.getProgress(this.song.id);
    progress[this.step.key] = after;
    store.saveProgress(this.song.id, progress);
    this.fails = success ? 0 : this.fails + 1;

    const reviewed = this.wasReview && success && before.due !== after.due;
    const mastered = Boolean(after.masteredOn && !before.masteredOn);
    this.log({ success, mastered, reviewed, songId: this.song.id, learned: completion(songSteps(this.song, this.passages), progress) });
    if (mastered || reviewed) {
      const next = this.nextStep();
      this.session = null;
      this.lock?.release();
      this.lock = null;
      this.refresh();
      this.say(reviewed ? 'Révision réussie' : 'Étape acquise', detail,
        next ? h('a', { className: 'primary', href: link(this.song.id, next) }, `Suivant : ${place(next).toLowerCase()}, ${HANDS[next.type].toLowerCase()}`)
             : h('a', { className: 'primary', href: link(this.song.id) }, 'Retour aux passages'));
      return;
    }
    if (after.rung > before.rung) {
      this.followRung();
      this.say('Palier franchi', `On passe en ${rungLabel(after.rung)}.`);
      return this.again(2600);
    }
    this.refresh();
    if (!success) return this.retry(this.fails >= 3 && this.mode === 'rhythm' ? `${detail} Essaie plus lentement, ou en mode attente.` : detail);
    this.say('Réussi', detail);
    this.again(1500);
  }

  again(delay) {
    this.waiting = setTimeout(() => this.play(), delay);
    this.refresh();
  }

  nextStep() {
    const plan = dailyPlan(songSteps(this.song, this.passages), store.getProgress(this.song.id), dayString());
    return (this.wasReview && plan.review[0]) || plan.learn[0] || plan.review[0];
  }

  // ----- entrées -----

  key(pitch, on, at) {
    if (!on) return this.pressed.delete(pitch);
    const status = this.session?.noteOn(pitch, at) ?? 'ignored';
    if (status !== 'ignored') this.received++;
    if (this.hint) this.message.hidden = true;
    this.hint = false;
    this.pressed.set(pitch, status === 'ignored' ? 'free' : status);
  }

  touch(e, down) {
    if (!down) {
      if (this.drag?.id === e.pointerId) {
        const { moved } = this.drag;
        this.drag = null;
        const box = this.canvas.getBoundingClientRect();
        if (e.type === 'pointerup' && !moved && this.settings.fingers && this.fingers && !this.active) {
          this.choose(this.roll.noteAt(e.clientX - box.left, e.clientY - box.top, this.scene()));
        }
        return;
      }
      const pitch = this.touches.get(e.pointerId);
      this.touches.delete(e.pointerId);
      if (pitch != null) this.key(pitch, false);
      return;
    }
    const box = this.canvas.getBoundingClientRect();
    const pitch = this.roll.pitchAt(e.clientX - box.left, e.clientY - box.top);
    if (pitch == null) {
      // à l'arrêt, glisser fait défiler les notes et toucher une note permet de changer son doigt
      if (this.active || this.drag) return;
      this.drag = { id: e.pointerId, y: e.clientY, offset: this.offset, moved: false };
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    e.preventDefault();
    this.canvas.setPointerCapture(e.pointerId);
    this.touches.set(e.pointerId, pitch);
    audio.wake();
    audio.playNote(pitch, 80);
    this.key(pitch, true, performance.now());
  }

  dragTo(e) {
    if (this.drag?.id !== e.pointerId || this.active) return;
    const dy = e.clientY - this.drag.y;
    if (Math.abs(dy) > 8) this.drag.moved = true;
    if (this.drag.moved) this.scroll(this.drag.offset + this.roll.seconds(dy));
  }

  scroll(offset) {
    const { startSec, endSec } = this.exercise;
    this.session = null; // l'essai terminé laisse la place à la lecture libre
    this.hideReport();
    this.offset = Math.min(Math.max(0, offset), endSec - startSec);
  }

  hideReport() {
    if (this.message.classList.contains('report')) this.message.hidden = true;
  }

  // Au clavier de l'ordinateur, à l'arrêt : défiler, choisir une note, changer son doigt.
  browse(e) {
    const { startSec } = this.exercise;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      this.scroll(this.offset + (e.key === 'ArrowUp' ? 0.5 : -0.5));
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && this.settings.fingers && this.fingers) {
      const notes = this.exercise.notes.filter((n) => n.mine);
      const i = notes.indexOf(this.chosen) + (e.key === 'ArrowRight' ? 1 : -1);
      const note = notes[Math.min(Math.max(0, i), notes.length - 1)];
      this.choose(note);
      this.scroll(note.sec - startSec);
    } else if (e.key === 'Enter' && this.chosen) {
      (this.fingerBar.querySelector('[aria-pressed=true]') ?? this.fingerBar.querySelector('button')).focus();
    } else {
      return;
    }
    e.preventDefault();
  }

  shortcut(e) {
    if (e.target === this.canvas && !this.active) this.browse(e);
    if (e.target.closest?.('button, a, input') && e.code !== 'Escape') return;
    if (e.code === 'Space') {
      e.preventDefault();
      this.playButton.click();
    } else if (e.code === 'Escape') {
      this.stop();
      this.choose(null);
    }
  }

  pianoChanged() {
    if (!this.wasConnected && piano.connected) {
      // un essai en rythme commencé sans piano ne peut pas être jugé ; en attente, on continue
      if (this.mode === 'rhythm' && this.active) this.stop();
      this.source = 'piano';
      if (this.hint) this.message.hidden = true;
      this.hint = false;
    }
    if (this.wasConnected && !piano.connected) {
      this.stop();
      this.pressed.clear();
      toast('Le piano est déconnecté. Vérifie le câble USB et que le P-45 est allumé.');
    }
    this.wasConnected = piano.connected;
    if (piano.connected) this.mic.stop();
    this.refresh();
  }

  // ----- dessin -----

  tick(now) {
    this.session?.update(now);
    if (this.mic.on) this.meter.style.width = `${this.mic.level * 100}%`;
    this.roll.draw(this.scene());
  }

  scene() {
    const s = this.session;
    const fingers = this.settings.fingers ? this.noteFingers : null;
    const expected = new Map();
    const expectedFingers = new Map();
    for (const pitch of s?.expected ?? []) {
      const group = this.exercise.groups[s.judge.index];
      const note = group.notes.find((n) => n.pitch === pitch);
      expected.set(pitch, note.hand);
      expectedFingers.set(pitch, fingers?.get(note));
    }
    return {
      notes: this.exercise.notes,
      beats: this.exercise.beats,
      pos: s?.pos ?? this.exercise.startSec - 0.4 + this.offset,
      marks: s?.marks ?? new Map(),
      pressed: this.pressed,
      expected,
      expectedFingers,
      fingers,
      chosen: this.chosen,
      flats: this.song.flats,
    };
  }

  close() {
    this.closed = true;
    this.stop();
    this.mic.stop();
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.abort.abort();
  }
}

// ---------- démarrage ----------

addEventListener('hashchange', route);
route();
piano.autoConnect();
if ('serviceWorker' in navigator) {
  // une nouvelle version vient d'arriver : on recharge, sauf pendant un exercice
  if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => !view && location.reload());
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
navigator.storage?.persist?.();
