// Packs microphone samples into 40 ms chunks of 16-bit PCM (640 samples at 16 kHz).
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Int16Array(640);
    this.n = 0;
  }

  process([input]) {
    const samples = input[0];
    if (!samples) return true;
    for (const s of samples) {
      this.chunk[this.n++] = Math.max(-1, Math.min(1, s)) * 32767;
      if (this.n === this.chunk.length) {
        this.port.postMessage(this.chunk.slice());
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
