import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { forgetDevice, remembers, savedPass } from "../site/js/app/forget.js";
import { LAUNCH_SCREENS, PWA_HEAD } from "../site/js/app/head.js";
import {
  countVisit,
  installOffer,
  installPlatform,
  loadMemory,
  parseMemory,
  updateMemory,
} from "../site/js/app/install.js";
import {
  forgetOrders,
  KEEP_DAYS,
  loadOrders,
  ORDERS_MAX,
  orderLink,
  parseOrders,
  remember,
  saveOrder,
  summarise,
  todayInKL,
} from "../site/js/app/orders.js";
import { STATIC_PAGES } from "../tools/page-frame.mjs";
import { shell } from "../worker/shop/layout.js";

const site = new URL("../site/", import.meta.url);
const read = (/** @type {string} */ path) => readFileSync(new URL(path, site), "utf8");

/** A localStorage stand-in; `broken` throws on every call, as Safari's private mode once did. */
function memoryStorage(broken = false) {
  const data = new Map();
  const guard = () => {
    if (broken) throw new Error("blocked");
  };
  return {
    getItem: (/** @type {string} */ k) => {
      guard();
      return data.get(k) ?? null;
    },
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => {
      guard();
      data.set(k, String(v));
    },
    removeItem: (/** @type {string} */ k) => {
      guard();
      data.delete(k);
    },
    keys: () => data.keys(),
  };
}

const KEY = "ABCDEFGHJKMNPQRSTUVWXYZ2";
const order = (/** @type {string} */ id, /** @type {string} */ date, summary = "1 × Black Forest") => ({
  id,
  url: `/order/${id}?k=${KEY}`,
  date,
  summary,
  status: "",
});

/* ---------- My orders ---------- */

test("an order link is built only from a real order id and access key", () => {
  assert.equal(orderLink("BIC-7K2M9Q", KEY), `/order/BIC-7K2M9Q?k=${KEY}`);
  assert.equal(orderLink("BIC-7K2M9Q", "short"), null);
  assert.equal(orderLink("BIC-7K2M9Q", `${KEY}&x=1`), null);
  assert.equal(orderLink("REQ-7K2M9Q", KEY), null);
  assert.equal(orderLink("javascript:alert(1)", KEY), null);
});

test("stored orders are parsed defensively: bad links, mismatched ids and junk are dropped", () => {
  const today = "2026-12-05";
  const list = parseOrders(
    [
      order("BIC-AAAAAA", "2026-12-10"),
      { ...order("BIC-BBBBBB", "2026-12-11"), url: "javascript:alert(1)" },
      { ...order("BIC-CCCCCC", "2026-12-11"), url: `/order/BIC-DDDDDD?k=${KEY}` },
      { ...order("BIC-EEEEEE", "2026-12-11"), url: `https://evil.example/order/BIC-EEEEEE?k=${KEY}` },
      { ...order("BIC-FFFFFF", "12/11/2026") },
      { ...order("BIC-JJJJJJ", "2026-13-45") },
      { ...order("BIC-KKKKKK", "2026-12-13"), status: "<b>" },
      "BIC-GGGGGG",
      null,
      { ...order("BIC-HHHHHH", "2026-12-12"), summary: "x".repeat(500) },
    ],
    today,
  );
  assert.deepEqual(
    list.map((o) => o.id),
    ["BIC-KKKKKK", "BIC-HHHHHH", "BIC-AAAAAA"],
  );
  assert.equal(list[0].status, "", "an unknown status is dropped, the order kept");
  assert.equal(parseOrders([{ ...order("BIC-AAAAAA", "2026-12-10"), status: "paid" }], today)[0].status, "paid");
  assert.equal(list[1].summary.length, 120);
  assert.deepEqual(parseOrders({ not: "a list" }, today), []);
});

