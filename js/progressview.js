// Écran « Ta progression » : la semaine, les huit dernières, puis chaque morceau.
import { h } from './dom.js';
import { addDays } from './progress.js';
import { week, weeksKept, lastWeeks, learnedCurve, setGoal } from './history.js';

const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const WEEKS = 8;
const BAR = 88; // hauteur de la plus grande barre (px)

const percent = (x) => `${Math.round(x * 100)} %`;
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const duration = (min) => (min < 60 ? plural(min, 'minute') : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`).replaceAll(' ', '\u00a0');
const dateText = (day) => new Date(`${day}T00:00:00Z`)
  .toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(/^1 /, '1er ');
const shortDate = (day) => `${Number(day.slice(8))}/${day.slice(5, 7)}`;
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

function svg(tag, attributes, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

// ---------- la semaine ----------

function weekText(history, { played, goal, kept, minutes }) {
  if (!Object.keys(history.days).length) return 'Ta semaine se remplira dès ton premier essai.';
  if (!played) return `Ton objectif : ${plural(goal, 'jour')} cette semaine.`;
  if (kept) return `Objectif atteint : ${plural(played, 'jour')} cette semaine, ${duration(minutes)}.`;
  return `${plural(played, 'jour')} sur ${goal} cette semaine, ${duration(minutes)}.`;
}

function dayDot(d, i) {
  const state = d.played ? `joué, ${duration(d.minutes)}` : { past: 'pas joué', today: 'pas encore joué', future: 'à venir' }[d.when];
  const mark = h('span', { className: `day${d.played ? ' played' : d.when === 'future' ? ' future' : ''}`, role: 'img', ariaLabel: `${DAYS[i]}${d.when === 'today' ? " (aujourd'hui)" : ''} : ${state}` });
  if (d.played) mark.append(svg('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, svg('path', { d: 'M3.5 8.5l3 3 6-7' })));
  return h('li', { className: d.when === 'today' ? 'now' : '' }, h('span', { ariaHidden: 'true' }, DAYS[i][0].toUpperCase()), mark);
}

// Version compacte, pour l'accueil.
export function weekStrip({ history, today }) {
  const w = week(history, today);
  return h('div', { className: 'week' }, h('ol', {}, w.days.map(dayDot)), h('p', {}, weekText(history, w)));
}

function weekSection({ history, today, onGoal }) {
  const kept = h('p', { className: 'quiet' });
  let strip = weekStrip({ history, today });
  const buttons = DAYS.map((_, i) => h('button', { ariaLabel: plural(i + 1, 'jour'), onclick: () => {
    history = setGoal(history, i + 1);
    onGoal?.(i + 1);
    const next = weekStrip({ history, today });
    strip.replaceWith(next);
    strip = next;
    show();
  } }, String(i + 1)));
  const show = () => {
    buttons.forEach((b, i) => { b.ariaPressed = String(i + 1 === history.goal); });
    // la phrase cite l'objectif actuel : elle reste vraie même quand on vient de le changer
    const n = weeksKept(history, today);
    kept.hidden = n < 2;
    kept.textContent = `${n} semaines de suite avec au moins ${plural(history.goal, 'jour')} de piano.`;
  };
  show();
  return h('section', {}, h('h2', {}, 'Cette semaine'), strip, kept,
    h('div', { className: 'aim' }, h('span', {}, 'Mon objectif, en jours par semaine'),
      h('div', { className: 'segmented', role: 'group', ariaLabel: 'Objectif en jours par semaine' }, buttons)));
}

// ---------- les dernières semaines ----------

function weeksSection({ history, today }) {
  const first = Object.keys(history.days).filter((day) => day <= today).sort()[0];
  // avant le premier jour noté, on ne sait rien : on n'affiche pas de zéros
  const weeks = first ? lastWeeks(history, today, WEEKS).filter((w) => addDays(w.start, 6) >= first) : [];
  const most = Math.max(0, ...weeks.map((w) => w.minutes));
  const section = (...content) => h('section', {}, h('h2', {}, 'Minutes par semaine'), ...content);
  if (!first) return section(h('p', { className: 'quiet' }, 'Ton temps de piano s’affichera ici, semaine après semaine.'));
  if (weeks.length < 2) return section(h('p', { className: 'quiet' }, 'C’est ta première semaine. Le graphique commencera la semaine prochaine.'));
  if (!most) return section(h('p', { className: 'quiet' }, 'Le graphique reprendra dès ton prochain essai.'));
  const label = weeks.map((w) => `semaine du ${dateText(w.start)} : ${duration(w.minutes)}, ${plural(w.played, 'jour')}`).join(' ; ');
  return section(
    h('div', { className: 'weeks', role: 'img', ariaLabel: `Temps de piano, ${label}.` }, weeks.map((w, i) =>
      h('div', { className: i === weeks.length - 1 ? 'now' : '' },
        h('strong', {}, String(w.minutes)),
        h('i', { style: `height:${w.minutes ? Math.max(2, Math.round((w.minutes / most) * BAR)) : 0}px` }),
        h('span', {}, shortDate(w.start)),
        h('small', {}, `${w.played} j`)))),
    h('p', { className: 'quiet note' }, 'Sous chaque barre : le lundi de la semaine et le nombre de jours joués. La dernière est la semaine en cours.'));
}

// ---------- les morceaux ----------

function curve(points) {
  const [first, last] = [points[0], points.at(-1)];
  const x = (p) => (daysBetween(first.day, p.day) / daysBetween(first.day, last.day)) * 100;
  const y = (p) => 100 - p.value * 100;
  // en escalier : entre deux jours joués, la part apprise ne bouge pas
  const line = points.map((p, i) => (i ? `H${x(p)}V${y(p)}` : `M0 ${y(p)}`)).join('');
  const still = { 'vector-effect': 'non-scaling-stroke' };
  return h('div', { className: 'curve', role: 'img', ariaLabel: `Part apprise : ${percent(first.value)} le ${dateText(first.day)}, ${percent(last.value)} aujourd'hui.` },
    h('div', { className: 'scale' }, h('span', {}, '100 %'), h('span', {}, '50 %'), h('span', {}, '0 %')),
    h('div', { className: 'plot' },
      svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none' },
        svg('path', { class: 'grid', d: 'M0 0H100M0 50H100M0 100H100', ...still }),
        svg('path', { class: 'area', d: `${line}V100H0Z` }),
        svg('path', { class: 'line', d: line, ...still })),
      h('i', { style: `top:${y(last)}%` })),
    h('div', { className: 'dates' }, h('span', {}, dateText(first.day)), h('span', {}, "aujourd'hui")));
}

