// @ts-check
/// <reference lib="webworker" />
// The service worker. A classic script, so every browser that has service workers can run it.
// routeFor() decides what happens to each request; tests/pwa-sw.test.js checks it path by path.

// A hash of this file and every precached file. tests/pwa-sw.test.js fails until it matches; update it with
// `node tools/sw-version.mjs`. A new value is what makes browsers install the new worker.
const VERSION = "feea31c382c6";

// Pages are versioned with the shell so a saved page never runs against scripts from another release. Photos and
// the days copy don't depend on the scripts, so they survive an update.
const SHELL = `bic-shell-${VERSION}`;
const PAGES = `bic-pages-${VERSION}`;
const IMAGES = "bic-img";
const API = "bic-api";
const IMAGE_LIMIT = 80;
const DAYS_TIMEOUT_MS = 4000;
const PAGE_TIMEOUT_MS = 3000;
const OFFLINE = "/offline";

/** Everything a shop or info page needs to render, plus the offline page. Install fails if one is missing. */
const PRECACHE = [
  OFFLINE,
  "/orders",
  "/tokens.css",
  "/fonts.css",
  "/styles.css",
  "/shop.css",
  "/pages.css",
  "/app.css",
  "/favicon.svg",
  "/assets/brand/logo.svg",
  "/assets/brand/wordmark-icing.svg",
  "/assets/art/room-butter-post.svg",
  "/assets/art/room-butter-hero.svg",
  "/assets/art/cakes/triple-chocolate-table.svg",
  "/assets/art/story/spoon.svg",
  "/assets/art/story/townhouse.svg",
  "/assets/art/story/boxes.svg",
  "/assets/art/story/naked.svg",
  "/assets/art/story/chelsea.svg",
  "/assets/art/story/cloche.svg",
  "/content.js",
  "/js/main.js",
  "/js/maps.js",
  "/js/pages.js",
  "/js/icons.js",
  "/js/schedule.js",
  "/js/calendar.js",
  "/js/music.js",
  "/js/shop/shell.js",
  "/js/shop/bot-check.js",
  "/js/shop/box.js",
  "/js/shop/cake.js",
  "/js/shop/calendar.js",
  "/js/shop/checkout.js",
  "/js/shop/custom.js",
  "/js/shop/details.js",
  "/js/shop/details-form.js",
  "/js/shop/email-hint.js",
  "/js/shop/menu.js",
  "/js/shop/points.js",
  "/js/app/chrome.js",
  "/js/app/app.js",
  "/js/app/forget.js",
  "/js/app/orders.js",
  "/js/app/install.js",
  "/js/app/ui.js",
];

/** Pages fetched on install so the installed app opens offline. Best effort: a failure doesn't stop the install. */
const WARM = ["/", "/shop"];

const INFO_PAGES = ["/faq/", "/terms/", "/refunds/", "/privacy/", "/allergens/", "/contact/"];

/**
 * @typedef {"shell" | "page" | "image" | "days" | "network" | "admin" | "browser"} Strategy
 *   shell: cache first from the precache. page: network first with a timeout, then the saved copy. image: cache first, capped.
 *   days: network first with a timeout, then a copy marked stale. network: never cached; a failed navigation
 *   gets the offline page. admin: the shop admin and its files; pages are never cached and a failed one gets a
 *   note of its own, and its files aren't intercepted at all. browser: not intercepted at all.
 * @typedef {{ strategy: Strategy, key: string }} Route
 */

/**
 * @param {{ method: string, url: string, mode?: string, referrer?: string }} request
 * @param {string} origin  The worker's own origin.
 * @returns {Route}
 */
