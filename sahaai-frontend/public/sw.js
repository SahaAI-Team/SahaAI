/* SahaAI service worker — makes the web app installable and quick to open on slow networks.
 * - static build assets (/assets/*, icons, fonts): cache-first (file names are content-hashed)
 * - page navigations: network-first, falling back to the cached app shell when offline
 * - API calls (/api/...): never cached — bookings and attendance must always be live
 */
const VERSION = "sahaai-v3"; // v3: new logo (icons are cache-first, so the version must change)
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/logo.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.pathname.startsWith("/api/") || url.pathname.includes("/ai/")) return; // always live

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put("/index.html", copy));
          return res;
        })
        .catch(() => caches.match("/index.html")),
    );
    return;
  }

  const cacheable =
    url.origin === self.location.origin
      ? url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")
      : url.hostname.endsWith("fonts.gstatic.com") || url.hostname.endsWith("fonts.googleapis.com");
  if (!cacheable) return;
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok || res.type === "opaque") {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
