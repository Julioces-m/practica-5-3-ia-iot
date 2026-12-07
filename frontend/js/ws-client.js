const EVENTS = new Set([
  "conexion_inicial", "movimiento_individual", "dispositivo_conectado", "dispositivo_desconectado",
  "demo_inicio", "demo_movimiento", "demo_detener", "demo_fin", "demo_cancelada", "demo_error",
]);

export class PanelSocket {
  constructor({create = url => new WebSocket(url), report, lost, event, timeout = 15000, retries = 2}) {
    Object.assign(this, {create, report, lost, event, timeout, retries});
    this.socket = null;
    this.ready = false;
    this.timer = null;
    this.vehicle = null;
    this.watcher = null;
    this.retryTimer = null;
    this.closing = null;
  }

  watch(url, vehicle, token) {
    if (this.watcher?.url === url && this.watcher.vehicle === vehicle) return;
    this.close();
    this.watcher = {url, vehicle, token, attempts: 0, closingChecks: 0};
    this.openWatch(this.watcher);
  }

  refresh() {
    if (!this.watcher) return;
    const {url, vehicle, token} = this.watcher;
    this.close("Renovando conexión WSS");
    this.watch(url, vehicle, token);
  }

  async openWatch(watcher) {
    if (watcher !== this.watcher) return;
    if (this.closing && this.closing.readyState !== 3) {
      if (++watcher.closingChecks <= 20) {
        this.retryTimer = setTimeout(() => this.openWatch(watcher), 150);
      } else this.close("El socket anterior no cerró a tiempo");
      return;
    }
    watcher.closingChecks = 0;
    this.closing = null;
    try {
      const token = await watcher.token();
      if (watcher === this.watcher) this.connect(watcher.url, watcher.vehicle, token);
    } catch {
      if (watcher === this.watcher) this.close("No se pudo iniciar WSS con la sesión actual");
    }
  }

  retry(watcher, code) {
    if (!watcher || watcher !== this.watcher) return;
    if (code === 1008 || watcher.attempts >= this.retries) {
      this.watcher = null;
      return;
    }
    watcher.closingChecks = 0;
    const seconds = 2 ** watcher.attempts++;
    this.report("Reconexión WSS en " + seconds + " s");
    this.retryTimer = setTimeout(() => this.openWatch(watcher), seconds * 1000);
  }

  connect(url, vehicle, token) {
    if (this.socket) return false;
    const socket = this.create(url);
    let authenticated = false;
    this.vehicle = vehicle;
    this.socket = socket;
    this.report("Conectando");
    const fail = (message, code) => {
      if (socket !== this.socket) return;
      const watcher = this.watcher;
      this.disconnect(message);
      this.lost(message);
      this.retry(watcher, code);
    };
    this.timer = setTimeout(() => fail("Autenticación WSS agotada"), this.timeout);
    socket.addEventListener("open", () => {
      if (socket !== this.socket) return;
      try {
        socket.send(JSON.stringify({tipo_evento: "autenticacion_panel", token}));
      } catch {
        fail("No se pudo autenticar el panel WSS");
      }
    });
    socket.addEventListener("message", message => {
      if (socket !== this.socket) return;
      let data;
      try { data = JSON.parse(message.data); } catch { fail("Trama WSS inválida"); return; }
      if (!data || typeof data.tipo_evento !== "string") { fail("Trama WSS inválida"); return; }
      if (data.vehiculo_id !== vehicle) return;
      if (data.tipo_evento === "autenticacion_exitosa" && data.rol_conexion === "panel") {
        authenticated = true;
        clearTimeout(this.timer);
        this.report("Panel autenticado · esperando estado");
        if (this.watcher) this.event(data);
        return;
      }
      if (authenticated && data.tipo_evento === "conexion_inicial" && Object.hasOwn(data, "estado")) {
        clearTimeout(this.timer);
        this.ready = true;
        this.report("Panel autenticado");
      }
      if (authenticated && EVENTS.has(data.tipo_evento)) this.event(data);
    });
    socket.addEventListener("error", () => fail("Error de transporte WSS"));
    socket.addEventListener("close", e => fail("WSS cerrado (" + e.code + ")", e.code));
    return true;
  }

  close(message = "Desconectado") {
    this.watcher = null;
    clearTimeout(this.retryTimer);
    this.disconnect(message);
  }

  disconnect(message) {
    const socket = this.socket;
    this.socket = null;
    this.ready = false;
    this.vehicle = null;
    clearTimeout(this.timer);
    if (socket && socket.readyState !== 3) {
      this.closing = socket;
      if (socket.readyState < 2) socket.close();
    }
    this.report(message);
  }
}
