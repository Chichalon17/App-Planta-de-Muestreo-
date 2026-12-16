// Camiones procesados por turno: se anotan al terminar cada turno.
import { S, act, uuid } from "./api.js";
import { $, $$, closeModal, esc, modal, puedeEditar, rerender, toast } from "./app.js";
import { fechaLarga, hoy, sumarDias } from "./tiempo.js";

export const TURNOS = { dia: "Día", noche: "Noche" };

// Por defecto: en la mañana se anota la noche que acaba de terminar; de mediodía en adelante, el día de hoy.
function porDefecto() {
  const h = new Date().getHours();
  return h < 12 ? { fecha: sumarDias(hoy(), -1), turno: "noche" } : { fecha: hoy(), turno: "dia" };
}
const ui = { ...porDefecto(), camiones: "", comentario: "" };

const ocupado = (fecha, turno, excepto) => (S.snap.turnos || []).find((t) => t.fecha === fecha && t.turno === turno && t.client_id !== excepto);

export function renderTurno(root) {
  const lista = S.snap.turnos || [];
  const ya = ocupado(ui.fecha, ui.turno);
  root.innerHTML = `<h2>Camiones del turno</h2>
    <div class="card">
      <label class="step">¿Qué turno terminó?</label>
      <div class="grid2">
        <div><label>Fecha</label><input type="date" id="t_f" value="${ui.fecha}" max="${hoy()}"></div>
        <div><label>Turno</label><div class="seg">${Object.entries(TURNOS).map(([k, n]) => `<button class="${ui.turno === k ? "on" : ""}" data-turno="${k}">${n}</button>`).join("")}</div></div>
      </div>
      <p class="muted small">El turno de noche se anota con la fecha en que empezó.</p>
      ${ya ? `<div class="aviso">Este turno ya tiene ${ya.camiones} camiones anotados por ${esc(ya.usuario || "")}. Si hay que corregirlo, usá Editar en la lista de abajo.</div>` : `
      <label>¿Cuántos camiones se procesaron?</label>
      <input type="number" id="t_c" inputmode="numeric" min="0" max="2000" value="${esc(ui.camiones)}" placeholder="0" class="big-num">
      <label>Comentario <span class="muted small">(opcional)</span></label>
      <textarea id="t_m" rows="2" placeholder="Algo que deba saberse del turno">${esc(ui.comentario)}</textarea>
      <div style="height:12px"></div>
      <button class="btn block" id="t_save">Guardar camiones</button>`}
    </div>
    <h3>Últimos turnos</h3>
    ${lista.slice(0, 30).map(turnoCard).join("") || '<div class="empty">Todavía no hay turnos anotados</div>'}`;

  $("#t_f", root).onchange = (e) => { guardarBorrador(); ui.fecha = e.target.value; rerender(); };
  $$("[data-turno]", root).forEach((b) => (b.onclick = () => { guardarBorrador(); ui.turno = b.dataset.turno; rerender(); }));
  const save = $("#t_save", root);
  if (save) save.onclick = async () => {
    guardarBorrador();
    const n = Number(ui.camiones);
    if (ui.camiones === "" || !Number.isInteger(n) || n < 0 || n > 2000) return toast("Poné cuántos camiones se procesaron", true);
    if (!ui.fecha) return toast("Poné la fecha del turno", true);
    await act("turno_create", { turno_client_id: uuid(), fecha: ui.fecha, turno: ui.turno, camiones: n, comentario: ui.comentario.trim() || null });
    toast(`Turno de ${TURNOS[ui.turno].toLowerCase()} guardado: ${n} camiones`);
    ui.camiones = ""; ui.comentario = "";
    rerender();
  };
  bindTurnoActions(root);
}

function guardarBorrador() {
  const c = $("#t_c"), m = $("#t_m");
  if (c) ui.camiones = c.value;
  if (m) ui.comentario = m.value;
}

function turnoCard(t) {
  const puede = puedeEditar(t);
  return `<div class="card turno">
    <div class="row"><div class="grow"><div class="name">${fechaLarga(t.fecha)} · ${TURNOS[t.turno] || t.turno}</div>
      <div class="muted small">${esc(t.usuario || "")}${t.local ? ' <span class="tag local">Sin enviar</span>' : ""}</div></div>
      <div class="mins">${t.camiones}<div class="muted small">camiones</div></div></div>
    ${t.comentario ? `<div class="coment">${esc(t.comentario)}</div>` : ""}
    ${puede ? `<div class="row foot"><span class="grow"></span><button class="btn alt sm" data-tedit="${t.client_id}">Editar</button><button class="btn alt sm danger-txt" data-tdel="${t.client_id}">Borrar</button></div>` : ""}
  </div>`;
}

function bindTurnoActions(root) {
  const find = (id) => (S.snap.turnos || []).find((t) => t.client_id === id);
  $$("[data-tdel]", root).forEach((b) => (b.onclick = async () => {
    const t = find(b.dataset.tdel);
    if (!confirm(`¿Borrar los camiones del turno de ${TURNOS[t.turno].toLowerCase()} del ${t.fecha}?`)) return;
    await act("turno_delete", { turno_client_id: t.client_id });
    toast("Turno borrado"); rerender();
  }));
  $$("[data-tedit]", root).forEach((b) => (b.onclick = () => {
    const t = find(b.dataset.tedit);
    const sheet = modal(`<h2>Editar turno</h2>
      <div class="grid2">
        <div><label>Fecha</label><input type="date" id="e_f" value="${t.fecha}" max="${hoy()}"></div>
        <div><label>Turno</label><select id="e_t">${Object.entries(TURNOS).map(([k, n]) => `<option value="${k}" ${t.turno === k ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      </div>
      <label>Camiones</label><input type="number" id="e_c" inputmode="numeric" min="0" max="2000" value="${t.camiones}">
      <label>Comentario</label><textarea id="e_m" rows="2">${esc(t.comentario || "")}</textarea>
      <div class="row" style="margin-top:14px"><button class="btn alt grow" id="e_x">Cancelar</button><button class="btn grow" id="e_ok">Guardar</button></div>`);
    $("#e_x", sheet).onclick = closeModal;
    $("#e_ok", sheet).onclick = async () => {
      const fecha = $("#e_f", sheet).value, turno = $("#e_t", sheet).value, n = Number($("#e_c", sheet).value);
      if ($("#e_c", sheet).value === "" || !Number.isInteger(n) || n < 0 || n > 2000) return toast("Revisá la cantidad de camiones", true);
      if (ocupado(fecha, turno, t.client_id)) return toast("Ese turno ya tiene camiones anotados", true);
      await act("turno_update", { turno_client_id: t.client_id, changes: { fecha, turno, camiones: n, comentario: $("#e_m", sheet).value.trim() || null } });
      closeModal(); toast("Turno actualizado"); rerender();
    };
  }));
}
