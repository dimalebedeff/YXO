const CHUNK = 2048; // кратно шагу сетки в lib/spectrum.js

class Recorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.reset();
    this.done = false;
    this.port.onmessage = () => {
      this.flush();
      this.done = true;
      this.port.postMessage({ type: 'done' });
    };
  }

  reset() {
    this.left = new Float32Array(CHUNK);
    this.right = new Float32Array(CHUNK);
    this.size = 0;
  }

  flush() {
    if (!this.size) return;
    const left = this.left.slice(0, this.size);
    const right = this.right.slice(0, this.size);
    this.port.postMessage({ type: 'chunk', left, right }, [left.buffer, right.buffer]);
    this.reset();
  }

  process([input]) {
    if (this.done) return false;
    if (input.length) {
      const left = input[0];
      this.left.set(left, this.size);
      this.right.set(input[1] ?? left, this.size);
      this.size += left.length;
      if (this.size + left.length > CHUNK) this.flush();
    }
    return true;
  }
}

registerProcessor('yxo-recorder', Recorder);
