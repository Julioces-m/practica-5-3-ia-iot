import {DEFAULTS, REMOTE_CONTRACT_VERIFIED, STATES, activeCatalog, localProposal, trustedURL} from "./config.js";
import {IoTClient, requestJSON} from "./api-client.js";
import {PanelSocket} from "./ws-client.js";
import {AudioManager} from "./audio-manager.js";
import {interpret} from "./ai-client.js";
import {CommandController} from "./command-controller.js";
import {byId, bindTabs, chat, clearTrace, exportTrace, log, renderController, selectProvider, showCatalog} from "./ui.js";
import {Conversation, CONVERSATION} from "./conversation.js";
import {AssistantSpeech} from "./speech-synthesis.js";
import {WakeWordManager, splitWake, spokenText} from "./wake-word-manager.js";

const config = {...DEFAULTS};
let active = null;
let identity = null;
let settingsRevision = 0;
let lastExpiry = null;
let expiryTimer;
let verification = 0;

const elapsed = start => Math.round(performance.now() - start) + " ms";
const submitError = error => deactivate(error.message, true);
const mark = (id, value) => { byId(id).textContent = value; };

async function tracedRequest(url, options = {}, timeout, provider) {
  const revision = settingsRevision;
  const start = performance.now();
  const pathname = new URL(url).pathname;
  const ruta = pathname.endsWith("/voice/interpret") ? "/voice/interpret" : pathname.endsWith("/health") ? "/health" : pathname;
  const movement = ruta.endsWith("/movimiento");
  const request = {metodo: options.method || "GET", ruta, vehiculo: config.vehicle, proveedor: provider};
  if (movement) request.cuerpo = JSON.parse(options.body);
  log("REST enviada", "Solicitud enviada", {...request, resultado: "enviada"});
  let http;
  const receive = (kind, message, result, order) => {
    if (revision !== settingsRevision) return;
    const latencia_ms = performance.now() - start;
    if (!provider) mark("rest-latency", Math.round(latencia_ms) + " ms");
    log(kind, message, {...request, http, latencia_ms, orden: order, resultado: result});
  };
  try {
    const response = await requestJSON(url, options, timeout, code => { http = code; });
    receive("HTTP aceptado", "Respuesta HTTP", "aceptada", movement ? response?.data?.id_orden : undefined);
    return response;
  } catch (error) {
    if (http >= 400 && !(movement && [503, 504].includes(http))) {
      receive("HTTP rechazado", "Solicitud rechazada", "rechazada");
    } else {
      receive("Desconocido", options.signal?.aborted ? "Solicitud cancelada" : "Resultado sin confirmar",
        options.signal?.aborted ? "cancelada" : "desconocido");
    }
    throw error;
  }
}

const catalog = await requestJSON(new URL("../assets/catalogo.json", import.meta.url)).catch(() => {
  mark("feedback", "No se pudo cargar el catálogo local.");
  return [];
});

const ws = new PanelSocket({
  report: value => mark("wss-health", value),
  lost: message => deactivate(message, true),
  event: data => {
    if (data.tipo_evento === "conexion_inicial") showState(data.estado);
    if (data.tipo_evento === "dispositivo_conectado" || data.tipo_evento === "dispositivo_desconectado") {
      mark("device", data.conectado === true ? "Conectado según WSS" : "Desconectado según WSS");
    }
    const detail = {metodo: "WS", ruta: "/api/ws", evento: data.tipo_evento, codigo: data.codigo,
      vehiculo: data.vehiculo_id, orden: data.id_orden};
    log("WSS", data.tipo_evento, {...detail, resultado: "recibido"});
    if (data.tipo_evento === "movimiento_individual" && data.estado === "ejecutado" &&
        Number.isInteger(data.codigo) && typeof data.id_orden === "string") {
      log("ACK", "El evento del backend confirma el ACK", {...detail, resultado: "ack_backend"});
    }
  },
});

