// @ts-check
/// <reference lib="webworker" />
// The service worker. A classic script, so every browser that has service workers can run it.
// routeFor() decides what happens to each request; tests/pwa-sw.test.js checks it path by path.

// A hash of this file and every precached file. tests/pwa-sw.test.js fails until it matches; update it with
// `node tools/sw-version.mjs`. A new value is what makes browsers install the new worker.
const VERSION = "6acbd03e0cbb";

const SHELL = `bic-shell-${VERSION}`;
const PAGES = `bic-pages-${VERSION}`;
const IMAGES = `bic-img-${VERSION}`;
const API = `bic-api-${VERSION}`;
const IMAGE_LIMIT = 80;
const DAYS_TIMEOUT_MS = 4000;
const OFFLINE = "/offline";

/** Everything a shop or info page needs to render, plus the offline page. Install fails if one is missing. */
const PRECACHE = [
  OFFLINE,
  "/orders",
  "/styles.css",
  "/shop.css",
  "/pages.css",
  "/app.css",
  "/favicon.svg",
  "/content.js",
  "/js/main.js",
  "/js/pages.js",
  "/js/illustrations.js",
  "/js/schedule.js",
  "/js/calendar.js",
  "/js/music.js",
  "/js/shop/shell.js",
  "/js/shop/box.js",
  "/js/shop/cake.js",
  "/js/shop/calendar.js",
  "/js/shop/checkout.js",
  "/js/app/chrome.js",
  "/js/app/app.js",
  "/js/app/orders.js",
  "/js/app/install.js",
  "/js/app/ui.js",
];

/** Pages fetched on install so the installed app opens offline. Best effort: a failure doesn't stop the install. */
const WARM = ["/", "/shop"];

const INFO_PAGES = ["/faq/", "/terms/", "/refunds/", "/privacy/", "/allergens/", "/contact/"];

/**
 * @typedef {"shell" | "page" | "image" | "days" | "network" | "browser"} Strategy
 *   shell: cache first from the precache. page: stale-while-revalidate. image: cache first, capped.
 *   days: network first with a timeout, then a copy marked stale. network: never cached; a failed navigation
 *   gets the offline page. browser: not intercepted at all.
 * @typedef {{ strategy: Strategy, key: string }} Route
 */

/**
 * @param {{ method: string, url: string }} request
 * @param {string} origin  The worker's own origin.
 * @returns {Route}
 */
function routeFor(request, origin) {
  const url = new URL(request.url);
  const network = { strategy: /** @type {Strategy} */ ("network"), key: "" };
  // Other origins (fonts, Turnstile, CHIP) and anything that isn't a GET are the browser's business.
  if (request.method !== "GET" || url.origin !== origin) return { strategy: "browser", key: "" };
  // Order links carry an access key and sign-in links a token: never store them, whatever the path.
  if (url.searchParams.has("k") || url.searchParams.has("t")) return network;
  const path = url.pathname;
  if (path === "/api/days") return { strategy: "days", key: path };
  if (PRECACHE.includes(path)) return { strategy: "shell", key: path };
  if (/^\/assets\/img\/[\w.-]+\.webp$/.test(path)) return { strategy: "image", key: path };
  const page = pageKey(url);
  return page ? { strategy: "page", key: page } : network;
}

/**
 * The cache key for a browsable page, or null when the page isn't kept offline. `source` only says how the
 * visitor arrived, so it's dropped; any other unknown parameter could change the page, so it isn't cached.
 * @param {URL} url
 */
function pageKey(url) {
  const path = url.pathname;
  const isPage =
    path === "/" || path === "/shop" || /^\/shop\/[a-z0-9-]{1,80}$/.test(path) || INFO_PAGES.includes(path);
  if (!isPage) return null;
  const params = new URLSearchParams(url.search);
  params.delete("source");
  const collection = params.get("c");
  params.delete("c");
  if ([...params.keys()].length) return null;
  if (collection !== null)
    return path === "/shop" && /^[a-z-]{1,30}$/.test(collection) ? `/shop?c=${collection}` : null;
  return path;
}

/** Only complete, same-origin answers the server allows to be stored. @param {Response} response */
function storable(response) {
  if (!response.ok || response.status !== 200 || response.type !== "basic") return false;
  return !/no-store|private/.test(response.headers.get("cache-control") ?? "");
}

