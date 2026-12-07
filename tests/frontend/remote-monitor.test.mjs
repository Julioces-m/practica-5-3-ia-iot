import assert from "node:assert/strict";
import {test} from "node:test";
import {PanelSocket} from "../../frontend/js/ws-client.js";
import {safeTrace, traceCSV} from "../../frontend/js/trace.js";
import {trustedURL, REMOTE_CONTRACT_VERIFIED} from "../../frontend/js/config.js";

test("el CSV conserva metadatos de movimiento y omite contraseñas, tokens y fórmulas", () => {
  const auth = safeTrace({metodo: "POST", ruta: "/api/v1/auth/login", http: 401,
    cuerpo: {correo: "privado@example.invalid", password: "dato privado", token: "token privado"}});
  const move = safeTrace({metodo: "POST", ruta: "/api/v1/estado/vehiculos/1/movimiento", vehiculo: 1,
    cuerpo: {comando: 11, origen: "dato privado", token: "token privado"}});
  assert.equal(move.cuerpo, '{"comando":11,"origen":"Practica5.3"}');
  assert.equal(auth.cuerpo, undefined);
  const csv = traceCSV([{...auth, tipo: "=formula()"}, move]);
  assert.match(csv, /'=formula/);
  assert.doesNotMatch(csv, /dato privado|token privado|privado@example\.invalid/);
});

test("se admite un prefijo HTTPS del auxiliar y la actuación sigue bloqueada", () => {
  assert.equal(trustedURL("https://example.invalid/ia/", "ai"), "https://example.invalid/ia");
  assert.throws(() => trustedURL("https://example.invalid/ia?token=privado", "ai"));
  assert.equal(REMOTE_CONTRACT_VERIFIED, false);
});

test("monitoreo WSS mantiene una sola conexión y rota el JWT al renovar", async () => {
  const sockets = [];
  const events = [];
  let currentToken = "sesion-ficticia-a";
  const create = () => {
    const socket = new EventTarget();
    socket.readyState = 1;
    socket.close = () => { socket.readyState = 3; };
    socket.send = message => { socket.auth = JSON.parse(message); };
    sockets.push(socket);
    return socket;
  };
  const panel = new PanelSocket({create, report() {}, lost: assert.fail, event: data => events.push(data.tipo_evento)});
  const url = "wss://example.invalid/api/ws";
  const token = async () => currentToken;
  const emit = (socket, packet) => socket.dispatchEvent(new MessageEvent("message", {data: JSON.stringify(packet)}));
  try {
    panel.watch(url, 1, token);
    panel.watch(url, 1, token);
    await Promise.resolve();
    assert.equal(sockets.length, 1);
    sockets[0].dispatchEvent(new Event("open"));
    assert.equal(sockets[0].auth.token, currentToken);
    emit(sockets[0], {tipo_evento: "conexion_inicial", vehiculo_id: 1, estado: {}});
    emit(sockets[0], {tipo_evento: "autenticacion_exitosa", rol_conexion: "panel", vehiculo_id: 1});
    emit(sockets[0], {tipo_evento: "conexion_inicial", vehiculo_id: 1, estado: {}});
    emit(sockets[0], {tipo_evento: "movimiento_individual", vehiculo_id: 2});
    assert.deepEqual(events, ["autenticacion_exitosa", "conexion_inicial"]);
    assert.equal(panel.ready, true);
    currentToken = "sesion-ficticia-b";
    panel.refresh();
    await Promise.resolve();
    assert.equal(sockets.length, 2);
    assert.equal(sockets[0].readyState, 3);
    sockets[1].dispatchEvent(new Event("open"));
    assert.equal(sockets[1].auth.token, currentToken);
    assert.equal(panel.ready, false);
  } finally {
    panel.close();
  }
});
