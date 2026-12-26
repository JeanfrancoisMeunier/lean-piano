// Catalogue : dix morceaux du domaine public, prêts à apprendre.
import { h } from './dom.js';
import { PIECES } from './pieces.js';

export { PIECES };
export const songId = (piece) => `catalogue-${piece.id}`;
const LEVELS = { 1: 'Pour commencer', 2: 'Intermédiaire', 3: 'Avancé' };
const length = (sec) => (sec < 60 ? `${sec}\u00a0s` : `${Math.round(sec / 60)}\u00a0min`);

export const unpack = (packed) => ({
  ...packed,
  notes: packed.notes.map(([tick, dur, pitch, vel, hand, ring]) => ({ tick, dur, pitch, vel, hand, ...(ring && { ring }) })),
});

export async function loadPiece(piece) {
  const res = await fetch(`catalogue/${piece.id}.json`);
  if (!res.ok) throw new Error('introuvable');
  return unpack(await res.json());
}

// have : identifiants des morceaux déjà ajoutés. Replié quand l'élève a déjà de quoi jouer.
export function catalogueBox({ have, open, href, onAdd }) {
  return h('details', { className: 'catalogue', open },
    h('summary', {}, `Catalogue : ${PIECES.length} morceaux prêts à apprendre`),
    ...Object.entries(LEVELS).map(([level, title]) => h('section', {},
      h('h3', {}, title),
      h('ul', {}, PIECES.filter((p) => p.level === Number(level)).map((p) => h('li', {},
        h('div', {}, h('strong', {}, p.name), h('span', { className: 'quiet' }, `${p.composer}. ${p.measures}\u00a0mesures, ${length(p.seconds)}`)),
        have.has(songId(p))
          ? h('a', { className: 'chip done', href: href(songId(p)), ariaLabel: `Ouvrir ${p.name}` }, 'Ouvrir')
          : h('button', { ariaLabel: `Ajouter ${p.name}`, onclick: async (e) => {
              const button = e.currentTarget;
              button.disabled = true;
              await onAdd(p);
              button.disabled = false;
            } }, 'Ajouter')))))),
    h('p', { className: 'quiet credit' }, 'Œuvres et partitions du domaine public, d’après le ',
      h('a', { href: 'https://www.mutopiaproject.org/' }, 'projet Mutopia'), '. Reprises et petites notes simplifiées pour l’apprentissage.'));
}
