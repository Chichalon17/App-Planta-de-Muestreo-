// Camiones procesados por día: al final del día se anota a qué hora paró la planta y cuántos camiones se procesaron.
import { S, act, uuid } from "./api.js";
import { $, $$, abrirWhatsApp, closeModal, esc, modal, ofrecerWhatsApp, puedeEditar, rerender, toast } from "./app.js";
import { icon } from "./icons.js";
import { ahora, fechaLarga, hora12, hoy, sumarDias } from "./tiempo.js";

const MAX = 5000;
// Si se anota de madrugada, casi siempre es el día anterior (la planta paró antes de medianoche)
const fechaPorDefecto = () => (new Date().getHours() < 6 ? sumarDias(hoy(), -1) : hoy());
const ui = { fecha: fechaPorDefecto(), hora: "", camiones: "", comentario: "" };

// "Se finalizó operación en planta de muestreo con 120 camiones a las 10:30 p. m."
export const mensajeCamiones = (t) =>
  `Se finalizó operación en planta de muestreo con ${t.camiones} camiones a las ${hora12(t.hora_paro)}${t.fecha !== hoy() ? ` del ${t.fecha.slice(8)}/${t.fecha.slice(5, 7)}` : ""}`;
const ocupado = (fecha, excepto) => (S.snap.camiones || []).find((t) => t.fecha === fecha && t.client_id !== excepto);
const cantidadOk = (v) => v !== "" && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= MAX;

export function renderCamiones(root) {
  const lista = S.snap.camiones || [];
  const ya = ocupado(ui.fecha);
  root.innerHTML = `<h2>Camiones del día</h2>
    <div class="card">
      <label class="step">Cierre del día</label>
      <label>Fecha</label><input type="date" id="c_f" value="${ui.fecha}" max="${hoy()}">
      ${ya ? `<div class="aviso">Este día ya tiene ${ya.camiones} camiones anotados (la planta paró a las ${hora12(ya.hora_paro)}), por ${esc(ya.usuario || "")}. Si hay que corregirlo, usá Editar en la lista de abajo.</div>` : `
      <label>¿A qué hora paró la planta?</label>
      <div class="row nowrap"><input type="time" id="c_h" value="${ui.hora}"><button class="btn alt sm" id="c_now">Ahora</button></div>
      <label>¿Cuántos camiones se procesaron?</label>
      <input type="number" id="c_n" inputmode="numeric" min="0" max="${MAX}" value="${esc(ui.camiones)}" placeholder="0" class="big-num">
      <label>Comentario <span class="muted small">(opcional)</span></label>
      <textarea id="c_m" rows="2" placeholder="Algo que deba saberse del día">${esc(ui.comentario)}</textarea>
      <div style="height:12px"></div>
      <button class="btn block" id="c_save">Guardar camiones</button>`}
    </div>
    <h3>Últimos días</h3>
    ${lista.slice(0, 40).map(diaCard).join("") || '<div class="empty">Todavía no hay camiones anotados</div>'}`;

  $("#c_f", root).onchange = (e) => { borrador(); ui.fecha = e.target.value; rerender(); };
  const now = $("#c_now", root);
  if (now) now.onclick = () => { $("#c_h").value = ahora(); };
  const save = $("#c_save", root);
  if (save) save.onclick = async () => {
    borrador();
    if (!ui.fecha) return toast("Poné la fecha", true);
    if (!ui.hora) return toast("Poné la hora en que paró la planta", true);
    if (!cantidadOk(ui.camiones)) return toast("Poné cuántos camiones se procesaron", true);
    const n = Number(ui.camiones);
    await act("camion_create", { camion_client_id: uuid(), fecha: ui.fecha, hora_paro: ui.hora, camiones: n, comentario: ui.comentario.trim() || null });
    toast(`Guardado: ${n} camiones el ${ui.fecha.slice(8)}/${ui.fecha.slice(5, 7)}`);
    const guardado = { fecha: ui.fecha, hora_paro: ui.hora, camiones: n };
    Object.assign(ui, { hora: "", camiones: "", comentario: "" });
    rerender();
    ofrecerWhatsApp("Camiones guardados", mensajeCamiones(guardado));
  };
  bindAcciones(root);
}

function borrador() {
  const h = $("#c_h"), n = $("#c_n"), m = $("#c_m");
  if (h) ui.hora = h.value;
  if (n) ui.camiones = n.value;
  if (m) ui.comentario = m.value;
}

function diaCard(t) {
  const puede = puedeEditar(t);
  return `<div class="card turno">
    <div class="row"><div class="grow"><div class="name">${fechaLarga(t.fecha)}</div>
      <div class="muted small">La planta paró a las ${hora12(t.hora_paro)} · ${esc(t.usuario || "")}${t.local ? ' <span class="tag local">Sin enviar</span>' : ""}</div></div>
      <div class="mins">${t.camiones}<div class="muted small">camiones</div></div></div>
    ${t.comentario ? `<div class="coment">${esc(t.comentario)}</div>` : ""}
    ${puede ? `<div class="row foot"><span class="grow"></span><button class="btn alt sm wa" data-cwa="${t.client_id}" title="Avisar por WhatsApp">${icon("whatsapp")}<span>WhatsApp</span></button><button class="btn alt sm" data-cedit="${t.client_id}">Editar</button><button class="btn alt sm danger-txt" data-cdel="${t.client_id}">Borrar</button></div>` : ""}
  </div>`;
}

function bindAcciones(root) {
  const find = (id) => (S.snap.camiones || []).find((t) => t.client_id === id);
  $$("[data-cwa]", root).forEach((b) => (b.onclick = () => abrirWhatsApp(mensajeCamiones(find(b.dataset.cwa)))));
  $$("[data-cdel]", root).forEach((b) => (b.onclick = async () => {
    const t = find(b.dataset.cdel);
    if (!confirm(`¿Borrar los camiones del ${t.fecha}?`)) return;
    await act("camion_delete", { camion_client_id: t.client_id });
    toast("Registro borrado"); rerender();
  }));
  $$("[data-cedit]", root).forEach((b) => (b.onclick = () => {
    const t = find(b.dataset.cedit);
    const sheet = modal(`<h2>Editar camiones del día</h2>
      <div class="grid2">
        <div><label>Fecha</label><input type="date" id="e_f" value="${t.fecha}" max="${hoy()}"></div>
        <div><label>Hora en que paró</label><input type="time" id="e_h" value="${t.hora_paro}"></div>
      </div>
      <label>Camiones</label><input type="number" id="e_n" inputmode="numeric" min="0" max="${MAX}" value="${t.camiones}">
      <label>Comentario</label><textarea id="e_m" rows="2">${esc(t.comentario || "")}</textarea>
      <div class="row" style="margin-top:14px"><button class="btn alt grow" id="e_x">Cancelar</button><button class="btn grow" id="e_ok">Guardar</button></div>`);
    $("#e_x", sheet).onclick = closeModal;
    $("#e_ok", sheet).onclick = async () => {
      const fecha = $("#e_f", sheet).value, hora = $("#e_h", sheet).value, n = $("#e_n", sheet).value;
      if (!fecha || !hora) return toast("Poné la fecha y la hora", true);
      if (!cantidadOk(n)) return toast("Revisá la cantidad de camiones", true);
      if (ocupado(fecha, t.client_id)) return toast("Ese día ya tiene camiones anotados", true);
      await act("camion_update", { camion_client_id: t.client_id, changes: { fecha, hora_paro: hora, camiones: Number(n), comentario: $("#e_m", sheet).value.trim() || null } });
      closeModal(); toast("Registro actualizado"); rerender();
    };
  }));
}