const api = new IoTClient({
  config: () => config,
  fetchJSON: tracedRequest,
  onSession: (expires, failure) => {
    clearTimeout(expiryTimer);
    if (expires) expiryTimer = setTimeout(() => {
      if (api.session?.expires !== expires) return;
      if (ws.watcher && !document.hidden) {
        void api.token({force: true}).then(verifyResources).catch(submitError);
      } else if (Date.now() >= expires) {
        api.clear("La sesión IoT venció. Vuelve a iniciar sesión.");
      } else {
        expiryTimer = setTimeout(() => {
          if (api.session?.expires === expires) api.clear("La sesión IoT venció. Vuelve a iniciar sesión.");
        }, Math.max(0, expires - Date.now()));
      }
    }, Math.min(2147483647, Math.max(0, expires - Date.now() - 15000)));
    active = null;
    showCatalog(catalog);
    mark("catalog-status", "Referencia del protocolo. Catálogo API sin verificar.");
    mark("expiry", expires ? new Date(expires).toLocaleTimeString("es-MX") : "—");
    mark("session", expires ? "Sesión iniciada" : "Sin sesión");
    byId("logout").disabled = !expires;
    byId("verify").disabled = !expires;
    byId("renew").disabled = !expires;
    if (expires && lastExpiry) ws.refresh();
    if (!expires) {
      ws.close("Sin sesión de monitoreo");
      identity = null;
      verification++;
      mark("operator", "—");
    }
    if (failure) deactivate(failure, true);
    else if (lastExpiry && !expires) deactivate("La sesión IoT terminó.");
    lastExpiry = expires;
  },
});

function canMove(code) {
  const permitted = identity?.permisos_globales?.includes?.("vehiculos.controlar") ||
    (config.company && identity?.permisos_por_empresa?.[config.company]?.includes?.("vehiculos.controlar"));
  return REMOTE_CONTRACT_VERIFIED && api.session?.expires > Date.now() &&
    ws.ready && ws.vehicle === config.vehicle && permitted &&
    (code === undefined ? active?.some(row => row.codigo === 11) : active?.some(row => row.codigo === code));
}

async function measuredMove(code, allowed) {
  const start = performance.now();
  const revision = settingsRevision;
  try {
    const response = await api.move(code, allowed);
    if (!allowed()) throw new Error("La autorización cambió durante la solicitud.");
    if (response?.status !== "ok" || response.data?.estado !== "ejecutado" ||
        response.data?.vehiculo_id !== config.vehicle || response.data?.codigo !== code ||
        typeof response.data?.id_orden !== "string" || !response.data.id_orden) {
      throw new Error("Respuesta de movimiento incompatible con el contrato verificado.");
    }
  } catch (error) {
    if (!allowed()) throw error;
    if (error.status === 401 && revision === settingsRevision) api.clear(error.message);
    throw error;
  } finally {
    if (revision === settingsRevision) mark("rest-latency", elapsed(start));
  }
}

const speechEngine = new AssistantSpeech();
const voice = {
  keyword: "Excavadora", device: "", silence: 900, sensitivity: 1, manual: false,
  enabled: true, voice: "", rate: 1, volume: 1,
};
let conversation;
let micOperation = null;
let testURL = null;
const percent = n => n ? (n * 100).toFixed(2).replace(".", ",") + " %" : "—";
const db = n => n ? Math.round(20 * Math.log10(n)) + " dBFS" : "—";
const duration = millis => (millis / 1000).toFixed(2).replace(".", ",") + " s";

const audio = new AudioManager({
  canvas: byId("wave"),
  levels: report => {
    byId("input-level").value = report.rms;
    mark("level-readout", db(report.rms));
    mark("record-time", duration(report.ms));
    byId("record-progress").value = report.ms / 1000;
    mark("rms-health", db(report.rms));
    mark("peak-health", "Pico " + percent(report.peak));
    mark("noise-health", db(report.floor));
    mark("vad-health", report.status);
    mark("audio-health", report.clip ? "WAV listo · " + duration(report.ms) :
      report.status === "Inactivo" ? "Sin muestras" : "PCM · " + duration(report.ms));
  },
  lifecycle: (status, device) => {
    mark("mic-health", status);
    if (device) mark("mic-device", device);
  },
  failed: message => deactivate(message, true),
});

