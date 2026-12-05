import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { SITE } from "../site/content.js";
import { shell } from "../worker/shop/layout.js";

const site = new URL("../site/", import.meta.url);
const read = (path) => readFileSync(new URL(path, site), "utf8");

const pages = ["index.html", ...readdirSync(site, { recursive: true }).filter((f) => f.endsWith("/index.html"))];
const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
// Paths the Worker answers before static assets, read from the config so a link to /shop needs no file in site/.
const config = readFileSync(new URL("../cloudflare.config.ts", import.meta.url), "utf8");
const workerPaths = [...(config.match(/runWorkerFirst:\s*\[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map(
  (m) => m[1],
);
const servedByWorker = (path) =>
  workerPaths.some((p) => (p.endsWith("/*") ? path.startsWith(p.slice(0, -1)) : path === p));
const fileFor = (path) => (path.endsWith("/") ? `${path.slice(1)}index.html` : path.slice(1));

test("every internal link and anchor on the static pages resolves", () => {
  for (const page of pages) {
    const html = read(page);
    for (const [, href] of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|mailto:|tel:)/.test(href)) continue;
      assert.match(href, /^[/#]|^[\w.-]+(\/[\w.-]+)*$/, `${page}: unexpected link form ${href}`);
      const [path, hash] = href.split("#");
      if (servedByWorker(path)) continue;
      const target = path === "" ? page : path.startsWith("/") ? fileFor(path) : path;
      assert.ok(existsSync(new URL(target, site)), `${page}: ${href} points to a missing file`);
      if (hash) assert.ok(ids(read(target)).has(hash), `${page}: ${href} points to a missing anchor`);
    }
  }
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
