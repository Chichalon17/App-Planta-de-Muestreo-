// Fechas y horas en la hora de Nicaragua (sin horario de verano).
const TZ = "America/Managua";

export function hoy() {
  return new Date().toLocaleDateString("en-CA", { timeZone: TZ }); // AAAA-MM-DD
}
export function ahora() {
  return new Date().toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).slice(0, 5);
}
export function sumarDias(fecha, n) {
  const d = new Date(fecha + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const ms = (f, h) => Date.parse(`${f}T${h}:00Z`);

// Minutos entre inicio y fin; null si el paro sigue en curso o los datos no cuadran
export function calcMinutos(fi, hi, ff, hf) {
  if (!fi || !hi || !hf) return null;
  const m = Math.floor((ms(ff || fi, hf) - ms(fi, hi)) / 60000);
  return Number.isFinite(m) && m > 0 ? m : null;
}
// Minutos que lleva un paro en curso hasta ahora
export function minutosEnCurso(p) {
  return Math.max(Math.floor((ms(hoy(), ahora()) - ms(p.fecha_inicio, p.hora_inicio)) / 60000), 0);
}
// Tiempo que lleva un paro en curso, para el contador: "1:05:09"
export function cronometro(p) {
  const nowMs = Date.parse(new Date().toLocaleString("sv-SE", { timeZone: TZ }).replace(" ", "T") + "Z");
  const s = Math.max(Math.floor((nowMs - ms(p.fecha_inicio, p.hora_inicio)) / 1000), 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}
// "22:30" -> "10:30 p. m."
export function hora12(h) {
  if (!h) return "";
  const [H, M] = h.split(":").map(Number);
  return `${((H + 11) % 12) + 1}:${String(M).padStart(2, "0")} ${H < 12 ? "a. m." : "p. m."}`;
}
// 135 -> "2 h 15 min"
export function dur(m) {
  if (m == null) return "-";
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} h${r ? ` ${r} min` : ""}` : `${r} min`;
}
export function fechaLarga(f) {
  return new Date(f + "T12:00:00Z").toLocaleDateString("es-NI", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}
