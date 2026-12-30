/**
 * The microphone for dictation, in the browser's audio thread: its sound at
 * the device's own rate (usually 48 or 44.1 kHz), as 16 kHz mono, the rate
 * TinyASR hears, in pieces of 40 ms sent to the page. Each sample out is the
 * average of the samples in its span, which keeps out the high sounds a
 * plain pick would fold down into speech. Not bundled: build.cjs copies it
 * to dist/dictate/microphone.js, which the page adds to its AudioContext.
 */

const RATE = 16000;
const PIECE = 640;

class Microphone extends AudioWorkletProcessor {
  constructor() {
    super();
    /** Samples in per sample out. */
    this.step = sampleRate / RATE;
    this.position = 0;
    this.next = this.step;
    this.sum = 0;
    this.count = 0;
    this.last = 0;
    this.piece = new Float32Array(PIECE);
    this.length = 0;
  }

  emit(sample) {
    this.piece[this.length++] = sample;
    if (this.length < PIECE) return;
    this.port.postMessage(this.piece, [this.piece.buffer]);
    this.piece = new Float32Array(PIECE);
    this.length = 0;
  }

  process([channels]) {
    if (!channels?.length) return true;
    const frames = channels[0].length;
    for (let frame = 0; frame < frames; frame++) {
      let sample = 0;
      for (const channel of channels) sample += channel[frame];
      this.sum += sample / channels.length;
      this.count++;
      this.position++;
      // Below 16 kHz (a Bluetooth headset), a sample in stands for more than one out.
      while (this.position >= this.next) {
        if (this.count) this.last = this.sum / this.count;
        this.emit(this.last);
        this.sum = 0;
        this.count = 0;
        this.next += this.step;
      }
    }
    return true;
  }
}

registerProcessor('margin-microphone', Microphone);
