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
// 135 -> "2 h 15 min"
export function dur(m) {
  if (m == null) return "-";
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} h${r ? ` ${r} min` : ""}` : `${r} min`;
}
export function fechaLarga(f) {
  return new Date(f + "T12:00:00Z").toLocaleDateString("es-NI", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}
