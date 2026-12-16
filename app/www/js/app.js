import { S, act, boot, login, logout, onChange, trySync, uuid } from "./api.js";
import { playSplash } from "./splash.js";
import { renderGrafica } from "./grafica.js";
import { renderSettings } from "./settings.js";
import { icon } from "./icons.js";
import { ahora, calcMinutos, cronometro, dur, fechaLarga, hora12, hoy, sumarDias } from "./tiempo.js";
import { MAX_FOTOS, bindBotonesFoto, botonesFoto, miniaturasNuevas, verFotos } from "./fotos.js";
import { renderCamiones } from "./camiones.js";
import { quitarDeEsteTelefono } from "./avisos.js";

// ---------- utilidades ----------
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const CATS = {
  electrico: { nombre: "Eléctrico", color: "#F28C00" },
  mecanico: { nombre: "Mecánico", color: "#0B4D3B" },
  operativo: { nombre: "Operativo", color: "#3F6EA8" },
};
export const DETALLES = {
  banda: Array.from({ length: 8 }, (_, i) => `Banda ${i + 1}`),
  muestreador: Array.from({ length: 3 }, (_, i) => `Muestreador ${i + 1}`),
};
export const faseTxt = (f) => (f ? `Fase ${f}` : "");
export const catTag = (c) => `<span class="tag cat-${c}">${CATS[c]?.nombre || c}</span>`;
// Ícono grande (se ve también en PC, a diferencia de los del menú)
const bigIcon = (name) => icon(name).replace('class="ic"', 'class="cic"');

export function toast(msg, err = false) {
  const t = $("#toast");
  t.textContent = msg; t.className = err ? "err" : "";
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add("hidden"), 4200);
}
export function modal(html) {
  const m = $("#modal");
  m.innerHTML = `<div class="sheet">${html}</div>`; m.classList.remove("hidden");
  m.onclick = (e) => { if (e.target === m) closeModal(); };
  return m.firstElementChild;
}
export function closeModal() { const m = $("#modal"); m.classList.add("hidden"); m.innerHTML = ""; }

// ---------- estado de la interfaz ----------
const nuevoRegistro = () => ({ cat: null, fase: null, falla_id: null, detalle: "", fecha_inicio: hoy(), hora_inicio: "", fecha_fin: "", hora_fin: "", comentario: "", fotos: [] });
const ui = { tab: null, reg: nuevoRegistro(), filtroCat: "" };

const BASE = [["registrar", "registrar", "Registrar"], ["paros", "paros", "Paros"], ["camiones", "camion", "Día"], ["grafica", "grafica", "Gráfica"]];
const SOLO_GRAFICAS = [["grafica", "grafica", "Gráficas"]];
// Supervisor, jefe y superintendente: historial de paros (solo ver) y gráficas
const HISTORIAL_Y_GRAFICAS = [["paros", "paros", "Historial"], ["grafica", "grafica", "Gráficas"]];
const TABS = {
  trabajador: BASE,
  admin: [...BASE, ["ajustes", "ajustes", "Ajustes"]],
  // Registran los trabajadores. Encargado: solo gráficas. Supervisor, jefe y superintendente: historial y gráficas (solo ver).
  encargado: SOLO_GRAFICAS,
  supervisor: HISTORIAL_Y_GRAFICAS,
  jefe: HISTORIAL_Y_GRAFICAS,
  superintendente: HISTORIAL_Y_GRAFICAS,
};
export const ROL = { admin: "Administrador", encargado: "Encargado", trabajador: "Trabajador", supervisor: "Supervisor", jefe: "Jefe", superintendente: "Superintendente" };
export const soloVer = () => ["encargado", "supervisor", "jefe", "superintendente"].includes(S.user?.role);

