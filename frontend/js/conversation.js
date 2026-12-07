import {spokenText, splitWake} from "./wake-word-manager.js";

export const CONVERSATION = Object.freeze({
  OFF: "DESACTIVADO", LISTEN: "ESCUCHANDO", WAKE: "ACTIVADO", CAPTURE: "CAPTURANDO",
  THINK: "INTERPRETANDO", CONFIRM: "ESPERANDO_CONFIRMACION", CONFIRMED: "CONFIRMADO",
  SPEAK: "RESPONDIENDO", CANCELED: "CANCELADO", ERROR: "ERROR", STOP: "DETENER",
});

const STOP = new Set(["detente", "alto", "stop", "detener", "para", "quedate quieta"]);
const YES = new Set(["confirmar", "si confirmar", "confirmo el movimiento"]);
const CANCEL = new Set(["cancelar", "no cancelar", "cancela el movimiento"]);
const INFO = new Set(["que puedes hacer", "que haces", "ayuda", "cuales son los comandos", "como funciona"]);
const ACTION = Object.freeze({
  AVANZAR: "avanzar", RETROCEDER: "retroceder", GIRAR_IZQUIERDA: "girar a la izquierda",
  GIRAR_DERECHA: "girar a la derecha", SUBIR_BRAZO: "levantar el brazo", BAJAR_BRAZO: "bajar el brazo",
  ABRIR_PALA: "abrir la pala", CERRAR_PALA: "cerrar la pala", LUZ: "encender la luz", SONIDO: "activar el sonido",
  DETENER: "detener",
});

export class Conversation {
  constructor({propose, command, speech, chat, show, recognition, audio, fault,
    canSuggest, connectedAI, now = () => performance.now(), defer = (fn, ms) => setTimeout(fn, ms),
    clear = timer => clearTimeout(timer), instructionMs = 7000, confirmationMs = 10000}) {
    Object.assign(this, {propose, command, speech, chat, show, recognition, audio, fault, canSuggest, connectedAI,
      now, defer, clear, instructionMs, confirmationMs});
    this.state = CONVERSATION.OFF;
    this.enabled = false;
    this.epoch = 0;
    this.timer = null;
    this.waitTimer = null;
    this.cancelWait = null;
    this.proposal = null;
    this.clip = null;
  }

  start(keyword, continuous) {
    if (this.enabled) return false;
    this.enabled = true;
    this.keyword = keyword;
    this.continuous = continuous;
    this.status(continuous ? CONVERSATION.LISTEN : CONVERSATION.WAKE);
    return true;
  }

  status(state) {
    this.state = state;
    this.show(state, this.enabled, this.continuous);
  }

  invalidate() {
    this.epoch++;
    this.clear(this.timer);
    this.cancelWait?.();
    this.cancelWait = null;
    this.clear(this.waitTimer);
    this.audio.cancelSegment();
    this.speech.cancel();
    this.proposal = null;
    this.clip = null;
    this.deadline = 0;
    return this.epoch;
  }

  end(error = false) {
    this.enabled = false;
    this.invalidate();
    this.recognition.stop();
    this.command.disarm();
    this.status(error ? CONVERSATION.ERROR : CONVERSATION.OFF);
  }

  ready() {
    this.clear(this.timer);
    this.audio.cancelSegment();
    this.clip = null;
    this.status(this.continuous ? CONVERSATION.LISTEN : CONVERSATION.WAKE);
  }

  async reply(message, after, ticket = this.epoch) {
    this.chat("Asistente", message);
    this.recognition.pause();
    this.status(CONVERSATION.SPEAK);
    await this.speech.speak(message);
    if (ticket !== this.epoch || !this.enabled) return false;
    after();
    if (this.continuous) this.recognition.resume();
    return true;
  }

  waiting() {
    this.status(CONVERSATION.WAKE);
    this.clip = this.audio.segment();
    this.clear(this.timer);
    this.timer = this.defer(() => {
      this.chat("Asistente", "No detecté una instrucción a tiempo.");
      this.ready();
    }, this.instructionMs);
  }

  async manualCapture() {
    if (!this.enabled || this.continuous) return;
    this.status(CONVERSATION.CAPTURE);
    const ticket = this.epoch;
    const input = await this.audio.segment();
    if (ticket !== this.epoch || !this.enabled) return;
    if (!input?.blob) {
      if (!input?.issue) return;
      await this.reply(input.issue, () => this.ready());
      return;
    }
    await this.interpret({audio: input.blob});
  }

  async takeSegment(segment) {
    const bounded = new Promise(resolve => {
      this.cancelWait = () => resolve(null);
      this.waitTimer = this.defer(this.cancelWait, 1400);
    });
    const result = await Promise.race([segment, bounded]);
    this.clear(this.waitTimer);
    this.cancelWait = null;
    return result;
  }