test("remembering an order replaces its old entry, keeps the newest day first, and caps the list", () => {
  let list = remember([], order("BIC-AAAAAA", "2026-12-10"));
  list = remember(list, order("BIC-BBBBBB", "2026-12-20"));
  list = remember(list, order("BIC-AAAAAA", "2026-12-10", "2 × Pandan"));
  assert.deepEqual(
    list.map((o) => [o.id, o.summary]),
    [
      ["BIC-BBBBBB", "1 × Black Forest"],
      ["BIC-AAAAAA", "2 × Pandan"],
    ],
  );
  for (let i = 0; i < 30; i++)
    list = remember(list, order(`BIC-${String(i).padStart(6, "2")}`, `2027-01-${String(i + 1).padStart(2, "0")}`));
  assert.equal(list.length, ORDERS_MAX);
  assert.equal(list[0].date, "2027-01-30");
});

test("orders collected long ago fall off the list", () => {
  const list = parseOrders([order("BIC-AAAAAA", "2026-08-01"), order("BIC-BBBBBB", "2026-09-10")], "2026-12-05");
  assert.equal(KEEP_DAYS, 90);
  assert.deepEqual(
    list.map((o) => o.id),
    ["BIC-BBBBBB"],
  );
});

test("saving, loading and forgetting go through storage, and a broken storage never throws", () => {
  const storage = memoryStorage();
  const date = todayInKL();
  saveOrder(storage, order("BIC-AAAAAA", date));
  saveOrder(storage, { ...order("BIC-BBBBBB", date), url: "/admin" });
  assert.deepEqual(
    loadOrders(storage).map((o) => o.id),
    ["BIC-AAAAAA"],
  );
  forgetOrders(storage);
  assert.deepEqual(loadOrders(storage), []);
  const broken = memoryStorage(true);
  assert.doesNotThrow(() => saveOrder(broken, order("BIC-AAAAAA", date)));
  assert.deepEqual(loadOrders(broken), []);
  assert.doesNotThrow(() => forgetOrders(broken));
  assert.deepEqual(loadOrders(undefined), []);
});

test("forgetting the device leaves nothing of the customer, and a broken storage never throws", async () => {
  const [local, session] = [memoryStorage(), memoryStorage()];
  assert.equal(remembers(local), false);
  saveOrder(local, order("BIC-AAAAAA", todayInKL()));
  for (const key of ["bic.details", "bic.box", "bic.placed", "bic.paying", "bic.waitlist.joined"])
    local.setItem(key, "{}");
  for (const key of ["bic.checkout", "bic.preorder", "bic.waitlist"]) session.setItem(key, "{}");
  local.setItem("bic.install", "{}");
  const saved = new Set(["bic-pass-v1", "bic-img"]);
  const caches = {
    has: async (/** @type {string} */ name) => saved.has(name),
    delete: async (/** @type {string} */ name) => saved.delete(name),
  };
  assert.equal(remembers(local), true);
  assert.equal(await savedPass(caches), true);
  await forgetDevice({ local, session, caches });
  assert.equal(remembers(local), false);
  assert.equal(await savedPass(caches), false);
  assert.deepEqual([...local.keys()], ["bic.install"], "whether the app is installed says nothing about anyone");
  assert.deepEqual([...session.keys()], []);
  assert.deepEqual([...saved], ["bic-img"]);
  const broken = memoryStorage(true);
  await assert.doesNotReject(() => forgetDevice({ local: broken, session: broken }));
  assert.equal(remembers(broken), false);
});