const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));

sw.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      await shell.addAll(PRECACHE.map((path) => new Request(path, { cache: "reload" })));
      const pages = await caches.open(PAGES);
      await Promise.all(
        WARM.map(async (path) => {
          const response = await fetch(path, { cache: "reload" }).catch(() => null);
          if (response && storable(response)) await pages.put(path, response);
        }),
      );
    })(),
  );
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = [SHELL, PAGES, IMAGES, API];
      for (const name of await caches.keys()) {
        if (name.startsWith("bic-") && !keep.includes(name)) await caches.delete(name);
      }
      await sw.registration.navigationPreload?.enable();
      await sw.clients.claim();
    })(),
  );
});

// The page asks for this only when the customer presses Refresh, so a new version never reloads mid-checkout.
sw.addEventListener("message", (event) => {
  if (event.data?.type === "skip-waiting") sw.skipWaiting();
});

sw.addEventListener("fetch", (event) => {
  const route = routeFor(event.request, sw.location.origin);
  if (route.strategy === "browser") return;
  event.respondWith(handle(event, route));
});

/** @param {FetchEvent} event @param {Route} route @returns {Promise<Response>} */
async function handle(event, route) {
  switch (route.strategy) {
    case "shell":
      return (await caches.match(route.key, { cacheName: SHELL })) ?? fromNetwork(event);
    case "page":
      return staleWhileRevalidate(event, route.key);
    case "image":
      return cacheFirstImage(event, route.key);
    case "days":
      return networkFirstDays(event, route.key);
    default:
      return fromNetwork(event);
  }
}

/** The network answer, using the navigation preload when there is one. @param {FetchEvent} event */
async function network(event) {
  const preloaded = await event.preloadResponse;
  return preloaded ?? fetch(event.request);
}

/** @param {FetchEvent} event */
async function fromNetwork(event) {
  try {
    return await network(event);
  } catch (error) {
    if (event.request.mode === "navigate") return offlinePage();
    throw error;
  }
}

async function offlinePage() {
  return (await caches.match(OFFLINE, { cacheName: SHELL })) ?? new Response("You're offline.", { status: 503 });
}

/** @param {FetchEvent} event @param {string} key */
async function staleWhileRevalidate(event, key) {
  const cache = await caches.open(PAGES);
  const cached = await cache.match(key);
  const fresh = network(event).then(async (response) => {
    if (storable(response)) await cache.put(key, response.clone());
    return response;
  });
  if (cached) {
    event.waitUntil(fresh.catch(() => {}));
    return cached;
  }
  return fresh.catch(() => offlinePage());
}

/** @param {FetchEvent} event @param {string} key */
async function cacheFirstImage(event, key) {
  const cache = await caches.open(IMAGES);
  const cached = await cache.match(key);
  if (cached) return cached;
  const response = await fetch(event.request);
  if (storable(response)) {
    event.waitUntil(
      (async () => {
        await cache.put(key, response.clone());
        const keys = await cache.keys();
        // Keys come back in insertion order, so the oldest go first.
        await Promise.all(keys.slice(0, Math.max(0, keys.length - IMAGE_LIMIT)).map((k) => cache.delete(k)));
      })(),
    );
  }
  return response;
}

/**
 * Collection days must be current to pay against, so the network wins. When it fails or is slow, the last copy
 * is served with `x-bic-stale: 1`, and checkout shows days but keeps Pay off.
 * @param {FetchEvent} event @param {string} key
 */
async function networkFirstDays(event, key) {
  const cache = await caches.open(API);
  /** @type {Promise<null>} */
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), DAYS_TIMEOUT_MS));
  const request = fetch(event.request).then(async (response) => {
    if (response.ok) await cache.put(key, response.clone());
    return response;
  });
  const response = await Promise.race([request, timeout]).catch(() => null);
  if (response) return response;
  event.waitUntil(request.catch(() => {}));
  const cached = await cache.match(key);
  if (!cached) return request;
  const headers = new Headers(cached.headers);
  headers.set("x-bic-stale", "1");
  return new Response(cached.body, { status: cached.status, headers });
}