const controller = new CommandController({
  catalog: () => controller.mode === "local" ? catalog : (active || []),
  remoteReady: canMove, move: measuredMove, update: data => {
    renderController(data);
    if (conversation?.enabled && conversation.state !== CONVERSATION.CONFIRM) byId("confirm").disabled = true;
  }, log: (kind, message, detail) => {
    if (kind !== "Propuesta") log(kind, message, {vehiculo: config.vehicle, ...detail});
  },
  haltCapture: () => audio.cancelSegment(),
});

function showConversation(state, enabled, continuous) {
  const labels = {
    DESACTIVADO: "Desactivado", ESCUCHANDO: "Escuchando palabra de activación", ACTIVADO: continuous ? "Te escucho" : "Captura manual disponible",
    CAPTURANDO: "Instrucción capturada", INTERPRETANDO: "Interpretando", ESPERANDO_CONFIRMACION: "Esperando confirmación",
    CONFIRMADO: "Confirmado", RESPONDIENDO: "Respondiendo · reconocimiento en pausa", CANCELADO: "Cancelado",
    ERROR: "Error", DETENER: "Procesando DETENER",
  };
  byId("assistant-controls").dataset.voiceState = state;
  const activeButton = enabled || !!micOperation;
  const action = activeButton ? "Desactivar asistente" : "Iniciar asistente";
  byId("assistant-toggle").setAttribute("aria-pressed", String(activeButton));
  mark("assistant-action", action);
  mark("assistant-accessible", action);
  mark("voice-state", labels[state]);
  mark("wake-health", enabled && continuous ? labels[state] : "Inactiva");
  if (!continuous || state === CONVERSATION.LISTEN || state === CONVERSATION.OFF || state === CONVERSATION.ERROR) {
    mark("live-transcript", "");
  }
  byId("capture-phrase").hidden = !(enabled && !continuous);
  byId("capture-phrase").disabled = state !== CONVERSATION.WAKE;
  byId("cancel").disabled = enabled ? [CONVERSATION.OFF, CONVERSATION.LISTEN].includes(state) :
    ![STATES.RECORDING, STATES.THINKING, STATES.PROPOSAL].includes(controller.state);
  byId("confirm").disabled = !controller.proposal || (enabled && state !== CONVERSATION.CONFIRM);
}

const recognition = new WakeWordManager({
  final: value => { void conversation.receive(value); },
  interim: value => {
    if ([CONVERSATION.WAKE, CONVERSATION.CONFIRM].includes(conversation.state) || splitWake(value, voice.keyword) !== null) {
      mark("live-transcript", value);
    }
  },
  report: message => mark("recognition-health", message),
  failed: message => {
    if (!conversation.enabled) return;
    conversation.end();
    log("Error", message);
    mark("recognition-health", "Captura manual · reconocimiento no disponible");
    conversation.start(voice.keyword, false);
  },
});
recognition.mayRetry = () =>
    conversation.enabled &&
    conversation.state === CONVERSATION.LISTEN &&
    !controller.active &&
    !controller.stopping &&
    !controller.proposal &&
    !controller.remoteUncertain &&
    (controller.mode === "local" || Boolean(canMove()));

conversation = new Conversation({
  propose: input => propose(input, true),
  command: controller, recognition, audio, chat, show: showConversation,
  speech: {
    speak: message => speechEngine.speak(message, voice),
    cancel: () => speechEngine.cancel(),
  },
  connectedAI: () => Boolean(api.session && config.ai),
  canSuggest: text => {
    try { localProposal(text, catalog); return true; } catch { return false; }
  },
  fault: message => deactivate(message, true),
});

function deactivate(message, error = false) {
  console.trace("[DESACTIVACION]", {
    motivo: message,
    error,
    modo: controller.mode,
    wss: ws.ready,
    sesion: api.session?.expires > Date.now(),
    paginaOculta: document.hidden
});
  micOperation = null;
  mark("mic-test", "Probar señal");
  audio.close();
  conversation?.end(error);
  mark("recognition-health", "Sin reconocimiento");
  if (controller.mode !== "local") controller.setMode("local");
  if (message) controller.disarm(message, error);
}

