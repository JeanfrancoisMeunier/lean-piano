// Micro : le son est analysé sur l'appareil, jamais enregistré ni envoyé.
import { Ear } from './hear.js';

export const supported = Boolean(navigator.mediaDevices?.getUserMedia && window.AudioWorkletNode);

export class Mic {
  // candidates(at) : notes attendues ; onNote(pitch, at) ; onLost() : micro coupé par le système
  constructor({ candidates, onNote, onLost }) {
    Object.assign(this, { candidates, onNote, onLost });
    this.on = false;
  }

  get level() {
    return this.on ? Math.min(1, Math.sqrt(this.ear.level) * 2.2) : 0;
  }

  async start() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    const ctx = new AudioContext();
    try {
      await ctx.audioWorklet.addModule(new URL('./mic-worklet.js', import.meta.url));
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
      throw e;
    }
    this.stream = stream;
    this.ctx = ctx;
    this.ear = new Ear(ctx.sampleRate, this.onNote);
    this.node = new AudioWorkletNode(ctx, 'capture');
    let shift = Infinity; // écart entre l'horloge du son et performance.now()
    this.node.port.onmessage = ({ data }) => {
      shift = Math.min(shift + 0.02, performance.now() - data.time * 1000);
      this.ear.push(data.samples, data.time * 1000 + shift, this.candidates);
    };
    const mute = ctx.createGain();
    mute.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(this.node).connect(mute).connect(ctx.destination);
    stream.getAudioTracks()[0].onended = () => {
      this.stop();
      this.onLost();
    };
    this.on = true;
    this.wake();
  }

  wake() {
    if (this.on && this.ctx.state === 'suspended') this.ctx.resume();
  }

  stop() {
    if (!this.on) return;
    this.on = false;
    this.node.port.onmessage = null;
    this.stream.getTracks().forEach((t) => t.stop());
    this.ctx.close();
  }
}
