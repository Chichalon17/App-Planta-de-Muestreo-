// Notificaciones de cada paro nuevo para supervisores, jefes y el administrador.
// Usan Web Push: llegan en Chrome de Android, en el iPhone con la app agregada a la pantalla
// de inicio y en la PC. La APK no las recibe (el visor de Android no las permite).
import { S, http } from "./api.js";
import { $, toast } from "./app.js";
import { apiBase } from "./config.js";
import { icon } from "./icons.js";

const RECIBEN = ["encargado", "supervisor", "jefe", "superintendente", "admin"];
export const recibeAvisos = () => RECIBEN.includes(S.user?.role);

const esNativa = () => !!window.Capacitor?.isNativePlatform?.();
const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const instalada = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
const soporta = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function b64ToU8(s) {
  const b = atob((s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
const mismaClave = (sub, clave) => {
  const k = sub.options?.applicationServerKey;
  if (!k) return true;
  const a = new Uint8Array(k), b = b64ToU8(clave);
  return a.length === b.length && a.every((x, i) => x === b[i]);
};

async function suscripcionActual() {
  if (!soporta()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

async function activar() {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Hay que permitir las notificaciones para recibir los avisos");
  const { clave } = await http("GET", "/api/push/clave");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !mismaClave(sub, clave)) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(clave) });
  const j = sub.toJSON();
  await http("POST", "/api/push/suscribir", { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
    dispositivo: (esIOS() ? "iPhone" : /android/i.test(navigator.userAgent) ? "Android" : "PC") + " · " + navigator.userAgent.slice(0, 90) });
}

// Al cerrar sesión se deja de avisar a este teléfono (puede usarlo otra persona)
export async function quitarDeEsteTelefono() {
  try {
    const sub = await suscripcionActual();
    if (!sub) return;
    if (S.token) await http("POST", "/api/push/quitar", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  } catch { /* sin notificaciones */ }
}

export async function renderAvisos(box) {
  if (!box || !recibeAvisos()) return;
  const pintar = (cuerpo, botones = "") => {
    box.innerHTML = `<div class="card avisos"><div class="row"><span class="avisos-ic">${icon("campana")}</span>
      <div class="grow"><b>Aviso de cada paro</b><div class="muted small">${cuerpo}</div></div></div>${botones ? `<div class="row" style="margin-top:10px">${botones}</div>` : ""}</div>`;
  };
  const web = apiBase().replace(/\/$/, "") + "/";
  if (esNativa()) {
    pintar(`En la app de Android no llegan las notificaciones. Abrí la versión web en Chrome, iniciá sesión y activalas ahí.`,
      `<button class="btn alt sm" id="av_web">Abrir la versión web</button>`);
    $("#av_web", box).onclick = () => { location.href = web; };
    return;
  }
  if (esIOS() && !instalada()) {
    return pintar(`En el iPhone primero agregá la app a la pantalla de inicio: en Safari tocá Compartir y luego "Agregar a pantalla de inicio". Abrila desde ese ícono y activá los avisos ahí.`);
  }
  if (!soporta()) return pintar("Este navegador no permite notificaciones. Usá Chrome en Android o la app en la pantalla de inicio del iPhone.");
  if (Notification.permission === "denied") {
    return pintar("Las notificaciones están bloqueadas para esta página. Habilitalas en los permisos del navegador y volvé a entrar.");
  }
  let activa = false;
  try {
    const sub = await suscripcionActual();
    if (sub && Notification.permission === "granted") activa = (await http("POST", "/api/push/estado", { endpoint: sub.endpoint })).activa;
  } catch { /* sin señal: se muestra como no activa */ }
  if (activa) {
    pintar("Activadas en este teléfono. Te llega un aviso cada vez que se registra un paro.",
      `<button class="btn alt sm" id="av_test">Probar</button><button class="btn alt sm" id="av_off">Desactivar</button>`);
    $("#av_test", box).onclick = async () => {
      try { await http("POST", "/api/push/probar"); toast("Notificación de prueba enviada"); } catch (e) { toast(e.message, true); }
    };
    $("#av_off", box).onclick = async () => { await quitarDeEsteTelefono(); toast("Avisos desactivados en este teléfono"); renderAvisos(box); };
  } else {
    pintar("Recibí una notificación en este teléfono cada vez que se registra un paro, con la hora y la falla.",
      `<button class="btn sm" id="av_on">Activar avisos</button>`);
    $("#av_on", box).onclick = async (ev) => {
      ev.target.disabled = true;
      try { await activar(); toast("Avisos activados"); } catch (e) { toast(e.message || "No se pudieron activar", true); }
      renderAvisos(box);
    };
  }
}
