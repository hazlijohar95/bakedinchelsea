// The switch between the whole shop and just the pop-up (worker/website.js), through the Worker as a visitor meets it.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { isMapsLink, mapEmbedUrl, mapsUrl } from "../site/js/maps.js";
import { localDb } from "../tools/local-db.mjs";
import { loadSettings, saveSettingsForm, setWebsite } from "../worker/admin/settings.js";
import { insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { getSettings, saveSettings } from "../worker/db/settings.js";
import { websiteNow } from "../worker/db/website.js";
import { DRAWN } from "../worker/domain/catalog.js";
import { parsePopupForm } from "../worker/domain/popup.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { venueLogo } from "../worker/domain/venues.js";
import worker from "../worker/index.js";
import { forgetWebsite } from "../worker/website.js";
import { adminHarness, form, landed } from "./support/admin.js";

const ORIGIN = "https://bakedinchelsea.com";
const DAY = 24 * 60 * 60_000;
const SITE = new URL("../site/", import.meta.url);
/** @type {string[]} */
let logs = [];
console.log = (...args) => void logs.push(args.join(" "));

let env;
/** @type {Promise<unknown>[]} */
let pending;
/** @type {Request[]} */
let assets;

beforeEach(() => {
  logs = [];
  pending = [];
  assets = [];
  env = {
    DB: localDb(),
    SITE_URL: ORIGIN,
    TURNSTILE_SITE_KEY: "",
    ADMIN_EMAILS: "marina@example.com",
    ASSETS: {
      /** The assets layer: files from site/, with an etag, answering 304 to a browser that has it. @param {Request} request */
      async fetch(request) {
        assets.push(request);
        const { pathname } = new URL(request.url);
        const file = [pathname, `${pathname.replace(/\/$/, "")}/index.html`, `${pathname}.html`].find((path) =>
          /\.\w+$/.test(path) ? existsSync(new URL(`.${path}`, SITE)) : false,
        );
        if (!file) return new Response("missing", { status: 404, headers: { "content-type": "text/html" } });
        const headers = { etag: '"whole-shop"', "content-type": file.endsWith(".html") ? "text/html" : "text/css" };
        if (request.headers.get("if-none-match") === '"whole-shop"')
          return new Response(null, { status: 304, headers });
        return new Response(readFileSync(new URL(`.${file}`, SITE)), { headers });
      },
    },
  };
});

/** The first pop-up comes with the database; these tests start with none on the website. */
const noPopups = (db = env.DB) => db.prepare("UPDATE popups SET status = 'draft'").run();

const iso = (/** @type {number} */ t) => `${new Date(t + 8 * 60 * 60_000).toISOString().slice(0, 16)}:00+08:00`;

/** A pop-up starting `days` from now, for three hours. @param {string} id @param {number} days */
async function popup(id, days, over = {}, db = env.DB) {
  const start = Date.now() + days * DAY;
  const fields = {
    title: `Pop-up ${id}`,
    venue: "Paolo Paolo",
    area: "Damansara Heights",
    mapsQuery: "",
    startsAt: iso(start),
    endsAt: iso(start + DAY / 8),
    notes: [],
    partners: [],
    cover: "",
    priceSen: 3000,
    perPersonMax: 1,
    walkinReserve: 0,
    opensAt: iso(Date.now() + DAY),
    cutoffAt: null,
    earlyHours: 0,
    windowMinutes: /** @type {0} */ (0),
    windowCapacity: 0,
    flavours: [
      { slug: "black-forest", name: "Black Forest", stock: 6 },
      { slug: "the-vamp", name: "The Vamp", stock: 6 },
    ],
    ...over,
  };
  assert.ok(await insertPopup(db, id, fields, new Date(Date.now() - 90 * DAY)));
  assert.ok(await setPopupStatus(db, id, ["draft"], "published", new Date(Date.now() - 90 * DAY)));
}

const show = (/** @type {"shop" | "popup"} */ website) => saveSettings(env.DB, { ...DEFAULT_SETTINGS, website });

let ip = 0;
/** @param {string} path @param {RequestInit} [init] */
async function visit(path, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", `10.2.0.${++ip}`);
  const ctx = { waitUntil: (/** @type {Promise<unknown>} */ p) => void pending.push(p), passThroughOnException() {} };
  const response = await worker.fetch(
    new Request(`${ORIGIN}${path}`, { redirect: "manual", ...init, headers }),
    env,
    ctx,
  );
  await Promise.all(pending.splice(0));
  return { status: response.status, headers: response.headers, text: await response.text() };
}
const post = (/** @type {string} */ path, /** @type {string} */ type, /** @type {string} */ body) =>
  visit(path, { method: "POST", body, headers: { "content-type": type, origin: ORIGIN, accept: "application/json" } });

const STATIC = ["/contact/", "/terms/", "/refunds/", "/privacy/", "/allergens/", "/brands/", "/orders"];

test("the whole shop is what visitors get until she switches", async () => {
  await popup("next", 30);
  const home = await visit("/");
  assert.equal(home.status, 200);
  assert.match(home.text, /href="\/shop"/);
  assert.doesNotMatch(home.text, /data-website/);
  assert.equal((await visit("/shop")).status, 200);
  for (const path of STATIC) assert.doesNotMatch((await visit(path)).text, /data-website/, path);
  const again = await visit("/", { headers: { "if-none-match": '"whole-shop"' } });
  assert.equal(again.status, 304, "a browser that has the page isn't sent it again");
});

test("with just the pop-up, the home page is the pop-up and the shop's pages lead to it", async () => {
  await popup("next", 30);
  await show("popup");
  const home = await visit("/");
  assert.equal(home.status, 200);
  assert.match(home.text, /<title>Pop-up next · Baked in Chelsea<\/title>/);
  assert.match(home.text, /<link rel="canonical" href="https:\/\/bakedinchelsea\.com\/">/);
  assert.match(home.text, /Slices only for this one\.<\/strong> Whole cakes are coming soon\./);
  assert.match(home.text, /Can I order a whole cake\?/);
  assert.match(home.text, /class="pop-cake"><img src="\/assets\/slices\/black-forest_s\.webp/, "photographed");
  assert.match(
    home.text,
    /class="pop-cake"><img src="\/assets\/slices\/the-vamp_s\.webp/,
    "one that isn't on the menu",
  );
  assert.doesNotMatch(home.text, /slices\/six/, "the group photo shows cakes this one won't have");
  assert.equal(home.headers.get("cache-control"), "no-cache");
  for (const path of ["/shop", "/shop/", "/shop/black-forest", "/shop?c=fruit", "/checkout", "/custom"]) {
    const { status, headers } = await visit(path);
    assert.deepEqual([status, headers.get("location")], [303, "/"], path);
  }
  assert.equal((await visit("/faq/")).headers.get("location"), "/#questions");
  assert.match(home.text, /id="questions"/, "where the menu's Questions goes");
});

test("the group photo shows only when the pop-up sells exactly the cakes in it", async () => {
  const named = (/** @type {string[]} */ names) =>
    names.map((name) => ({ slug: name.toLowerCase().replaceAll(" ", "-"), name, stock: 6 }));
  const six = [
    "The Vamp",
    "Black Forest",
    "Caramel Walnut",
    "Salted Caramel Popcorn",
    "Chocolate & Berries",
    "The Red Velvet",
  ];
  await popup("six", 30, { flavours: named(six) });
  assert.match((await visit("/popups/six")).text, /slices\/six\.webp/);
  await popup("five", 31, { flavours: named(six.slice(1)) });
  assert.doesNotMatch((await visit("/popups/five")).text, /slices\/six/);
  await popup("new", 32, { flavours: named([...six.slice(1), "Pistachio"]) });
  const other = (await visit("/popups/new")).text;
  assert.doesNotMatch(other, /slices\/six/);
  assert.match(other, /pop-cake--covered"><img src="\/assets\/art\/cakes\/covered\.svg/, "one we have no photo of");
});

test("every drawn cake has its drawings and its slice's photo", () => {
  const files = DRAWN.flatMap((cake) => [
    `art/cakes/${cake}.svg`,
    `art/cakes/${cake}-table.svg`,
    `art/pieces/${cake}.svg`,
    `slices/${cake}.webp`,
    `slices/${cake}_s.webp`,
  ]);
  for (const file of [...files, "slices/six.webp", "slices/six_s.webp"])
    assert.ok(existsSync(new URL(`assets/${file}`, SITE)), file);
});

test("every page that stays loses the shop's links and box, and keeps the ones the payment company asks for", async () => {
  await popup("next", 30);
  await show("popup");
  for (const path of ["/", ...STATIC, "/popups/next"]) {
    const { status, text, headers } = await visit(path, { headers: { "if-none-match": '"whole-shop"' } });
    assert.equal(status, 200, `${path} is sent afresh, not confirmed as the whole shop's copy`);
    assert.equal(headers.get("etag"), null, path);
    assert.match(text, /<html lang="en" data-website="popup">/, path);
    const frame = `${text.match(/<header class="nav"[\s\S]*?<\/header>/)?.[0]}${text.match(/<footer class="foot"[\s\S]*?<\/footer>/)?.[0]}`;
    assert.doesNotMatch(frame, /href="\/(shop|custom|checkout|faq|#)["/?]/, path);
    for (const link of ["/refunds/", "/privacy/", "/terms/", "/contact/", "/#questions"])
      assert.ok(frame.includes(`href="${link}"`), `${path} links to ${link}`);
    assert.doesNotMatch(text, /id="box"|shop\/shell\.js/, `${path} has no box`);
  }
  assert.match((await visit("/contact/")).text, /href="\/contact\/" aria-current="page"/);
});

test("files, the admin and answers for scripts are left as they are", async () => {
  await popup("next", 30);
  await show("popup");
  const css = await visit("/styles.css");
  assert.equal(css.headers.get("etag"), '"whole-shop"');
  assert.equal((await visit("/api/health")).status, 200);
  assert.equal((await visit("/api/days")).status, 200);
});

test("cakes can't be ordered or asked for while the shop is put away", async () => {
  await popup("next", 30);
  await show("popup");
  const order = await post("/api/orders", "application/json", "{}");
  assert.equal(order.status, 403);
  assert.match(JSON.parse(order.text).error, /only selling slices/);
  const custom = await post("/custom", "application/x-www-form-urlencoded", "name=A");
  assert.equal(custom.status, 403);
  assert.match(custom.text, /only selling slices/);
  await show("shop");
  const after = await post("/api/orders", "application/json", "{}");
  assert.doesNotMatch(after.text, /only selling slices/, "the shop answers for itself again at once");
});

test("the pop-up shown is the next one, then the last one until there's another", async () => {
  const now = new Date();
  await noPopups();
  const showing = async () => (await websiteNow(env.DB, now)).popup?.id;
  assert.equal(await showing(), undefined);
  await popup("older", -60);
  await popup("last", -30);
  assert.equal(await showing(), "last");
  await popup("later", 40);
  await popup("next", 10);
  assert.equal(await showing(), "next");
  await setPopupStatus(env.DB, "next", ["published"], "cancelled", now);
  assert.equal(await showing(), "later", "a cancelled one gives way to another that's on");
});

test("with no pop-up to show, visitors get the whole shop whatever she chose", async () => {
  await noPopups();
  await show("popup");
  assert.match((await visit("/")).text, /href="\/shop"/);
  assert.equal((await visit("/shop")).status, 200);
  assert.doesNotMatch((await post("/api/orders", "application/json", "{}")).text, /only selling slices/);
});

test("the static pages stay up without the database, and it's logged", async () => {
  await show("popup");
  env.DB = {
    prepare: () => ({ bind: () => ({}) }),
    batch: async () => {
      throw new Error("down");
    },
  };
  for (const path of ["/", "/contact/", "/refunds/"]) assert.equal((await visit(path)).status, 200, path);
  assert.ok(logs.some((line) => line.includes("website_unknown")));
  env.DATABASE_CLOSED = "1";
  logs = [];
  for (const path of ["/", "/contact/", "/orders"]) assert.equal((await visit(path)).status, 200, path);
  assert.equal((await visit("/shop")).status, 503);
  assert.ok(!logs.some((line) => line.includes("website_unknown")), "it isn't asked while it's closed");
});

test("the choice and the home page are kept at the edge, and dropped when she changes something", async (t) => {
  /** @type {Map<string, Response>} */
  const stored = new Map();
  const cache = {
    match: async (/** @type {URL} */ url) => stored.get(String(url))?.clone(),
    put: async (/** @type {URL} */ url, /** @type {Response} */ response) => void stored.set(String(url), response),
    delete: async (/** @type {URL} */ url) => stored.delete(String(url)),
  };
  Object.defineProperty(globalThis, "caches", { value: { default: cache }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, "caches"));

  await popup("next", 30);
  await show("popup");
  await visit("/");
  assert.equal(stored.size, 2);
  const { DB } = env;
  env.DB = new Proxy(DB, { get: () => assert.fail("a kept page reads nothing") });
  const kept = await visit("/?utm_source=instagram");
  assert.match(kept.text, /data-website="popup"/);
  assert.equal(kept.headers.get("cache-control"), "no-cache");
  env.DB = DB;
  await show("shop");
  assert.match((await visit("/")).text, /data-website/, "until it goes stale or is dropped");
  await forgetWebsite(env);
  assert.doesNotMatch((await visit("/")).text, /data-website/);
});

test("Marina switches it in Settings, once there's a pop-up to show", async () => {
  const h = adminHarness();
  await noPopups(h.db);
  assert.deepEqual((await loadSettings(h.ctx())).website, { shows: "shop", popup: null });
  assert.match(String((await setWebsite(h.ctx(), form({ website: "popup" }))).error), /Publish a pop-up first/);
  await popup("next", 30, {}, h.db);
  assert.equal(landed(await setWebsite(h.ctx(), form({ website: "popup" }))).search, "?m=website_popup");
  assert.deepEqual((await loadSettings(h.ctx())).website, { shows: "popup", popup: "Pop-up next" });
  assert.equal(landed(await setWebsite(h.ctx(), form({ website: "shop" }))).search, "?m=website_shop");
  assert.equal((await getSettings(h.db)).website, "shop");
});

test("saving the rest of Settings leaves the switch where it was", async () => {
  const h = adminHarness();
  await saveSettings(h.db, { ...DEFAULT_SETTINGS, website: "popup" });
  const { draft } = await loadSettings(h.ctx());
  const fields = Object.fromEntries(Object.entries(draft).filter(([, v]) => typeof v === "string"));
  await saveSettingsForm(h.ctx(), form(fields));
  assert.equal((await getSettings(h.db)).website, "popup");
});

test("Directions opens the link she pasted, or searches for what she typed", () => {
  const place = { venue: "Paolo Paolo @ The Five", area: "Damansara Heights" };
  for (const link of [
    "https://maps.app.goo.gl/AbC123",
    "https://www.google.com/maps/place/Paolo+Paolo/@3.15,101.66,17z",
    "https://www.google.com.my/maps?q=Paolo",
    "https://maps.google.com/?q=Paolo",
  ]) {
    assert.ok(isMapsLink(link), link);
    assert.equal(mapsUrl({ ...place, mapsQuery: link }), link);
  }
  for (const other of ["https://evil.example/maps", "https://google.com.evil.example/maps", "javascript:alert(1)"])
    assert.ok(!isMapsLink(other), other);
  assert.match(mapsUrl({ ...place, mapsQuery: "Paolo Paolo The Five" }), /query=Paolo%20Paolo%20The%20Five$/);
  assert.match(mapsUrl({ ...place, mapsQuery: "" }), /query=Paolo%20Paolo%20%40%20The%20Five%20Damansara%20Heights$/);
});

test("the date opens the calendars and the place opens its map, each a link that works alone", async () => {
  await popup("next", 30, { title: "Slices, & more", mapsQuery: "Paolo Paolo The Five" });
  const { text } = await visit("/popups/next");
  assert.match(text, /<a class="pop-fact" href="\/popups\/next\/calendar\.ics" data-sheet="sheet-when"/);
  assert.match(
    text,
    /<a class="pop-fact" href="https:\/\/www\.google\.com\/maps\/search[^"]+" data-sheet="sheet-where"/,
  );
  assert.match(
    text,
    /<template id="sheet-where"[\s\S]*<iframe [^>]*src="https:\/\/www\.google\.com\/maps\?q=Paolo%20Paolo%20The%20Five&amp;output=embed"/,
  );
  assert.match(text, /src="\/assets\/venues\/paolo-paolo\.webp"/, "the venue's own logo");
  const google = text.match(/https:\/\/calendar\.google\.com[^"]+/)?.[0].replaceAll("&amp;", "&") ?? "";
  assert.equal(new URL(google).searchParams.get("text"), "Baked in Chelsea · Slices, & more");
  assert.match(new URL(google).searchParams.get("dates") ?? "", /^\d{8}T\d{6}Z\/\d{8}T\d{6}Z$/);

  const file = await visit("/popups/next/calendar.ics");
  assert.match(file.headers.get("content-type") ?? "", /^text\/calendar/);
  assert.match(file.text, /SUMMARY:Baked in Chelsea · Slices\\, & more/);
  await setPopupStatus(env.DB, "next", ["published"], "cancelled", new Date());
  assert.equal((await visit("/popups/next/calendar.ics")).status, 404);
  const off = await visit("/popups/next");
  assert.doesNotMatch(off.text, /data-sheet|calendar\.ics/, "nothing to save once it's off");
});

test("a venue's logo shows only for that venue, and its file is there", () => {
  assert.equal(venueLogo("Telawi Street Market"), "");
  assert.equal(venueLogo("Paolo Paolos"), "");
  const logo = venueLogo(" paolo paolo @ The Five");
  assert.ok(logo && existsSync(new URL(`.${logo}`, SITE)));
});

test("a pasted link still shows a map, of the venue", () => {
  const p = { venue: "The Row", area: "Kuala Lumpur" };
  const at = (/** @type {string} */ mapsQuery) => new URL(mapEmbedUrl({ ...p, mapsQuery })).searchParams.get("q");
  assert.equal(at("https://maps.app.goo.gl/AbC123"), "The Row Kuala Lumpur");
  assert.equal(at(""), "The Row Kuala Lumpur");
  assert.equal(at("The Row KL"), "The Row KL");
});

test("the pop-up's form keeps a whole Google Maps link and refuses one it can't use", () => {
  const saved = (/** @type {string} */ typed) => {
    const { errors, fields } = parsePopupForm(
      (key) => (key === "mapsQuery" ? typed : ""),
      () => [],
    );
    return { error: errors.mapsQuery, kept: fields?.mapsQuery };
  };
  const long = `https://www.google.com/maps/place/${"x".repeat(400)}`;
  assert.equal(saved(long).error, undefined);
  assert.match(String(saved(`${long}${"x".repeat(700)}`).error), /too long/);
  assert.match(String(saved("https://waze.com/ul/abc").error), /Google Maps/);
  assert.equal(saved("maps.app.goo.gl/AbC").error, undefined);
  assert.equal(saved("Paolo Paolo The Five").error, undefined);
});
