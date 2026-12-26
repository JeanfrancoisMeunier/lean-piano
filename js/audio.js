// Son de l'ordinateur ou du téléphone : piano simplifié et métronome.

let ctx;
let master;
let wave;
const active = new Set();

export function wake() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const limiter = ctx.createDynamicsCompressor();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(limiter).connect(ctx.destination);
    const harmonics = [0, 1, 0.42, 0.24, 0.13, 0.08, 0.05, 0.03];
    wave = ctx.createPeriodicWave(new Float32Array(harmonics.length), new Float32Array(harmonics));
  }
  if (ctx.state === 'suspended') ctx.resume();
}

// « at » est une heure performance.now(), en ms
const when = (at) => Math.max(ctx.currentTime, ctx.currentTime + (at - performance.now()) / 1000);

export function playNote(pitch, vel = 70, at = performance.now(), ms = 400) {
  if (!ctx) return;
  const t = when(at);
  const len = Math.max(0.12, ms / 1000);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const tone = ctx.createBiquadFilter();
  osc.setPeriodicWave(wave);
  osc.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
  tone.type = 'lowpass';
  tone.frequency.setValueAtTime(900 + vel * 45, t);
  tone.frequency.exponentialRampToValueAtTime(700, t + 1.2);
  const peak = (vel / 127) ** 1.4 * 0.6;
  const decay = 1.6 - (pitch - 21) * 0.013;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(peak, t + 0.004);
  gain.gain.setTargetAtTime(0, t + 0.004, decay);
  gain.gain.setTargetAtTime(0, t + len, 0.09);
  osc.connect(tone).connect(gain).connect(master);
  start(osc, t, t + len + 0.6);
}

// discreet : clic très aigu, hors de la zone écoutée par le micro
export function playClick(accent, at, discreet = false) {
  if (!ctx) return;
  const t = when(at);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = (accent ? 1760 : 1175) * (discreet ? 4.5 : 1);
  gain.gain.setValueAtTime(accent ? 0.4 : 0.22, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  osc.connect(gain).connect(master);
  start(osc, t, t + 0.06);
}

function start(osc, from, to) {
  osc.start(from);
  osc.stop(to);
  active.add(osc);
  osc.onended = () => active.delete(osc);
}

export function silence() {
  for (const osc of active) {
    try {
      osc.stop();
    } catch { /* déjà arrêté */ }
  }
  active.clear();
}
