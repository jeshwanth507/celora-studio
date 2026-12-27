/* Celora Studio PWA Service Worker — Offline Darkroom Shell (Batch 6) */
const CACHE_NAME = "celora-studio-v26"; // Editor split & zero-flicker fix
const STATIC_ASSETS = [
  "/studio/",
  "/static/css/celora-theme.css",
  "/static/css/celora-studio.css",
  "/static/css/celora-motion.css",
  "/static/css/celora-shared-fx.css",
  "/static/css/celora-micro.css",
  "/static/css/celora-ivory-lime.css",
  "/static/js/celora-micro.js",
  "/static/js/celora-theme.js",
  "/static/js/celora-ui-kit.js",
  "/static/js/celora-pro-engine.js",
  "/static/js/celora-motion.js",
  "/static/js/celora-studio-app.js",
  "/static/js/celora-shared-fx.js",
  "/static/js/vendor/lottie_light.min.js",
  "/static/js/celora-lottie.js",
  "/static/lottie/celora-processing.json",
  "/static/fonts/ClashDisplay-Variable.woff2",
  "/static/fonts/GeneralSans-Variable.woff2",
  "/static/fonts/JetBrainsMono-Variable.woff2",
  "/static/favicon.png",
  "/static/manifest.webmanifest"
]; // Fix-4: showcase/sample/icon images runtime-cached, not atomic precache

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(STATIC_ASSETS.map((u) => cache.add(u)))) // Fix-4 one 404 must not kill install
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/s/")) return;

  const isStudio = url.pathname === "/studio/" || url.pathname === "/studio";
  const isStatic = url.pathname.startsWith("/static/");
  if (!isStudio && !isStatic) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === "navigate" || isStudio) {
          const shell = await caches.match("/studio/");
          if (shell) return shell;
        }
        return new Response("Offline asset unavailable", { status: 504, statusText: "Offline" });
      })
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_USER_CACHE") {
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
    );
  }
});
