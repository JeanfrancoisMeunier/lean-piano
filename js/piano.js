// Connexion au piano par USB (Web MIDI).

export const supported = 'requestMIDIAccess' in navigator;

export class Piano {
  constructor({ onNote, onChange }) {
    this.onNote = onNote;
    this.onChange = onChange;
    this.access = null;
    this.denied = false;
  }

  get inputs() {
    if (!this.access) return [];
    return [...this.access.inputs.values()].filter((i) => i.state === 'connected' && !/through/i.test(i.name ?? ''));
  }

  get name() {
    return this.inputs.map((i) => i.name).join(', ');
  }

  get connected() {
    return this.inputs.length > 0;
  }

  async autoConnect() {
    if (!supported) return;
    try {
      const { state } = await navigator.permissions.query({ name: 'midi' });
      if (state === 'granted') await this.connect();
    } catch { /* le bouton de connexion reste disponible */ }
  }

  async connect() {
    if (!supported) return;
    try {
      this.access ??= await navigator.requestMIDIAccess();
      this.denied = false;
      this.access.onstatechange = () => this.listen();
    } catch {
      this.denied = true;
    }
    this.listen();
  }

  listen() {
    for (const input of this.inputs) input.onmidimessage = (e) => this.receive(e);
    this.onChange();
  }

  receive({ data, timeStamp }) {
    const [status, pitch, vel] = data;
    const kind = status & 0xf0;
    if (kind !== 0x90 && kind !== 0x80) return;
    this.onNote(pitch, kind === 0x90 && vel > 0, timeStamp || performance.now());
  }
}
