// Son de l'ordinateur ou du téléphone : piano à queue enregistré et métronome.
// Sons : Salamander Grand Piano, Alexander Holm, CC BY 3.0 (voir piano/LICENCE.txt).

const RATE = 44100;
const NAMES = ['C', '', '', 'Ds', '', '', 'Fs', '', '', 'A']; // une note enregistrée toutes les trois touches
const samples = new Map(); // hauteur -> { buffer, onset }
let loading;
let room;

let ctx;
let master;
let wave;
const active = new Set();

export function load() {
  loading ??= Promise.all(Array.from({ length: 30 }, (_, i) => loadSample(21 + i * 3))).then((ok) => {
    if (ok.includes(false)) loading = null; // on réessaiera au prochain exercice
  });
  return loading;
}

async function loadSample(pitch) {
  if (samples.has(pitch)) return true;
  try {
    const res = await fetch(new URL(`../piano/${NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}.mp3`, import.meta.url));
    if (!res.ok) return false;
    const full = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await res.arrayBuffer());
    // les graves durent plus de 20 s : on garde l'utile pour ménager la mémoire du téléphone
    const length = Math.min(full.length, Math.round(RATE * (8 - (pitch - 21) * 0.05)));
    const buffer = new AudioBuffer({ length, numberOfChannels: full.numberOfChannels, sampleRate: RATE });
    const fade = RATE;
    for (let c = 0; c < full.numberOfChannels; c++) {
      const data = full.getChannelData(c).slice(0, length);
      for (let i = Math.max(0, length - fade); i < length; i++) data[i] *= (length - i) / fade;
      buffer.copyToChannel(data, c);
    }
    const first = full.getChannelData(0).findIndex((v) => Math.abs(v) > 0.01);
    samples.set(pitch, { buffer, onset: Math.max(0, first / RATE - 0.002) });
    return true;
  } catch {
    return false;
  }
}

export function wake() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const limiter = ctx.createDynamicsCompressor();
    master = ctx.createGain();
    master.gain.value = 1;
    master.connect(limiter).connect(ctx.destination);
    room = ctx.createConvolver();
    room.buffer = roomEcho();
    const wet = ctx.createGain();
    wet.gain.value = 0.16;
    room.connect(wet).connect(limiter);
    const harmonics = [0, 1, 0.42, 0.24, 0.13, 0.08, 0.05, 0.03];
    wave = ctx.createPeriodicWave(new Float32Array(harmonics.length), new Float32Array(harmonics));
  }
  if (ctx.state === 'suspended') ctx.resume();
}

// « at » est une heure performance.now(), en ms
const when = (at) => Math.max(ctx.currentTime, ctx.currentTime + (at - performance.now()) / 1000);

// Petite salle : un souffle qui s'éteint en une seconde et demie.
function roomEcho() {
  const length = Math.round(ctx.sampleRate * 1.5);
  const echo = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = echo.getChannelData(c);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      smooth += 0.35 * (Math.random() * 2 - 1 - smooth);
      data[i] = smooth * Math.exp((-5 * i) / length);
    }
  }
  return echo;
}

export function playNote(pitch, vel = 70, at = performance.now(), ms = 900) {
  if (!ctx) return;
  const root = Math.min(108, 21 + Math.round((pitch - 21) / 3) * 3);
  const sample = samples.get(root);
  if (!sample) return playSimple(pitch, vel, at, ms); // sons pas encore chargés

  const t = when(at);
  const src = ctx.createBufferSource();
  const tone = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  src.buffer = sample.buffer;
  src.playbackRate.value = 2 ** ((pitch - root) / 12);
  // jouer doucement donne un son plus feutré, pas seulement moins fort
  tone.type = 'lowpass';
  tone.frequency.value = Math.min(18000, 900 + 17000 * (vel / 127) ** 1.8 + 440 * 2 ** ((pitch - 69) / 12) * 2);
  tone.Q.value = 0.3;
  const peak = 1.5 * (vel / 127) ** 1.7;
  gain.gain.setValueAtTime(peak, t);
  // au-dessus du sol 6, un vrai piano n'a pas d'étouffoirs : la note s'éteint seule
  const off = t + Math.max(0.08, ms / 1000);
  let end = t + sample.buffer.duration / src.playbackRate.value;
  if (pitch < 91) {
    const release = pitch < 45 ? 0.12 : 0.07;
    gain.gain.setTargetAtTime(0, off, release);
    end = Math.min(end, off + release * 8);
  }
  src.connect(tone).connect(gain);
  gain.connect(master);
  gain.connect(room);
  src.start(t, sample.onset);
  src.stop(end);
  track(src, gain);
}

function playSimple(pitch, vel, at, ms) {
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
  const peak = (vel / 127) ** 1.4 * 0.33;
  const decay = 1.6 - (pitch - 21) * 0.013;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(peak, t + 0.004);
  gain.gain.setTargetAtTime(0, t + 0.004, decay);
  gain.gain.setTargetAtTime(0, t + len, 0.09);
  osc.connect(tone).connect(gain).connect(master);
  osc.start(t);
  osc.stop(t + len + 0.6);
  track(osc, gain);
}

// discreet : clic très aigu, hors de la zone écoutée par le micro
export function playClick(accent, at, discreet = false) {
  if (!ctx) return;
  const t = when(at);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = (accent ? 1760 : 1175) * (discreet ? 4.5 : 1);
  gain.gain.setValueAtTime(accent ? 0.24 : 0.13, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  osc.connect(gain).connect(master);
  osc.start(t);
  osc.stop(t + 0.06);
  track(osc, gain);
}

function track(source, gain) {
  const voice = { source, gain };
  active.add(voice);
  source.onended = () => active.delete(voice);
}

export function silence() {
  if (!ctx) return;
  const t = ctx.currentTime;
  for (const { source, gain } of active) {
    // fondu très court : couper net ferait un clic
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(0, t, 0.03);
    source.stop(t + 0.2);
  }
  active.clear();
}
