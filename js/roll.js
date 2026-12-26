// Dessin : notes qui descendent vers le clavier.

const BLACK = [1, 3, 6, 8, 10];
const FLAT = ['Do', 'Ré♭', 'Ré', 'Mi♭', 'Mi', 'Fa', 'Sol♭', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
const SHARP = ['Do', 'Do♯', 'Ré', 'Ré♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
const isBlack = (p) => BLACK.includes(p % 12);
const SECONDS = 3; // durée visible au-dessus du clavier

export const COLORS = {
  R: { main: '#e2912f', dark: '#b8690f', pale: '#f3dcbc', text: '#2b1700' },
  L: { main: '#2a93a6', dark: '#14697a', pale: '#c3dfe4', text: '#ffffff' },
};
const FELT = '#9c2233';
const INK = '#14181a';

export const noteName = (pitch, flats) => (flats ? FLAT : SHARP)[pitch % 12];

export function zoomRange(notes) {
  let lo = Math.min(...notes.map((n) => n.pitch)) - 2;
  let hi = Math.max(...notes.map((n) => n.pitch)) + 2;
  while (hi - lo < 24) {
    lo--;
    hi++;
  }
  lo = Math.max(21, lo);
  hi = Math.min(108, hi);
  if (isBlack(lo)) lo--;
  if (isBlack(hi)) hi++;
  return [lo, hi];
}

export class Roll {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.range = [21, 108];
    this.resize();
  }

  setRange(range) {
    this.range = range;
    this.layout();
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    this.width = box.width;
    this.height = box.height;
    this.canvas.width = Math.round(box.width * ratio);
    this.canvas.height = Math.round(box.height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.layout();
  }

  layout() {
    const [lo, hi] = this.range;
    const whites = [];
    for (let p = lo; p <= hi; p++) if (!isBlack(p)) whites.push(p);
    const w = this.width / whites.length;
    this.white = w;
    this.keys = new Map();
    whites.forEach((p, i) => this.keys.set(p, { x: i * w, w, black: false }));
    for (let p = lo; p <= hi; p++) {
      if (isBlack(p)) this.keys.set(p, { x: this.keys.get(p - 1).x + w * 0.7, w: w * 0.6, black: true });
    }
    this.keyHeight = Math.round(Math.min(this.height * 0.32, Math.max(64, w * 5)));
    this.line = this.height - this.keyHeight;
  }

  pitchAt(x, y) {
    if (y < this.line) return null;
    const hit = (black) => {
      for (const [p, k] of this.keys) if (k.black === black && x >= k.x && x < k.x + k.w) return p;
      return null;
    };
    return (y < this.line + this.keyHeight * 0.62 ? hit(true) : null) ?? hit(false);
  }

  // Note dessinée sous ce point, la plus proche du doigt.
  noteAt(x, y, scene) {
    if (y >= this.line) return null;
    const scale = this.line / SECONDS;
    let best = null;
    let nearest = 14;
    for (const n of scene.notes) {
      const k = n.mine && this.keys.get(n.pitch);
      if (!k) continue;
      const bottom = this.line - (n.sec - scene.pos) * scale;
      const top = Math.min(this.line - (n.end - scene.pos) * scale + 2, bottom - 8);
      const far = Math.hypot(Math.max(k.x - x, 0, x - k.x - k.w), Math.max(top - y, 0, y - bottom));
      if (far < nearest) {
        nearest = far;
        best = n;
      }
    }
    return best;
  }

  // Durée du morceau (s) correspondant à un déplacement vertical en pixels.
  seconds(pixels) {
    return (pixels / this.line) * SECONDS;
  }

  // scene : { notes, beats, pos, marks, pressed: Map(pitch -> statut), expected: Map(pitch -> main),
  //           fingers: Map(note -> doigt) ou null, chosen: note sélectionnée, flats }
  draw(scene) {
    const { ctx, width, line } = this;
    const scale = line / SECONDS;
    const y = (sec) => line - (sec - scene.pos) * scale;
    ctx.clearRect(0, 0, width, this.height);
    ctx.fillStyle = '#f6f7f5';
    ctx.fillRect(0, 0, width, line);

    ctx.fillStyle = '#eceeeb';
    for (const k of this.keys.values()) if (k.black) ctx.fillRect(k.x, 0, k.w, line);
    ctx.fillStyle = '#cdd3cf';
    for (const [p, k] of this.keys) if (p % 12 === 0) ctx.fillRect(Math.round(k.x), 0, 1, line);
    for (const b of scene.beats) {
      const at = y(b.sec);
      if (at < 0 || at > line) continue;
      ctx.fillStyle = b.accent ? '#9aa39e' : '#dde1de';
      ctx.fillRect(0, Math.round(at), width, 1);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, line);
    ctx.clip();
    for (const mine of [false, true]) for (const n of scene.notes) if (n.mine === mine) this.note(n, scene, y);
    ctx.restore();

    this.keyboard(scene);
  }

  note(n, scene, y) {
    const k = this.keys.get(n.pitch);
    const bottom = y(n.sec);
    const top = Math.min(y(n.end) + 2, bottom - 8);
    if (!k || bottom < 0 || top > this.line) return;
    const { ctx } = this;
    const c = COLORS[n.hand];
    const mark = scene.marks.get(n);
    const pad = k.w > 14 ? 1.5 : 0.5;
    ctx.beginPath();
    ctx.roundRect(k.x + pad, top, k.w - pad * 2, bottom - top, Math.min(5, k.w / 3));
    if (!n.mine) {
      ctx.fillStyle = c.pale;
      ctx.fill();
      return;
    }
    if (mark === 'missed') {
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = FELT;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      return;
    }
    ctx.fillStyle = mark === 'good' || k.black ? c.dark : c.main;
    ctx.fill();
    if (n === scene.chosen) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    const finger = scene.fingers?.get(n);
    const tall = bottom - top;
    ctx.fillStyle = k.black || mark === 'good' ? '#ffffff' : c.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    let base = bottom - 4;
    if (finger && k.w >= 7) {
      if (tall < 15) {
        // note trop courte pour contenir le chiffre : on l'écrit juste au-dessus
        ctx.fillStyle = INK;
        base = top - 2;
      }
      ctx.font = `700 ${Math.min(16, Math.max(10, k.w * 0.6))}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillText(finger, k.x + k.w / 2, base);
      base -= 16;
    }
    if (k.w >= 17 && base - top >= 9) {
      ctx.font = `600 ${Math.min(13, Math.max(9, k.w * 0.42))}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillText(noteName(n.pitch, scene.flats), k.x + k.w / 2, base, k.w - 2);
    }
  }

  keyboard(scene) {
    const { ctx, line, keyHeight, width } = this;
    ctx.fillStyle = INK;
    ctx.fillRect(0, line, width, keyHeight);
    for (const black of [false, true]) {
      for (const [p, k] of this.keys) {
        if (k.black !== black) continue;
        const h = black ? keyHeight * 0.62 : keyHeight;
        const state = scene.pressed.get(p);
        const hand = scene.expected.get(p);
        ctx.beginPath();
        ctx.roundRect(k.x + (black ? 0 : 0.5), line, k.w - (black ? 0 : 1), h - 1, [0, 0, 4, 4]);
        ctx.fillStyle = black ? INK : '#ffffff';
        if (hand) ctx.fillStyle = black ? COLORS[hand].dark : COLORS[hand].main;
        if (state === 'free') ctx.fillStyle = black ? '#5c6662' : '#c9cfcb';
        if (state === 'good') ctx.fillStyle = '#3f8f4f';
        if (state === 'wrong') ctx.fillStyle = FELT;
        ctx.fill();
        if (state === 'wrong') this.cross(k.x + k.w / 2, line + h - Math.min(14, k.w), Math.min(5, k.w / 4));
        const finger = hand && !state && scene.expectedFingers?.get(p);
        if (finger && k.w >= 7) {
          ctx.fillStyle = black ? '#ffffff' : COLORS[hand].text;
          ctx.font = `700 ${Math.min(18, Math.max(11, k.w * 0.7))}px "Segoe UI", system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(finger, k.x + k.w / 2, line + h - 10);
        } else if (!black && p % 12 === 0 && k.w >= 11 && !state) {
          ctx.fillStyle = hand ? COLORS[hand].text : '#4d5753';
          ctx.font = `${p === 60 ? 700 : 400} ${Math.min(12, k.w * 0.55)}px "Segoe UI", system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText('Do', k.x + k.w / 2, line + keyHeight - 8);
        }
      }
    }
    // la bande de feutre rouge du piano sert de ligne de jeu
    ctx.fillStyle = FELT;
    ctx.fillRect(0, line - 2, width, 5);
  }

  cross(x, y, r) {
    const { ctx } = this;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - r, y - r);
    ctx.lineTo(x + r, y + r);
    ctx.moveTo(x + r, y - r);
    ctx.lineTo(x - r, y + r);
    ctx.stroke();
  }
}
