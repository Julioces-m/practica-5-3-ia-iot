import {STATES} from "./config.js";
import {safeTrace, traceCSV} from "./trace.js";

const entries = [];

export const byId = id => document.getElementById(id);

export function bindTabs(tabs, getPanel) {
  function select(tab, focus = false) {
    for (const entry of tabs) {
      const active = entry === tab;
      entry.setAttribute("aria-selected", String(active));
      entry.tabIndex = active ? 0 : -1;
      getPanel(entry.getAttribute("aria-controls")).hidden = !active;
    }
    if (focus) tab.focus();
  }
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener("click", () => select(tab));
    tab.addEventListener("keydown", event => {
      const target = {ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length,
        Home: 0, End: tabs.length - 1}[event.key];
      if (target === undefined) return;
      event.preventDefault();
      select(tabs[target], true);
    });
  }
}

export function renderController({state, mode, proposal, active, stopping}) {
  byId("state-tag").textContent = state;
  byId("state-tag").dataset.state = state;
  byId("mode-local").setAttribute("aria-pressed", String(mode === "local"));
  byId("mode-remote").setAttribute("aria-pressed", String(mode === "remote"));
  byId("confirm").disabled = !proposal || active || stopping;
  byId("stop").disabled = stopping;
  byId("cancel").disabled = ![STATES.RECORDING, STATES.THINKING, STATES.PROPOSAL].includes(state);
  byId("test-submit").disabled = active || stopping;
  byId("transcription").textContent = proposal?.transcripcion || "En espera de una instrucción.";
  byId("interpretation").textContent = proposal?.codigo.replaceAll("_", " ") || "—";
  byId("proposal-code").textContent = proposal?.number ?? "—";
  byId("proposal-duration").textContent = proposal ? proposal.duracion_ms + " ms" : "—";
}

export function log(kind, message, event = {}) {
  const when = new Date();
  const data = safeTrace(event);
  entries.unshift({fecha: when.toISOString(), tipo: kind, ...data});
  if (entries.length > 100) entries.pop();
  const row = document.createElement("li");
  const time = document.createElement("time");
  time.dateTime = when.toISOString();
  time.textContent = new Intl.DateTimeFormat("es-MX", {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(when);
  const type = document.createElement("span");
  type.dataset.kind = kind;
  type.className = "event-type";
  type.textContent = kind;
  const content = document.createElement("span");
  content.textContent = [message, [data.metodo, data.ruta].filter(Boolean).join(" "), data.http && "HTTP " + data.http,
    data.latencia_ms !== undefined ? data.latencia_ms + " ms" : "", data.vehiculo && "vehículo " + data.vehiculo,
    data.proveedor, data.codigo && "código " + data.codigo, data.orden && "orden " + data.orden,
    data.cuerpo, data.instruccion].filter(Boolean).join(" · ");
  row.append(time, type, content);
  const list = byId("events");
  list.prepend(row);
  if (list.childElementCount > 100) list.lastElementChild.remove();
  if (kind === "Error") {
    byId("last-error").textContent = message;
    byId("feedback").textContent = message;
  }
}

export function clearTrace() {
  entries.length = 0;
  byId("events").replaceChildren();
  byId("last-error").textContent = "—";
}

export function exportTrace() {
  const url = URL.createObjectURL(new Blob(["\ufeff", traceCSV(entries)], {type: "text/csv;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "eventos-practica-5-3.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function showCatalog(base, active = null) {
  const list = byId("catalog");
  list.replaceChildren();
  for (const command of base) {
    const item = document.createElement("li");
    const code = document.createElement("span");
    code.textContent = String(command.codigo).padStart(2, "0");
    const label = document.createElement("span");
    label.textContent = command.nombre.replaceAll("_", " ");
    item.append(code, label);
    if (active !== null) {
      const badge = document.createElement("small");
      badge.textContent = active.some(row => row.codigo === command.codigo) ? "Activo API" : "Sin verificar";
      item.append(badge);
    }
    list.append(item);
  }
}

export function selectProvider(value) {
  byId("provider").value = value;
  byId("config-provider").value = value;
}

export function chat(author, message) {
  const entry = document.createElement("li");
  const label = document.createElement("strong");
  const content = document.createElement("p");
  label.textContent = author;
  content.textContent = message;
  entry.dataset.author = author;
  entry.append(label, content);
  const history = byId("chat");
  history.append(entry);
  if (history.childElementCount > 30) history.firstElementChild.remove();
  history.scrollTop = history.scrollHeight;
}
