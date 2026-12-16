// Gráfica de minutos de paro (por categoría, falla, día y equipo) y de camiones por turno. Exporta a Excel.
import { S, http } from "./api.js";
import { $, $$, CATS, bindParoActions, esc, faseTxt, paroCard, rerender, toast } from "./app.js";
import { icon } from "./icons.js";
import { recibeAvisos, renderAvisos } from "./avisos.js";
import { dur, hoy, sumarDias } from "./tiempo.js";

const charts = [];
const inicioMes = () => hoy().slice(0, 8) + "01";
const gf = { desde: inicioMes(), hasta: hoy(), cat: "", rango: "mes" };
const RANGOS = { hoy: ["Hoy", () => [hoy(), hoy()]], d7: ["7 días", () => [sumarDias(hoy(), -6), hoy()]],
  mes: ["Este mes", () => [inicioMes(), hoy()]], d30: ["30 días", () => [sumarDias(hoy(), -29), hoy()]] };

// Paros del rango: de la copia local si alcanza, si no del servidor
async function cargar() {
  const local = S.snap.paros.filter((p) => p.fecha_inicio >= gf.desde && p.fecha_inicio <= gf.hasta);
  if (S.snap.desde && gf.desde >= S.snap.desde) return { paros: local, aviso: "" };
  try {
    const srv = await http("GET", `/api/paros?desde=${gf.desde}&hasta=${gf.hasta}`);
    const ids = new Set(srv.map((p) => p.client_id));
    return { paros: [...local.filter((p) => p.local && !ids.has(p.client_id)), ...srv.filter((p) => p.fecha_inicio >= gf.desde)], aviso: "" };
  } catch {
    return { paros: local, aviso: `Sin conexión: solo se ven los paros desde el ${S.snap.desde || "último sincronizado"}.` };
  }
}

// Camiones por turno del rango: de la copia local si alcanza, si no del servidor
async function cargarTurnos() {
  const T = S.snap.turnos || [];
  const local = T.filter((t) => t.fecha >= gf.desde && t.fecha <= gf.hasta);
  if (S.snap.desde && gf.desde >= S.snap.desde) return local;
  try {
    const srv = await http("GET", `/api/turnos?desde=${gf.desde}&hasta=${gf.hasta}`);
    const ids = new Set(srv.map((t) => t.client_id));
    return [...local.filter((t) => t.local && !ids.has(t.client_id)), ...srv];
  } catch { return local; }
}
const TN = { dia: ["Día", "#f2a900"], noche: ["Noche", "#3b5ba5"] };

const sumBy = (rows, key) => rows.reduce((o, p) => { const k = key(p); o[k] = (o[k] || 0) + (p.minutos || 0); return o; }, {});

