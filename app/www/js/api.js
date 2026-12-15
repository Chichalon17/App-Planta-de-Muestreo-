// Conexión con el servidor + cola de acciones sin conexión (igual que la app de inventario).
import { apiBase } from "./config.js";
import * as store from "./store.js";
import { calcMinutos } from "./tiempo.js";

export const S = {
  token: null, user: null,
  snap: { fallas: [], cargos: [], paros: [], desde: null, snapshot_at: null },
  queue: [], online: navigator.onLine, syncing: false, lastError: null, listeners: new Set(),
};

export const uuid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 3) | 8).toString(16);
  }));

const emit = () => S.listeners.forEach((f) => f());
export const onChange = (f) => S.listeners.add(f);

export class ApiError extends Error {
  constructor(msg, status) { super(msg); this.status = status; }
}

export async function http(method, path, body) {
  let r;
  try {
    r = await fetch(apiBase() + path, {
      method,
      headers: { "Content-Type": "application/json", ...(S.token ? { Authorization: "Bearer " + S.token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    S.online = false; emit();
    throw new ApiError("Sin conexión con el servidor", 0);
  }
  S.online = true;
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && S.token && path !== "/api/auth/login") {
    // Sesión vencida: se pide entrar de nuevo pero la cola sin enviar se conserva
    S.token = null;
    await store.set("session", { token: null, user: S.user });
    emit();
  }
  if (!r.ok) throw new ApiError(data.detail || "Error del servidor", r.status);
  return data;
}

const AUTO_SYNC_MS = 5 * 60_000;
let lastRefresh = 0;

export async function boot() {
  const saved = (await store.get("session")) || {};
  S.token = saved.token || null;
  S.user = saved.user || null;
  S.snap = (await store.get("snap")) || S.snap;
  S.queue = (await store.get("queue")) || [];
  window.addEventListener("online", () => { S.online = true; emit(); trySync({ force: true }); });
  window.addEventListener("offline", () => { S.online = false; emit(); });
  // Sincronización automática cada 5 minutos, solo con la app en pantalla
  // (cuida el límite diario de lecturas del plan gratis de Cloudflare)
  setInterval(() => { if (document.visibilityState === "visible") trySync(); }, AUTO_SYNC_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") trySync({ maxAge: 2 * 60_000 });
  });
}

export async function login(username, password) {
  const r = await http("POST", "/api/auth/login", { username, password });
  const prevUser = S.user;
  S.token = r.token; S.user = r.user;
  if (prevUser && prevUser.id !== r.user.id && S.queue.length) {
    S.queue = []; await store.set("queue", []); // eran cambios de otro usuario
  }
  await store.set("session", { token: S.token, user: S.user });
  await refresh();
  trySync();
}

export async function logout() {
  if (S.queue.length && !confirm(`Hay ${S.queue.length} cambios sin enviar. Si cerrás sesión se pierden. ¿Continuar?`)) return false;
  S.token = null; S.user = null; S.queue = [];
  await store.del("session"); await store.set("queue", []); await store.del("snap");
  emit();
  return true;
}

export async function refresh() {
  const snap = await http("GET", "/api/sync/snapshot");
  lastRefresh = Date.now();
  S.snap = snap;
  for (const a of S.queue) applyLocal(a); // mantener visibles las acciones aún no enviadas
  await store.set("snap", S.snap);
  emit();
}

// Toda acción que cambia datos pasa por aquí: se guarda en la cola, se refleja
// en pantalla de inmediato y se envía cuando hay señal.
export async function act(type, payload) {
  const a = { client_id: uuid(), type, payload, created_at: new Date().toISOString() };
  S.queue.push(a);
  applyLocal(a);
  await store.set("queue", S.queue);
  await store.set("snap", S.snap);
  emit();
  trySync({ force: true });
  return a;
}

export async function trySync({ force = false, maxAge = AUTO_SYNC_MS - 15_000 } = {}) {
  if (S.syncing || !S.token) return;
  if (!force && !S.queue.length && Date.now() - lastRefresh < maxAge) return;
  S.syncing = true; emit();
  const rejected = [];
  try {
    while (S.queue.length) {
      const batch = S.queue.slice(0, 25);
      const { results } = await http("POST", "/api/sync", { actions: batch });
      const done = new Set(results.map((r) => r.client_id));
      results.filter((r) => r.status === "rejected").forEach((r) => rejected.push(r.message));
      S.queue = S.queue.filter((a) => !done.has(a.client_id));
      await store.set("queue", S.queue);
    }
    await refresh();
    S.lastError = null;
  } catch (e) {
    S.lastError = e.message;
  } finally {
    S.syncing = false; emit();
  }
  if (rejected.length) window.dispatchEvent(new CustomEvent("sync-rejected", { detail: rejected }));
}

// ---------- reflejo local (optimista) ----------
function fill(p) {
  const f = S.snap.fallas.find((x) => x.id === Number(p.falla_id));
  if (f) Object.assign(p, { categoria: f.categoria, fase: f.fase, falla: f.nombre });
  if (p.hora_fin && !p.fecha_fin) p.fecha_fin = p.fecha_inicio;
  if (!p.hora_fin) p.fecha_fin = null;
  p.minutos = calcMinutos(p.fecha_inicio, p.hora_inicio, p.fecha_fin, p.hora_fin);
  return p;
}

function applyLocal(a) {
  const p = a.payload;
  const idx = S.snap.paros.findIndex((x) => x.client_id === p.paro_client_id);
  if (a.type === "paro_create" && idx < 0) {
    const { paro_client_id, ...data } = p;
    S.snap.paros.unshift(fill({ id: null, client_id: paro_client_id, ...data, user_id: S.user.id, usuario: S.user.full_name, local: true }));
  } else if (a.type === "paro_update" && idx >= 0) {
    S.snap.paros[idx] = fill({ ...S.snap.paros[idx], ...p.changes, local: true });
  } else if (a.type === "paro_delete" && idx >= 0) {
    S.snap.paros.splice(idx, 1);
  }
}
