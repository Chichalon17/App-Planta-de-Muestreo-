// Service worker: guarda la app para abrirla sin señal (PWA en iPhone/Android/PC).
const CACHE = "hemco-paros-__V__";
const SHELL = [
  "./", "styles.css", "manifest.webmanifest",
  "js/app.js", "js/api.js", "js/store.js", "js/config.js", "js/splash.js", "js/tiempo.js", "js/grafica.js", "js/settings.js", "js/fotos.js", "js/turno.js",
  "vendor/chart.umd.min.js", "vendor/xlsx.mini.min.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/logo.png", "js/icons.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return; // la API no se cachea aquí
  // Primero la red (para recibir actualizaciones); si no hay señal, la copia guardada
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("./")))
  );
});
