import { parseMidi } from './midi.js';
import { buildSong, getPassages, allSteps, stepsFor, splitPassage, mergePassage, makeClock, buildExercise } from './song.js';
import { Session } from './session.js';
import { RUNGS, STREAK, targetRung, rungForSpeed, emptyEntry, record, dailyPlan, completion, dayString } from './progress.js';
import * as store from './store.js';
import * as audio from './audio.js';
import { Piano, supported } from './piano.js';
import { Mic, supported as micSupported } from './mic.js';
import { Roll, zoomRange } from './roll.js';

const app = document.getElementById('app');
const HANDS = { R: 'Main droite', L: 'Main gauche', B: 'Deux mains', E: 'Enchaîner' };

// ---------- petits outils ----------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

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
const measures = (p) => (p.first === p.last ? `mesure ${p.first + 1}` : `mesures ${p.first + 1} à ${p.last + 1}`);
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
  const song = id ? await store.getSong(id) : null;
  if (mine !== token) return;
  window.scrollTo(0, 0);
  if (!song) return showSongs();
  const step = type && stepsFor(getPassages(song), Number(passage)).find((s) => s.type === type);
  if (step) view = new Practice(song, step);
  else showSong(song);
}

function header(...content) {
  return h('header', { className: 'top' }, h('div', { className: 'crumbs' }, content), pianoChip());
}

// ---------- écran : morceaux ----------

async function showSongs() {
  const songs = (await store.listSongs()).sort((a, b) => a.name.localeCompare(b.name));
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
      songs.length > 0 && h('ul', { className: 'songs' }, songs.map((song) => {
        const done = completion(allSteps(getPassages(song)), store.getProgress(song.id));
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
      h('p', { className: 'quiet credit' }, 'Sons de piano : ',
        h('a', { href: 'https://archive.org/details/SalamanderGrandPianoV3' }, 'Salamander Grand Piano'), ', Alexander Holm, ',
        h('a', { href: 'https://creativecommons.org/licenses/by/3.0/deed.fr' }, 'CC BY 3.0'), ' (sons raccourcis et adaptés).')),
  );
}

async function importFile(file) {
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
    location.hash = link(id);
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

// ---------- écran : un morceau ----------

function showSong(song, editing = false) {
  const passages = getPassages(song);
  const steps = allSteps(passages);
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
  const change = async (next) => {
    await store.saveSong(next);
    showSong(next, true);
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
                  h('strong', {}, `Passage ${s.passage + 1}`),
                  h('span', { className: `hand ${s.type}` }, HANDS[s.type]))))),
              h('a', { className: 'primary', href: link(song.id, todo[0][0]) }, 'Commencer'),
            ]
          : h('p', {}, 'Tout est appris et rien n’est à réviser. Rejoue ce que tu veux ci-dessous.')),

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
                h('button', { disabled: p.first === p.last, onclick: () => change(splitPassage(song, i)) }, 'Couper en deux'),
                h('button', { disabled: i === passages.length - 1, onclick: () => change(mergePassage(song, i)) }, 'Fusionner avec le suivant'))
            : h('div', { className: 'chips' }, stepsFor(passages, i).map((s) => {
                const [state, text] = stepState(s);
                return h('a', { className: `chip ${state}`, href: link(song.id, s) }, HANDS[s.type], text && h('small', {}, text));
              }))))))),
  );
}

// ---------- écran : exercice ----------

class Practice {
  constructor(song, step) {
    Object.assign(this, { song, step });
    this.passages = getPassages(song);
    this.exercise = buildExercise(song, this.passages, step);
    audio.load();
    this.settings = store.getSettings();
    this.pressed = new Map();
    this.fails = 0;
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
    return store.getProgress(this.song.id)[this.step.key] ?? emptyEntry();
  }

  get verified() {
    return piano.connected || this.touched || this.mic.on;
  }

  // ----- construction de l'écran -----

