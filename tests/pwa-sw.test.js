import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { expectedVersion, fileFor, loadServiceWorker } from "../tools/sw-version.mjs";
import { SECURITY_HEADERS } from "../worker/guard.js";
import { shell } from "../worker/shop/layout.js";

const ORIGIN = "https://bakedinchelsea.com";
const sw = loadServiceWorker();
const route = (/** @type {string} */ url, method = "GET") =>
  sw.routeFor({ method, url: new URL(url, ORIGIN).href }, ORIGIN);
const site = new URL("../site/", import.meta.url);
const read = (/** @type {string} */ path) => readFileSync(new URL(path, site), "utf8");

test("VERSION matches sw.js and the files it precaches", () => {
  const expected = expectedVersion();
  assert.equal(sw.VERSION, expected, `The app shell changed. Run: node tools/sw-version.mjs (expected ${expected})`);
});

test("each path gets the strategy the brief sets out", () => {
  const cases = [
    ["/", "page", "/"],
    ["/shop", "page", "/shop"],
    ["/shop?source=pwa", "page", "/shop"],
    ["/shop?c=birthday", "page", "/shop?c=birthday"],
    ["/shop?c=birthday&source=pwa-shortcut", "page", "/shop?c=birthday"],
    ["/shop/black-forest", "page", "/shop/black-forest"],
    ["/faq/", "page", "/faq/"],
    ["/privacy/", "page", "/privacy/"],
    ["/styles.css", "shell", "/styles.css"],
    ["/js/shop/shell.js", "shell", "/js/shop/shell.js"],
    ["/js/app/chrome.js", "shell", "/js/app/chrome.js"],
    ["/offline", "shell", "/offline"],
    ["/orders?source=pwa-shortcut", "page", "/orders"],
    ["/assets/img/02_december01_studio_s.webp", "image", "/assets/img/02_december01_studio_s.webp"],
    ["/api/days", "days", "/api/days"],
  ];
  for (const [url, strategy, key] of cases) assert.deepEqual({ ...route(url) }, { strategy, key }, url);
});

test("order pages, admin, dev, payments and posts are never cached", () => {
  for (const url of [
    "/admin",
    "/admin/",
    "/admin/orders/BIC-7K2M9Q",
    "/admin/auth?t=token",
    "/admin.css?v=0123456789",
    "/admin-assets/index-a1b2c3d4.js",
    "/assets/fonts/dm-sans-latin.woff2",
  ])
    assert.equal(route(url).strategy, "admin", url);
  assert.equal(route("/administrator").strategy, "network");
  const fromAdmin = (/** @type {string} */ url, mode = "no-cors") =>
    sw.routeFor({ method: "GET", url: `${ORIGIN}${url}`, mode, referrer: `${ORIGIN}/admin/orders` }, ORIGIN).strategy;
  assert.equal(fromAdmin("/tokens.css"), "admin", "an admin page's tokens.css skips the shop's copy");
  assert.equal(route("/tokens.css").strategy, "shell", "the shop's tokens.css is precached");
  assert.equal(fromAdmin("/shop", "navigate"), "page", "a link from the admin to the shop is still a shop page");
  const never = [
    "/order/BIC-7K2M9Q",
    "/order/BIC-7K2M9Q?k=ABCDEFGHJKMNPQRSTUVWXYZ2",
    "/order/BIC-7K2M9Q/return?k=ABCDEFGHJKMNPQRSTUVWXYZ2",
    "/dev/pay/BIC-7K2M9Q?k=x",
    "/api/orders",
    "/api/chip/callback",
    "/api/health",
    "/checkout",
    "/custom",
    "/custom?sent=1",
    "/brands/",
    "/assets/brand-kit/logo/baked-in-chelsea-logo-label.svg",
    "/sw.js",
    "/manifest.webmanifest",
    "/shop?now=2026-12-05",
    "/shop?c=../../admin",
  ];
  for (const url of never) assert.equal(route(url).strategy, "network", url);
  assert.equal(route("/api/orders", "POST").strategy, "browser");
  assert.equal(route("/custom", "POST").strategy, "browser");
  assert.equal(route("https://fonts.googleapis.com/css2?family=DM+Sans").strategy, "browser");
  assert.equal(route("https://gate.chip-in.asia/p/abc/").strategy, "browser");
});

