import {STATES} from "./config.js";

export class CommandController {
  constructor({
    catalog, remoteReady, move, log, update, haltCapture = () => {},
    wait = (callback, ms) => setTimeout(callback, ms), clear = timer => clearTimeout(timer),
  }) {
    Object.assign(this, {catalog, remoteReady, move, log, update, haltCapture, wait, clear});
    this.state = STATES.IDLE;
    this.mode = "local";
    this.epoch = 0;
    this.proposal = null;
    this.active = false;
    this.stopping = false;
    this.remoteUncertain = false;
    this.timer = null;
    this.abort = null;
    this.publish();
  }

  publish() {
    this.update({state: this.state, mode: this.mode, proposal: this.proposal, active: this.active, stopping: this.stopping});
  }

  setMode(mode) {
    if (mode === "remote" && !this.remoteReady()) {
      this.disarm("Modo remoto bloqueado. Comprueba sesión, catálogo y WSS.", true);
      return false;
    }
    if (mode !== this.mode) {
      this.disarm("Cambio de modo");
      this.mode = mode;
      this.publish();
    }
    return true;
  }

  invalidate() {
    this.epoch++;
    this.proposal = null;
    this.abort?.abort();
    this.abort = null;
    this.clear(this.timer);
    this.haltCapture();
    this.active = false;
  }

  disarm(reason, error = false) {
    this.invalidate();
    this.state = error ? STATES.ERROR : STATES.IDLE;
    this.publish();
    if (reason) this.log(error ? "Error" : "Sistema", reason);
  }

  recording() {
    if (this.active || this.stopping) return null;
    this.invalidate();
    this.state = STATES.RECORDING;
    this.publish();
    return this.epoch;
  }

  async interpret(load) {
    if (this.active || this.stopping) return;
    this.invalidate();
    const epoch = this.epoch;
    this.abort = new AbortController();
    this.state = STATES.THINKING;
    this.publish();
    try {
      const result = await load(this.abort.signal);
      if (epoch !== this.epoch) return;
      const entry = this.catalog().find(item => item.nombre === result?.codigo);
      if (!entry || result.valido !== true || typeof result.transcripcion !== "string" || !result.transcripcion.trim() ||
          result.transcripcion.length > 240 || !Number.isInteger(result.duracion_ms) || result.duracion_ms < 500 || result.duracion_ms > 1000) {
        throw new Error("La interpretación no coincide con el catálogo autorizado.");
      }
      this.proposal = {...result, number: entry.codigo};
      this.state = STATES.PROPOSAL;
      this.log("Propuesta", result.codigo + " · " + result.duracion_ms + " ms");
      this.publish();
    } catch (error) {
      if (epoch === this.epoch) this.disarm(error.message, true);
    } finally {
      if (epoch === this.epoch) this.abort = null;
    }
  }

  async confirm() {
    if (this.state !== STATES.PROPOSAL || !this.proposal || this.active || this.stopping) return false;
    const command = this.proposal;
    if (this.mode === "remote" && (
      !this.remoteReady(command.number) || (this.remoteUncertain && command.number !== 11)
    )) {
      this.disarm("Control remoto bloqueado. Verifica el canal y, si hay una orden incierta, solicita DETENER.", true);
      return false;
    }
    this.proposal = null;
    this.state = STATES.CONFIRMED;
    this.active = true;
    this.log("Confirmación", command.codigo, {codigo: command.number, resultado: "confirmacion"});
    this.publish();
    if (command.number === 11) return this.stop(false);
    if (this.mode === "local") {
      this.log("Simulación", "Comando local " + command.codigo, {codigo: command.number, resultado: "simulacion"});
      this.timer = this.wait(() => this.disarm("Simulación finalizada"), command.duracion_ms);
      return true;
    }
    const epoch = this.epoch;
    this.remoteUncertain = true;
    try {
      await this.move(command.number, () => this.epoch === epoch && this.mode === "remote" && this.remoteReady(command.number));
      if (epoch === this.epoch) {
        this.remoteUncertain = false;
        this.disarm("Respuesta de movimiento recibida");
      }
      return true;
    } catch (error) {
      if (epoch === this.epoch) this.disarm(error.message, true);
      return false;
    }
  }

  async stop(manual = true) {
    if (this.stopping) return false;
    this.disarm();
    if (manual) this.log("Confirmación", "DETENER manual", {codigo: 11, resultado: "confirmacion"});
    if (this.mode === "local") {
      this.log("Simulación", "Simulación detenida", {codigo: 11, resultado: "simulacion"});
      return true;
    }
    if (!this.remoteReady(11)) {
      this.disarm("DETENER remoto bloqueado por falta de sesión, catálogo o WSS verificados.", true);
      return false;
    }
    const epoch = this.epoch;
    this.remoteUncertain = true;
    this.stopping = true;
    this.publish();
    try {
      await this.move(11, () => this.epoch === epoch && this.mode === "remote" && this.remoteReady(11));
      if (epoch === this.epoch) this.remoteUncertain = false;
      return true;
    } catch (error) {
      if (epoch === this.epoch) this.disarm(error.message, true);
      return false;
    } finally {
      this.stopping = false;
      this.publish();
    }
  }
}
