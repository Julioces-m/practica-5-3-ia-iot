import {normalize} from "./config.js";

const SUFFIX = /[.!?¿¡,;:]+$/u;
const SEPARATOR = /^[\s,.!?¿¡;:]+/u;

export function spokenText(text) {
  return normalize(text).replace(SEPARATOR, "").replace(SUFFIX, "").trim();
}

export function splitWake(text, keyword) {
  const phrase = spokenText(text);
  const trigger = spokenText(keyword);
  if (!trigger || !phrase.startsWith(trigger)) return null;
  const rest = phrase.slice(trigger.length);
  if (rest && !SEPARATOR.test(rest)) return null;
  return rest.replace(SEPARATOR, "");
}

export class WakeWordManager {
  constructor({Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition,
    final, interim, report, failed, defer = (fn, ms) => setTimeout(fn, ms), clear = timer => clearTimeout(timer)} = {}) {
    Object.assign(this, {Recognition, final, interim, report, failed, defer, clear});
    this.running = false;
    this.recognition = null;
    this.current = null;
    this.timer = null;
    this.startupTimer = null;
  }

  async mode(cloudConsent) {
    if (!this.Recognition) return null;
    if (typeof this.Recognition.available === "function" && "processLocally" in this.Recognition.prototype) {
      try {
        if (await this.Recognition.available({langs: ["es-MX"], processLocally: true}) === "available") return "local";
      } catch {
        // A policy, browser build or missing language pack can disable local recognition.
      }
    }
    return cloudConsent ? "browser" : null;
  }

  start(mode, track) {
    this.current = {mode, track, failures: 0, networkFailures: 0};
    this.running = true;
    this.listen();
  }

  resume() {
    if (this.running || !this.current) return;
    this.running = true;
    this.timer = this.defer(() => this.listen(), 220);
  }

  listen() {
    const session = this.current;
    if (!this.running || this.recognition || !session) return;
    const recognizer = new this.Recognition();
    this.recognition = recognizer;
    recognizer.lang = "es-MX";
    recognizer.continuous = true;
    recognizer.interimResults = true;
    recognizer.maxAlternatives = 1;
    if ("processLocally" in recognizer) recognizer.processLocally = session.mode === "local";
    recognizer.onstart = () => {
      if (this.recognition !== recognizer) return;
      this.clear(this.startupTimer);
      this.report(session.mode === "local" ? "Reconocimiento local" : "Reconocimiento del navegador");
    };
    recognizer.onresult = event => {
      if (this.recognition !== recognizer) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (this.recognition !== recognizer) break;
        const result = event.results[i];
        const text = result[0]?.transcript?.trim();
        if (!text) continue;
        if (result.isFinal) {
          session.failures = 0;
          session.networkFailures = 0;
          this.final(text);
        } else this.interim(text);
      }
    };
    recognizer.onerror = event => {
      if (this.recognition !== recognizer) return;
      if (
    event.error === "network" &&
    this.mayRetry?.() &&
    session.networkFailures < 3
) {
    session.networkFailures++;

    const delay = session.networkFailures * 1500;

    this.pause();

    this.report(
        `Reconectando voz (${session.networkFailures}/3)`
    );

    this.running = true;

    this.timer = this.defer(() => {
        if (!this.running || this.current !== session) return;

        if (!this.mayRetry?.()) {
            this.failure("Reconocimiento de voz interrumpido.");
            return;
        }

        this.listen();
    }, delay);

    return;
}
      const errors = {
        "not-allowed": "El navegador bloqueó el reconocimiento de voz.",
        "service-not-allowed": "El servicio de voz del navegador no está disponible.",
        "audio-capture": "El reconocimiento del navegador no pudo acceder a la entrada.",
        "language-not-supported": "El reconocimiento en español no está disponible.",
        network: "El reconocimiento del navegador perdió la conexión.",
      };
      if (errors[event.error]) this.failure(errors[event.error]);
    };
    recognizer.onend = () => {
      if (this.recognition !== recognizer) return;
      this.clear(this.startupTimer);
      this.recognition = null;
      // Some browsers end continuous sessions after an extended pause.
      if (++session.failures > 16) {
        this.failure("El navegador finalizó repetidamente el reconocimiento.");
        return;
      }
      this.timer = this.defer(() => this.listen(), 350);
    };
    try {
      this.startupTimer = this.defer(() => {
        if (this.recognition === recognizer) this.failure("El navegador no inició el reconocimiento de voz a tiempo.");
      }, 5000);
      // Implementations that support an audio track can reuse the selected input.
      recognizer.start(session.track);
    } catch {
      this.failure("No se pudo iniciar el reconocimiento continuo en este navegador.");
    }
  }

  pause() {
    this.running = false;
    this.clear(this.timer);
    this.clear(this.startupTimer);
    const recognizer = this.recognition;
    this.recognition = null;
    if (recognizer) {
      try { recognizer.abort(); } catch { /* Already closed by the browser. */ }
    }
  }

  stop() {
    this.pause();
    this.current = null;
  }

  failure(message) {
    this.stop();
    this.failed(message);
  }
}
