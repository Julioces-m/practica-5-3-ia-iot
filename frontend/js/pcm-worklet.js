class PcmRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(Math.round(sampleRate * .02));
    this.used = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.buffer[this.used++] = sample;
      if (this.used !== this.buffer.length) continue;
      const frame = this.buffer;
      this.port.postMessage(frame, [frame.buffer]);
      this.buffer = new Float32Array(Math.round(sampleRate * .02));
      this.used = 0;
    }
    return true;
  }
}

registerProcessor("pcm-recorder", PcmRecorder);