test("nothing carrying ?k= or ?t= is cacheable, on any path", () => {
  const paths = [
    "/",
    "/shop",
    "/shop/black-forest",
    "/faq/",
    "/styles.css",
    "/offline",
    "/api/days",
    "/assets/img/a.webp",
  ];
  for (const path of paths) {
    for (const param of ["k=ABCDEFGH", "t=abc", "source=pwa&k=x"]) {
      assert.equal(route(`${path}?${param}`).strategy, "network", `${path}?${param}`);
    }
  }
});

test("the precache holds every script and stylesheet the pages load, and every module they import", () => {
  const shop = String(
    shell({ title: "", description: "", body: "", url: new URL(`${ORIGIN}/shop`), script: "cake.js" }),
  );
  const pages = [
    "index.html",
    "orders.html",
    "offline.html",
    ...readdirSync(site, { recursive: true })
      .map(String)
      // The brand kit is a page of downloads, so it isn't kept offline and its files would only slow every install.
      .filter((f) => f.endsWith("/index.html") && f !== "brands/index.html"),
  ];
  const entries = new Set();
  for (const html of [shop, ...pages.map(read)]) {
    for (const [, href] of html.matchAll(/<(?:script[^>]*\ssrc|link rel="stylesheet" href)="([^"]+)"/g)) {
      if (!href.startsWith("https://")) entries.add(new URL(href, `${ORIGIN}/`).pathname);
    }
  }
  for (const script of ["checkout.js"]) entries.add(`/js/shop/${script}`);
  const seen = new Set();
  const visit = (/** @type {string} */ path) => {
    if (seen.has(path)) return;
    seen.add(path);
    if (!path.endsWith(".js")) return;
    const source = readFileSync(fileFor(path), "utf8");
    for (const [, spec] of source.matchAll(/(?:^import[^"']*|import\()["'](\.{1,2}\/[^"']+)["']/gm)) {
      visit(new URL(spec, `${ORIGIN}${path}`).pathname);
    }
  };
  for (const entry of entries) visit(entry);
  for (const path of seen) assert.ok(sw.PRECACHE.includes(path), `${path} is loaded by a page but not precached`);
  for (const path of sw.PRECACHE) assert.ok(existsSync(fileFor(path)), `${path} is precached but missing`);
});

test("the start URL and every shortcut open offline", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  const opens = (/** @type {string} */ url) => {
    const r = route(url);
    return (
      // A page is found among the saved pages, or in the shell.
      sw.PRECACHE.includes(r.key) || (r.strategy === "page" && sw.WARM.includes(r.key))
    );
  };
  assert.ok(opens(manifest.start_url), manifest.start_url);
  for (const s of manifest.shortcuts) if (!s.url.startsWith("/checkout")) assert.ok(opens(s.url), s.url);
});

test("sw.js and the manifest are revalidated on every visit, and the CSP allows them", () => {
  const lines = read("_headers").split("\n");
  const rule = (/** @type {string} */ path) => {
    const start = lines.indexOf(path);
    assert.ok(start >= 0 && start < lines.indexOf("/*"), `${path} rule must come before /*`);
    return lines.slice(
      start + 1,
      lines.findIndex((l, i) => i > start && !/^\s/.test(l)),
    );
  };
  assert.deepEqual(rule("/sw.js"), ["  Cache-Control: no-cache"]);
  assert.deepEqual(rule("/manifest.webmanifest"), ["  Cache-Control: no-cache"]);
  const csp = SECURITY_HEADERS["content-security-policy"];
  assert.match(csp, /worker-src 'self'/);
  assert.match(csp, /manifest-src 'self'/);
});

