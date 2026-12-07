const fields = ["fecha", "tipo", "metodo", "ruta", "http", "latencia_ms", "vehiculo", "proveedor",
  "codigo", "orden", "evento", "resultado", "cuerpo", "instruccion"];

const paths = /^(?:\/health|\/voice\/interpret|\/api\/v1\/auth\/(?:login|refresh|logout|me)|\/api\/v1\/comandos\/vehiculo\/[1-9]\d*|\/api\/v1\/estado\/vehiculos\/[1-9]\d*(?:\/movimiento)?)$/;
const wsEvent = /^(conexion_inicial|autenticacion_exitosa|movimiento_individual|dispositivo_(?:conectado|desconectado)|demo_(?:inicio|movimiento|detener|fin|cancelada|error))$/;
const commandCode = value => Number.isInteger(value) && value >= 1 && value <= 11 ? value : undefined;
const order = value => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value) ? value : undefined;
const outcomes = new Set(["enviada", "aceptada", "rechazada", "desconocido", "recibido", "ack_backend", "propuesta", "confirmacion", "simulacion", "cancelada"]);

export function safeTrace(input = {}) {
  return {
    metodo: ["GET", "POST", "WS"].includes(input.metodo) ? input.metodo : undefined,
    ruta: paths.test(input.ruta) || input.ruta === "/api/ws" ? input.ruta : undefined,
    http: Number.isInteger(input.http) && input.http >= 100 && input.http <= 599 ? input.http : undefined,
    latencia_ms: Number.isFinite(input.latencia_ms) && input.latencia_ms >= 0 ? Math.round(input.latencia_ms) : undefined,
    vehiculo: Number.isSafeInteger(input.vehiculo) && input.vehiculo > 0 ? input.vehiculo : undefined,
    proveedor: ["gemini", "groq", "local"].includes(input.proveedor) ? input.proveedor : undefined,
    codigo: commandCode(input.codigo),
    orden: order(input.orden),
    evento: wsEvent.test(input.evento) ? input.evento : undefined,
    resultado: outcomes.has(input.resultado) ? input.resultado : undefined,
    cuerpo: commandCode(input.cuerpo?.comando) && input.ruta?.endsWith("/movimiento") ?
      JSON.stringify({comando: input.cuerpo.comando, origen: "Practica5.3"}) : undefined,
    // The caller supplies the normalized text only after independent catalog validation.
    instruccion: typeof input.instruccion === "string" && /^[\p{L}\p{M}\d ,.!¡]+$/u.test(input.instruccion) &&
      input.instruccion.length <= 100 ? input.instruccion : undefined,
  };
}

function csvCell(value) {
  const raw = String(value ?? "");
  return '"' + (/^[=+\-@\t\r\n]/.test(raw) ? "'" + raw : raw).replaceAll('"', '""') + '"';
}

export function traceCSV(rows) {
  return [fields.join(","), ...rows.map(row => fields.map(field => csvCell(row[field])).join(","))].join("\r\n");
}
