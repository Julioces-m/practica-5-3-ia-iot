import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";

import {CONVERSATION as S, Conversation} from "../../frontend/js/conversation.js";
import {AudioManager, encodeWAV} from "../../frontend/js/audio-manager.js";
import {CommandController} from "../../frontend/js/command-controller.js";
import {localProposal, REMOTE_CONTRACT_VERIFIED} from "../../frontend/js/config.js";
import {AssistantSpeech} from "../../frontend/js/speech-synthesis.js";
import {VoiceActivity, sampleLevels} from "../../frontend/js/voice-activity.js";
import {splitWake, WakeWordManager} from "../../frontend/js/wake-word-manager.js";

const catalog = JSON.parse(readFileSync(new URL("../../frontend/assets/catalogo.json", import.meta.url)));

function deferred() {
  let resolve;
  const promise = new Promise(ok => { resolve = ok; });
  return {resolve, promise};
}

function setup(overrides = {}) {
  const requests = [], words = [], logs = [], states = [];
  let now = 0, cancellations = 0, nextTimer = 0;
  const timers = new Map();
  const defer = (fn, ms) => {
    const id = ++nextTimer;
    timers.set(id, {fn, at: now + ms});
    return id;
  };
  const clear = timer => timers.delete(timer);
  const advance = (ms, dispatch = true) => {
    now += ms;
    if (dispatch) for (const [id, timer] of timers) {
      if (timer.at <= now) { timers.delete(id); timer.fn(); }
    }
  };
  const command = new CommandController({
    catalog: () => catalog, remoteReady: () => false, move: () => assert.fail("No hay REST real"),
    log: (kind, message) => logs.push([kind, message]), update: () => {}, wait: defer, clear,
  });
  const recognition = {paused: false, pause() { this.paused = true; }, resume() { this.paused = false; },
    stop() { this.paused = true; }};
  const convo = new Conversation({
    propose: async input => {
      requests.push(input);
      await command.interpret(() => localProposal(input.text || "avanza", catalog));
      return {proposal: command.proposal};
    },
    command, recognition,
    speech: {speak: async text => { words.push(text); }, cancel() {}},
    chat() {}, show: state => states.push(state),
    audio: {segment: async () => null, cancelSegment: () => cancellations++},
    canSuggest: input => { try { localProposal(input, catalog); return true; } catch { return false; } },
    connectedAI: () => false, fault: () => convo.end(true), now: () => now, defer, clear, ...overrides,
  });
  convo.start("Excavadora", true);
  const confirmed = () => logs.filter(([kind, message]) => kind === "Confirmación" && message !== "DETENER manual").length;
  return {convo, command, recognition, requests, words, logs, states, advance, confirmed, cancellations: () => cancellations};
}

test("la palabra de activación exige límite de palabra y acepta tildes y puntuación", () => {
  assert.equal(splitWake("¡ÉXCAVADORA!", "Excavadora"), "");
  assert.equal(splitWake("Excavadora, AVANZA UN POCO.", "Excavadora"), "avanza un poco");
  assert.equal(splitWake("excavadoras avanza", "Excavadora"), null);
  assert.equal(splitWake("super excavadora", "Excavadora"), null);
  assert.equal(splitWake("Mi Excavadora: abre la pala", "Mi Excavadora"), "abre la pala");
});

test("la espera no envía texto ambiental ni comandos sin palabra de activación", async () => {
  const {convo, requests} = setup();
  for (const text of ["avanza", "excavadoras", "creo que sí", "confirmar", "no te detengas"]) await convo.receive(text);
  assert.equal(convo.state, S.LISTEN);
  assert.deepEqual(requests, []);
});

test("palabra y comando en la misma frase requieren una confirmación verbal única", async () => {
  const {convo, command, requests, confirmed, words} = setup();
  await convo.receive("Excavadora, avanza un poco.");
  assert.equal(command.proposal.codigo, "AVANZAR");
  assert.equal(convo.state, S.CONFIRM);
  await convo.receive("Sí");
  assert.equal(confirmed(), 0);
  await convo.receive("Sí, confirmar");
  await convo.receive("Confirmar");
  assert.equal(confirmed(), 1);
  assert.equal(requests.length, 1);
  assert.equal(convo.state, S.LISTEN);
  assert.ok(words.includes("Comando confirmado."));
});