  build() {
    const { step, passages } = this;
    const p = passages[step.passage];
    const from = passages[step.from];
    const where = step.type === 'E' ? `passages ${step.from + 1} et ${step.passage + 1}` : `passage ${step.passage + 1}`;
    const toggle = (label, key) => {
      const box = h('input', { type: 'checkbox', checked: this.settings[key], onchange: () => {
        this.settings[key] = box.checked;
        store.saveSettings(this.settings);
      } });
      return h('label', { className: 'check' }, box, label);
    };

    this.canvas = h('canvas', { className: 'roll', ariaLabel: 'Notes à jouer et clavier' });
    this.message = h('div', { className: 'message', role: 'status', hidden: true });
    this.playButton = h('button', { className: 'primary', onclick: () => (this.session?.running || this.waiting ? this.stop() : this.play()) });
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
      h('button', { onclick: () => this.selfReport(true) }, 'Réussi'),
      h('button', { onclick: () => this.selfReport(false) }, 'À refaire'));
    this.zoomButton = h('button', { className: 'text', onclick: () => {
      this.settings.zoom = !this.zoomed;
      store.saveSettings(this.settings);
      this.applyZoom();
    } });

    this.canvas.addEventListener('pointerdown', (e) => this.touch(e, true));
    for (const name of ['pointerup', 'pointercancel']) this.canvas.addEventListener(name, (e) => this.touch(e, false));
    this.touches = new Map();

    // tempo, métronome et accompagnement n'ont pas de sens quand le morceau attend
    this.rhythmOptions = h('div', { className: 'options' },
      toggle('Métronome', 'metronome'),
      this.otherHand = h('span', { hidden: step.type === 'B' || step.type === 'E' }, toggle("Jouer l'autre main", 'otherHand')));

