// Exportar las gráficas a Excel o a PDF. En el teléfono (web o APK) se ofrece compartir o guardar
// (WhatsApp, correo, Drive, Archivos); en la PC se descarga.
import { S } from "./api.js";
import { CATS, faseTxt, toast } from "./app.js";
import { dur, hora12 } from "./tiempo.js";

const nativa = () => window.Capacitor?.isNativePlatform?.();
const dm = (f) => (f ? `${f.slice(8)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : "");
const inicioDe = (t) => t.hora_inicio || (S.snap.inicios || []).find((i) => i.fecha === t.fecha)?.hora || "";

// En la APK el WebView no descarga archivos: se guarda en el teléfono y se abre el menú de compartir
// (WhatsApp, correo, Drive, Archivos). Usa los complementos Filesystem y Share de Capacitor.
const aBase64 = (blob) => new Promise((ok, mal) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1] || "");
  r.onerror = () => mal(r.error);
  r.readAsDataURL(blob);
});

async function entregarEnApp(blob, nombre) {
  const P = window.Capacitor?.Plugins || {};
  if (!P.Filesystem || !P.Share) { toast("Esta versión de la app no puede guardar archivos; actualizá la APK", true); return; }
  const limpio = nombre.replace(/[\\/:*?"<>|]/g, "-");
  const { uri } = await P.Filesystem.writeFile({ path: limpio, data: await aBase64(blob), directory: "CACHE" });
  try {
    await P.Share.share({ title: limpio, dialogTitle: "Guardar o enviar " + limpio, files: [uri] });
  } catch (e) {
    if (/cancel/i.test(String(e?.message || e))) return;
    throw e;
  }
}

async function entregar(blob, nombre) {
  if (nativa()) {
    try { await entregarEnApp(blob, nombre); } catch (e) { toast("No se pudo guardar el archivo: " + (e?.message || e), true); }
    return;
  }
  const file = typeof File === "function" ? new File([blob], nombre, { type: blob.type }) : null;
  const telefono = window.matchMedia?.("(pointer: coarse)").matches;
  if (telefono && file && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: nombre }); return; } catch (e) { if (e?.name === "AbortError") return; }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: nombre });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function exportarExcel(d) {
  if (!window.XLSX) return toast("Excel no disponible", true);
  if (!d.hechos.length && !d.dias.length) return toast("No hay paros ni camiones en estas fechas", true);
  const X = window.XLSX, wb = X.utils.book_new();
  if (d.hechos.length) X.utils.book_append_sheet(wb, X.utils.json_to_sheet(d.hechos.map((p) => ({
    Fecha: p.fecha_inicio, Inicio: p.hora_inicio, "Fecha fin": p.fecha_fin, Fin: p.hora_fin, Minutos: p.minutos,
    Tipo: CATS[p.categoria].nombre, Fase: faseTxt(p.fase), Falla: p.falla, Detalle: p.detalle || "", Comentario: p.comentario || "", "Registró": p.usuario || "",
  }))), "Paros");
  if (d.porFalla.length) X.utils.book_append_sheet(wb, X.utils.json_to_sheet(d.porFalla.map((f) => ({
    Falla: f.falla, Tipo: CATS[f.categoria].nombre, Fase: faseTxt(f.fase), Paros: f.n, Minutos: f.min, Horas: Math.round((f.min / 60) * 100) / 100,
  }))), "Por falla");
  if (d.dias.length) X.utils.book_append_sheet(wb, X.utils.json_to_sheet([...d.dias].sort((a, b) => a.fecha.localeCompare(b.fecha)).map((t) => ({
    Fecha: t.fecha, "Hora de inicio": inicioDe(t), "Hora en que paró la planta": t.hora_paro, Camiones: t.camiones, Comentario: t.comentario || "", "Registró": t.usuario || "",
  }))), "Camiones");
  const datos = X.write(wb, { bookType: "xlsx", type: "array" });
  await entregar(new Blob([datos], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    `Paros planta de muestreo ${d.desde} a ${d.hasta}.xlsx`);
}

let cargando = null;
function cargarPdf() {
  if (window.jspdf) return Promise.resolve();
  cargando ||= new Promise((ok, mal) => {
    const s = Object.assign(document.createElement("script"), { src: "vendor/jspdf.umd.min.js", onload: ok, onerror: () => { cargando = null; mal(); } });
    document.head.appendChild(s);
  });
  return cargando;
}

export async function exportarPdf(d) {
  if (!d.hechos.length && !d.dias.length) return toast("No hay paros ni camiones en estas fechas", true);
  try { await cargarPdf(); } catch { return toast("No se pudo preparar el PDF; revisá la conexión", true); }
  const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4" });
  const W = 210, M = 14, ancho = W - 2 * M;
  let y = M;
  const espacio = (h) => { if (y + h > 297 - M) { doc.addPage(); y = M; } };
  const texto = (t, size = 10, bold = false, color = [30, 30, 30]) => {
    doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(size); doc.setTextColor(...color);
    const lineas = doc.splitTextToSize(String(t), ancho);
    espacio(lineas.length * size * 0.45 + 1);
    doc.text(lineas, M, y + size * 0.35); y += lineas.length * size * 0.45 + 1.5;
  };
  const grafica = (id, titulo) => {
    const c = document.getElementById(id);
    if (!c) return;
    const h = Math.min(ancho * (c.height / c.width), 110);
    espacio(h + 10);
    texto(titulo, 11, true, [11, 77, 59]);
    doc.addImage(c.toDataURL("image/png"), "PNG", M, y, h / (c.height / c.width), h); y += h + 4;
  };
  const tabla = (titulo, cols, filas) => {
    if (!filas.length) return;
    espacio(16); texto(titulo, 11, true, [11, 77, 59]);
    const x = [M]; cols.forEach((c, i) => x.push(x[i] + c[1] * ancho));
    const fila = (vals, bold) => {
      espacio(6);
      doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(9); doc.setTextColor(30, 30, 30);
      vals.forEach((v, i) => doc.text(doc.splitTextToSize(String(v ?? ""), cols[i][1] * ancho - 2)[0] || "", x[i], y + 3.5));
      y += 5.5; doc.setDrawColor(225); doc.line(M, y - 1, M + ancho, y - 1);
    };
    fila(cols.map((c) => c[0]), true);
    filas.forEach((f) => fila(f));
    y += 3;
  };

  doc.setFillColor(11, 77, 59); doc.rect(0, 0, W, 24, "F");
  doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.setTextColor(255, 255, 255);
  doc.text("Paros · Planta de muestreo", M, 11);
  doc.setFont("helvetica", "normal"); doc.setFontSize(10);
  doc.text(`Del ${dm(d.desde)} al ${dm(d.hasta)}${d.cat ? ` · Solo ${CATS[d.cat].nombre.toLowerCase()}` : ""}`, M, 18);
  y = 32;
  texto(`Minutos de paro: ${d.total.toLocaleString("es-NI")} (${dur(d.total)}) en ${d.hechos.length} paro${d.hechos.length === 1 ? "" : "s"}`, 11, true);
  texto(Object.entries(CATS).filter(([k]) => !d.cat || d.cat === k).map(([k, c]) => `${c.nombre}: ${(d.porCat[k] || 0).toLocaleString("es-NI")} min`).join(" · "));
  texto(`Camiones: ${d.camiones.toLocaleString("es-NI")} en ${d.dias.length} día${d.dias.length === 1 ? "" : "s"}` +
    (d.dias.length ? ` · promedio ${Math.round(d.camiones / d.dias.length)} por día` : "") +
    (d.total && d.camiones ? ` · ${(d.total / d.camiones).toFixed(1)} min de paro por camión` : ""));
  y += 2;
  grafica("c_falla", "Minutos por falla");
  grafica("c_cat", "Minutos por tipo");
  grafica("c_dia", "Minutos por día");
  grafica("c_det", "Minutos por banda o muestreador");
  tabla("Detalle por falla", [["Falla", 0.5], ["Tipo", 0.2], ["Paros", 0.1], ["Minutos", 0.2]],
    d.porFalla.map((f) => [`${f.falla}${f.fase ? ` (F${f.fase})` : ""}`, CATS[f.categoria].nombre, f.n, `${f.min} (${dur(f.min)})`]));
  grafica("c_cam", "Camiones por día");
  tabla("Camiones por día", [["Fecha", 0.25], ["Inicio", 0.2], ["Paró", 0.2], ["Camiones", 0.15], ["Comentario", 0.2]],
    [...d.dias].sort((a, b) => a.fecha.localeCompare(b.fecha)).map((t) => [dm(t.fecha), hora12(inicioDe(t)), hora12(t.hora_paro), t.camiones, t.comentario || ""]));
  await entregar(doc.output("blob"), `Paros planta de muestreo ${d.desde} a ${d.hasta}.pdf`);
}
