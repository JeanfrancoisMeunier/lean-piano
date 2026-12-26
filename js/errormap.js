// Petite vue horizontale d'un essai : le temps en x, la hauteur en y. Chaque état a sa forme, pas seulement sa couleur.
import { COLORS } from './roll.js';

const PAPER = '#f6f7f5';
const INK = '#14181a';
const RED = '#9c2233';
const TOP = 18; // bande des numéros de mesure
const PAD = 10;
const SIZE = 5; // demi-taille des symboles

// marks : Map(note -> 'good' | 'missed' | 'early' | 'late' | 'wrong'), spot : { fromSec, toSec } ou null
export function drawErrorMap(canvas, { exercise, marks, spot }) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);

  const { startSec, endSec, measures } = exercise;
  const x = (sec) => PAD + ((sec - startSec) / (endSec - startSec)) * (width - 2 * PAD);
  if (spot) {
    ctx.fillStyle = 'rgba(156, 34, 51, 0.09)';
    ctx.fillRect(x(spot.fromSec), 0, x(spot.toSec) - x(spot.fromSec), height);
  }
  drawMeasures(ctx, measures, x, endSec, height);

  const notes = exercise.notes.filter((n) => n.mine);
  if (!notes.length) return;
  let lo = Math.min(...notes.map((n) => n.pitch));
  let hi = Math.max(...notes.map((n) => n.pitch));
  const spare = Math.max(0, 12 - (hi - lo)) / 2; // au moins une octave, pour ne pas étirer trois notes
  lo -= spare;
  hi += spare;
  const top = TOP + SIZE + 3;
  const step = (height - PAD - top) / (hi - lo);
  const y = (pitch) => top + (hi - pitch) * step;
  const thick = Math.min(8, Math.max(3, step - 1));
  // les erreurs par-dessus, pour qu'aucune ne soit cachée
  const isError = (n) => !['good', undefined].includes(marks.get(n));
  for (const errors of [false, true]) {
    for (const n of notes) if (isError(n) === errors) drawNote(ctx, n, marks.get(n), x(n.sec), Math.max(3, x(Math.min(n.end, endSec)) - x(n.sec) - 1), y(n.pitch), thick);
  }
}

function drawMeasures(ctx, measures, x, endSec, height) {
  ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let free = 0; // fin du dernier numéro écrit
  for (const m of measures) {
    const at = Math.round(x(m.startSec));
    ctx.fillStyle = '#9aa39e';
    ctx.fillRect(at, 0, 1, height);
    if (at < free) continue;
    const label = String(m.index + 1);
    ctx.fillStyle = INK;
    ctx.fillText(label, at + 4, TOP / 2 + 1);
    free = at + 10 + ctx.measureText(label).width;
  }
  ctx.fillStyle = '#9aa39e';
  ctx.fillRect(Math.round(x(endSec)), 0, 1, height);
}

function drawNote(ctx, n, mark, x, w, y, thick) {
  const c = COLORS[n.hand] ?? COLORS.R;
  if (mark === 'missed') {
    const h = Math.max(thick, 2 * SIZE);
    const box = Math.max(w, 2 * SIZE);
    bar(ctx, x, y, box, h);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = RED;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    cross(ctx, x + SIZE, y, SIZE - 2.5, RED);
    return;
  }
  bar(ctx, x, y, w, thick);
  ctx.fillStyle = mark === 'good' ? c.main : c.pale;
  ctx.fill();
  if (mark === 'early' || mark === 'late') {
    // la pointe montre le sens de l'erreur
    const side = mark === 'early' ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(x + side * (SIZE + 2), y);
    ctx.lineTo(x - side * SIZE, y - SIZE - 1);
    ctx.lineTo(x - side * SIZE, y + SIZE + 1);
    ctx.closePath();
    ctx.fillStyle = c.dark;
    ctx.fill();
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  if (mark === 'wrong') {
    ctx.beginPath();
    ctx.arc(x + SIZE, y, SIZE + 1, 0, 2 * Math.PI);
    ctx.fillStyle = RED;
    ctx.fill();
    cross(ctx, x + SIZE, y, SIZE - 2.5, '#ffffff');
  }
}

function bar(ctx, x, y, w, h) {
  ctx.beginPath();
  ctx.roundRect(x, y - h / 2, w, h, Math.min(2, w / 2));
}

function cross(ctx, x, y, r, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x - r, y - r);
  ctx.lineTo(x + r, y + r);
  ctx.moveTo(x + r, y - r);
  ctx.lineTo(x - r, y + r);
  ctx.stroke();
}