const enCurso = () => S.snap.paros.filter((p) => !p.hora_fin);
const navBadges = () => ({ paros: enCurso().length });
const syncText = () => (S.syncing ? "Sincronizando…" : !S.online ? `Sin conexión${S.queue.length ? ` · ${S.queue.length} por enviar` : ""}` : S.queue.length ? `${S.queue.length} por enviar` : "Sincronizado");
// Un paro solo se borra en los primeros 5 minutos después de registrarlo (el servidor también lo revisa)
const MIN_BORRAR = 5;
const puedeBorrar = (p) => puedeEditar(p) && p.created_at && Date.now() - Date.parse(p.created_at) < MIN_BORRAR * 60_000;
export const puedeEditar = (p) => !soloVer() && (S.user.role === "admin" || p.user_id === S.user.id);

function updateChrome() {
  const b = $("#syncBtn");
  if (b) { b.textContent = syncText(); b.classList.toggle("off", !S.online || S.queue.length > 0); }
  const badges = navBadges();
  $$("nav.tabs button[data-tab]").forEach((btn) => {
    const n = badges[btn.dataset.tab], old = btn.querySelector(".badge");
    if (n) { if (old) old.textContent = n; else btn.insertAdjacentHTML("beforeend", `<span class="badge">${n}</span>`); }
    else if (old) old.remove();
  });
}