function routeFor(request, origin) {
  const url = new URL(request.url);
  const network = { strategy: /** @type {Strategy} */ ("network"), key: "" };
  // Other origins (Turnstile, CHIP) and anything that isn't a GET are the browser's business.
  if (request.method !== "GET" || url.origin !== origin) return { strategy: "browser", key: "" };
  // Fonts, shop and admin alike, are left to the browser too: their URLs carry a content hash and its cache keeps them a year.
  if (/^\/admin(?:\/|\.css$|$)|^\/admin-assets\/|^\/assets\/fonts\//.test(url.pathname))
    return { strategy: "admin", key: "" };
  // A file an admin page shares with the shop, such as tokens.css, comes from the network with the admin's own files,
  // never from the shop's copy of another release.
  const from = request.mode !== "navigate" && request.referrer ? new URL(request.referrer) : null;
  if (from?.origin === origin && /^\/admin(?:\/|$)/.test(from.pathname)) return { strategy: "admin", key: "" };
  // Order links carry an access key and sign-in links a token: never store them, whatever the path.
  if (url.searchParams.has("k") || url.searchParams.has("t")) return network;
  const path = url.pathname;
  if (path === "/api/days") return { strategy: "days", key: path };
  const page = pageKey(url);
  if (page) return { strategy: "page", key: page };
  if (PRECACHE.includes(path)) return { strategy: "shell", key: path };
  if (/^\/assets\/img\/[\w.-]+\.webp$/.test(path)) return { strategy: "image", key: path };
  return network;
}

/**
 * The cache key for a browsable page, or null when the page isn't kept offline. `source` only says how the
 * visitor arrived, so it's dropped; any other unknown parameter could change the page, so it isn't cached.
 * @param {URL} url
 */
function pageKey(url) {
  const path = url.pathname;
  const isPage =
    path === "/" ||
    path === "/orders" ||
    path === "/shop" ||
    /^\/shop\/[a-z0-9-]{1,80}$/.test(path) ||
    INFO_PAGES.includes(path);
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
  // A page reached through a redirect is another page, and a browser refuses one as the answer to a visit.
  if (!response.ok || response.status !== 200 || response.type !== "basic" || response.redirected) return false;
  return !/no-store|private/.test(response.headers.get("cache-control") ?? "");
}

/** @returns {ServiceWorkerGlobalScope} */
function scope() {
  if (self instanceof ServiceWorkerGlobalScope) return self;
  throw new Error("sw.js runs only as a service worker");
}
const sw = scope();

sw.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      // Asked for under this release's own address. For a moment after a deploy, Cloudflare can still answer the plain
      // one with the last release's file, which would then be kept until the next.
      await Promise.all(
        PRECACHE.map(async (path) => {
          const response = await fetch(`${path}?release=${VERSION}`, { cache: "reload" });
          if (!response.ok || response.redirected) throw new Error(`${path} can't be saved`);
          await shell.put(path, response);
        }),
      );
      const pages = await caches.open(PAGES);
      await Promise.all(
        WARM.map(async (path) => {
          const response = await fetch(path, { cache: "reload" }).catch(() => null);
          if (response && storable(response)) await pages.put(path, response);
        }),
      );
      // Activate at once: pages already open keep the scripts they loaded, and the next page they open gets the
      // new release whole. The page offers a Refresh, so nothing reloads mid-checkout.
      await sw.skipWaiting();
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

sw.addEventListener("fetch", (event) => {
  const route = routeFor(event.request, sw.location.origin);
  if (route.strategy === "browser") return;
  if (route.strategy === "admin" && event.request.mode !== "navigate") return;
  event.respondWith(handle(event, route));
});

/** @param {FetchEvent} event @param {Route} route @returns {Promise<Response>} */
async function handle(event, route) {
  switch (route.strategy) {
    case "shell": {
      const cached = await caches.match(route.key, { cacheName: SHELL });
      if (!cached) return fromNetwork(event);
      if (event.request.mode === "navigate") event.waitUntil(Promise.resolve(event.preloadResponse).catch(() => {}));
      return cached;
    }
    case "page":
      return networkFirstPage(event, route.key);
    case "image":
      return cacheFirstImage(event, route.key);
    case "days":
      return networkFirstDays(event, route.key);
    case "admin":
      return network(event).catch(() => adminOffline());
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

/** Marina's admin offline. Not the customer's offline page, and nothing cached to keep in step with releases. */
function adminOffline() {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Offline · Baked in Chelsea</title><body style="margin:0;padding:48px 24px;background:#fbf6ee;color:#231b38;font:400 1.0625rem/1.5 system-ui,sans-serif"><main style="max-width:28rem;margin:0 auto"><h1 style="font-size:1.5rem;margin:0 0 8px">You're offline</h1><p>Orders will show when you're back online.</p><p><a href="" style="color:inherit">Try again</a></p></main></body></html>`,
    { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

/** Save a copy without holding up the response. Storage can be full or blocked, which only costs the copy. */
function keep(/** @type {FetchEvent} */ event, /** @type {Promise<unknown>} */ work) {
  event.waitUntil(work.catch(() => {}));
}

/**
 * What the website shows can change from one visit to the next: Marina can put the shop away and show just the pop-up.
 * So the network wins, and the saved copy is for a phone that's offline, a connection slower than PAGE_TIMEOUT_MS, or a
 * server in trouble.
 * @param {FetchEvent} event @param {string} key
 */
async function networkFirstPage(event, key) {
  const cache = await caches.open(PAGES);
  // My orders is saved with the shell, so it opens offline before it has ever been visited.
  const cached = (await cache.match(key)) ?? (await caches.match(key, { cacheName: SHELL }));
  const fresh = network(event).then((response) => {
    if (storable(response)) keep(event, cache.put(key, response.clone()));
    // A cake taken off the menu, or a page that now leads elsewhere, must stop opening from the saved copy.
    else if (response.status === 404 || response.status === 410 || response.type === "opaqueredirect")
      keep(event, cache.delete(key));
    return response;
  });
  if (!cached) return fresh.catch(() => offlinePage());
  const answered = fresh.then(
    (response) => (response.status >= 500 ? cached : response),
    () => cached,
  );
  keep(event, answered);
  return Promise.race([
    answered,
    /** @type {Promise<Response>} */ (new Promise((resolve) => setTimeout(() => resolve(cached), PAGE_TIMEOUT_MS))),
  ]);
}

/** @param {FetchEvent} event @param {string} key */
async function cacheFirstImage(event, key) {
  const cache = await caches.open(IMAGES);
  const cached = await cache.match(key);
  if (cached) return cached;
  const response = await fetch(event.request);
  if (storable(response)) {
    const copy = response.clone();
    keep(
      event,
      (async () => {
        await cache.put(key, copy);
        const keys = await cache.keys();
        // Keys come back in insertion order, so the oldest go first.
        await Promise.all(keys.slice(0, Math.max(0, keys.length - IMAGE_LIMIT)).map((k) => cache.delete(k)));
      })(),
    );
  }
  return response;
}

/**
 * Collection days must be current to pay against, so the network wins. When it fails, or takes longer than
 * DAYS_TIMEOUT_MS, the last copy is served with `x-bic-stale: 1` and checkout shows the days with Pay off. A late
 * answer is saved and announced to open pages as `days-fresh`, so checkout can ask again. A request with
 * `x-bic-wait: 1` (checkout's own retry) waits for the network as long as it takes.
 * @param {FetchEvent} event @param {string} key
 */
async function networkFirstDays(event, key) {
  const cache = await caches.open(API);
  const fresh = fetch(event.request).then((response) => {
    if (response.ok) keep(event, cache.put(key, response.clone()));
    return response;
  });
  /** @type {Promise<null>} */
  const timeout =
    event.request.headers.get("x-bic-wait") === "1"
      ? new Promise(() => {})
      : new Promise((resolve) => setTimeout(() => resolve(null), DAYS_TIMEOUT_MS));
  const response = await Promise.race([fresh, timeout]).catch(() => null);
  if (response?.ok) return response;
  keep(
    event,
    fresh.then(async (late) => {
      if (!late.ok) return;
      for (const client of await sw.clients.matchAll({ type: "window" })) client.postMessage({ type: "days-fresh" });
    }),
  );
  const cached = await cache.match(key);
  if (!cached) return response ?? fresh;
  const headers = new Headers(cached.headers);
  headers.set("x-bic-stale", "1");
  return new Response(cached.body, { status: cached.status, headers });
}
