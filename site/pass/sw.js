// The pass's own service worker, scoped to /pass/ so it never touches the rest of the site. A pass has to open at a
// venue with no signal, so its page and files are kept here once seen. The network still wins whenever it answers,
// so a collected or changed pass shows its latest state as soon as there is signal.

const CACHE = "bic-pass-v1";
const NETWORK_WAIT_MS = 4000;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** @param {Request} request */
const cacheable = (request) => {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (request.mode === "navigate") return /^\/pass\/BIC-[A-Z0-9]{6}$/.test(url.pathname);
  return /\.(css|js|svg|webp|png|woff2)$/.test(url.pathname) && !url.pathname.startsWith("/api/");
};

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (!cacheable(request)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const network = fetch(request).then(async (response) => {
        if (response.ok) await cache.put(request, response.clone());
        return response;
      });
      const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_WAIT_MS, null));
      try {
        const first = await Promise.race([network, timeout]);
        if (first) return first;
      } catch {}
      const cached = await cache.match(request);
      if (cached) return cached;
      return network;
    })(),
  );
});
