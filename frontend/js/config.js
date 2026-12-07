const pageHost = globalThis.location?.hostname;

export const DEFAULTS = Object.freeze({
  api: "https://excavadora-iot-backend-bridge.vercel.app",
  ws: "wss://excavadora-iot-backend-bridge.vercel.app/api/ws",
  ai: pageHost === "julioces-m.github.io" ? "https://52.202.106.94/practica-5-3-ai" :
    ["127.0.0.1", "localhost", "[::1]"].includes(pageHost) ? "http://127.0.0.1:8001" : "",
  vehicle: 1,
  company: null,
  provider: "gemini",
});

// La sesión de monitoreo es independiente de la habilitación para movimientos.
export const REMOTE_CONTRACT_VERIFIED = false;
export const MAX_AUDIO_MS = 8000;
export const MAX_AUDIO_BYTES = 2_000_000;
export const STATES = Object.freeze({
  IDLE: "DESARMADO", RECORDING: "GRABANDO", THINKING: "INTERPRETANDO",
  PROPOSAL: "PROPUESTA", CONFIRMED: "CONFIRMADO", ERROR: "ERROR",
});

export function normalize(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
}

export function localProposal(text, catalog) {
  let phrase = normalize(text).replace(/[.!]+$/, "").replace(/^¡/, "")
    .replace(/^por favor /, "").replace(/, por favor$/, "");
  const match = / (?:por|durante) (\d{1,5} (?:ms|milisegundos)|medio segundo|(?:1|un) segundo)$/.exec(phrase);
  const duration = match ? (
    match[1] === "medio segundo" ? 500 : /^(1|un) segundo$/.test(match[1]) ? 1000 : Number.parseInt(match[1], 10)
  ) : 500;
  if (match) phrase = phrase.slice(0, match.index);
  const command = catalog.find(row => [row.nombre.replaceAll("_", " "), ...row.frases].some(p => normalize(p) === phrase));
  if (!command || duration < 500 || duration > 1000) throw new Error("Escribe una sola instrucción explícita del catálogo.");
  return {valido: true, transcripcion: text, codigo: command.nombre, duracion_ms: duration};
}

export function activeCatalog(rows, base, vehicle) {
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== "object")) throw new Error("Catálogo API inválido.");
  return base.filter(command => {
    const matches = rows.filter(row => row.codigo === command.codigo);
    return matches.length === 1 && [1, true].includes(matches[0].activo) &&
      (matches[0].id_vehiculo === undefined || matches[0].id_vehiculo === vehicle);
  }).map(command => ({...command, etiqueta: rows.find(row => row.codigo === command.codigo).nombre}));
}

export function trustedURL(raw, kind) {
  const url = new URL(raw);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const validScheme = kind === "ws" ? url.protocol === "wss:" :
    url.protocol === "https:" || (kind === "ai" && loopback && url.protocol === "http:");
  if (!validScheme || url.username || url.password || url.hash ||
      (kind !== "ws" && url.search) || (kind === "api" && url.pathname !== "/") ||
      (kind === "ai" && globalThis.location?.protocol === "https:" && loopback)) {
    throw new Error("Indica una URL válida y de confianza para el servicio.");
  }
  return kind === "ws" ? url.href : kind === "ai" ? url.origin + url.pathname.replace(/\/+$/, "") : url.origin;
}
