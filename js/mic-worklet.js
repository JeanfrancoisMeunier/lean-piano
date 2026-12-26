// Regroupe le son du micro en blocs de 1024 échantillons et les transmet à l'application.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(1024);
    this.n = 0;
  }

  process([input]) {
    const samples = input[0];
    if (!samples) return true;
    for (const v of samples) {
      this.block[this.n++] = v;
      if (this.n === this.block.length) {
        this.port.postMessage({ samples: this.block, time: currentTime });
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('capture', Capture);
