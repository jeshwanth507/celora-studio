/* Celora Studio PWA Service Worker — Offline Darkroom Shell (Batch 6) */
/* #19: precache (shell) and runtime cache are separate. The runtime cache
   is capped with oldest-first eviction so showcase/sample images cannot
   grow it without bound, and offline fallbacks match the exact URL —
   never search-insensitive matching, which could serve a stale versioned asset. */
const CACHE_NAME = "celora-studio-v28";
const RUNTIME_CACHE = "celora-runtime-v1";
const RUNTIME_MAX_ENTRIES = 60;
const RUNTIME_MAX_BYTES = 8 * 1024 * 1024;
const STATIC_ASSETS = [
  "/studio/",
  "/static/css/celora-theme.css",
  "/static/css/celora-studio.css",
  "/static/css/celora-motion.css",
  "/static/css/celora-shared-fx.css",
  "/static/css/celora-micro.css",
  "/static/css/celora-ivory-lime.css",
  "/static/css/celora-text-studio.css",
  "/static/js/celora-micro.js",
  "/static/js/celora-theme.js",
  "/static/js/celora-ui-kit.js",
  "/static/js/celora-text-studio.js",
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

async function trimRuntimeCache(cache) {
  const keys = await cache.keys(); // insertion order: oldest first
  const excess = keys.length - RUNTIME_MAX_ENTRIES;
  if (excess <= 0) return;
  await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
}

async function putRuntime(req, res) {
  const len = Number(res.headers.get("content-length") || 0);
  if (len > RUNTIME_MAX_BYTES) return; // one huge file must not evict all
  try {
    const cache = await caches.open(RUNTIME_CACHE);
    await cache.delete(req); // re-insert so refreshed entries count as newest
    await cache.put(req, res);
    await trimRuntimeCache(cache);
  } catch (_) {
    // Quota pressure: drop the runtime cache rather than failing the page.
    try { await caches.delete(RUNTIME_CACHE); } catch (_) {}
  }
}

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
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME && k !== RUNTIME_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => caches.open(RUNTIME_CACHE))
      .then((cache) => trimRuntimeCache(cache))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  if (req.headers.has("range")) return; // partial responses are not cacheable
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/s/")) return;

  const isStudio = url.pathname === "/studio/" || url.pathname === "/studio";
  const isStatic = url.pathname.startsWith("/static/");
  if (!isStudio && !isStatic) return;
  const isPrecached = STATIC_ASSETS.includes(url.pathname);

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          if (isStudio || isPrecached) {
            // Shell/precached assets refresh in place in the shell cache.
            caches.open(CACHE_NAME).then((cache) => cache.put(isStudio ? "/studio/" : req, copy)).catch(() => {});
          } else {
            event.waitUntil(putRuntime(req, copy));
          }
        }
        return res;
      })
      .catch(async () => {
        // Exact-URL match only (#19): a different query string is a
        // different asset version and must not be substituted offline.
        const hit = await caches.match(req);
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
    // Sign-out/account switch: runtime-cached images may be user content,
    // so the whole runtime cache goes; the shell precache holds no user data.
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
    );
  }
});