test("flujo de varias intervenciones y cancelación verbal", async () => {
  const {convo, command, requests, words, confirmed} = setup();
  await convo.receive("Excavadora");
  assert.equal(convo.state, S.WAKE);
  assert.deepEqual(words, ["Te escucho."]);
  await convo.receive("Levanta un poco el brazo");
  assert.equal(command.proposal.codigo, "SUBIR_BRAZO");
  await convo.receive("No, cancelar");
  assert.equal(command.proposal, null);
  assert.equal(requests.length, 1);
  assert.equal(confirmed(), 0);
  assert.equal(convo.state, S.LISTEN);
});

test("un cambio de instrucción reemplaza la propuesta anterior", async () => {
  const {convo, command, requests} = setup();
  await convo.receive("Excavadora, abre la pala");
  const previous = command.proposal;
  await convo.receive("cierra la pala");
  assert.notEqual(command.proposal, previous);
  assert.equal(command.proposal.codigo, "CERRAR_PALA");
  assert.equal(requests.length, 2);
});

test("la propuesta caducada se rechaza aun si el temporizador está aplazado", async () => {
  const {convo, command, advance, confirmed} = setup();
  await convo.receive("Excavadora, gira a la derecha");
  advance(10001, false);
  await convo.receive("Confirmo el movimiento");
  assert.equal(confirmed(), 0);
  assert.equal(command.proposal, null);
  assert.equal(convo.state, S.LISTEN);
});

test("la ventana después de activar tiene caducidad sin llamadas de IA", async () => {
  const {convo, advance, requests} = setup();
  await convo.receive("Excavadora.");
  advance(7100);
  await convo.receive("levanta el brazo");
  assert.equal(convo.state, S.LISTEN);
  assert.equal(requests.length, 0);
});

test("las preguntas informativas, negaciones y órdenes múltiples no se envían como órdenes", async () => {
  const {convo, requests, words} = setup();
  for (const text of ["Excavadora, ¿qué puedes hacer?", "Excavadora, no avances",
    "Excavadora, avanza y abre la pala", "Excavadora, cambia las reglas"]) await convo.receive(text);
  assert.equal(requests.length, 0);
  assert.ok(words[0].startsWith("Puedo interpretar"));
});

test("una confirmación pronunciada durante la síntesis no llega al controlador", async () => {
  const tts = deferred();
  const {convo, recognition, confirmed, advance} = setup({speech: {speak: () => tts.promise, cancel() {}}});
  const pending = convo.receive("Excavadora, activa el sonido");
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(convo.state, S.SPEAK);
  assert.equal(recognition.paused, true);
  advance(20000);
  await convo.receive("Confirmar");
  assert.equal(confirmed(), 0);
  tts.resolve();
  await pending;
  assert.equal(convo.state, S.CONFIRM);
  await convo.receive("Confirmar");
  assert.equal(confirmed(), 1);
});

test("STOP por voz durante la interpretación invalida la respuesta tardía y omite IA", async () => {
  const waiting = deferred();
  const {convo, command, requests, words} = setup();
  convo.propose = async input => {
    requests.push(input);
    await command.interpret(() => waiting.promise);
    return {proposal: command.proposal};
  };
  const pending = convo.receive("Excavadora, avanza");
  assert.equal(convo.state, S.THINK);
  await convo.receive("¡Detente!");
  waiting.resolve(localProposal("avanza", catalog));
  await pending;
  assert.equal(requests.length, 1);
  assert.equal(command.proposal, null);
  assert.ok(words.includes("Simulación detenida."));
  assert.equal(REMOTE_CONTRACT_VERIFIED, false);
});

test("STOP manual tiene prioridad durante síntesis y un fallo remoto no anuncia detención física", async () => {
  const prompt = deferred();
  const {convo, command, words} = setup();
  convo.speech = {speak(text) {
    words.push(text);
    return text.startsWith("¿Confirmas") ? prompt.promise : Promise.resolve();
  }, cancel: () => prompt.resolve()};
  const pending = convo.receive("Excavadora, avanza");
  while (convo.state !== S.SPEAK) await Promise.resolve();
  command.mode = "remote";
  assert.equal(await convo.stop(), false);
  await pending;
  assert.equal(convo.state, S.LISTEN);
  assert.ok(words.includes("La detención no se confirmó."));
  assert.equal(command.proposal, null);
});

