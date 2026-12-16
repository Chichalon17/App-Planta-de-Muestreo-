// Conexión con el servidor + cola de acciones sin conexión (igual que la app de inventario).
import { apiBase } from "./config.js";
import * as store from "./store.js";
import { calcMinutos } from "./tiempo.js";

export const S = {
  token: null, user: null,
  snap: { fallas: [], cargos: [], paros: [], camiones: [], inicios: [], desde: null, snapshot_at: null },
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
  S.snap.camiones ||= [];
  S.snap.inicios ||= [];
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
  S.snap = { camiones: [], inicios: [], ...snap };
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
      // Lotes de hasta 25 acciones y ~1,5 MB (las fotos pesan)
      const batch = [];
      let peso = 0;
      for (const a of S.queue) {
        const n = JSON.stringify(a).length;
        if (batch.length && (batch.length >= 25 || peso + n > 1_500_000)) break;
        batch.push(a); peso += n;
      }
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

// Fotos: las ya vistas quedan en memoria; las que no se han enviado salen de la cola
const fotoCache = new Map();
export async function fotoData(id) {
  const q = S.queue.find((a) => a.type === "foto_add" && a.payload.foto_client_id === id);
  if (q) return q.payload.data;
  if (fotoCache.has(id)) return fotoCache.get(id);
  const f = await http("GET", `/api/fotos/${encodeURIComponent(id)}`);
  if (fotoCache.size > 60) fotoCache.delete(fotoCache.keys().next().value);
  fotoCache.set(id, f.data);
  return f.data;
}

function applyLocal(a) {
  const p = a.payload;
  if (a.type.startsWith("camion_")) return applyCamion(a);
  if (a.type.startsWith("inicio_")) return applyInicio(a);
  if (a.type === "foto_add" || a.type === "foto_delete") {
    const id = p.foto_client_id;
    const par = a.type === "foto_add" ? S.snap.paros.find((x) => x.client_id === p.paro_client_id)
      : S.snap.paros.find((x) => (x.fotos || []).includes(id));
    if (!par) return;
    par.fotos = (par.fotos || []).filter((f) => f !== id);
    if (a.type === "foto_add") par.fotos.push(id);
    return;
  }
  const idx = S.snap.paros.findIndex((x) => x.client_id === p.paro_client_id);
  if (a.type === "paro_create" && idx < 0) {
    const { paro_client_id, ...data } = p;
    S.snap.paros.unshift(fill({ id: null, client_id: paro_client_id, ...data, fotos: [], user_id: S.user.id, usuario: S.user.full_name, local: true, created_at: a.created_at }));
  } else if (a.type === "paro_update" && idx >= 0) {
    S.snap.paros[idx] = fill({ ...S.snap.paros[idx], ...p.changes, local: true });
  } else if (a.type === "paro_delete" && idx >= 0) {
    S.snap.paros.splice(idx, 1);
  }
}

function applyCamion(a) {
  const p = a.payload, T = (S.snap.camiones ||= []);
  const idx = T.findIndex((x) => x.client_id === p.camion_client_id);
  if (a.type === "camion_create" && idx < 0) {
    const { camion_client_id, ...data } = p;
    T.unshift({ id: null, client_id: camion_client_id, ...data, camiones: Number(data.camiones), user_id: S.user.id, usuario: S.user.full_name, local: true });
  } else if (a.type === "camion_update" && idx >= 0) {
    T[idx] = { ...T[idx], ...p.changes, local: true };
    if (p.changes.camiones != null) T[idx].camiones = Number(p.changes.camiones);
  } else if (a.type === "camion_delete" && idx >= 0) {
    T.splice(idx, 1);
  }
  T.sort((x, y) => y.fecha.localeCompare(x.fecha));
}

function applyInicio(a) {
  const p = a.payload, T = (S.snap.inicios ||= []);
  const idx = T.findIndex((x) => x.client_id === p.inicio_client_id);
  if (a.type === "inicio_create" && idx < 0) {
    const { inicio_client_id, ...data } = p;
    T.unshift({ id: null, client_id: inicio_client_id, ...data, user_id: S.user.id, usuario: S.user.full_name, local: true });
  } else if (a.type === "inicio_update" && idx >= 0) {
    T[idx] = { ...T[idx], ...p.changes, local: true };
  } else if (a.type === "inicio_delete" && idx >= 0) {
    T.splice(idx, 1);
  }
  T.sort((x, y) => y.fecha.localeCompare(x.fecha));
}
