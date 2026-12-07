import {MAX_AUDIO_MS, MAX_AUDIO_BYTES} from "./config.js";

export function sampleLevels(samples) {
  let sum = 0;
  let peak = 0;
  for (const sample of samples) {
    sum += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  return {rms: Math.sqrt(sum / (samples.length || 1)), peak};
}

export class VoiceActivity {
  constructor(rate, {silence = 900, sensitivity = 1, calibration = 300, preRoll = 200, maxWait = 7000} = {}) {
    Object.assign(this, {rate, silence, sensitivity, calibration, preRoll, maxWait});
    this.floor = .002;
    this.calibrated = 0;
    this.disarm();
  }

  disarm() {
    this.armed = false;
    this.chunks = [];
    this.before = [];
    this.beforeFrames = 0;
    this.frames = 0;
    this.waited = 0;
    this.voiced = 0;
    this.quiet = 0;
    this.hot = 0;
  }

  arm() {
    this.disarm();
    this.armed = true;
  }

  push(samples) {
    const {rms, peak} = sampleLevels(samples);
    const ms = samples.length * 1000 / this.rate;
    const calibrating = this.calibrated < this.calibration;
    this.calibrated += ms;
    // Set the floor only from quiet input once speech has started.
    const threshold = Math.max(.0028, this.floor * 3 * this.sensitivity);
    const loud = !calibrating && rms >= threshold;
    if ((calibrating && rms <= .045) || (!this.voiced && rms <= Math.max(threshold * 1.5, .012))) {
      const adaptation = calibrating ? .16 : .08;
      this.floor = Math.max(.0005, Math.min(.04, this.floor * (1 - adaptation) + rms * adaptation));
    }
    const report = {rms, peak, floor: this.floor, ms: this.frames * 1000 / this.rate, status: calibrating ? "Calibrando" : "En espera"};
    if (!this.armed) return report;
    this.waited += ms;
    this.hot = loud ? this.hot + ms : 0;
    if (!this.chunks.length) {
      this.before.push(samples);
      this.beforeFrames += samples.length;
      while (this.before.length > 1 && (this.beforeFrames - this.before[0].length) * 1000 / this.rate >= this.preRoll) {
        this.beforeFrames -= this.before.shift().length;
      }
      if (this.hot < 60) {
        if (this.waited >= this.maxWait) {
          this.disarm();
          return {...report, empty: true};
        }
        return report;
      }
      this.chunks = this.before.slice(0, -1);
      this.frames = this.beforeFrames - samples.length;
      this.before = [];
      this.voiced = this.hot - ms;
    }
    this.chunks.push(samples);
    this.frames += samples.length;
    this.voiced += loud ? ms : 0;
    this.quiet = loud ? 0 : this.quiet + ms;
    const duration = this.frames * 1000 / this.rate;
    report.ms = duration;
    report.status = loud ? "Señal detectada" : "Silencio de cierre";
    if (duration >= MAX_AUDIO_MS || 44 + this.frames * 2 > MAX_AUDIO_BYTES) {
      this.disarm();
      return {...report, overrun: true};
    }
    if (this.quiet >= this.silence) {
      if (this.voiced < 160) {
        this.chunks = [];
        this.frames = 0;
        this.voiced = 0;
        this.quiet = 0;
        if (this.waited >= this.maxWait) {
          this.disarm();
          return {...report, empty: true};
        }
        return {...report, status: "Señal breve descartada"};
      }
      const trim = Math.floor(Math.max(0, this.quiet - 140) * this.rate / 1000);
      let remaining = this.frames - trim;
      const clip = [];
      for (const chunk of this.chunks) {
        if (remaining <= 0) break;
        clip.push(chunk.subarray(0, remaining));
        remaining -= chunk.length;
      }
      report.ms = (this.frames - trim) * 1000 / this.rate;
      this.disarm();
      return {...report, clip};
    }
    return report;
  }
}