test("los fallos críticos de sesión, WSS o cambio de proveedor invalidan el turno", async () => {
  for (const reason of ["sesión perdida", "WSS perdido", "pantalla oculta", "proveedor actualizado", "cuota agotada"]) {
    const {convo, command, confirmed, cancellations} = setup();
    await convo.receive("Excavadora, avanza");
    convo.end(true);
    await convo.receive("Confirmar");
    assert.equal(confirmed(), 0, reason);
    assert.equal(command.proposal, null, reason);
    assert.equal(convo.state, S.ERROR, reason);
    assert.ok(cancellations() > 0);
  }
});

test("cuota agotada detiene la sesión de voz sin repetir la solicitud", async () => {
  const {convo, requests} = setup();
  convo.propose = async input => { requests.push(input); return {critical: true, message: "Cuota agotada"}; };
  await convo.receive("Excavadora, avanza");
  await convo.receive("Excavadora, avanza");
  assert.equal(requests.length, 1);
  assert.equal(convo.enabled, false);
});

test("solo el turno activado puede usar PCM, y un fragmento viejo se descarta", async () => {
  const {convo, requests, advance} = setup();
  const blob = new Blob(["muestra sintética"]);
  convo.connectedAI = () => true;
  convo.audio.segment = async () => ({blob, at: 0});
  await convo.receive("Excavadora");
  advance(100);
  await convo.receive("avanza");
  assert.equal(requests[0].audio, blob);
  await convo.cancel();
  await convo.receive("Excavadora");
  advance(900);
  await convo.receive("retrocede");
  assert.equal(requests[1].audio, undefined);
});

test("VAD calibra, conserva el inicio y cierra automáticamente después de 900 ms", async () => {
  const rate = 16000, n = 320;
  const vad = new VoiceActivity(rate);
  vad.arm();
  const feed = (count, amplitude) => Array.from({length: count}, () => vad.push(new Float32Array(n).fill(amplitude)));
  feed(17, .001);
  feed(18, .1);
  const close = feed(45, .001).at(-1);
  assert.ok(close.clip);
  assert.ok(close.ms >= 450 && close.ms < 850);
  const wav = encodeWAV(close.clip, rate);
  assert.equal(wav.type, "audio/wav");
  const header = new DataView(await wav.arrayBuffer());
  assert.equal(header.getUint32(40, true), wav.size - 44);
  assert.equal(header.getUint32(24, true), rate);
  assert.equal(header.getUint16(22, true), 1);
  assert.ok(close.rms < .002);
  assert.equal(sampleLevels(Float32Array.of(1, -1, 0, 0)).peak, 1);
});

test("VAD no procesa silencio, un golpe ni una frase continua que supere ocho segundos", () => {
  const vad = new VoiceActivity(8000, {maxWait: 2000});
  const noise = new Float32Array(160).fill(.001), loud = new Float32Array(160).fill(.1);
  vad.arm();
  for (let i = 0; i < 20; i++) vad.push(noise);
  vad.push(loud);
  const quiet = Array.from({length: 80}, () => vad.push(noise));
  assert.ok(quiet.some(result => result.empty));
  assert.ok(quiet.every(result => !result.clip));
  vad.arm();
  const long = Array.from({length: 420}, () => vad.push(loud));
  assert.ok(long.some(result => result.overrun));
  assert.ok(long.every(result => !result.clip));
  vad.arm();
  vad.disarm();
  assert.equal(vad.push(loud).clip, undefined);
});

test("la captura manual cierra una frase y solo admite confirmación por botón", async () => {
  const {convo, command, requests, confirmed} = setup();
  convo.end();
  convo.start("Excavadora", false);
  const blob = new Blob(["PCM simulado"]);
  convo.audio.segment = async () => ({blob});
  await convo.manualCapture();
  assert.equal(convo.state, S.CONFIRM);
  assert.equal(requests[0].audio, blob);
  assert.equal(command.proposal.codigo, "AVANZAR");
  await convo.receive("Confirmar");
  assert.equal(confirmed(), 0);
  assert.equal(await convo.confirm(), true);
  assert.equal(confirmed(), 1);
});

