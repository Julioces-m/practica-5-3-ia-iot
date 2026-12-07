export class RequestError extends Error {
  constructor(status, detail) {
    super({
      401: "Sesión requerida, vencida o inválida.",
      403: "La cuenta no tiene permiso para esta operación.",
      429: "Se alcanzó un límite de solicitudes.",
      503: "Servicio o dispositivo no disponible.",
      504: "Se agotó el tiempo de espera. La ejecución puede ser incierta.",
    }[status] || "La solicitud devolvió HTTP " + status + ".");
    if (detail?.error?.mensaje && typeof detail.error.mensaje === "string") this.message = detail.error.mensaje;
    this.status = status;
  }
}

export async function requestJSON(url, options = {}, timeout = 12000, onStatus = () => {}) {
  const ownSignal = AbortSignal.timeout(timeout);
  const signal = options.signal ? AbortSignal.any([ownSignal, options.signal]) : ownSignal;
  let response;
  try {
    response = await fetch(url, {...options, signal, redirect: "error", cache: "no-store"});
    onStatus(response.status);
    const content = await response.json().catch(error => {
      if (!response.ok) return null;
      if (signal.aborted) throw error;
      throw new Error("El servicio devolvió un JSON inválido.");
    });
    if (!response.ok) throw new RequestError(response.status, content);
    return content;
  } catch (error) {
    if (ownSignal.aborted) throw new RequestError(504);
    throw error;
  }
}

export class IoTClient {
  constructor({config, fetchJSON = requestJSON, onSession = () => {}}) {
    this.config = config;
    this.fetchJSON = fetchJSON;
    this.onSession = onSession;
    this.session = null;
    this.revision = 0;
    this.refreshing = null;
  }

  resource(path, options, timeout) {
    return this.fetchJSON(this.config().api + path, options, timeout);
  }

  post(path, payload, headers = {}) {
    return this.resource(path, {
      method: "POST", headers: {...headers, "Content-Type": "application/json"},
      body: JSON.stringify(payload),
    }, 15000);
  }

  save(data, revision) {
    if (revision !== this.revision) throw new Error("La operación de sesión ya no está vigente.");
    if (
      typeof data?.access_token !== "string" || !data.access_token ||
      typeof data.refresh_token !== "string" || !data.refresh_token ||
      data.token_type !== "bearer" || !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0
    ) throw new Error("El backend devolvió una sesión con formato inválido.");
    this.session = {access: data.access_token, refresh: data.refresh_token, expires: Date.now() + data.expires_in * 1000};
    this.onSession(this.session.expires);
  }

  async login(correo, password) {
    this.clear();
    const revision = this.revision;
    this.save(await this.post("/api/v1/auth/login", {correo, password}), revision);
  }

  clear(failure = null) {
    this.revision++;
    this.session = null;
    this.refreshing = null;
    this.onSession(null, failure);
  }

  async logout() {
    const refresh_token = this.session?.refresh;
    this.clear();
    if (refresh_token) await this.post("/api/v1/auth/logout", {refresh_token});
  }

  async token({refresh = true, force = false} = {}) {
    if (!this.session) throw new RequestError(401);
    if (!force && this.session.expires > Date.now() + (refresh ? 15000 : 0)) return this.session.access;
    if (!refresh) throw new RequestError(401);
    if (this.refreshing) return this.refreshing;
    const revision = this.revision;
    this.refreshing = this.post("/api/v1/auth/refresh", {refresh_token: this.session.refresh}).then(result => {
      this.save(result, revision);
      return this.session.access;
    }).catch(error => {
      if (revision === this.revision) this.clear(error.message);
      throw error;
    }).finally(() => {
      if (revision === this.revision) this.refreshing = null;
    });
    return this.refreshing;
  }

  headers(token) {
    const company = this.config().company;
    return {Authorization: "Bearer " + token, ...(company ? {"X-Empresa-ID": String(company)} : {})};
  }

  async read(path) {
    const token = await this.token();
    const revision = this.revision;
    try {
      const result = await this.resource(path, {headers: this.headers(token)});
      if (revision !== this.revision) throw new Error("La sesión cambió mientras llegaba la respuesta.");
      return result;
    } catch (error) {
      if (error.status === 401 && revision === this.revision) this.clear(error.message);
      throw error;
    }
  }

  health() { return this.resource("/health"); }
  me() { return this.read("/api/v1/auth/me"); }
  catalog() { return this.read("/api/v1/comandos/vehiculo/" + this.config().vehicle); }
  state() { return this.read("/api/v1/estado/vehiculos/" + this.config().vehicle); }

  async move(code, stillAuthorized) {
    const token = await this.token({refresh: false});
    if (!stillAuthorized()) throw new Error("La autorización de la orden dejó de estar vigente.");
    return this.post("/api/v1/estado/vehiculos/" + this.config().vehicle + "/movimiento",
      {comando: code, origen: "Practica5.3"}, this.headers(token));
  }
}