    this.screen = h('div', { className: 'practice' },
      header(
        h('a', { href: link(this.song.id) }, 'Passages'),
        h('h1', {}, HANDS[step.type], h('span', {}, `${where}, ${measures({ first: from.first, last: p.last })}`))),
      h('div', { className: 'stage' }, this.canvas, this.message),
      h('div', { className: 'controls' },
        h('div', { className: 'main' }, this.playButton, this.listenButton,
          h('div', { className: 'segmented', role: 'group', ariaLabel: 'Mode' }, this.waitButton, this.rhythmButton),
          this.tempoBox),
        h('div', { className: 'options' },
          this.rhythmOptions,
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
    this.speed = rung === 0 ? 0.5 : RUNGS[rung];
    this.slider.value = this.speed * 100;
    this.refresh();
  }

  async startMic() {
    try {
      await this.mic.start();
      if (this.closed || piano.connected) this.mic.stop();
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
    const active = this.session?.running || this.waiting;
    this.screen.classList.toggle('playing', Boolean(active));
    this.playButton.textContent = active ? 'Arrêter' : 'Commencer';
    this.waitButton.ariaPressed = String(this.mode === 'wait');
    this.rhythmButton.ariaPressed = String(this.mode === 'rhythm');
    this.tempo.textContent = percent(this.speed);
    this.tempoBox.hidden = this.rhythmOptions.hidden = this.mode === 'wait';
    this.micBox.hidden = !micSupported || piano.connected;
    this.micInfo.hidden = !this.mic.on;
    this.micButton.textContent = this.mic.on ? 'Couper le micro' : 'Jouer avec le micro';
    // l'autre main jouée par l'appareil serait entendue par le micro
    this.otherHand.hidden = this.mic.on || this.step.type === 'B' || this.step.type === 'E';
    this.selfCheck.hidden = this.verified || this.mode === 'wait';

    const e = this.entry;
    const target = targetRung(this.step.type);
    const goal = [];
    if (e.masteredOn) {
      goal.push(e.due <= dayString() ? `Révision : une réussite en ${rungLabel(target)} suffit.` : 'Étape acquise. Tu peux la rejouer librement.');
    } else {
      const played = this.mode === 'wait' ? 0 : rungForSpeed(this.speed);
      goal.push(h('strong', {}, `Palier ${e.rung + 1} sur ${target + 1} : ${rungLabel(e.rung)}`),
        h('span', { className: 'dots', role: 'img', ariaLabel: `${e.streak} réussites de suite sur ${STREAK}` },
          Array.from({ length: STREAK }, (_, i) => h('i', { className: i < e.streak ? 'on' : '' }))),
        played < e.rung ? 'Échauffement : à ce réglage, tes essais ne comptent pas.' : `${STREAK} réussites de suite pour passer au suivant`);
    }
    this.goal.replaceChildren(...goal);
  }

  say(title, detail = '', ...extra) {
    this.message.replaceChildren(h('strong', {}, title), ...(detail ? [h('span', {}, detail)] : []), ...extra);
    this.message.hidden = false;
  }

  // ----- déroulement -----

  play(mode = this.mode) {
    this.stop();
    audio.wake();
    this.mic.wake();
    this.message.hidden = true;
    const listening = mode === 'listen';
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
    if (mode === 'wait' && !this.verified) this.say('Le morceau attend tes notes', "Connecte le piano, utilise le micro, ou joue sur le clavier à l'écran.");
  }

  stop() {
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
    if (!this.verified) return this.again(900); // personne ne joue sur un clavier connecté : on boucle
    if (this.mic.on && this.mode === 'rhythm' && result.total >= 6 && result.accuracy >= 0.7) {
      // le retard du micro dépend de l'appareil : on l'apprend en jouant
      this.settings.micDelay = Math.round(Math.min(350, Math.max(0, this.settings.micDelay + result.gap * 0.7)));
      store.saveSettings(this.settings);
    }
    this.report(result.success, this.describe(result));
  }

  describe(r) {
    if (this.mic.on) return this.mode === 'wait' ? "Passage joué jusqu'au bout." : `${r.total - r.missed} notes entendues sur ${r.total}.`;
    if (this.mode === 'wait') return r.errors === 0 ? 'Aucune fausse note.' : `${r.errors} hésitation${r.errors > 1 ? 's' : ''} sur ${r.total}.`;
    const extra = r.extras ? `, ${r.extras} en trop` : '';
    return `${r.total - r.missed} notes sur ${r.total}${extra}.`;
  }

  selfReport(success) {
    this.stop();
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
    if ((after.masteredOn && !before.masteredOn) || reviewed) {
      const next = this.nextStep();
      this.session = null;
      this.refresh();
      this.say(reviewed ? 'Révision réussie' : 'Étape acquise', detail,
        next ? h('a', { className: 'primary', href: link(this.song.id, next) }, `Suivant : passage ${next.passage + 1}, ${HANDS[next.type].toLowerCase()}`)
             : h('a', { className: 'primary', href: link(this.song.id) }, 'Retour aux passages'));
      return;
    }
    if (after.rung > before.rung) {
      this.followRung();
      this.say('Palier franchi', `On passe en ${rungLabel(after.rung)}.`);
      return this.again(2600);
    }
    this.refresh();
    if (success) this.say('Réussi', detail);
    else this.say('Encore une fois', this.fails >= 3 && this.mode === 'rhythm' ? `${detail} Essaie plus lentement, ou en mode attente.` : detail);
    this.again(success ? 1500 : 2200);
  }

  again(delay) {
    this.waiting = setTimeout(() => this.play(), delay);
    this.refresh();
  }

  nextStep() {
    const plan = dailyPlan(allSteps(this.passages), store.getProgress(this.song.id), dayString());
    return (this.wasReview && plan.review[0]) || plan.learn[0] || plan.review[0];
  }

  // ----- entrées -----

  key(pitch, on, at) {
    if (!on) return this.pressed.delete(pitch);
    const status = this.session?.noteOn(pitch, at) ?? 'ignored';
    this.pressed.set(pitch, status === 'ignored' ? 'free' : status);
  }

  touch(e, down) {
    if (!down) {
      const pitch = this.touches.get(e.pointerId);
      this.touches.delete(e.pointerId);
      if (pitch != null) this.key(pitch, false);
      return;
    }
    const box = this.canvas.getBoundingClientRect();
    const pitch = this.roll.pitchAt(e.clientX - box.left, e.clientY - box.top);
    if (pitch == null) return;
    e.preventDefault();
    this.canvas.setPointerCapture(e.pointerId);
    this.touches.set(e.pointerId, pitch);
    if (!this.touched) {
      this.touched = true;
      this.message.hidden = true;
      this.refresh();
    }
    audio.wake();
    audio.playNote(pitch, 80);
    this.key(pitch, true, performance.now());
  }

  shortcut(e) {
    if (e.target.closest?.('button, a, input') && e.code !== 'Escape') return;
    if (e.code === 'Space') {
      e.preventDefault();
      this.playButton.click();
    } else if (e.code === 'Escape') {
      this.stop();
    }
  }

  pianoChanged() {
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
    const s = this.session;
    const expected = new Map();
    for (const pitch of s?.expected ?? []) {
      const group = this.exercise.groups[s.judge.index];
      expected.set(pitch, group.notes.find((n) => n.pitch === pitch).hand);
    }
    this.roll.draw({
      notes: this.exercise.notes,
      beats: this.exercise.beats,
      pos: s?.pos ?? this.exercise.startSec - 0.4,
      marks: s?.marks ?? new Map(),
      pressed: this.pressed,
      expected,
      flats: this.song.flats,
    });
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
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.();
