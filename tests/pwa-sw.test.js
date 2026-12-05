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
    ["/orders?source=pwa-shortcut", "shell", "/orders"],
    ["/assets/img/02_december01_studio_s.webp", "image", "/assets/img/02_december01_studio_s.webp"],
    ["/api/days", "days", "/api/days"],
  ];
  for (const [url, strategy, key] of cases) assert.deepEqual({ ...route(url) }, { strategy, key }, url);
});

test("order pages, admin, dev, payments and posts are never cached", () => {
  const never = [
    "/order/BIC-7K2M9Q",
    "/order/BIC-7K2M9Q?k=ABCDEFGHJKMNPQRSTUVWXYZ2",
    "/order/BIC-7K2M9Q/return?k=ABCDEFGHJKMNPQRSTUVWXYZ2",
    "/admin",
    "/admin/orders/BIC-7K2M9Q",
    "/admin/auth?t=token",
    "/dev/pay/BIC-7K2M9Q?k=x",
    "/api/orders",
    "/api/chip/callback",
    "/api/health",
    "/checkout",
    "/custom",
    "/custom?sent=1",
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
      .filter((f) => f.endsWith("/index.html")),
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
      (r.strategy === "shell" && sw.PRECACHE.includes(r.key)) || (r.strategy === "page" && sw.WARM.includes(r.key))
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