function songBlock(song, history, today) {
  const past = learnedCurve(history, song.id).filter((p) => p.day < today);
  return h('li', {},
    h('div', { className: 'row' }, h('h3', {}, h('a', { href: song.href }, song.name)), h('span', { className: 'share' }, `${percent(song.done)} appris`)),
    past.length
      ? curve([...past, { day: today, value: song.done }])
      : h('p', { className: 'quiet' }, 'La courbe se dessinera au fil de tes prochains jours de piano.'),
    song.hard.length > 0 && h('div', { className: 'hard' },
      h('h4', {}, 'Passages qui résistent'),
      h('ul', {}, song.hard.map((s) => h('li', {}, h('a', { href: s.href }, s.label), h('span', { className: 'quiet' }, plural(s.plays, 'essai')))))));
}

function songsSection({ history, today, songs }) {
  const started = (s) => s.done > 0 || s.hard.length > 0 || learnedCurve(history, s.id).length > 0;
  const mine = songs.filter(started);
  const others = songs.filter((s) => !started(s));
  return h('section', {}, h('h2', {}, 'Tes morceaux'),
    !songs.length && h('p', { className: 'quiet' }, 'Ajoute un morceau pour suivre ce que tu en as appris.'),
    songs.length > 0 && !mine.length && h('p', { className: 'quiet' }, 'Rien d’appris pour le moment : la courbe d’un morceau commence avec tes premiers essais.'),
    mine.some((s) => s.hard.length) && h('p', { className: 'quiet' }, 'Un passage qui résiste cède souvent en ralentissant, ou en retravaillant quelques mesures à part.'),
    mine.length > 0 && h('ul', { className: 'learned' }, mine.map((s) => songBlock(s, history, today))),
    others.length > 0 && h('div', { className: 'waiting' }, h('h3', {}, 'Pas encore commencés'),
      h('ul', {}, others.map((s) => h('li', {}, h('a', { href: s.href }, s.name))))));
}

// L'écran se met à jour seul quand l'objectif change : onGoal(n) n'a qu'à l'enregistrer.
export function progressView({ history, today, songs, onGoal }) {
  return h('div', { className: 'progress' },
    weekSection({ history, today, onGoal }),
    weeksSection({ history, today }),
    songsSection({ history, today, songs }));
}
