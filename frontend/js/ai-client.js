import {MAX_AUDIO_BYTES} from "./config.js";
import {requestJSON} from "./api-client.js";

export async function interpret(config, token, input, signal, fetchJSON = requestJSON) {
  if (!config.ai) throw new Error("Configura en Administración la URL HTTPS verificada del auxiliar de IA.");
  if (!token) throw new Error("Inicia sesión IoT para usar Gemini o Groq.");
  const form = new FormData();
  form.set("origen", input.audio ? "audio" : "texto_prueba");
  form.set("proveedor", config.provider);
  form.set("vehiculo_id", config.vehicle);
  if (config.company) form.set("empresa_id", config.company);
  if (input.audio) {
    if (input.audio.size > MAX_AUDIO_BYTES) throw new Error("El audio supera 2 MB.");
    form.set("audio", input.audio, "instruccion.wav");
  } else {
    form.set("texto", input.text);
  }
  return fetchJSON(config.ai + "/voice/interpret", {
    method: "POST", headers: {Authorization: "Bearer " + token}, body: form, signal,
  }, 35000);
}