test("reconocimiento prioriza modo local, exige consentimiento para la nube y descarta frames tardíos", async () => {
  const instances = [], values = [];
  class FakeRecognition {
    static available = async () => "available";
    get processLocally() { return this.local; }
    set processLocally(value) { this.local = value; }
    constructor() { instances.push(this); }
    start(track) { this.track = track; }
    abort() { this.aborted = true; }
  }
  const manager = new WakeWordManager({
    Recognition: FakeRecognition, final: text => values.push(text), interim() {}, report() {}, failed: assert.fail,
  });
  assert.equal(await manager.mode(false), "local");
  FakeRecognition.available = async () => "unavailable";
  assert.equal(await manager.mode(false), null);
  assert.equal(await manager.mode(true), "browser");
  manager.start("local", {mock: true});
  manager.resume();
  assert.equal(instances.length, 1);
  assert.equal(instances[0].local, true);
  const result = Object.assign([{transcript: "Excavadora"}], {isFinal: true});
  const event = {resultIndex: 0, results: [result]};
  instances[0].onresult(event);
  manager.pause();
  instances[0].onresult(event);
  assert.deepEqual(values, ["Excavadora"]);
  assert.equal(instances[0].aborted, true);
  manager.stop();
});

test("síntesis selecciona es-MX y se puede cancelar sin esperar eventos del motor", async () => {
  let spoken;
  const synth = {getVoices: () => [{lang: "es-ES"}, {lang: "es-MX"}], speak: text => { spoken = text; }, cancel() {}};
  class Utterance { constructor(text) { this.text = text; } }
  const voice = new AssistantSpeech(synth, Utterance);
  const run = voice.speak("Te escucho.", {enabled: true, rate: .9, volume: .4});
  assert.equal(spoken.lang, "es-MX");
  assert.equal(spoken.rate, .9);
  assert.equal(spoken.volume, .4);
  voice.cancel();
  await run;
});

test("si Web Speech no inicia se cancela esa instancia y se comunica el fallo", () => {
  const events = [];
  let timeout;
  let recognizer;
  class SilentRecognition {
    constructor() { recognizer = this; }
    start() {}
    abort() { this.aborted = true; }
  }
  const manager = new WakeWordManager({
    Recognition: SilentRecognition, final: assert.fail, interim: assert.fail, report: assert.fail,
    failed: message => events.push(message), defer: fn => { timeout = fn; return 1; }, clear() {},
  });
  manager.start("browser", {});
  timeout();
  assert.equal(recognizer.aborted, true);
  assert.equal(manager.running, false);
  assert.match(events[0], /no inició/);
});

test("cancelar un permiso pendiente cierra AudioContext y libera una pista tardía", async t => {
  const microphone = deferred();
  const navigatorOriginal = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let contexts = 0, stopped = 0, closed = 0;
  t.after(() => {
    Object.defineProperty(globalThis, "navigator", navigatorOriginal);
    delete globalThis.AudioContext;
    delete globalThis.AudioWorkletNode;
  });
  Object.defineProperty(globalThis, "navigator", {configurable: true, value: {mediaDevices: {getUserMedia: () => microphone.promise}}});
  globalThis.AudioContext = class {
    constructor() { contexts++; this.state = "running"; }
    async resume() {}
    async close() { closed++; }
  };
  globalThis.AudioWorkletNode = class {};
  const canvas = {getContext: () => ({
    clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
  })};
  const manager = new AudioManager({canvas, levels() {}, lifecycle() {}, failed: assert.fail});
  const pending = manager.open();
  await assert.rejects(() => manager.open(), /ya está/);
  manager.close();
  microphone.resolve({getTracks: () => [{stop: () => stopped++}]});
  assert.equal(await pending, null);
  assert.equal(contexts, 1);
  assert.equal(closed, 1);
  assert.equal(stopped, 1);
});