export async function renderGrafica(root) {
  root.innerHTML = `<h2>Gráficas de paros y camiones</h2>
    ${recibeAvisos() ? '<div id="avisos"></div>' : ""}
    <div class="card">
      <div class="chips">${Object.entries(RANGOS).map(([k, [t]]) => `<button class="chip ${gf.rango === k ? "on" : ""}" data-r="${k}">${t}</button>`).join("")}</div>
      <div class="grid2">
        <div><label>Desde</label><input type="date" id="g_d" value="${gf.desde}"></div>
        <div><label>Hasta</label><input type="date" id="g_h" value="${gf.hasta}"></div>
      </div>
      <label>Tipo</label><div class="chips"><button class="chip ${!gf.cat ? "on" : ""}" data-c="">Todos</button>${Object.entries(CATS).map(([k, c]) => `<button class="chip ${gf.cat === k ? "on" : ""}" data-c="${k}">${c.nombre}</button>`).join("")}</div>
      <div class="row" style="margin-top:6px"><button class="btn grow" id="g_ap">Ver</button><button class="btn warn" id="g_x">${icon("descargar")}<span>Exportar Excel</span></button></div>
    </div>
    <div id="gbody"><div class="empty">Cargando…</div></div>`;
  $$("[data-r]", root).forEach((b) => (b.onclick = () => { gf.rango = b.dataset.r; [gf.desde, gf.hasta] = RANGOS[b.dataset.r][1](); renderGrafica(root); }));
  $$("[data-c]", root).forEach((b) => (b.onclick = () => { gf.cat = b.dataset.c; renderGrafica(root); }));
  $("#g_ap").onclick = () => {
    gf.desde = $("#g_d").value || inicioMes(); gf.hasta = $("#g_h").value || hoy(); gf.rango = "";
    if (gf.desde > gf.hasta) [gf.desde, gf.hasta] = [gf.hasta, gf.desde];
    renderGrafica(root);
  };
  charts.splice(0).forEach((c) => c.destroy());
  renderAvisos($("#avisos", root));

  const [{ paros: todos, aviso }, turnos] = await Promise.all([cargar(), cargarTurnos()]);
  const camiones = turnos.reduce((s, t) => s + (Number(t.camiones) || 0), 0);
  const paros = todos.filter((p) => !gf.cat || p.categoria === gf.cat);
  const hechos = paros.filter((p) => p.hora_fin && p.minutos), curso = paros.filter((p) => !p.hora_fin);
  const total = hechos.reduce((s, p) => s + p.minutos, 0);

  // por falla (con categoría y fase para distinguir "Otra")
  const fallas = {};
  hechos.forEach((p) => {
    const k = `${p.categoria}|${p.fase}|${p.falla}`;
    fallas[k] ||= { categoria: p.categoria, fase: p.fase, falla: p.falla, n: 0, min: 0 };
    fallas[k].n++; fallas[k].min += p.minutos;
  });
  const porFalla = Object.values(fallas).sort((a, b) => b.min - a.min);
  const porCat = sumBy(hechos, (p) => p.categoria);
  const conDet = hechos.filter((p) => p.detalle);

  $("#gbody").innerHTML = `
    ${aviso ? `<div class="card aviso">${esc(aviso)}</div>` : ""}
    <div class="tiles">
      <div class="tile"><div class="tv">${total.toLocaleString("es-NI")}</div><div class="tl">minutos de paro</div><div class="ts">${dur(total)}</div></div>
      <div class="tile"><div class="tv">${hechos.length}</div><div class="tl">paros</div><div class="ts">${hechos.length ? `promedio ${dur(Math.round(total / hechos.length))}` : "&nbsp;"}</div></div>
      ${Object.entries(CATS).filter(([k]) => !gf.cat || gf.cat === k).map(([k, c]) => `<div class="tile cat-b-${k}"><div class="tv">${(porCat[k] || 0).toLocaleString("es-NI")}</div><div class="tl">min ${c.nombre.toLowerCase()}</div><div class="ts">${total ? Math.round(((porCat[k] || 0) * 100) / total) : 0}%</div></div>`).join("")}
    </div>
    ${!hechos.length ? `<div class="empty">No hay paros terminados en estas fechas</div>` : `
    <div class="grid2 wide">
      <div class="card"><h3>Minutos por falla</h3><div class="chart-box" style="height:${Math.max(220, Math.min(porFalla.length, 15) * 30 + 40)}px"><canvas id="c_falla"></canvas></div></div>
      <div class="card"><h3>Minutos por tipo</h3><div class="chart-box"><canvas id="c_cat"></canvas></div></div>
      <div class="card"><h3>Minutos por día</h3><div class="chart-box"><canvas id="c_dia"></canvas></div></div>
      ${conDet.length ? `<div class="card"><h3>Minutos por banda o muestreador</h3><div class="chart-box"><canvas id="c_det"></canvas></div></div>` : ""}
    </div>
    <div class="card"><h3>Detalle por falla</h3><table><tr><th>Falla</th><th>Tipo</th><th>Paros</th><th>Minutos</th></tr>
      ${porFalla.map((f) => `<tr><td>${esc(f.falla)}${f.fase ? ` <span class="muted small">F${f.fase}</span>` : ""}</td><td>${CATS[f.categoria].nombre}</td><td>${f.n}</td><td><b>${f.min.toLocaleString("es-NI")}</b> <span class="muted small">${dur(f.min)}</span></td></tr>`).join("")}
    </table></div>`}
    ${curso.length ? `<h3>En curso ahora (${curso.length}) · no se suman hasta terminar</h3>${curso.map((p) => paroCard(p)).join("")}` : ""}
    <h2 style="margin-top:22px">Camiones procesados</h2>
    <div class="tiles">
      <div class="tile"><div class="tv">${camiones.toLocaleString("es-NI")}</div><div class="tl">camiones</div><div class="ts">${turnos.length} turno${turnos.length === 1 ? "" : "s"} anotado${turnos.length === 1 ? "" : "s"}</div></div>
      <div class="tile"><div class="tv">${turnos.length ? Math.round(camiones / turnos.length).toLocaleString("es-NI") : 0}</div><div class="tl">por turno</div><div class="ts">promedio</div></div>
      ${Object.entries(TN).map(([k, [n]]) => { const c = turnos.filter((t) => t.turno === k).reduce((s, t) => s + t.camiones, 0); return `<div class="tile"><div class="tv">${c.toLocaleString("es-NI")}</div><div class="tl">turno de ${n.toLowerCase()}</div><div class="ts">${camiones ? Math.round((c * 100) / camiones) : 0}%</div></div>`; }).join("")}
    </div>
    ${turnos.length ? `<div class="card"><h3>Camiones por día</h3><div class="chart-box"><canvas id="c_cam"></canvas></div></div>` : `<div class="empty">No hay camiones anotados en estas fechas</div>`}`;
  bindParoActions($("#gbody"), () => { rerender(); });
  $("#g_x").onclick = () => exportar(hechos, porFalla, turnos);
  if (!window.Chart) return;
  const C = window.Chart;
  const dias = [];
  for (let d = gf.desde; d <= gf.hasta && dias.length < 400; d = sumarDias(d, 1)) dias.push(d);
  const etiquetas = dias.map((d) => `${d.slice(8)}/${d.slice(5, 7)}`);
  if (turnos.length) charts.push(new C($("#c_cam"), {
    type: "bar",
    data: { labels: etiquetas, datasets: Object.entries(TN).map(([k, [n, color]]) => {
      const m = {}; turnos.filter((t) => t.turno === k).forEach((t) => (m[t.fecha] = (m[t.fecha] || 0) + t.camiones));
      return { label: n, data: dias.map((d) => m[d] || 0), backgroundColor: color, borderRadius: 4 };
    }) },
    options: { maintainAspectRatio: false, plugins: { legend: { position: "bottom" } }, scales: { x: { stacked: true }, y: { beginAtZero: true, stacked: true, title: { display: true, text: "camiones" } } } },
  }));
  if (!hechos.length) return;

  const minsTick = { beginAtZero: true, title: { display: true, text: "minutos" } };
  const top = porFalla.slice(0, 15);
  charts.push(new C($("#c_falla"), {
    type: "bar",
    data: { labels: top.map((f) => (f.falla === "Otra" ? `Otra (${CATS[f.categoria].nombre}${f.fase ? " F" + f.fase : ""})` : f.falla).slice(0, 34)),
      datasets: [{ data: top.map((f) => f.min), backgroundColor: top.map((f) => CATS[f.categoria].color), borderRadius: 6 }] },
    options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${c.raw} min (${dur(c.raw)})` } } }, scales: { x: minsTick } },
  }));
  const cats = Object.keys(CATS).filter((k) => porCat[k]);
  charts.push(new C($("#c_cat"), {
    type: "doughnut",
    data: { labels: cats.map((k) => CATS[k].nombre), datasets: [{ data: cats.map((k) => porCat[k]), backgroundColor: cats.map((k) => CATS[k].color) }] },
    options: { maintainAspectRatio: false, plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { label: (c) => ` ${c.label}: ${c.raw} min (${dur(c.raw)})` } } } },
  }));
  charts.push(new C($("#c_dia"), {
    type: "bar",
    data: { labels: etiquetas,
      datasets: Object.entries(CATS).filter(([k]) => porCat[k]).map(([k, c]) => {
        const m = sumBy(hechos.filter((p) => p.categoria === k), (p) => p.fecha_inicio);
        return { label: c.nombre, data: dias.map((d) => m[d] || 0), backgroundColor: c.color, borderRadius: 4 };
      }) },
    options: { maintainAspectRatio: false, plugins: { legend: { position: "bottom" } }, scales: { x: { stacked: true }, y: { ...minsTick, stacked: true } } },
  }));
  if (conDet.length) {
    const orden = [...new Set(conDet.map((p) => p.detalle))].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
    charts.push(new C($("#c_det"), {
      type: "bar",
      data: { labels: orden, datasets: Object.entries(CATS).map(([k, c]) => {
        const m = sumBy(conDet.filter((p) => p.categoria === k), (p) => p.detalle);
        return { label: c.nombre, data: orden.map((d) => m[d] || 0), backgroundColor: c.color, borderRadius: 4 };
      }).filter((ds) => ds.data.some(Boolean)) },
      options: { maintainAspectRatio: false, plugins: { legend: { position: "bottom" } }, scales: { x: { stacked: true }, y: { ...minsTick, stacked: true } } },
    }));
  }
}

function exportar(hechos, porFalla, turnos = []) {
  if (window.Capacitor?.isNativePlatform?.()) return toast("Para descargar el Excel usá la app desde la PC o el navegador", true);
  if (!window.XLSX) return toast("Excel no disponible", true);
  if (!hechos.length && !turnos.length) return toast("No hay paros ni camiones en estas fechas", true);
  const X = window.XLSX, wb = X.utils.book_new();
  if (hechos.length) X.utils.book_append_sheet(wb, X.utils.json_to_sheet(hechos.map((p) => ({
    Fecha: p.fecha_inicio, Inicio: p.hora_inicio, "Fecha fin": p.fecha_fin, Fin: p.hora_fin, Minutos: p.minutos,
    Tipo: CATS[p.categoria].nombre, Fase: faseTxt(p.fase), Falla: p.falla, Detalle: p.detalle || "", Comentario: p.comentario || "", "Registró": p.usuario || "",
  }))), "Paros");
  if (porFalla.length) X.utils.book_append_sheet(wb, X.utils.json_to_sheet(porFalla.map((f) => ({
    Falla: f.falla, Tipo: CATS[f.categoria].nombre, Fase: faseTxt(f.fase), Paros: f.n, Minutos: f.min, Horas: Math.round((f.min / 60) * 100) / 100,
  }))), "Por falla");
  if (turnos.length) X.utils.book_append_sheet(wb, X.utils.json_to_sheet([...turnos].sort((a, b) => (a.fecha + a.turno).localeCompare(b.fecha + b.turno)).map((t) => ({
    Fecha: t.fecha, Turno: TN[t.turno]?.[0] || t.turno, Camiones: t.camiones, Comentario: t.comentario || "", "Registró": t.usuario || "",
  }))), "Camiones");
  X.writeFile(wb, `Paros planta de muestreo ${gf.desde} a ${gf.hasta}.xlsx`);
}
