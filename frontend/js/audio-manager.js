import {MAX_AUDIO_BYTES, MAX_AUDIO_MS} from "./config.js";
import {VoiceActivity} from "./voice-activity.js";

export function encodeWAV(chunks, rate) {
  const frames = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const length = 44 + frames * 2;
  if (!frames || length > MAX_AUDIO_BYTES || frames > rate * MAX_AUDIO_MS / 1000) {
    throw new Error("La grabación está vacía o excede el límite.");
  }
  const bytes = new ArrayBuffer(length);
  const header = new DataView(bytes);
  const ascii = (offset, value) => Array.from(value).forEach((char, i) => header.setUint8(offset + i, char.charCodeAt(0)));
  ascii(0, "RIFF"); header.setUint32(4, length - 8, true); ascii(8, "WAVE");
  ascii(12, "fmt "); header.setUint32(16, 16, true); header.setUint16(20, 1, true);
  header.setUint16(22, 1, true); header.setUint32(24, rate, true); header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true); header.setUint16(34, 16, true);
  ascii(36, "data"); header.setUint32(40, frames * 2, true);
  let offset = 44;
  for (const chunk of chunks) {
    for (const sample of chunk) {
      const value = Math.max(-1, Math.min(1, sample));
      header.setInt16(offset, value * (value < 0 ? 32768 : 32767), true);
      offset += 2;
    }
  }
  return new Blob([bytes], {type: "audio/wav"});
}

export class AudioManager {
  constructor({canvas, levels, lifecycle, failed}) {
    Object.assign(this, {canvas, levels, lifecycle, failed});
    this.capture = null;
    this.draw();
  }

