// Dirección del servidor (Cloudflare Worker). El despliegue automático la reemplaza.
export const DEFAULT_API = "https://paros-hemco-api.REEMPLAZAR.workers.dev";

export function apiBase() {
  // La versión web (iPhone/PC) la sirve el mismo servidor: se habla con su propia dirección
  if (/\.workers\.dev$/.test(location.hostname)) return location.origin;
  return DEFAULT_API.replace(/\/$/, "");
}
