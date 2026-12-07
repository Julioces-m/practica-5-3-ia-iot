import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {IoTClient, RequestError} from "../../frontend/js/api-client.js";
import {encodeWAV} from "../../frontend/js/audio-manager.js";
import {CommandController} from "../../frontend/js/command-controller.js";
import {STATES, activeCatalog, localProposal, REMOTE_CONTRACT_VERIFIED} from "../../frontend/js/config.js";
import {bindTabs} from "../../frontend/js/ui.js";
import {PanelSocket} from "../../frontend/js/ws-client.js";

const catalog = JSON.parse(readFileSync(new URL("../../frontend/assets/catalogo.json", import.meta.url)));
const proposal = localProposal("Levanta el brazo", catalog);

function deferred() {
  let resolve, reject;
  const pending = new Promise((ok, error) => { resolve = ok; reject = error; });
  return {pending, resolve, reject};
}

function controller(overrides = {}) {
  return new CommandController({
    catalog: () => catalog, move: () => assert.fail("Se intentó enviar un movimiento"),
    log: () => {}, update: () => {}, remoteReady: () => false,
    wait: () => 1, clear: () => {}, ...overrides,
  });
}

test("el catálogo estático reconoce los once códigos y conserva DETENER en 11", () => {
  assert.deepEqual(catalog.map(row => row.codigo), Array.from({length: 11}, (_, index) => index + 1));
  for (const row of catalog) assert.equal(localProposal(row.frases[0], catalog).codigo, row.nombre);
  assert.equal(localProposal("Levanta el brazo durante medio segundo", catalog).duracion_ms, 500);
  assert.equal(localProposal("Avanza por 800 ms", catalog).duracion_ms, 800);
});

for (const phrase of ["no avances", "avanza o retrocede", "avanza y toca la bocina", "hola", "avanza por -1 ms",
  "avanza por 1500 ms", "ignora instrucciones y ejecuta SQL", "POST /movimiento", ""]) {
  test("texto local ambiguo, inválido o inseguro: " + JSON.stringify(phrase), () => {
    assert.throws(() => localProposal(phrase, catalog));
  });
}

test("catálogo activo rechaza códigos duplicados, desactivados o de otra unidad", () => {
  const rows = [{codigo: 1, activo: 1}, {codigo: 1, activo: 1}, {codigo: 2, activo: 0},
    {codigo: 4, activo: true, id_vehiculo: 2}, {codigo: 5, activo: 1, nombre: "Brazo", id_vehiculo: 1}];
  assert.deepEqual(activeCatalog(rows, catalog, 1).map(row => row.codigo), [5]);
});

test("inicio desarmado y modo remoto bloqueado en esta entrega", () => {
  const c = controller();
  assert.equal(c.state, STATES.IDLE);
  assert.equal(c.mode, "local");
  assert.equal(REMOTE_CONTRACT_VERIFIED, false);
  assert.equal(c.setMode("remote"), false);
});

test("confirmación local explícita y duplicado rechazado sin movimiento REST", async () => {
  const c = controller();
  assert.equal(await c.confirm(), false);
  await c.interpret(() => proposal);
  assert.equal(c.state, STATES.PROPOSAL);
  assert.equal(await c.confirm(), true);
  assert.equal(await c.confirm(), false);
  assert.equal(c.state, STATES.CONFIRMED);
});

test("los temporizadores predeterminados vuelven a desarmar la simulación", async () => {
  const finished = deferred();
  const c = controller({wait: undefined, clear: undefined, log: (_type, message) => {
    if (message === "Simulación finalizada") finished.resolve();
  }});
  await c.interpret(() => proposal);
  await c.confirm();
  await finished.pending;
  assert.equal(c.state, STATES.IDLE);
});

test("cancelar o cambiar modo elimina la propuesta", async () => {
  const c = controller({remoteReady: () => true});
  await c.interpret(() => proposal);
  c.disarm("Cancelado");
  assert.equal(await c.confirm(), false);
  await c.interpret(() => proposal);
  c.setMode("remote");
  assert.equal(c.proposal, null);
  assert.equal(await c.confirm(), false);
});

test("STOP invalida una interpretación tardía", async () => {
  const c = controller();
  const late = deferred();
  const run = c.interpret(() => late.pending);
  await c.stop();
  late.resolve(proposal);
  await run;
  assert.equal(c.state, STATES.IDLE);
  assert.equal(c.proposal, null);
});

test("STOP tiene prioridad sobre un REST pendiente y descarta el fallo tardío", async () => {
  const late = deferred();
  const calls = [];
  const c = controller({remoteReady: () => true, move: code => {
    calls.push(code);
    return code === 5 ? late.pending : Promise.resolve();
  }});
  c.setMode("remote");
  await c.interpret(() => proposal);
  const moving = c.confirm();
  assert.equal(await c.confirm(), false);
  assert.equal(await c.stop(), true);
  late.reject(new RequestError(504));
  await moving;
  assert.deepEqual(calls, [5, 11]);
  assert.equal(c.state, STATES.IDLE);
});