test("every key this site stores about a customer is one that forgetting the device removes", () => {
  const forget = read("js/app/forget.js");
  const stored = ["box", "details", "waitlist"].flatMap((name) =>
    [...read(`js/shop/${name}.js`).matchAll(/"(bic\.[a-z.]+)"/g)].map((m) => m[1]),
  );
  assert.ok(stored.length >= 8);
  for (const key of stored) assert.ok(forget.includes(`"${key}"`), key);
  assert.ok(forget.includes(read("js/shop/pass.js").match(/CACHE = ("[^"]+")/)?.[1] ?? "none"), "the saved passes");
});

test("the summary names each cake once with its quantity", () => {
  assert.equal(
    summarise([
      { qty: 2, name: "Black Forest" },
      { qty: 1, name: "Pandan Gula Melaka" },
    ]),
    "2 × Black Forest, 1 × Pandan Gula Melaka",
  );
  assert.equal(summarise(Array.from({ length: 20 }, () => ({ qty: 1, name: "Chocolate Fudge" }))).length, 120);
});

/* ---------- install prompt ---------- */

const memory = (/** @type {Partial<import("../site/js/app/install.js").InstallMemory>} */ m = {}) => ({
  visits: 1,
  dismissed: false,
  installed: false,
  ...m,
});

test("the install offer never shows on a first visit while browsing, and shows from the second", () => {
  const base = {
    standalone: false,
    platform: /** @type {const} */ ("prompt"),
    moment: /** @type {const} */ ("browse"),
  };
  assert.equal(installOffer({ ...base, memory: memory({ visits: 1 }) }), null);
  assert.equal(installOffer({ ...base, memory: memory({ visits: 2 }) }), "prompt");
  assert.equal(installOffer({ ...base, platform: "ios", memory: memory({ visits: 3 }) }), "ios");
});

test("a paid order is a moment to offer it, even on the first visit", () => {
  const offer = installOffer({
    standalone: false,
    platform: "ios",
    moment: "paid-order",
    memory: memory({ visits: 1 }),
  });
  assert.equal(offer, "ios");
});

test("the install offer never shows once dismissed or installed, inside the app, or where it can't work", () => {
  const base = {
    standalone: false,
    platform: /** @type {const} */ ("prompt"),
    moment: /** @type {const} */ ("paid-order"),
  };
  assert.equal(installOffer({ ...base, memory: memory({ dismissed: true }) }), null);
  assert.equal(installOffer({ ...base, memory: memory({ installed: true }) }), null);
  assert.equal(installOffer({ ...base, standalone: true, memory: memory() }), null);
  assert.equal(installOffer({ ...base, platform: "none", memory: memory({ visits: 9 }) }), null);
});

test("only iOS Safari gets the Add to Home Screen how-to; in-app and other iOS browsers get nothing", () => {
  const ua = {
    safari:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
    chromeIos:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
    instagram:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101",
    facebook:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0.0.38.109] Safari/604.1",
    chromeMac:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    android:
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  };
  const p = (/** @type {string} */ userAgent, maxTouchPoints = 5, hasPrompt = false) =>
    installPlatform({ userAgent, maxTouchPoints, hasPrompt });
  assert.equal(p(ua.safari), "ios");
  assert.equal(p(ua.ipad, 5), "ios");
  assert.equal(p(ua.ipad, 0), "none", "a real Mac");
  assert.equal(p(ua.chromeMac, 5), "none", "Chrome on a touchscreen");
  assert.equal(p(ua.chromeIos), "none");
  assert.equal(p(ua.instagram), "none");
  assert.equal(p(ua.facebook), "none");
  assert.equal(p(ua.android), "none");
  assert.equal(p(ua.android, 5, true), "prompt");
});

test("visits count once per browsing session, and dismissal is remembered", () => {
  const local = memoryStorage();
  let session = memoryStorage();
  assert.equal(countVisit(local, session).visits, 1);
  assert.equal(countVisit(local, session).visits, 1);
  session = memoryStorage();
  assert.equal(countVisit(local, session).visits, 2);
  updateMemory(local, { dismissed: true });
  assert.deepEqual(loadMemory(local), { visits: 2, dismissed: true, installed: false });
  assert.deepEqual(parseMemory({ visits: "9", dismissed: "yes" }), { visits: 0, dismissed: false, installed: false });
  assert.doesNotThrow(() => countVisit(memoryStorage(true), memoryStorage(true)));
  assert.equal(countVisit(local, undefined).visits, 2, "without session storage, page views aren't visits");
});

/* ---------- heads and app pages ---------- */

test("every customer page carries the same installed-app head, once", () => {
  const shop = String(shell({ title: "", description: "", body: "", url: new URL("https://bakedinchelsea.com/shop") }));
  const icons = (/** @type {string} */ html) => html.match(/<link rel="(?:icon|apple-touch-icon)"[^>]*>/g);
  const brand = (/** @type {string} */ html) =>
    html.match(/<a class="nav__brand"[^>]*>([\s\S]*?)<\/a>/)?.[1].replace(/\s+/g, " ");
  for (const [name, html] of [["shell()", shop], ...STATIC_PAGES.map((p) => [p, read(p)])]) {
    const head = html.slice(0, html.indexOf("</head>"));
    assert.equal(head.split(PWA_HEAD).length, 2, `${name} lacks the PWA head`);
    assert.equal(head.match(/rel="manifest"/g)?.length, 1, `${name} manifest links`);
    assert.equal(head.match(/name="apple-mobile-web-app-title"/g)?.length, 1, `${name} home-screen titles`);
    assert.deepEqual(icons(head), icons(shop), `${name} icon links differ from the shop's`);
    // The offline and 404 pages have the logo alone: offline, a menu would mostly lead to pages that can't load, and a
    // static 404 can't know whether the shop is put away.
    if (!["offline.html", "404.html"].includes(name))
      assert.equal(brand(html), brand(shop), `${name} header logo differs from the shop's`);
    assert.ok(head.lastIndexOf('rel="stylesheet"') < head.indexOf("/app.css") + 1, `${name}: app.css loads last`);
  }
});

test("the manifest's icons and the iOS launch screens exist at the sizes they claim", () => {
  /** Pixel size from a PNG's IHDR, a lossy WebP's VP8 frame header, or an extended WebP's canvas. @param {string} path */
  const size = (path) => {
    const file = readFileSync(new URL(path.slice(1), site));
    const chunk = file.toString("ascii", 12, 16);
    if (chunk === "VP8 ") return `${file.readUInt16LE(26) & 0x3fff}x${file.readUInt16LE(28) & 0x3fff}`;
    if (chunk === "VP8X") return `${file.readUIntLE(24, 3) + 1}x${file.readUIntLE(27, 3) + 1}`;
    return `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`;
  };

  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.short_name.length <= 12, true, "short_name fits under a home-screen icon");
  for (const icon of manifest.icons) assert.equal(size(icon.src), icon.sizes, icon.src);
  for (const purpose of ["any", "maskable", "monochrome"]) {
    assert.ok(
      manifest.icons.some((/** @type {{ purpose: string }} */ i) => i.purpose === purpose),
      purpose,
    );
  }
  assert.deepEqual(
    new Set(manifest.screenshots.map((/** @type {{ form_factor: string }} */ s) => s.form_factor)),
    new Set(["narrow", "wide"]),
  );
  for (const shot of manifest.screenshots) assert.equal(size(shot.src), shot.sizes, shot.src);
  assert.equal(size("/assets/apple-touch-icon.png"), "180x180");
  for (const [w, h, r] of LAUNCH_SCREENS)
    assert.equal(size(`/assets/icons/launch-${w}x${h}@${r}x.png`), `${w * r}x${h * r}`);
});

test("My orders and the offline page link only to pages that exist", () => {
  for (const page of ["orders.html", "offline.html"]) {
    const html = read(page);
    for (const [, href] of html.matchAll(/\s(?:href|src)="(\/[^"#]*)"/g)) {
      const path = href.split("?")[0];
      const served =
        ["/shop", "/custom", "/checkout", "/orders", "/account", "/"].includes(path) ||
        existsSync(new URL(path.endsWith("/") ? `${path.slice(1)}index.html` : path.slice(1), site));
      assert.ok(served, `${page}: ${href}`);
    }
    assert.match(html, /<meta name="robots" content="noindex">/);
  }
});