function clearSample() {
  const element = byId("mic-playback");
  if (testURL) {
    element.pause();
    element.removeAttribute("src");
    element.load();
    URL.revokeObjectURL(testURL);
  }
  testURL = null;
  element.hidden = true;
  byId("clear-sample").disabled = true;
}

async function populateMicrophones() {
  const select = byId("mic-device-select");
  try {
    const items = await navigator.mediaDevices.enumerateDevices();
    select.replaceChildren(new Option("Predeterminada del sistema", ""));
    for (const [index, device] of items.filter(item => item.kind === "audioinput" && item.deviceId && item.deviceId !== "default").entries()) {
      select.add(new Option(device.label || "Micrófono " + (index + 1), device.deviceId));
    }
    if ([...select.options].some(option => option.value === voice.device)) select.value = voice.device;
  } catch {
    mark("mic-test-result", "El navegador no pudo enumerar el micrófono. Puedes intentar la entrada predeterminada.");
  }
}

function populateVoices() {
  const select = byId("speak-voice");
  const chosen = select.value || voice.voice;
  select.replaceChildren(new Option("Automática, preferencia es-MX", ""));
  for (const item of speechEngine.voices()) select.add(new Option(item.name + " · " + item.lang, item.voiceURI));
  if ([...select.options].some(option => option.value === chosen)) select.value = chosen;
}

async function openMicrophone(purpose) {
  if (!byId("mic-consent").checked) {
    log("Error", "Marca el consentimiento de micrófono antes de iniciar.");
    if (purpose === "test") mark("mic-test-result", "Marca el consentimiento de micrófono en Control antes de probar.");
    else byId("mic-consent").focus();
    return;
  }
  if (micOperation || conversation.enabled) {
    if (purpose === "assistant") deactivate("Asistente desactivado.");
    else if (micOperation?.purpose === "test") {
      deactivate();
      mark("mic-test-result", "Prueba de micrófono cancelada.");
    }
    else mark("mic-test-result", "Desactiva el asistente antes de hacer una prueba.");
    return;
  }
  clearSample();
  mark("feedback", "");
  const operation = {purpose};
  micOperation = operation;
  if (purpose === "test") mark("mic-test", "Cancelar prueba");
  showConversation(CONVERSATION.OFF, false, false);
  try {
    const track = await audio.open(voice);
    if (operation !== micOperation || !track) return;
    void populateMicrophones();
    if (purpose === "test") {
      mark("mic-test-result", "Habla y espera el final por silencio.");
      const clip = await audio.segment();
      if (operation !== micOperation) return;
      deactivate();
      if (!clip?.blob) {
        mark("mic-test-result", clip?.issue || "No se generó una muestra de voz.");
        return;
      }
      testURL = URL.createObjectURL(clip.blob);
      const playback = byId("mic-playback");
      playback.src = testURL;
      playback.hidden = false;
      byId("clear-sample").disabled = false;
      mark("mic-test-result", "WAV mono PCM · " + duration(clip.ms) + " · " + clip.blob.size + " bytes.");
      return;
    }
    const mode = voice.manual ? null : await recognition.mode(byId("browser-consent").checked);
    if (operation !== micOperation) return;
    micOperation = null;
    conversation.start(voice.keyword, Boolean(mode));
    if (mode) {
      mark("recognition-health", "Iniciando reconocimiento");
      recognition.start(mode, track);
    } else {
      mark("recognition-health", "Captura manual · final por silencio");
      chat("Asistente", "Captura manual. Pulsa Capturar una frase, habla y espera el silencio. Confirma con el botón.");
    }
  } catch (error) {
    if (operation !== micOperation) return;
    deactivate(error.message, true);
    if (purpose === "test") mark("mic-test-result", error.message);
  }
}