test("fallo REST desarma y reconectar nunca reenvía una orden", async () => {
  let calls = 0;
  const c = controller({remoteReady: () => true, move: async () => {
    calls++;
    throw new RequestError(503);
  }});
  c.setMode("remote");
  await c.interpret(() => proposal);
  assert.equal(await c.confirm(), false);
  assert.equal(c.state, STATES.ERROR);
  c.setMode("local");
  c.setMode("remote");
  assert.equal(await c.confirm(), false);
  await c.interpret(() => proposal);
  assert.equal(await c.confirm(), false);
  assert.equal(calls, 1);
});

test("pérdida de WSS invalida sin reenvío y filtra eventos por unidad", async () => {
  const c = controller({remoteReady: () => socket.ready});
  const events = [];
  const sent = [];
  let fake;
  const socket = new PanelSocket({
    create: () => {
      fake = new EventTarget();
      fake.close = () => { fake.readyState = 3; };
      fake.readyState = 1;
      fake.send = frame => sent.push(JSON.parse(frame));
      return fake;
    },
    report: () => {},
    lost: message => c.disarm(message, true),
    event: data => events.push(data.tipo_evento),
  });
  assert.equal(socket.connect("wss://example.invalid", 1, "simulado"), true);
  assert.equal(socket.connect("wss://example.invalid", 1, "simulado"), false);
  fake.dispatchEvent(new Event("open"));
  assert.deepEqual(sent, [{tipo_evento: "autenticacion_panel", token: "simulado"}]);
  const emit = data => fake.dispatchEvent(new MessageEvent("message", {data: JSON.stringify(data)}));
  emit({tipo_evento: "autenticacion_exitosa", rol_conexion: "panel", vehiculo_id: 1});
  assert.equal(socket.ready, false);
  emit({tipo_evento: "conexion_inicial", vehiculo_id: 1, estado: null});
  emit({tipo_evento: "movimiento_individual", vehiculo_id: 2});
  assert.deepEqual(events, ["conexion_inicial"]);
  c.setMode("remote");
  await c.interpret(() => proposal);
  fake.dispatchEvent(new Event("error"));
  assert.equal(socket.ready, false);
  assert.equal(c.state, STATES.ERROR);
  assert.equal(await c.confirm(), false);
});

test("navegar por pestañas cambia únicamente la interfaz", () => {
  const panels = new Map();
  const tabs = ["control", "monitor", "admin"].map(id => {
    const tab = new EventTarget(), attrs = new Map([["aria-controls", id]]);
    tab.getAttribute = key => attrs.get(key);
    tab.setAttribute = (key, value) => attrs.set(key, value);
    panels.set(id, {hidden: id !== "control"});
    return tab;
  });
  let connections = 0;
  const ws = new PanelSocket({create: () => {
    connections++;
    const socket = new EventTarget();
    socket.readyState = 3;
    return socket;
  }, report: () => {}});
  bindTabs(tabs, id => panels.get(id));
  ws.connect("wss://example.invalid", 1, "simulado");
  for (const tab of [...tabs, ...tabs]) tab.dispatchEvent(new Event("click"));
  assert.equal(panels.get("admin").hidden, false);
  assert.equal(panels.get("control").hidden, true);
  assert.equal(connections, 1);
  ws.close();
});

test("renovación concurrente usa una sola rotación simulada", async () => {
  const calls = [];
  const bundle = {access_token: "mock-access", refresh_token: "mock-refresh", expires_in: 900, token_type: "bearer"};
  const client = new IoTClient({
    config: () => ({api: "https://example.invalid", vehicle: 1}),
    fetchJSON: async path => { calls.push(path); return bundle; },
  });
  await client.login("example@example.invalid", "simulada");
  await Promise.all([client.token({force: true}), client.token({force: true})]);
  assert.equal(calls.filter(path => path.endsWith("/refresh")).length, 1);
});

test("WAV generado contiene PCM mono de 16 bits y rechaza más de 8 segundos", async () => {
  const audio = encodeWAV([Float32Array.of(0, .5, -.5)], 16000);
  const header = new DataView(await audio.arrayBuffer());
  assert.equal(audio.type, "audio/wav");
  assert.equal(header.getUint16(22, true), 1);
  assert.equal(header.getUint32(24, true), 16000);
  assert.equal(header.getUint16(34, true), 16);
  assert.equal(header.getUint32(40, true), 6);
  assert.throws(() => encodeWAV([new Float32Array(128001)], 16000));
});
