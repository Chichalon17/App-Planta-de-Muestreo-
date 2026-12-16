// Fotos de los paros: se toman con la cámara (o se eligen de la galería), se reducen
// en el teléfono y se envían con la cola, así funcionan también sin señal.
import { S, act, fotoData, uuid } from "./api.js";
import { $, $$, closeModal, esc, modal, puedeEditar, toast } from "./app.js";
import { icon } from "./icons.js";

const MAX_LADO = 1280, CALIDAD = 0.72;
export const MAX_FOTOS = 6;

// Abre la cámara (o la galería) y devuelve la foto reducida como data URL JPEG
export function elegirFoto(camara = true) {
  return new Promise((resolve) => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*";
    if (camara) inp.setAttribute("capture", "environment");
    inp.style.display = "none";
    document.body.appendChild(inp);
    inp.onchange = async () => {
      const f = inp.files?.[0]; inp.remove();
      if (!f) return resolve(null);
      try { resolve(await reducir(f)); } catch { toast("No se pudo leer la foto", true); resolve(null); }
    };
    inp.click();
  });
}

async function reducir(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const k = Math.min(1, MAX_LADO / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", CALIDAD);
  } finally { URL.revokeObjectURL(url); }
}

// Miniaturas de fotos que todavía no se guardaron (formulario de registro)
export function miniaturasNuevas(list) {
  return `<div class="fotos">${list.map((d, i) => `<div class="fthumb"><img src="${d}" alt="Foto ${i + 1}"><button class="fdel" data-fq="${i}" title="Quitar">×</button></div>`).join("")}</div>`;
}

export function botonesFoto(id) {
  return `<div class="row"><button class="btn alt sm" data-foto-cam="${id}">${icon("camara")}<span>Tomar foto</span></button><button class="btn alt sm" data-foto-gal="${id}">${icon("foto")}<span>De la galería</span></button></div>`;
}

export function bindBotonesFoto(root, id, onFoto) {
  $$(`[data-foto-cam="${id}"]`, root).forEach((b) => (b.onclick = async () => { const d = await elegirFoto(true); if (d) onFoto(d); }));
  $$(`[data-foto-gal="${id}"]`, root).forEach((b) => (b.onclick = async () => { const d = await elegirFoto(false); if (d) onFoto(d); }));
}

export async function agregarFotoAParo(p, data) {
  if ((p.fotos?.length || 0) >= MAX_FOTOS) return toast(`Cada paro puede tener hasta ${MAX_FOTOS} fotos`, true);
  await act("foto_add", { foto_client_id: uuid(), paro_client_id: p.client_id, data });
}

// Visor de las fotos de un paro (con agregar y borrar si le toca)
export function verFotos(p, after = () => {}) {
  const puede = puedeEditar(p);
  const sheet = modal(`<h2>Fotos · ${esc(p.falla)}${p.detalle ? ` · ${esc(p.detalle)}` : ""}</h2>
    <div id="fv" class="fotos grande"></div>
    ${puede ? `<div style="height:10px"></div>${botonesFoto("fv")}` : ""}
    <div class="row" style="margin-top:14px"><button class="btn grow" id="fv_x">Cerrar</button></div>`);
  const pintar = async () => {
    const cur = S.snap.paros.find((x) => x.client_id === p.client_id) || p;
    const box = $("#fv", sheet);
    if (!box) return;
    const ids = cur.fotos || [];
    box.innerHTML = ids.length ? ids.map((id) => `<div class="fthumb" data-fid="${id}"><div class="fload">Cargando…</div>${puede ? `<button class="fdel" data-fdel="${id}" title="Borrar">×</button>` : ""}</div>`).join("")
      : '<div class="muted">Este paro no tiene fotos</div>';
    $$("[data-fdel]", box).forEach((b) => (b.onclick = async () => {
      if (!confirm("¿Borrar esta foto?")) return;
      await act("foto_delete", { foto_client_id: b.dataset.fdel });
      toast("Foto borrada"); pintar(); after();
    }));
    for (const id of ids) {
      const el = $(`[data-fid="${id}"]`, box);
      try {
        const d = await fotoData(id);
        if (el) { el.querySelector(".fload").outerHTML = `<img src="${d}" alt="Foto del paro">`; el.querySelector("img").onclick = () => el.classList.toggle("full"); }
      } catch { if (el) el.querySelector(".fload").textContent = "Sin conexión"; }
    }
  };
  pintar();
  if (puede) bindBotonesFoto(sheet, "fv", async (d) => {
    const cur = S.snap.paros.find((x) => x.client_id === p.client_id) || p;
    await agregarFotoAParo(cur, d); toast("Foto agregada"); pintar(); after();
  });
  $("#fv_x", sheet).onclick = () => { closeModal(); after(); };
}