async function propose(input, assistant = false) {
  mark("feedback", "");
  const start = performance.now();
  let outcome;
  const provider = config.provider;
  await controller.interpret(async signal => {
    try {
      const useAI = assistant ? (Boolean(input.audio) || Boolean(api.session && config.ai)) :
        (Boolean(input.audio) || byId("test-via-ai").checked || controller.mode !== "local");
      if (!useAI) {
        const proposal = localProposal(input.text, catalog);
        log("Propuesta", "Instrucción reconocida en local", {proveedor: "local", vehiculo: config.vehicle,
          codigo: catalog.find(row => row.nombre === proposal.codigo)?.codigo, instruccion: proposal.transcripcion, resultado: "propuesta"});
        return proposal;
      }
      if (!config.ai) throw new Error("Configura la URL HTTPS del auxiliar de IA en Administración.");
      const token = await api.token();
      signal.throwIfAborted();
      log("IA", "Interpretación con " + provider + " · " + (input.audio ? "audio activado" : "texto"));
      const result = await interpret({...config, provider}, token, input, signal,
        (url, options, timeout) => tracedRequest(url, options, timeout, provider));
      const transcribed = localProposal(result.transcripcion, catalog);
      if (transcribed.codigo !== result.codigo) throw new Error("El código no coincide con la transcripción validada.");
      if (assistant && input.audio && input.text) {
        const identified = localProposal(input.text, catalog);
        if (identified.codigo !== result.codigo || identified.codigo !== transcribed.codigo ||
            identified.duracion_ms !== transcribed.duracion_ms || identified.duracion_ms !== result.duracion_ms) {
          throw new Error("El audio y el reconocimiento del navegador no coincidieron. Repite la instrucción.");
        }
      }
      log("Propuesta", "Instrucción reconocida", {proveedor: provider, vehiculo: config.vehicle,
        codigo: catalog.find(row => row.nombre === result.codigo)?.codigo, instruccion: result.transcripcion,
        resultado: "propuesta"});
      return result;
    } catch (error) {
      outcome = {message: error.message, critical: [401, 403, 429, 502, 503, 504].includes(error.status)};
      if (!signal.aborted && error.status === 401 && api.session) api.clear(error.message);
      throw error;
    } finally {
      if (!signal.aborted) mark("ai-latency", elapsed(start) + (assistant && !(api.session && config.ai) && !input.audio ? " · local" : ""));
    }
  });
  return outcome || {proposal: controller.proposal};
}

function showState(state) {
  if (!state || typeof state !== "object") {
    mark("device", "Estado sin datos");
    return;
  }
  mark("device", [true, 1].includes(state.conectado) ? "Conectado según API/WSS" :
    [false, 0].includes(state.conectado) ? "Desconectado según API/WSS" : "Conectividad sin dato");
}

async function verifyResources() {
  const current = ++verification;
  const revision = settingsRevision;
  active = null;
  mark("catalog-status", "Consultando catálogo con sesión IoT…");
  const start = performance.now();
  try {
    // Serializa una eventual renovación antes de capturar la revisión de la sesión.
    await api.token();
    const sessionKey = api.revision;
    const me = await api.me();
    if (current !== verification || revision !== settingsRevision || sessionKey !== api.revision) return;
    if (!Number.isSafeInteger(me?.id_usuario) || me.id_usuario <= 0) throw new Error("Respuesta de identidad inválida.");
    identity = me;
    mark("operator", me.nombre || "Operador IoT");
    if (config.ws === DEFAULTS.ws && config.api === DEFAULTS.api && config.vehicle === 1) {
      ws.watch(config.ws, config.vehicle, () => api.token({refresh: false}));
    } else {
      ws.close("El puente documentado corresponde al vehículo 1");
    }
    const results = await Promise.allSettled([api.catalog(), api.state()]);
    if (current !== verification || revision !== settingsRevision || sessionKey !== api.revision) return;
    const [commands, state] = results;
    if (state.status === "fulfilled") showState(state.value);
    else log("Error", "Estado del vehículo: " + state.reason.message);
    if (commands.status === "rejected") throw commands.reason;
    const rows = commands.value;
    active = activeCatalog(rows, catalog, config.vehicle);
    mark("catalog-status", active.length + " comandos activos del vehículo " + config.vehicle + ".");
    showCatalog(catalog, active);
  } catch (error) {
    if (current === verification && revision === settingsRevision) {
      active = null;
      showCatalog(catalog);
      mark("catalog-status", "Catálogo API sin verificar.");
      submitError(error);
    }
  } finally {
    if (revision === settingsRevision) mark("rest-latency", elapsed(start));
  }
}

