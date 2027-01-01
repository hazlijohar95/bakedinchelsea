import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { SITE } from "../site/content.js";
import { SHOP_SHARE_IMAGE, shareImage, shell } from "../worker/shop/layout.js";

const site = new URL("../site/", import.meta.url);
const read = (path) => readFileSync(new URL(path, site), "utf8");

const pages = ["index.html", ...readdirSync(site, { recursive: true }).filter((f) => f.endsWith("/index.html"))];
const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
// Paths the Worker answers before static assets, read from the config so a link to /shop needs no file in site/.
const config = readFileSync(new URL("../cloudflare.config.ts", import.meta.url), "utf8");
const workerPaths = [...(config.match(/WORKER_PATHS = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map(
  (m) => m[1],
);
const servedByWorker = (path) =>
  workerPaths.some((p) => (p.endsWith("/*") ? path.startsWith(p.slice(0, -1)) : path === p));
const fileFor = (path) =>
  path.endsWith("/") ? `${path.slice(1)}index.html` : `${path.slice(1)}${/\.\w+$/.test(path) ? "" : ".html"}`;

test("every internal link and anchor on the static pages resolves", () => {
  for (const page of pages) {
    const html = read(page);
    for (const [, href] of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|mailto:|tel:)/.test(href)) continue;
      assert.match(href, /^[/#]|^[\w.-]+(\/[\w.-]+)*$/, `${page}: unexpected link form ${href}`);
      const [path, hash] = href.split("#");
      const target = path === "" ? page : path.startsWith("/") ? fileFor(path) : path;
      if (!existsSync(new URL(target, site))) {
        assert.ok(servedByWorker(path), `${page}: ${href} points to a missing file`);
        continue;
      }
      if (hash) assert.ok(ids(read(target)).has(hash), `${page}: ${href} points to a missing anchor`);
    }
  }
});

test("every static page passes the Worker, so the shop can be put away on it", () => {
  // All but offline.html, which has no menu and shows when there's no Worker to ask.
  for (const page of [...pages, "orders.html"]) {
    const path = `/${page.replace(/(index)?\.html$/, "")}`;
    assert.ok(servedByWorker(path), `add "${path}${path.endsWith("/") && path !== "/" ? "*" : ""}" to WORKER_PATHS`);
  }
});

test("a missing page says so in the shop's look, with ways on that exist", () => {
  assert.match(config, /notFoundHandling: "404-page"/, "which is what serves site/404.html");
  const html = read("404.html");
  assert.match(html, /Page <em>not found/);
  assert.match(html, /name="robots" content="noindex"/);
  for (const [, href] of html.matchAll(/<a [^>]*href="(\/[^"]*)"/g))
    assert.ok(existsSync(new URL(fileFor(href), site)) || servedByWorker(href), href);
});

test("the sitemap lists only pages that exist, and every help page is in it", () => {
  const locs = [...read("sitemap.xml").matchAll(/<loc>https:\/\/bakedinchelsea\.com(\/[^<]*)<\/loc>/g)].map(
    (m) => m[1],
  );
  for (const loc of locs) assert.ok(existsSync(new URL(fileFor(loc), site)), `sitemap: ${loc} has no page`);
  for (const page of pages)
    assert.ok(locs.includes(`/${page.replace(/index\.html$/, "")}`), `${page} is not in the sitemap`);
});

test("every footer, static and shop, links to the same pages and social profiles", () => {
  const footerLinks = (html) => {
    const footer = html.match(/<footer class="foot[^"]*">([\s\S]*?)<\/footer>/)?.[1] ?? "";
    return [...footer.matchAll(/\shref="([^"]+)"/g)].map((m) => m[1]);
  };
  const shop = String(
    shell({ title: "Menu", description: "", body: "", url: new URL("https://bakedinchelsea.com/shop") }),
  );
  const expected = footerLinks(shop);
  assert.ok(expected.includes(SITE.links.instagram) && expected.includes(SITE.links.threads), "shop footer icons");
  for (const page of pages)
    assert.deepEqual(footerLinks(read(page)), expected, `${page} footer differs from the shop's`);
});

test("every page, static and shop, carries the logo and links the same icons", () => {
  const shop = String(
    shell({ title: "Menu", description: "", body: "", url: new URL("https://bakedinchelsea.com/shop") }),
  );
  const brand = (html) => html.match(/<a class="nav__brand"[^>]*>([\s\S]*?)<\/a>/)?.[1].replace(/\s+/g, " ") ?? "";
  const icons = (html) => [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*>/g)].map((m) => m[0]);
  assert.match(brand(shop), /alt="Baked in Chelsea, home"/, "the home link has a name");
  assert.equal(icons(shop).length, 3, "ico, svg and touch icon");
  for (const page of pages) {
    assert.equal(brand(read(page)), brand(shop), `${page} header logo differs from the shop's`);
    assert.deepEqual(icons(read(page)), icons(shop), `${page} icon links differ from the shop's`);
  }
  for (const [, file] of shop.matchAll(/(?:href|src|srcset)="(\/(?:assets\/brand\/|favicon)[^"]+)"/g))
    assert.ok(existsSync(new URL(file.slice(1), site)), `${file} is missing; run tools/brand/build.py`);
});

test("share cards exist for the site, the shop and every studio cover", () => {
  const card = (path) => existsSync(new URL(path.slice(1), site));
  assert.ok(card("/assets/og.jpg") && card(SHOP_SHARE_IMAGE));
  const covers = readdirSync(new URL("assets/img/", site)).filter((f) => f.endsWith("_studio.webp"));
  assert.ok(covers.length > 0);
  for (const cover of covers) {
    const path = shareImage(cover.replace(".webp", ""));
    assert.ok(path && card(path), `${cover} has no share card; run node tools/brand/og.mjs`);
  }
  assert.equal(shareImage("01_december01"), undefined, "a cake led by another photo uses the site card");
  const page = String(shell({ title: "Menu", description: "", body: "", url: new URL("https://x.example/shop") }));
  assert.match(page, /<meta property="og:image" content="https:\/\/x\.example\/assets\/og\.jpg">/);
});