  async interpret(input, segment = null) {
    const ticket = ++this.epoch;
    const received = this.now();
    this.clear(this.timer);
    if (input.text) this.chat("Tú", input.text);
    this.status(segment ? CONVERSATION.CAPTURE : CONVERSATION.THINK);
    if (segment) {
      const recorded = await this.takeSegment(segment);
      if (ticket !== this.epoch) return;
      if (recorded?.blob && (recorded.at === undefined || recorded.at >= received - 450)) input.audio = recorded.blob;
      if (recorded?.issue && !recorded.issue.startsWith("No se detectó voz")) {
        this.audio.cancelSegment();
        await this.reply(recorded.issue, () => this.ready(), ticket);
        return;
      }
    }
    this.audio.cancelSegment();
    this.status(CONVERSATION.THINK);
    const outcome = await this.propose(input);
    if (ticket !== this.epoch || !this.enabled) return;
    if (outcome?.critical) {
      this.fault(outcome.message);
      return;
    }
    const proposal = outcome?.proposal;
    if (!proposal || proposal !== this.command.proposal) {
      await this.reply(outcome?.message || "No identifiqué una instrucción válida.", () => this.ready(), ticket);
      return;
    }
    if (!input.text) this.chat("Tú", proposal.transcripcion);
    this.proposal = proposal;
    await this.reply("¿Confirmas " + ACTION[proposal.codigo] + "?", () => {
      this.deadline = this.now() + this.confirmationMs;
      this.status(CONVERSATION.CONFIRM);
      this.timer = this.defer(() => this.expire(), this.confirmationMs);
    }, ticket);
  }

  expire() {
    if (this.state !== CONVERSATION.CONFIRM) return;
    this.invalidate();
    this.command.disarm("La propuesta de voz caducó.");
    this.chat("Asistente", "La propuesta caducó.");
    this.ready();
  }

  async confirm() {
    if (this.state !== CONVERSATION.CONFIRM || !this.proposal) return false;
    if (this.now() >= this.deadline || this.proposal !== this.command.proposal) {
      this.expire();
      return false;
    }
    const ticket = this.invalidate();
    this.status(CONVERSATION.CONFIRMED);
    const ok = await this.command.confirm();
    if (ticket !== this.epoch || !this.enabled) return false;
    await this.reply(ok ? "Comando confirmado." : "No se pudo confirmar el comando.", () => this.ready(), ticket);
    return ok;
  }

  async cancel() {
    const ticket = this.invalidate();
    this.command.disarm("Solicitud de voz cancelada.");
    this.status(CONVERSATION.CANCELED);
    if (this.enabled) await this.reply("Movimiento cancelado.", () => this.ready(), ticket);
  }

  async stop() {
    const ticket = this.invalidate();
    const local = this.command.mode === "local";
    this.status(CONVERSATION.STOP);
    const ok = await this.command.stop();
    if (ticket !== this.epoch) return ok;
    if (!this.enabled) {
      this.status(CONVERSATION.OFF);
      return ok;
    }
    const message = ok ? (local ? "Simulación detenida." : "El backend confirmó la orden DETENER.") :
      "La detención no se confirmó.";
    await this.reply(message, () => this.ready(), ticket);
    return ok;
  }

  async receive(text) {
    if (!this.enabled || !this.continuous || this.state === CONVERSATION.SPEAK) return;
    const triggered = splitWake(text, this.keyword);
    const words = triggered ?? spokenText(text);
    if (STOP.has(words)) {
      if (this.state === CONVERSATION.STOP) return;
      this.chat("Tú", words);
      return this.stop();
    }
    if ([CONVERSATION.THINK, CONVERSATION.CAPTURE, CONVERSATION.CONFIRMED, CONVERSATION.STOP].includes(this.state)) return;
    const explicit = words.replace(/,\s*/g, " ");
    const replacing = this.state === CONVERSATION.CONFIRM;
    if (replacing) {
      if (YES.has(explicit) || CANCEL.has(explicit)) {
        this.chat("Tú", words);
        return YES.has(explicit) ? this.confirm() : this.cancel();
      }
      if (!this.canSuggest(words) && triggered === null) return;
      this.invalidate();
      this.command.disarm("Propuesta anterior invalidada.");
      this.ready();
    }
    if (YES.has(explicit) || CANCEL.has(explicit)) return;
    if (triggered === null && !replacing && this.state !== CONVERSATION.WAKE) return;
    if (!words) return this.reply("Te escucho.", () => this.waiting());
    if (INFO.has(words)) {
      this.chat("Tú", words);
      this.audio.cancelSegment();
      this.clear(this.timer);
      return this.reply("Puedo interpretar los comandos de la excavadora, simularlos tras tu confirmación y detener la simulación. Di confirmar, cancelar o detente.", () => this.ready());
    }
    if (!this.canSuggest(words)) {
      this.audio.cancelSegment();
      this.clear(this.timer);
      this.chat("Tú", words);
      return this.reply("No identifiqué una sola instrucción del catálogo.", () => this.ready());
    }
    const segment = triggered === null && this.connectedAI() ? this.clip : null;
    return this.interpret({text: words}, segment);
  }
}