async function diagnostics() {
  const revision = settingsRevision;
  const start = performance.now();
  mark("api-health", "Consultando");
  mark("rds-health", "Consultando");
  mark("ai-health", "Consultando");
  await Promise.all([
    api.health().then(data => {
      if (revision !== settingsRevision) return;
      if (!data || !["ok", "error"].includes(data.status)) throw new Error("Formato de /health IoT inválido.");
      mark("api-health", data.status === "ok" ? "Operativa" : "Reportó error");
      mark("rds-health", {conectado: "Conectado", desconectado: "Desconectado"}[data.database] || "Sin dato");
      log("HTTP", "/health IoT respondido");
      if (data.status === "error") deactivate("La API reportó un error en /health.", true);
    }).catch(error => {
      if (revision !== settingsRevision) return;
      mark("api-health", "Consulta fallida");
      mark("rds-health", "Sin verificación");
      submitError(error);
    }).finally(() => { if (revision === settingsRevision) mark("rest-latency", elapsed(start)); }),
    (config.ai ? tracedRequest(config.ai + "/health", {}, 5000) : Promise.resolve(null)).then(data => {
      if (revision !== settingsRevision) return;
      if (!config.ai) {
        mark("ai-health", "URL HTTPS pendiente");
        return;
      }
      if (data?.status !== "ok") throw new Error("Respuesta de salud IA inválida.");
      mark("ai-health", "Auxiliar operativo");
      const enabled = ["gemini", "groq"].filter(provider => data.proveedores_configurados?.[provider]);
      mark("provider-health", enabled.length ? "Configurados: " + enabled.join(", ") : "Proveedores pendientes de configuración");
      log("HTTP", "/health auxiliar respondido");
    }).catch(error => {
      if (revision !== settingsRevision) return;
      mark("ai-health", "Consulta fallida");
      mark("provider-health", "Sin verificación");
      submitError(error);
    }),
  ]);
}

bindTabs([...document.querySelectorAll('[role="tab"]')], byId);
showCatalog(catalog);
selectProvider(config.provider);
for (const [id, key] of [["api-url", "api"], ["ai-url", "ai"], ["ws-url", "ws"], ["vehicle", "vehicle"]]) {
  byId(id).value = config[key];
}
mark("vehicle-header", "Vehículo " + config.vehicle);
mark("wss-health", "Inicia sesión para monitorear");
if (!config.ai) mark("ai-health", "URL HTTPS pendiente");
for (const id of ["provider", "config-provider"]) byId(id).addEventListener("change", event => {
  deactivate("Proveedor actualizado.");
  config.provider = event.target.value;
  selectProvider(config.provider);
});

byId("assistant-toggle").addEventListener("click", () => void openMicrophone("assistant"));
byId("capture-phrase").addEventListener("click", () => void conversation.manualCapture());
byId("mic-test").addEventListener("click", () => void openMicrophone("test"));
byId("clear-sample").addEventListener("click", clearSample);
byId("clear-chat").addEventListener("click", () => byId("chat").replaceChildren());
byId("list-mics").addEventListener("click", () => void populateMicrophones());
navigator.mediaDevices?.addEventListener?.("devicechange", () => void populateMicrophones());
speechEngine.synth?.addEventListener?.("voiceschanged", populateVoices);
populateVoices();
if (navigator.mediaDevices) void populateMicrophones();