  async open({device, silence, sensitivity} = {}) {
    if (this.capture) throw new Error("El micrófono ya está inicializándose o abierto.");
    if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioContext || !globalThis.AudioWorkletNode) {
      throw new Error("El micrófono requiere AudioWorklet en un navegador compatible, desde localhost o HTTPS.");
    }
    const capture = {};
    this.capture = capture;
    this.lifecycle("Solicitando permiso");
    try {
      // Create and resume during the initiating click, before any permission await.
      const context = new AudioContext();
      capture.context = context;
      const resumed = context.resume().then(() => true, () => false);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(device ? {deviceId: {exact: device}} : {}),
          channelCount: {ideal: 1}, echoCancellation: true, noiseSuppression: true,
          autoGainControl: false,
        },
      });
      if (this.capture !== capture) {
        stream.getTracks().forEach(track => track.stop());
        return null;
      }
      capture.stream = stream;
      const rate = context.sampleRate;
      if (rate < 8000 || rate > 96000) throw new Error("La frecuencia de entrada está fuera del rango WAV admitido (8–96 kHz).");
      const track = stream.getAudioTracks()[0];
      if (!track || !track.enabled || track.readyState !== "live") throw new Error("La entrada de audio no está activa.");
      capture.track = track;
      track.addEventListener("ended", () => this.fail(capture, "El dispositivo de entrada se desconectó."));
      await context.audioWorklet.addModule(new URL("./pcm-worklet.js", import.meta.url));
      if (this.capture !== capture) return null;
      capture.vad = new VoiceActivity(rate, {silence, sensitivity});
      capture.analyser = context.createAnalyser();
      capture.analyser.fftSize = 1024;
      capture.worklet = new AudioWorkletNode(context, "pcm-recorder", {channelCount: 1, channelCountMode: "explicit"});
      capture.worklet.onprocessorerror = () => this.fail(capture, "Falló el procesamiento PCM del micrófono.");
      capture.worklet.port.onmessage = ({data}) => this.frame(capture, data);
      const source = context.createMediaStreamSource(stream);
      const mute = context.createGain();
      mute.gain.value = 0;
      source.connect(capture.analyser).connect(capture.worklet).connect(mute).connect(context.destination);
      if (context.state !== "running") {
        const ready = await Promise.race([resumed, new Promise(resolve => {
          capture.resumeTimer = setTimeout(() => resolve(false), 2500);
        })]);
        clearTimeout(capture.resumeTimer);
        if (this.capture !== capture) return null;
        if (!ready || context.state !== "running") throw new Error("El navegador dejó suspendido el audio. Vuelve a iniciar con la pestaña visible.");
      }
      context.addEventListener("statechange", () => {
        if (context.state !== "running") this.fail(capture, "El navegador interrumpió el contexto de audio.");
      });
      capture.lastFrame = performance.now();
      capture.watchdog = setInterval(() => {
        if (performance.now() - capture.lastFrame > 2500) this.fail(capture, "Hay permiso, pero no llegan muestras PCM. Comprueba la entrada seleccionada.");
      }, 1000);
      this.lifecycle("Activo · " + rate + " Hz", track.label || "Micrófono seleccionado");
      this.draw(capture);
      return track;
    } catch (error) {
      if (capture !== this.capture) return null;
      this.close();
      throw new Error({
        NotAllowedError: "Da permiso de micrófono al sitio y revisa la privacidad del sistema.",
        NotFoundError: "No hay un micrófono disponible. Conecta o selecciona una entrada.",
        OverconstrainedError: "La entrada seleccionada ya no está disponible.",
        NotReadableError: "El micrófono está ocupado o no está accesible.",
      }[error.name] || error.message);
    }
  }

  frame(capture, samples) {
    if (this.capture !== capture) return;
    capture.lastFrame = performance.now();
    let report = capture.vad.push(samples);
    if (report.status === "Calibrando" && capture.segment) {
      report = {...report, ms: 0};
    }
    if (capture.lastReport === undefined || capture.lastFrame - capture.lastReport >= 70 || report.clip) {
      capture.lastReport = capture.lastFrame;
      this.levels(report);
    }
    if (report.empty) this.finishSegment(capture, {issue: "No se detectó voz. Acércate al micrófono y revisa el nivel de entrada."});
    if (report.overrun) this.finishSegment(capture, {issue: "La frase superó el límite sin silencio. Intenta una instrucción más breve."});
    if (report.clip) {
      try {
        this.finishSegment(capture, {
          blob: encodeWAV(report.clip, capture.context.sampleRate), ms: report.ms, at: capture.lastFrame,
        });
      } catch (error) {
        this.finishSegment(capture, {issue: error.message});
      }
    }
  }

  segment() {
    const capture = this.capture;
    if (!capture?.vad) return Promise.resolve({issue: "El micrófono no está activo."});
    this.finishSegment(capture, null);
    capture.vad.arm();
    return new Promise(resolve => { capture.segment = resolve; });
  }

  finishSegment(capture, result) {
    const resolve = capture.segment;
    capture.segment = null;
    capture.vad?.disarm();
    resolve?.(result);
  }

  cancelSegment() {
    if (this.capture) this.finishSegment(this.capture, null);
  }

  fail(capture, message) {
    if (this.capture !== capture) return;
    this.close();
    this.failed(message);
  }

  close() {
    const capture = this.capture;
    this.capture = null;
    if (!capture) return;
    this.finishSegment(capture, null);
    clearTimeout(capture.resumeTimer);
    clearInterval(capture.watchdog);
    if (capture.frame !== undefined) cancelAnimationFrame(capture.frame);
    capture.worklet?.port.close();
    capture.stream?.getTracks().forEach(track => track.stop());
    if (capture.context && capture.context.state !== "closed") capture.context.close().catch(() => {});
    this.levels({rms: 0, peak: 0, floor: 0, ms: 0, status: "Inactivo"});
    this.lifecycle("Inactivo");
    this.draw();
  }

  draw(capture) {
    const ctx = this.canvas.getContext("2d");
    const {width, height} = this.canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = capture ? "#79d3fc" : "#9b9283";
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (capture) {
      const samples = capture.display || (capture.display = new Float32Array(capture.analyser.fftSize));
      capture.analyser.getFloatTimeDomainData(samples);
      for (let i = 0; i < samples.length; i++) {
        const x = i * width / (samples.length - 1);
        const y = height / 2 - samples[i] * height * .48;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      capture.frame = requestAnimationFrame(() => this.draw(capture));
    } else {
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
    }
    ctx.stroke();
  }
}
