// Lecture d'un fichier MIDI standard (.mid).

const BROKEN = 'Le fichier MIDI est incomplet ou abîmé.';

export function parseMidi(buffer) {
  const d = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const tag = (p) => String.fromCharCode(...d.subarray(p, p + 4));
  const u32 = (p) => ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;

  if (d.length < 14 || tag(0) !== 'MThd') throw new Error("Ce fichier n'est pas un fichier MIDI.");
  const ppq = (d[12] << 8) | d[13];
  if (ppq & 0x8000 || ppq === 0) throw new Error("Ce type de fichier MIDI (temps SMPTE) n'est pas pris en charge.");

  const out = { ppq, flats: false, tempos: [], timeSigs: [], parts: [], pedal: [] };
  let p = 8 + u32(4);
  while (p + 8 <= d.length) {
    const id = tag(p);
    const end = p + 8 + u32(p + 4);
    if (id === 'MTrk') {
      if (end > d.length) throw new Error(BROKEN);
      readTrack(d, p + 8, end, out);
    }
    p = end;
  }
  out.parts = out.parts.filter((part) => part.notes.length);
  if (!out.parts.length) throw new Error('Ce fichier MIDI ne contient aucune note.');
  holdWithPedal(out);
  out.tempos.sort((a, b) => a.tick - b.tick);
  out.timeSigs.sort((a, b) => a.tick - b.tick);
  return out;
}

// Pédale enfoncée, une note relâchée continue de sonner : « ring » est la fin réelle du son.
function holdWithPedal({ parts, pedal }) {
  const spans = [];
  const down = new Map();
  for (const { tick, id, on } of pedal.sort((a, b) => a.tick - b.tick)) {
    if (on && !down.has(id)) down.set(id, tick);
    if (!on && down.has(id)) {
      spans.push([down.get(id), tick]);
      down.delete(id);
    }
  }
  if (!spans.length) return;
  for (const { notes } of parts) {
    for (const n of notes) {
      const off = n.tick + n.dur;
      const end = Math.max(off, ...spans.filter(([a, b]) => a <= off && b > off).map(([, b]) => b));
      if (end > off) n.ring = end;
    }
  }
}

function readTrack(d, p, end, out) {
  let tick = 0;
  let status = 0;
  let name = '';
  const byChannel = new Map();
  const open = new Map();

  const byte = () => {
    if (p >= end) throw new Error(BROKEN);
    return d[p++];
  };
  const vlq = () => {
    let v = 0;
    let b;
    do {
      b = byte();
      v = v * 128 + (b & 127);
    } while (b & 128);
    return v;
  };

  while (p < end) {
    tick += vlq();
    let b = byte();
    if (b === 0xff) {
      const type = byte();
      const len = vlq();
      if (p + len > end) throw new Error(BROKEN);
      const x = d.subarray(p, p + len);
      p += len;
      if (type === 0x51 && len === 3) {
        const us = (x[0] << 16) | (x[1] << 8) | x[2];
        if (us > 0) out.tempos.push({ tick, us });
      } else if (type === 0x58 && len >= 2 && x[0] > 0) {
        out.timeSigs.push({ tick, num: x[0], den: 2 ** x[1] });
      } else if (type === 0x59 && len >= 1 && tick === 0) {
        out.flats = x[0] > 127;
      } else if (type === 0x03) {
        name = new TextDecoder().decode(x);
      } else if (type === 0x2f) {
        break;
      }
      continue;
    }
    if (b === 0xf0 || b === 0xf7) {
      p += vlq();
      continue;
    }
    let a;
    if (b & 128) {
      status = b;
      a = byte();
    } else {
      if (!status) throw new Error(BROKEN);
      a = b;
    }
    const kind = status & 0xf0;
    const channel = status & 0x0f;
    const v = kind === 0xc0 || kind === 0xd0 ? 0 : byte();
    if (kind === 0xb0 && a === 64) out.pedal.push({ tick, id: `${out.parts.length}/${channel}`, on: v >= 64 });
    if (channel === 9 || (kind !== 0x90 && kind !== 0x80)) continue;

    const key = channel * 128 + a;
    if (kind === 0x90 && v > 0) {
      if (!byChannel.has(channel)) byChannel.set(channel, []);
      const note = { tick, dur: 0, pitch: a, vel: v };
      byChannel.get(channel).push(note);
      if (!open.has(key)) open.set(key, []);
      open.get(key).push(note);
    } else {
      const note = open.get(key)?.shift();
      if (note) note.dur = Math.max(1, tick - note.tick);
    }
  }
  for (const rest of open.values()) for (const n of rest) n.dur = Math.max(1, tick - n.tick);
  for (const notes of byChannel.values()) out.parts.push({ name, notes });
}