for (const id of ["mic-consent", "browser-consent"]) byId(id).addEventListener("change", event => {
  if (!event.target.checked && (conversation.enabled || micOperation)) deactivate("Se retiró el consentimiento de voz.");
});
byId("voice-settings").addEventListener("submit", event => {
  event.preventDefault();
  const keyword = byId("wake-word").value.trim();
  if (!/^[\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,2}$/u.test(keyword) || !spokenText(keyword)) {
    mark("mic-test-result", "La palabra de activación debe contener entre una y tres palabras.");
    return;
  }
  deactivate("Ajustes de voz aplicados.");
  Object.assign(voice, {
    keyword, device: byId("mic-device-select").value, silence: Number(byId("vad-silence").value),
    sensitivity: Number(byId("vad-sensitivity").value), manual: byId("manual-voice").checked,
    enabled: byId("speak-enabled").checked, voice: byId("speak-voice").value,
    rate: Number(byId("speak-rate").value), volume: Number(byId("speak-volume").value),
  });
  mark("wake-label", keyword);
  mark("mic-device", byId("mic-device-select").selectedOptions[0].textContent);
  mark("mic-test-result", "Ajustes de voz aplicados.");
});
byId("cancel").addEventListener("click", () => {
  if (conversation.enabled) void conversation.cancel();
  else controller.disarm("Solicitud cancelada");
});
byId("confirm").addEventListener("click", () => {
  if (conversation.enabled) void conversation.confirm();
  else void controller.confirm();
});
byId("stop").addEventListener("click", () => void conversation.stop());
byId("mode-local").addEventListener("click", () => {
  if (controller.mode !== "local") deactivate("Cambio de modo.");
  controller.setMode("local");
});
byId("mode-remote").addEventListener("click", () => {
  deactivate();
  if (controller.setMode("remote")) log("Sistema", "Modo remoto habilitado por el operador");
});
byId("test-form").addEventListener("submit", event => {
  event.preventDefault();
  if (conversation.enabled || micOperation) deactivate("Entrada de texto seleccionada.");
  void propose({text: byId("test-text").value});
});
byId("diagnose").addEventListener("click", () => void diagnostics());
byId("clear-events").addEventListener("click", clearTrace);
byId("export-events").addEventListener("click", exportTrace);
byId("verify").addEventListener("click", () => void verifyResources());
byId("renew").addEventListener("click", async () => {
  try {
    await api.token({force: true});
    await verifyResources();
  } catch (error) { submitError(error); }
});
byId("login-form").addEventListener("submit", async event => {
  event.preventDefault();
  const button = byId("login");
  const password = byId("password");
  const value = password.value;
  password.value = "";
  button.disabled = true;
  try {
    deactivate();
    await api.login(byId("email").value, value);
    await verifyResources();
  } catch (error) { submitError(error); }
  finally { button.disabled = false; }
});
byId("logout").addEventListener("click", async () => {
  deactivate();
  controller.setMode("local");
  try { await api.logout(); } catch (error) { submitError(error); }
});
byId("settings").addEventListener("submit", event => {
  event.preventDefault();
  try {
    const vehicle = Number(byId("vehicle").value);
    const company = byId("company").value ? Number(byId("company").value) : null;
    if (!Number.isSafeInteger(vehicle) || vehicle < 1 || (company !== null && (!Number.isSafeInteger(company) || company < 1))) {
      throw new Error("Indica identificadores de vehículo y empresa válidos.");
    }
    const next = {
      ai: byId("ai-url").value ? trustedURL(byId("ai-url").value, "ai") : "", api: trustedURL(byId("api-url").value, "api"),
      ws: trustedURL(byId("ws-url").value, "ws"), vehicle, company,
    };
    settingsRevision++;
    deactivate("Configuración actualizada.");
    api.clear();
    ws.close("Inicia sesión para monitorear");
    Object.assign(config, next);
    mark("vehicle-header", "Vehículo " + vehicle);
    mark("device", "Sin estado consultado");
    for (const id of ["api-health", "rds-health", "ai-health", "provider-health", "rest-latency"]) mark(id, "Sin verificar");
    mark("settings-feedback", "Configuración aplicada a esta página. Vuelve a iniciar sesión.");
  } catch (error) {
    mark("settings-feedback", error.message);
    submitError(error);
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    deactivate("Propuesta invalidada al ocultar la página.");
    clearSample();
  }
});
window.addEventListener("pagehide", () => {
  deactivate();
  clearSample();
  ws.close();
});
log("Sistema", "Inicio en modo local y desarmado");
