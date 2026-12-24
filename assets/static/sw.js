/* Celora Studio PWA Service Worker — Offline Darkroom Shell (#10/#53) */
const CACHE_NAME = "celora-studio-v5";
const STATIC_ASSETS = [
  "/studio/",
  "/static/css/celora-studio.css",
  "/static/css/celora-motion.css",
  "/static/css/celora-shared-fx.css",
  "/static/js/celora-pro-engine.js",
  "/static/js/celora-studio-app.js",
  "/static/favicon.png",
  "/static/manifest.webmanifest"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/s/")) return;

  if (url.pathname === "/studio/" || url.pathname === "/studio" || url.pathname.startsWith("/static/")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match("/studio/")))
    );
  }
});
