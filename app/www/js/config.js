// Dirección del servidor (Cloudflare Worker). El despliegue automático la reemplaza.
export const DEFAULT_API = "https://paros-hemco-api.REEMPLAZAR.workers.dev";

export function apiBase() {
  return DEFAULT_API.replace(/\/$/, "");
}