/* ---------- the fetch handler, against fake caches and network ---------- */

/** A 200 the worker may store, unless `cacheControl` forbids it. @param {string} body @param {string} [cacheControl] */
function answer(body, cacheControl = "public, max-age=60") {
  const response = new Response(body, { status: 200, headers: { "cache-control": cacheControl } });
  Object.defineProperty(response, "type", { value: "basic" });
  return response;
}

/**
 * The real sw.js with in-memory caches. `seed` fills caches by name before the first request.
 * `impatient` makes the days timeout fire at once.
 * @param {{ fetch: (request: Request) => Promise<Response>, seed?: Record<string, Record<string, Response>>, full?: boolean, impatient?: boolean }} p
 */
function harness({ fetch, seed = {}, full = false, impatient = false }) {
  /** @type {Map<string, Map<string, Response>>} */
  const stores = new Map(Object.entries(seed).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
  /** @type {unknown[]} */
  const messages = [];
  const open = async (/** @type {string} */ name) => {
    const store = stores.get(name) ?? stores.set(name, new Map()).get(name) ?? new Map();
    return {
      match: async (/** @type {string} */ key) => store.get(key)?.clone(),
      put: async (/** @type {string} */ key, /** @type {Response} */ response) => {
        if (full) throw new DOMException("full", "QuotaExceededError");
        store.set(key, response);
      },
      delete: async (/** @type {string} */ key) => store.delete(key),
      keys: async () => [...store.keys()],
    };
  };
  const caches = {
    open,
    match: async (/** @type {string} */ key, /** @type {{ cacheName: string }} */ o) =>
      (await open(o.cacheName)).match(key),
  };
  const clients = { matchAll: async () => [{ postMessage: (/** @type {unknown} */ m) => messages.push(m) }] };
  const worker = loadServiceWorker(undefined, {
    caches,
    fetch,
    clients,
    setTimeout: impatient ? (/** @type {() => void} */ fn) => setTimeout(fn, 0) : setTimeout,
  });
  /** @param {string} path @param {{ mode?: string, headers?: Record<string, string> }} [init] */
  async function get(path, { mode = "navigate", headers = {} } = {}) {
    /** @type {Promise<Response> | undefined} */
    let responded;
    /** @type {Promise<unknown>[]} */
    const pending = [];
    const event = {
      request: { method: "GET", url: new URL(path, ORIGIN).href, mode, headers: new Headers(headers) },
      preloadResponse: Promise.resolve(undefined),
      respondWith: (/** @type {Promise<Response>} */ p) => {
        responded = p;
      },
      waitUntil: (/** @type {Promise<unknown>} */ p) => pending.push(p),
    };
    worker.listeners.fetch(event);
    const response = await responded;
    while (pending.length) await pending.shift();
    return response;
  }
  return { get, stores, messages };
}

const PAGES = `bic-pages-${sw.VERSION}`;

test("installing saves this release's files, asked for under its own address, or nothing", async () => {
  /** @param {(url: string) => Response} respond */
  const install = async (respond) => {
    /** @type {Map<string, Response>} */
    const saved = new Map();
    let skipped = false;
    const worker = loadServiceWorker(undefined, {
      caches: {
        open: async () => ({ put: async (/** @type {string} */ k, /** @type {Response} */ r) => saved.set(k, r) }),
      },
      fetch: async (/** @type {string} */ url) => respond(url),
      skipWaiting: async () => {
        skipped = true;
      },
    });
    /** @type {Promise<unknown>} */
    let work = Promise.resolve();
    worker.listeners.install({
      waitUntil: (/** @type {Promise<unknown>} */ p) => {
        work = p;
      },
    });
    const error = await work.then(
      () => null,
      (e) => e,
    );
    return { saved, skipped, error };
  };
  const fresh = await install((url) => answer(url));
  assert.equal(fresh.error, null);
  assert.ok(fresh.skipped);
  for (const path of sw.PRECACHE)
    assert.equal(await fresh.saved.get(path)?.text(), `${path}?release=${sw.VERSION}`, path);
  const broken = await install((url) =>
    url.startsWith("/styles.css") ? new Response("", { status: 404 }) : answer(url),
  );
  assert.match(String(broken.error), /styles\.css can't be saved/);
  assert.equal(broken.skipped, false, "the last release's worker stays in charge");
});

test("a full or blocked cache never costs the customer the page or the days", async () => {
  const page = await harness({ fetch: async () => answer("<title>Black Forest</title>"), full: true }).get(
    "/shop/black-forest",
  );
  assert.equal(await page?.text(), "<title>Black Forest</title>");
  const days = await harness({ fetch: async () => answer('{"days":[]}', "no-store"), full: true }).get("/api/days", {
    mode: "cors",
  });
  assert.equal(days?.headers.get("x-bic-stale"), null);
  assert.equal(await days?.text(), '{"days":[]}');
});

test("a cake taken off the menu stops opening from the saved copy", async () => {
  const h = harness({
    fetch: async () => new Response("gone", { status: 404 }),
    seed: { [PAGES]: { "/shop/retired": answer("<title>Retired</title>") } },
  });
  assert.equal((await h.get("/shop/retired"))?.status, 404);
  assert.equal(h.stores.get(PAGES)?.has("/shop/retired"), false, "nor offline, later");
});

/** The browser's own answer to a page that redirects: the visit follows it. */
function redirected() {
  const response = new Response(null, { status: 200 });
  for (const [key, value] of Object.entries({ type: "opaqueredirect", status: 0, ok: false }))
    Object.defineProperty(response, key, { value });
  return response;
}

test("a page shows what the website says now, so putting the shop away reaches phones that saved it", async () => {
  const home = harness({
    fetch: async () => answer("<title>The pop-up</title>", "no-cache"),
    seed: { [PAGES]: { "/": answer("<title>The shop</title>") } },
  });
  assert.equal(await (await home.get("/"))?.text(), "<title>The pop-up</title>");
  assert.equal(await home.stores.get(PAGES)?.get("/")?.text(), "<title>The pop-up</title>", "and it's kept");

  const menu = harness({
    fetch: async () => redirected(),
    seed: { [PAGES]: { "/shop": answer("<title>Cakes</title>") } },
  });
  assert.equal((await menu.get("/shop"))?.type, "opaqueredirect");
  assert.equal(menu.stores.get(PAGES)?.has("/shop"), false, "a page that leads elsewhere isn't kept");
});

test("a saved page answers when the phone is offline, the network is slow, or the server is in trouble", async () => {
  const saved = () => ({ [PAGES]: { "/shop": answer("<title>Saved</title>") } });
  const text = async (/** @type {Response | undefined} */ r) => await r?.text();
  const offline = harness({ fetch: async () => Promise.reject(new TypeError("offline")), seed: saved() });
  assert.equal(await text(await offline.get("/shop")), "<title>Saved</title>");
  const broken = harness({ fetch: async () => new Response("oops", { status: 500 }), seed: saved() });
  assert.equal(await text(await broken.get("/shop")), "<title>Saved</title>");
  const slow = harness({
    fetch: () => new Promise((resolve) => setTimeout(() => resolve(answer("<title>Late</title>")), 40)),
    seed: saved(),
    impatient: true,
  });
  assert.equal(await text(await slow.get("/shop")), "<title>Saved</title>");
  assert.equal(await slow.stores.get(PAGES)?.get("/shop")?.text(), "<title>Late</title>", "the late one is kept");
  const orders = harness({
    fetch: async () => Promise.reject(new TypeError("offline")),
    seed: { [`bic-shell-${sw.VERSION}`]: { "/orders": answer("<title>My orders</title>") } },
  });
  assert.equal(await text(await orders.get("/orders")), "<title>My orders</title>", "opens before its first visit");
});

test("a page reached through a redirect is never saved as the page asked for", async () => {
  const h = harness({
    fetch: async () => {
      const response = answer("<title>The pop-up</title>");
      Object.defineProperty(response, "redirected", { value: true });
      return response;
    },
  });
  await h.get("/shop");
  assert.equal(h.stores.get(PAGES)?.has("/shop") ?? false, false);
});

test("the admin offline shows its own note, and its files go straight to the network", async () => {
  /** @type {string[]} */
  const fetched = [];
  const h = harness({
    fetch: async (request) => {
      fetched.push(String(request.url ?? request));
      throw new TypeError("offline");
    },
    seed: { [`bic-shell-${sw.VERSION}`]: { "/offline": answer("<title>Shop offline</title>") } },
  });
  const page = await h.get("/admin/orders");
  assert.equal(page?.status, 503);
  const text = (await page?.text()) ?? "";
  assert.match(text, /You're offline/);
  assert.match(text, /Orders will show when you're back online\./);
  assert.doesNotMatch(text, /Shop offline/);
  for (const path of [
    "/admin.css?v=0123456789",
    "/admin-assets/index-a1b2c3d4.js",
    "/assets/fonts/instrument-serif-latin.woff2",
  ])
    assert.equal(await h.get(path, { mode: "no-cors" }), undefined, `${path} is left to the browser`);
  assert.equal(await h.get("/admin/orders", { mode: "cors" }), undefined, "admin fetches are left to the browser");
  assert.equal(fetched.length, 1);
});

test("pages that forbid storing, order links and checkout are never saved", async () => {
  const h = harness({ fetch: async () => answer("private", "no-store") });
  for (const path of ["/shop/black-forest", "/order/BIC-AAAAAA?k=ABCDEFGH12", "/checkout", "/shop?k=x"])
    await h.get(path);
  assert.deepEqual([...(h.stores.get(PAGES)?.keys() ?? [])], []);
});

test("days fall back to the saved copy, marked stale, and a late answer is announced", async () => {
  /** @type {(r: Response) => void} */
  let arrive = () => {};
  const h = harness({
    fetch: () =>
      new Promise((resolve) => {
        arrive = resolve;
      }),
    seed: { "bic-api": { "/api/days": answer('{"old":1}') } },
  });
  const offline = harness({
    fetch: async () => {
      throw new TypeError("offline");
    },
    seed: { "bic-api": { "/api/days": answer('{"old":1}') } },
  });
  const stale = await offline.get("/api/days", { mode: "cors" });
  assert.equal(stale?.headers.get("x-bic-stale"), "1");
  assert.deepEqual(offline.messages, []);

  const late = harness({
    fetch: () =>
      new Promise((resolve) => {
        arrive = resolve;
      }),
    seed: { "bic-api": { "/api/days": answer('{"old":1}') } },
    impatient: true,
  });
  const slow = late.get("/api/days", { mode: "cors" });
  await new Promise((r) => setTimeout(r, 10));
  arrive(answer('{"fresh":1}', "no-store"));
  assert.equal((await slow)?.headers.get("x-bic-stale"), "1", "a slow answer gets the saved copy");
  assert.deepEqual(
    late.messages.map((m) => /** @type {{ type: string }} */ (m).type),
    ["days-fresh"],
  );
  assert.equal(await (await late.stores.get("bic-api")?.get("/api/days"))?.text(), '{"fresh":1}');

  const waited = h.get("/api/days", { mode: "cors", headers: { "x-bic-wait": "1" } });
  await new Promise((r) => setTimeout(r, 10));
  arrive(answer('{"fresh":1}', "no-store"));
  const fresh = await waited;
  assert.equal(fresh?.headers.get("x-bic-stale"), null, "checkout's retry waits for the network");
  assert.equal(await fresh?.text(), '{"fresh":1}');
});
