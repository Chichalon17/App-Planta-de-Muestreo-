// Ajustes del administrador: usuarios, cargos y catálogo de fallas (necesita conexión).
import { S, http, logout, refresh, trySync } from "./api.js";
import { $, $$, CATS, esc, rerender, toast } from "./app.js";
import { icon } from "./icons.js";

// Secciones de Ajustes cerradas hasta que se tocan; se recuerda cuáles quedaron abiertas
const openSecs = new Set();
const ICONS = { usuarios: "usuarios", cargos: "cargo", fallas: "falla" };
const sec = (key, title, count, body) =>
  `<details class="acc" data-sec="${key}" ${openSecs.has(key) ? "open" : ""}><summary>${icon(ICONS[key])}${title}<span class="muted small">${count}</span></summary><div class="acc-body">${body}</div></details>`;

const ROLES = { admin: "Administrador", encargado: "Encargado (solo ve gráficas)", trabajador: "Trabajador", supervisor: "Supervisor (ve historial y gráficas)", jefe: "Jefe (ve historial y gráficas)", superintendente: "Superintendente (ve historial y gráficas)" };

export async function renderSettings(root) {
  root.innerHTML = `<h2>Ajustes</h2>
    <div class="row" style="margin-bottom:12px"><button class="btn alt" id="sync">Sincronizar ahora</button><button class="btn alt" id="out">Cerrar sesión</button></div>
    <div id="sbody"><div class="empty">Cargando…</div></div>`;
  $("#sync").onclick = () => trySync({ force: true });
  $("#out").onclick = async () => { if (await logout()) rerender(); };
  let users;
  try { users = await http("GET", "/api/users"); }
  catch (e) { $("#sbody").innerHTML = `<div class="empty">${e.status === 0 ? "Los ajustes necesitan conexión a internet." : esc(e.message)}</div>`; return; }
  const [cargos, fallas] = await Promise.all(["cargos", "fallas"].map((p) => http("GET", `/api/${p}?include_inactive=1`)));
  const cargoOpts = (sel) => `<option value="0">Sin cargo</option>` + cargos.filter((c) => c.active || c.id === sel).map((c) => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${esc(c.name)}</option>`).join("");
  $("#sbody").innerHTML = `
    ${sec("usuarios", "Usuarios", users.length, `<div class="card"><div class="grid2">
      <div><label>Usuario</label><input id="nu_u" autocapitalize="none"></div><div><label>Nombre completo</label><input id="nu_n"></div>
      <div><label>Contraseña (mín. 6)</label><input id="nu_p" type="password"></div>
      <div><label>Rol</label><select id="nu_r">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}" ${k === "trabajador" ? "selected" : ""}>${v}</option>`).join("")}</select></div>
      <div><label>Cédula</label><input id="nu_c" placeholder="000-000000-0000A" maxlength="16" autocapitalize="characters"></div>
      <div><label>Cargo</label><select id="nu_g">${cargoOpts(null)}</select></div>
    </div>
    <p class="muted small">Con la cédula el trabajador también puede entrar en lugar del usuario.</p><div style="height:10px"></div><button class="btn" id="nu_add">Crear usuario</button></div>
    <input id="ufilter" placeholder="Buscar usuario, cédula o cargo…" style="margin-bottom:10px">
    ${users.map((u) => `<div class="card ucard" data-urow="${esc((u.full_name + " " + u.username + " " + (u.cedula || "") + " " + (u.cargo || "")).toLowerCase())}">
      <div class="name">${esc(u.full_name)}</div>
      <div class="utags">${u.cargo ? `<span class="tag">${esc(u.cargo)}</span>` : ""}<span class="tag alt">${ROLES[u.role] || u.role}</span>${u.active ? "" : '<span class="tag cancelada">Inactivo</span>'}</div>
      <div class="muted small">Usuario: ${esc(u.username)}${u.cedula ? " · Cédula: " + esc(u.cedula) : ""}</div>
      <div class="ugrid">
        <div><label>Cargo</label><select data-cargo="${u.id}">${cargoOpts(u.cargo_id)}</select></div>
        <div><label>Rol en la app</label><select data-role="${u.id}">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}" ${u.role === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
      </div>
      <div class="uact">
        <button class="btn alt sm" data-ced="${u.id}" data-v="${esc(u.cedula || "")}">Cédula</button>
        <button class="btn alt sm" data-pw="${u.id}">Contraseña</button>
        ${u.id === S.user.id ? "" : `<button class="btn ${u.active ? "danger" : "alt"} sm" data-act="${u.id}" data-v="${u.active ? 0 : 1}">${u.active ? "Desactivar" : "Activar"}</button>`}
      </div></div>`).join("")}`)}
    ${sec("cargos", "Cargos", cargos.length, simpleSection("cargos", cargos))}
    ${sec("fallas", "Catálogo de fallas", fallas.length, fallasSection(fallas))}`;
  $$("details.acc").forEach((d) => (d.ontoggle = () => { if (d.open) openSecs.add(d.dataset.sec); else openSecs.delete(d.dataset.sec); }));

  const run = async (fn, ok) => { try { await fn(); await refresh(); toast(ok); renderSettings(root); } catch (e) { toast(e.message, true); } };
  $("#nu_c").oninput = (e) => { e.target.value = formatCedula(e.target.value); };
  $("#nu_add").onclick = () => run(() => http("POST", "/api/users", { username: $("#nu_u").value.trim(), full_name: $("#nu_n").value.trim(),
    password: $("#nu_p").value, role: $("#nu_r").value, cedula: $("#nu_c").value || null, cargo_id: Number($("#nu_g").value) || null }), "Usuario creado");
  $("#ufilter").oninput = (e) => { const q = e.target.value.toLowerCase(); $$("[data-urow]").forEach((r) => r.classList.toggle("hidden", !r.dataset.urow.includes(q))); };
  $$("[data-cargo]").forEach((s) => (s.onchange = () => run(() => http("PATCH", `/api/users/${s.dataset.cargo}`, { cargo_id: Number(s.value) }), "Cargo actualizado")));
  $$("[data-ced]").forEach((b) => (b.onclick = () => {
    const v = prompt("Cédula (000-000000-0000A). Dejá vacío para quitarla.", b.dataset.v);
    if (v !== null) run(() => http("PATCH", `/api/users/${b.dataset.ced}`, { cedula: formatCedula(v) }), "Cédula actualizada");
  }));
  $$("[data-role]").forEach((s) => (s.onchange = () => run(() => http("PATCH", `/api/users/${s.dataset.role}`, { role: s.value }), "Rol actualizado")));
  $$("[data-act]").forEach((b) => (b.onclick = () => run(() => http("PATCH", `/api/users/${b.dataset.act}`, { active: Number(b.dataset.v) }), "Usuario actualizado")));
  $$("[data-pw]").forEach((b) => (b.onclick = () => {
    const pw = prompt("Nueva contraseña (mínimo 6 caracteres)");
    if (pw) run(() => http("POST", `/api/users/${b.dataset.pw}/reset-password`, { new_password: pw }), "Contraseña cambiada");
  }));
  $$("[data-add]").forEach((b) => (b.onclick = () => {
    const inp = $(`#add_${b.dataset.add}`);
    run(() => http("POST", `/api/${b.dataset.add}`, { name: inp.value.trim() }), "Agregado");
  }));
  $$("[data-tog]").forEach((b) => (b.onclick = () => run(() => http("PATCH", `/api/${b.dataset.tog}/${b.dataset.id}`, { active: Number(b.dataset.v) }), "Actualizado")));
  $$("[data-ren]").forEach((b) => (b.onclick = () => {
    const name = prompt("Nuevo nombre", b.dataset.name);
    if (name) run(() => http("PATCH", `/api/${b.dataset.ren}/${b.dataset.id}`, { name }), "Nombre cambiado");
  }));
  $("#fa_cat").onchange = () => {
    const op = $("#fa_cat").value === "operativo";
    $("#fa_fase").disabled = op;
    if (op) $("#fa_fase").value = "0"; else if ($("#fa_fase").value === "0") $("#fa_fase").value = "1";
  };
  $("#fa_add").onclick = () => run(() => http("POST", "/api/fallas", { categoria: $("#fa_cat").value, fase: Number($("#fa_fase").value),
    nombre: $("#fa_n").value.trim(), detalle_tipo: $("#fa_det").value || null, detalle_requerido: $("#fa_req").checked ? 1 : 0 }), "Falla agregada");
  $$("[data-fren]").forEach((b) => (b.onclick = () => {
    const nombre = prompt("Nuevo nombre de la falla", b.dataset.name);
    if (nombre) run(() => http("PATCH", `/api/fallas/${b.dataset.fren}`, { nombre }), "Nombre cambiado");
  }));
  $$("[data-ftog]").forEach((b) => (b.onclick = () => run(() => http("PATCH", `/api/fallas/${b.dataset.ftog}`, { active: Number(b.dataset.v) }),
    b.dataset.v === "1" ? "Falla visible" : "Falla oculta")));
}

export function formatCedula(v) {
  const raw = String(v || "").replace(/[^0-9a-zA-Z]/g, "").toUpperCase().slice(0, 14);
  return [raw.slice(0, 3), raw.slice(3, 9), raw.slice(9)].filter(Boolean).join("-");
}

function simpleSection(path, rows) {
  return `<div class="card row"><input class="grow" id="add_${path}" placeholder="Nombre nuevo"><button class="btn" data-add="${path}">Agregar</button></div>
    <div class="card">${rows.map((r) => `<div class="srow"><div class="sname">${esc(r.name)} ${r.active ? "" : '<span class="tag cancelada">Inactivo</span>'}</div><div class="sact">
      <button class="btn alt sm" data-ren="${path}" data-id="${r.id}" data-name="${esc(r.name)}">Renombrar</button>
      <button class="btn alt sm" data-tog="${path}" data-id="${r.id}" data-v="${r.active ? 0 : 1}">${r.active ? "Desactivar" : "Activar"}</button></div></div>`).join("") || '<div class="muted">Vacío</div>'}</div>`;
}

function fallasSection(fallas) {
  const grupos = {};
  fallas.forEach((f) => (grupos[`${CATS[f.categoria].nombre}${f.fase ? " · Fase " + f.fase : ""}`] ||= []).push(f));
  return `<div class="card"><div class="grid2">
      <div><label>Tipo</label><select id="fa_cat">${Object.entries(CATS).map(([k, c]) => `<option value="${k}">${c.nombre}</option>`).join("")}</select></div>
      <div><label>Fase</label><select id="fa_fase"><option value="1">Fase 1</option><option value="2">Fase 2</option><option value="0">No aplica</option></select></div>
      <div><label>Nombre de la falla</label><input id="fa_n" placeholder="Ej. Sensor de nivel"></div>
      <div><label>Pedir detalle</label><select id="fa_det"><option value="">No</option><option value="banda">Qué banda (1 a 8)</option><option value="muestreador">Qué muestreador (1 a 3)</option></select></div>
    </div>
    <label class="row nowrap"><input type="checkbox" id="fa_req"> El detalle es obligatorio</label>
    <div style="height:8px"></div><button class="btn" id="fa_add">Agregar falla</button>
    <p class="muted small">Las fallas no se borran (los paros viejos las usan); ocultalas para que ya no salgan al registrar.</p></div>
    ${Object.entries(grupos).map(([g, fs]) => `<div class="card"><div class="name" style="margin-bottom:4px">${esc(g)}</div>${fs.map((f) => `<div class="srow"><div class="sname">${esc(f.nombre)}${f.detalle_tipo ? ` <span class="muted small">· pide ${f.detalle_tipo}${f.detalle_requerido ? "" : " (opcional)"}</span>` : ""} ${f.active ? "" : '<span class="tag cancelada">Oculta</span>'}</div><div class="sact">
      <button class="btn alt sm" data-fren="${f.id}" data-name="${esc(f.nombre)}">Renombrar</button>
      <button class="btn alt sm" data-ftog="${f.id}" data-v="${f.active ? 0 : 1}">${f.active ? "Ocultar" : "Mostrar"}</button></div></div>`).join("")}</div>`).join("")}`;
}