// ¿Hay alguien escribiendo? Entonces no se redibuja la pantalla.
function isEditing() {
  const v = $("#view");
  const a = document.activeElement;
  return !!(v && a && v.contains(a) && ["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName)) || !$("#modal").classList.contains("hidden");
}

let lastTab = null;
function render() {
  const app = $("#app");
  const pageY = lastTab === ui.tab ? window.scrollY : 0;
  if (!S.token) return renderLogin(app);
  const tabs = TABS[S.user.role] || TABS.trabajador;
  if (!tabs.some((t) => t[0] === ui.tab)) ui.tab = tabs[0][0];
  const badges = navBadges();
  const cargo = S.snap.cargos?.find((c) => c.id === S.user.cargo_id)?.name;
  document.body.classList.add("has-nav");
  document.body.classList.toggle("nav-off", navOff());
  app.innerHTML = `
    <header class="top">
      <button class="menu-btn" id="menuBtn" title="Mostrar u ocultar el menú">☰</button>
      <div class="title">Paros · Planta de Muestreo<span class="who">${esc(S.user.full_name)} · ${esc(cargo || ROL[S.user.role])}</span></div>
      <button class="sync ${!S.online || S.queue.length ? "off" : ""}" id="syncBtn">${syncText()}</button>
      <button class="sync logout" id="logoutBtn" title="Cerrar sesión">${icon("salir")}<span>Cerrar sesión</span></button>
    </header>
    <main id="view"></main>
    <nav class="tabs"><div class="navlogo"><img src="icons/logo.png" alt="Mineros Nicaragua"></div>${tabs.map(([k, ic, label]) => `<button data-tab="${k}" class="${ui.tab === k ? "on" : ""}">${icon(ic)}${label}${badges[k] ? `<span class="badge">${badges[k]}</span>` : ""}</button>`).join("")}<button class="navhide navout" id="navOut">Cerrar sesión</button><button class="navhide" id="navHide">« Esconder menú</button></nav>`;
  $$("nav.tabs button[data-tab]").forEach((b) => (b.onclick = () => { ui.tab = b.dataset.tab; render(); window.scrollTo(0, 0); trySync({ maxAge: 60_000 }); }));
  $("#syncBtn").onclick = () => trySync({ force: true });
  $("#navHide").onclick = () => $("#menuBtn").click();
  const doLogout = async () => {
    if (!confirm("¿Cerrar sesión?")) return;
    await quitarDeEsteTelefono();
    if (await logout()) { ui.reg = nuevoRegistro(); render(); }
  };
  $("#logoutBtn").onclick = doLogout;
  $("#navOut").onclick = doLogout;
  $("#menuBtn").onclick = () => {
    document.body.classList.add("anim");
    const off = !document.body.classList.contains("nav-off");
    document.body.classList.toggle("nav-off", off);
    try { localStorage.setItem("nav_off", off ? "1" : "0"); } catch { /* sin almacenamiento */ }
  };
  renderedSnap = S.snap;
  VIEWS[ui.tab]($("#view"));
  lastTab = ui.tab;
  if (pageY) window.scrollTo(0, pageY);
}
export const rerender = render;
function navOff() { try { return localStorage.getItem("nav_off") === "1"; } catch { return false; } }

// ---------- login ----------
function renderLogin(app) {
  document.body.classList.remove("has-nav", "nav-off");
  app.innerHTML = `
    <div class="login">
      <div class="brand"><img src="icons/logo.png" alt="Mineros Nicaragua"><div>Paros de la planta de muestreo</div></div>
      <form id="lf" class="card">
        <label>Usuario o cédula</label><input name="u" autocomplete="username" autocapitalize="none" required>
        <label>Contraseña</label><input name="p" type="password" autocomplete="current-password" required>
        <div style="height:14px"></div>
        <button class="btn block">Entrar</button>
        <p class="muted small" style="text-align:center">La primera vez necesitás internet. Después la app funciona sin señal.</p>
      </form>
    </div>`;
  $("#lf").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("button", e.target); btn.disabled = true;
    try { await login(e.target.u.value.trim(), e.target.p.value); ui.tab = null; render(); }
    catch (err) { toast(err.status === 0 ? "No hay conexión con el servidor" : err.message, true); }
    finally { btn.disabled = false; }
  };
}

// ---------- registrar paro ----------
const fallasDe = (cat, fase) => S.snap.fallas.filter((f) => f.categoria === cat && f.fase === fase && f.active);

function renderRegistrar(root) {
  const r = ui.reg;
  const falla = S.snap.fallas.find((f) => f.id === r.falla_id);
  const fase = r.cat === "operativo" ? 0 : r.fase;
  const enCurso = S.snap.paros.filter((p) => !p.hora_fin);
  let html = `${enCurso.length ? `<h2>Paro${enCurso.length > 1 ? "s" : ""} en curso</h2>${enCurso.map((p) => paroCard(p)).join("")}` : ""}
    <h2>Registrar paro</h2>
    <div class="card"><label class="step">1 · ¿Qué tipo de paro?</label>
      <div class="cats">${Object.entries(CATS).map(([k, c]) => `<button class="catbtn cat-${k} ${r.cat === k ? "on" : ""}" data-cat="${k}">${bigIcon(k)}<span>${c.nombre}</span></button>`).join("")}</div>
    </div>`;
  if (r.cat && r.cat !== "operativo") {
    html += `<div class="card"><label class="step">2 · ¿En qué fase?</label>
      <div class="seg">${[1, 2].map((f) => `<button class="${r.fase === f ? "on" : ""}" data-fase="${f}">Fase ${f}</button>`).join("")}</div></div>`;
  }
  if (r.cat && fase != null) {
    const list = fallasDe(r.cat, fase);
    html += `<div class="card"><label class="step">${r.cat === "operativo" ? 2 : 3} · ¿Qué falla?</label>
      <div class="opts">${list.map((f) => `<button class="opt ${r.falla_id === f.id ? "on" : ""}" data-falla="${f.id}">${esc(f.nombre)}</button>`).join("") || '<div class="muted">No hay fallas en esta fase</div>'}</div></div>`;
  }
  if (falla?.detalle_tipo) {
    const opts = DETALLES[falla.detalle_tipo];
    html += `<div class="card"><label class="step">¿${falla.detalle_tipo === "banda" ? "Qué banda (motor)" : "Qué muestreador"}?${falla.detalle_requerido ? "" : ' <span class="muted small">(opcional)</span>'}</label>
      <div class="chips wrap">${opts.map((o) => `<button class="chip ${r.detalle === o ? "on" : ""}" data-det="${o}">${o}</button>`).join("")}${falla.detalle_requerido ? "" : `<button class="chip ${!r.detalle ? "on" : ""}" data-det="">Sin especificar</button>`}</div></div>`;
  }
  if (falla) {
    html += `<div class="card">
      <label>Comentario${falla.nombre === "Otra" ? " (explicá qué pasó)" : " (opcional)"}</label><textarea id="r_c" rows="2" placeholder="Qué pasó, quién lo atendió…">${esc(r.comentario)}</textarea>
      <label>Fotos <span class="muted small">(opcional, hasta ${MAX_FOTOS})</span></label>
      <div id="r_fotos">${miniaturasNuevas(r.fotos)}</div>
      ${r.fotos.length < MAX_FOTOS ? botonesFoto("reg") : ""}
      <details class="otra-hora" id="r_otra" ${r.hora_inicio ? "open" : ""}><summary>¿Empezó antes? Poner la hora</summary>
      <div class="grid2">
        <div><label>Fecha</label><input type="date" id="r_fi" value="${r.fecha_inicio}" max="${hoy()}"></div>
        <div><label>Termina el</label><input type="date" id="r_ff" value="${r.fecha_fin || r.fecha_inicio}"></div>
        <div><label>Hora de inicio</label><div class="row nowrap"><input type="time" id="r_hi" value="${r.hora_inicio}"><button class="btn alt sm" data-now="r_hi">Ahora</button></div></div>
        <div><label>Hora de fin</label><div class="row nowrap"><input type="time" id="r_hf" value="${r.hora_fin}"><button class="btn alt sm" data-now="r_hf">Ahora</button></div></div>
      </div>
      <div class="durbox" id="r_dur"></div>
      <p class="muted small">Si ya terminó, poné también la hora de fin.</p></details>
      <button class="btn block big-btn" id="r_save">Registrar paro</button>
      <p class="muted small" style="text-align:center" id="r_nota"></p>
    </div>`;
  }
  root.innerHTML = html;
  bindParoActions(root); // botones del paro en curso (Paro terminado, fotos, WhatsApp)

  $$("[data-cat]", root).forEach((b) => (b.onclick = () => { ui.reg = { ...nuevoRegistro(), cat: b.dataset.cat, fecha_inicio: r.fecha_inicio }; render(); }));
  $$("[data-fase]", root).forEach((b) => (b.onclick = () => { r.fase = Number(b.dataset.fase); r.falla_id = null; r.detalle = ""; render(); }));
  $$("[data-falla]", root).forEach((b) => (b.onclick = () => {
    r.falla_id = Number(b.dataset.falla); r.detalle = "";
    render();
    const next = $(".card:last-of-type", root); next?.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  $$("[data-det]", root).forEach((b) => (b.onclick = () => { r.detalle = b.dataset.det; render(); }));
  if (!falla) return;

  const fi = $("#r_fi"), ff = $("#r_ff"), hi = $("#r_hi"), hf = $("#r_hf"), c = $("#r_c");
  const sync = () => {
    // Si la hora de fin es menor que la de inicio, termina al día siguiente
    if (hi.value && hf.value && hf.value <= hi.value && ff.value === fi.value) ff.value = sumarDias(fi.value, 1);
    if (hi.value && hf.value && hf.value > hi.value && ff.value === sumarDias(fi.value, 1) && !ff.dataset.manual) ff.value = fi.value;
    Object.assign(r, { fecha_inicio: fi.value, fecha_fin: ff.value, hora_inicio: hi.value, hora_fin: hf.value, comentario: c.value });
    const m = calcMinutos(r.fecha_inicio, r.hora_inicio, r.fecha_fin, r.hora_fin);
    const nota = $("#r_nota");
    if (nota) nota.innerHTML = r.hora_inicio ? "" : "Empieza a contar desde ahora. Cuando la planta arranque, tocá <b>Paro terminado</b>.";
    $("#r_dur").innerHTML = !r.hora_inicio ? "" : !r.hora_fin ? `<span class="tag curso">Sigue en curso</span>` :
      m ? `Duración: <b>${dur(m)}</b>` : `<span class="err-txt">La hora de fin tiene que ser después de la de inicio</span>`;
  };
  fi.onchange = () => { if (!ff.dataset.manual) ff.value = fi.value; sync(); };
  ff.onchange = () => { ff.dataset.manual = "1"; sync(); };
  [hi, hf].forEach((x) => (x.onchange = x.oninput = sync));
  c.oninput = sync;
  bindBotonesFoto(root, "reg", (d) => { sync(); r.fotos.push(d); render(); $("#r_save")?.scrollIntoView({ block: "center" }); });
  $$("[data-fq]", root).forEach((b) => (b.onclick = () => { sync(); r.fotos.splice(Number(b.dataset.fq), 1); render(); }));
  $$("[data-now]", root).forEach((b) => (b.onclick = () => { const el = $("#" + b.dataset.now); el.value = ahora(); if (b.dataset.now === "r_hf" && fi.value !== hoy() && !ff.dataset.manual) ff.value = hoy(); sync(); }));
  sync();
  $("#r_save").onclick = async () => {
    sync();
    // Sin hora puesta, el paro empieza ahora mismo
    if (!r.hora_inicio) Object.assign(r, { fecha_inicio: hoy(), hora_inicio: ahora(), fecha_fin: "", hora_fin: "" });
    const err = validar(falla, r);
    if (err) return toast(err, true);
    const pid = uuid();
    await act("paro_create", {
      paro_client_id: pid, falla_id: falla.id, detalle: r.detalle || null, fecha_inicio: r.fecha_inicio, hora_inicio: r.hora_inicio,
      fecha_fin: r.hora_fin ? r.fecha_fin || r.fecha_inicio : null, hora_fin: r.hora_fin || null, comentario: r.comentario.trim() || null,
    });
    for (const data of r.fotos) await act("foto_add", { foto_client_id: uuid(), paro_client_id: pid, data });
    toast(r.hora_fin ? "Paro registrado" : "Paro registrado, ya está contando");
    ui.reg = nuevoRegistro(); ui.tab = "registrar"; render(); window.scrollTo(0, 0);
    const nuevo = S.snap.paros.find((x) => x.client_id === pid);
    if (nuevo) ofrecerWhatsApp("Paro registrado", nuevo.hora_fin ? `${msgParo(nuevo)} y reanudó operación a las ${hora12(nuevo.hora_fin)}` : msgParo(nuevo));
  };
}

function validar(falla, r) {
  if (falla.detalle_requerido && !r.detalle) return falla.detalle_tipo === "banda" ? "Elegí la banda" : "Elegí el muestreador";
  if (!r.fecha_inicio || !r.hora_inicio) return "Poné la fecha y la hora de inicio";
  const ahoraMs = Date.parse(`${hoy()}T${ahora()}:00Z`) + 15 * 60000;
  if (Date.parse(`${r.fecha_inicio}T${r.hora_inicio}:00Z`) > ahoraMs) return "El inicio no puede ser en el futuro";
  if (r.hora_fin) {
    const m = calcMinutos(r.fecha_inicio, r.hora_inicio, r.fecha_fin || r.fecha_inicio, r.hora_fin);
    if (!m) return "La hora de fin tiene que ser después de la de inicio";
    if (m > 7 * 24 * 60) return "El paro dura más de 7 días; revisá las fechas";
    if (Date.parse(`${r.fecha_fin || r.fecha_inicio}T${r.hora_fin}:00Z`) > ahoraMs) return "El fin no puede ser en el futuro";
  }
  if (falla.nombre === "Otra" && !r.comentario.trim()) return "Con \"Otra\" escribí en el comentario qué pasó";
  return null;
}

// ---------- lista de paros ----------
export function paroCard(p, acciones = true) {
  const curso = !p.hora_fin;
  const rango = curso ? `Desde las ${hora12(p.hora_inicio)}` : `${p.hora_inicio} – ${p.hora_fin}${p.fecha_fin && p.fecha_fin !== p.fecha_inicio ? ` (${p.fecha_fin.slice(8)}/${p.fecha_fin.slice(5, 7)})` : ""}`;
  return `<div class="card paro cat-b-${p.categoria}">
    <div class="row"><div class="grow"><div class="name">${esc(p.falla)}${p.detalle ? ` · ${esc(p.detalle)}` : ""}</div>
      <div class="muted">${catTag(p.categoria)} ${faseTxt(p.fase)} · ${rango}</div></div>
      <div class="mins">${curso ? `<span class="tag curso">En curso</span><div class="reloj" data-reloj="${p.fecha_inicio}|${p.hora_inicio}">${cronometro(p)}</div>` : dur(p.minutos)}</div></div>
    ${p.comentario ? `<div class="coment">${esc(p.comentario)}</div>` : ""}
    ${curso && acciones && puedeEditar(p) ? `<button class="btn block big-btn fin-btn" data-fin="${p.client_id}">Paro terminado</button>` : ""}
    <div class="row foot"><span class="muted small grow">${esc(p.usuario || "")}${p.local ? ' <span class="tag local">Sin enviar</span>' : ""}</span>
      ${acciones && (p.fotos?.length || puedeEditar(p)) ? `<button class="btn alt sm" data-fotos="${p.client_id}">${icon("foto")}<span>${p.fotos?.length ? `Fotos (${p.fotos.length})` : "Foto"}</span></button>` : ""}
      ${acciones && !soloVer() ? `<button class="btn alt sm wa" data-wa="${p.client_id}" title="Avisar por WhatsApp">${icon("whatsapp")}<span>WhatsApp</span></button>` : ""}
      ${acciones && puedeEditar(p) ? `<button class="btn alt sm" data-edit="${p.client_id}">Editar</button>${puedeBorrar(p) ? `<button class="btn alt sm danger-txt" data-del="${p.client_id}">Borrar</button>` : ""}` : ""}
    </div></div>`;
}

function renderParos(root) {
  const f = ui.filtroCat;
  const paros = S.snap.paros.filter((p) => !f || p.categoria === f);
  const curso = paros.filter((p) => !p.hora_fin), hechos = paros.filter((p) => p.hora_fin);
  const porDia = {};
  hechos.forEach((p) => (porDia[p.fecha_inicio] ||= []).push(p));
  root.innerHTML = `<h2>Paros</h2>
    <div class="chips"><button class="chip ${!f ? "on" : ""}" data-f="">Todos</button>${Object.entries(CATS).map(([k, c]) => `<button class="chip ${f === k ? "on" : ""}" data-f="${k}">${c.nombre}</button>`).join("")}</div>
    ${curso.length ? `<h3>En curso (${curso.length})</h3>${curso.map((p) => paroCard(p)).join("")}` : ""}
    ${Object.keys(porDia).sort().reverse().slice(0, 40).map((d) => {
      const tot = porDia[d].reduce((s, p) => s + (p.minutos || 0), 0);
      return `<h3 class="dia"><span>${fechaLarga(d)}</span><span>${dur(tot)}</span></h3>${porDia[d].map((p) => paroCard(p)).join("")}`;
    }).join("") || (curso.length ? "" : `<div class="empty">No hay paros registrados en los últimos ${S.snap.desde ? "62 días" : "días"}</div>`)}
    <p class="muted small" style="text-align:center">Aquí se ven los paros de los últimos 62 días. Para fechas anteriores usá la Gráfica.</p>`;
  $$("[data-f]", root).forEach((b) => (b.onclick = () => { ui.filtroCat = b.dataset.f; render(); }));
  bindParoActions(root);
}

export function bindParoActions(root, after = () => render()) {
  const find = (cid) => S.snap.paros.find((p) => p.client_id === cid);
  $$("[data-fin]", root).forEach((b) => (b.onclick = async () => {
    const p = find(b.dataset.fin);
    const h = ahora(), f = hoy();
    if (!calcMinutos(p.fecha_inicio, p.hora_inicio, f, h)) return toast("El paro lleva menos de un minuto. Si se registró por error, podés borrarlo en los primeros 5 minutos.", true);
    if (!confirm(`¿La planta ya arrancó? Se guarda que reanudó a las ${hora12(h)}.`)) return;
    await act("paro_update", { paro_client_id: p.client_id, changes: { fecha_fin: f, hora_fin: h } });
    toast("Paro terminado"); after();
    const fin = find(p.client_id);
    if (fin?.hora_fin) ofrecerWhatsApp("Paro terminado", msgReanuda(fin));
  }));
  $$("[data-del]", root).forEach((b) => (b.onclick = async () => {
    const p = find(b.dataset.del);
    if (!puedeBorrar(p)) { toast(`Ya pasaron ${MIN_BORRAR} minutos desde que se registró; ya no se puede borrar, solo editar`, true); return after(); }
    if (!confirm(`¿Borrar el paro "${p.falla}"? Después de ${MIN_BORRAR} minutos de registrado ya no se puede borrar.`)) return;
    await act("paro_delete", { paro_client_id: p.client_id });
    toast("Paro borrado"); after();
  }));
  $$("[data-edit]", root).forEach((b) => (b.onclick = () => editParo(find(b.dataset.edit), after)));
  $$("[data-fotos]", root).forEach((b) => (b.onclick = () => verFotos(find(b.dataset.fotos), after)));
  $$("[data-wa]", root).forEach((b) => (b.onclick = () => abrirWhatsApp(mensajeParo(find(b.dataset.wa)))));
}

function editParo(p, after) {
  const grupos = {};
  S.snap.fallas.filter((f) => f.active || f.id === p.falla_id).forEach((f) => (grupos[`${CATS[f.categoria].nombre}${f.fase ? " · Fase " + f.fase : ""}`] ||= []).push(f));
  const sheet = modal(`<h2>Editar paro</h2>
    <label>Falla</label><select id="e_f">${Object.entries(grupos).map(([g, fs]) => `<optgroup label="${esc(g)}">${fs.map((f) => `<option value="${f.id}" ${f.id === p.falla_id ? "selected" : ""}>${esc(f.nombre)}</option>`).join("")}</optgroup>`).join("")}</select>
    <div id="e_detbox"></div>
    <div class="grid2">
      <div><label>Fecha de inicio</label><input type="date" id="e_fi" value="${p.fecha_inicio}"></div>
      <div><label>Hora de inicio</label><input type="time" id="e_hi" value="${p.hora_inicio}"></div>
      <div><label>Fecha de fin</label><input type="date" id="e_ff" value="${p.fecha_fin || p.fecha_inicio}"></div>
      <div><label>Hora de fin</label><input type="time" id="e_hf" value="${p.hora_fin || ""}"></div>
    </div>
    <label>Comentario</label><textarea id="e_c" rows="2">${esc(p.comentario || "")}</textarea>
    <div class="row" style="margin-top:14px"><button class="btn alt grow" id="e_x">Cancelar</button><button class="btn grow" id="e_ok">Guardar cambios</button></div>`);
  const detBox = () => {
    const f = S.snap.fallas.find((x) => x.id === Number($("#e_f", sheet).value));
    const cur = $("#e_d", sheet)?.value ?? p.detalle ?? "";
    $("#e_detbox", sheet).innerHTML = f?.detalle_tipo ? `<label>${f.detalle_tipo === "banda" ? "Banda" : "Muestreador"}</label><select id="e_d">${f.detalle_requerido ? "" : '<option value="">Sin especificar</option>'}${DETALLES[f.detalle_tipo].map((o) => `<option ${o === cur ? "selected" : ""}>${o}</option>`).join("")}</select>` : "";
  };
  detBox();
  $("#e_f", sheet).onchange = detBox;
  $("#e_x", sheet).onclick = closeModal;
  $("#e_ok", sheet).onclick = async () => {
    const f = S.snap.fallas.find((x) => x.id === Number($("#e_f", sheet).value));
    const r = { detalle: $("#e_d", sheet)?.value || "", fecha_inicio: $("#e_fi", sheet).value, hora_inicio: $("#e_hi", sheet).value,
      fecha_fin: $("#e_ff", sheet).value, hora_fin: $("#e_hf", sheet).value, comentario: $("#e_c", sheet).value };
    if (r.hora_fin && r.hora_fin <= r.hora_inicio && r.fecha_fin === r.fecha_inicio) r.fecha_fin = sumarDias(r.fecha_inicio, 1);
    const err = validar(f, r);
    if (err) return toast(err, true);
    await act("paro_update", { paro_client_id: p.client_id, changes: { falla_id: f.id, detalle: r.detalle || null,
      fecha_inicio: r.fecha_inicio, hora_inicio: r.hora_inicio, fecha_fin: r.hora_fin ? r.fecha_fin : null, hora_fin: r.hora_fin || null,
      comentario: r.comentario.trim() || null } });
    closeModal(); toast("Paro actualizado"); after();
  };
}

// ---------- aviso por WhatsApp ----------
// Abre WhatsApp con el mensaje listo; la persona elige el grupo o contacto y toca Enviar.
const dm = (f) => (f ? `${f.slice(8)}/${f.slice(5, 7)}` : "");
const delDia = (f) => (f && f !== hoy() ? ` del ${dm(f)}` : "");
// "Motor de banda en fallo" -> "motor de banda en fallo (Banda 3)"
const que = (p) => (p.falla.length > 1 && p.falla[1] === p.falla[1].toLowerCase() ? p.falla[0].toLowerCase() + p.falla.slice(1) : p.falla) + (p.detalle ? ` (${p.detalle})` : "");
const msgParo = (p) => `Planta de muestreo paró por ${que(p)} a las ${hora12(p.hora_inicio)}${delDia(p.fecha_inicio)}`;
const msgReanuda = (p) => `Planta de muestreo reanuda operación a las ${hora12(p.hora_fin)}${delDia(p.fecha_fin || p.fecha_inicio)}`;
// Mensaje corto: si el paro sigue, avisa que paró; si ya terminó, que la planta reanudó
export function mensajeParo(p) {
  return p.hora_fin ? msgReanuda(p) : msgParo(p);
}
export function abrirWhatsApp(texto) {
  const url = "https://wa.me/?text=" + encodeURIComponent(texto);
  if (window.Capacitor?.isNativePlatform?.()) { location.href = url; return; }
  if (!window.open(url, "_blank")) location.href = url;
}
export function ofrecerWhatsApp(titulo, texto) {
  const sheet = modal(`<h2>${esc(titulo)}</h2>
    <p>¿Avisás por WhatsApp? Se abre con el mensaje listo y elegís el grupo o la persona.</p>
    <pre class="wa-prev">${esc(texto)}</pre>
    <div class="row" style="margin-top:14px"><button class="btn alt grow" id="wa_no">Ahora no</button><button class="btn grow wa" id="wa_si">${icon("whatsapp")}<span>Enviar por WhatsApp</span></button></div>`);
  $("#wa_no", sheet).onclick = closeModal;
  $("#wa_si", sheet).onclick = () => { closeModal(); abrirWhatsApp(texto); };
}

// El contador de los paros en curso avanza cada segundo
setInterval(() => {
  $$("[data-reloj]").forEach((el) => {
    const [fecha_inicio, hora_inicio] = el.dataset.reloj.split("|");
    el.textContent = cronometro({ fecha_inicio, hora_inicio });
  });
}, 1000);

const VIEWS = { registrar: renderRegistrar, paros: renderParos, camiones: renderCamiones, grafica: renderGrafica, ajustes: renderSettings };

// ---------- arranque ----------
let renderedSnap = null;
onChange(() => {
  updateChrome();
  if (S.snap === renderedSnap || !S.token) return;
  if (["grafica", "ajustes"].includes(ui.tab) || isEditing()) return;
  render();
});

(async () => {
  const splash = playSplash();
  await boot();
  window.addEventListener("sync-rejected", (e) => toast("No se pudo guardar: " + e.detail.join(" · "), true));
  if ("serviceWorker" in navigator && location.protocol.startsWith("http") && !window.Capacitor) {
    // Cuando se publica una versión nueva, la app se recarga sola una vez
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((r) => r.update()).catch(() => {});
  }
  await splash;
  render();
  if (S.token) trySync({ force: true });
})();
