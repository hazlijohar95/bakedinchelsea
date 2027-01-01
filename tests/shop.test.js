import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import {
  addLine,
  boxTotals,
  clearIfPlaced,
  DAY_MAX,
  LINES_MAX,
  loadBox,
  MESSAGE_MAX,
  markPlaced,
  parseBox,
  placedOrder,
  QTY_MAX,
  reprice,
  rm,
  saveBox,
  setQty,
  toCartLines,
} from "../site/js/shop/box.js";
import { daysFor, monthGrid, monthsOf } from "../site/js/shop/calendar.js";
import {
  detailsError,
  forgetDetails,
  forgetTyped,
  loadDetails,
  loadDraft,
  loadHold,
  loadPaying,
  loadPreorder,
  saveDetails,
  saveDraft,
  savePaying,
  savePreorder,
} from "../site/js/shop/details.js";
import { suggestEmail } from "../site/js/shop/email-hint.js";
import { localDb } from "../tools/local-db.mjs";
import { getOrder, insertOrderIfRoom, moveOrder } from "../worker/db/orders.js";
import { saveSettings } from "../worker/db/settings.js";
import * as catalog from "../worker/domain/catalog.js";
import { rm as serverRm } from "../worker/domain/money.js";
import { priceCart, UNPAID_CAKES_PER_DAY } from "../worker/domain/order.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { isEmail, mailto, normalisePhone } from "../worker/http.js";
import { sameSecret } from "../worker/security/secrets.js";
import { cakeCard } from "../worker/shop/menu.js";
import { orderStage } from "../worker/shop/order.js";
import { forgetShopPages, matchRoute, shopRoutes } from "../worker/shop/routes.js";

/** @returns {import("../site/js/shop/box.js").BoxLine} */
const line = (over = {}) => ({
  slug: "black-forest",
  size: "8in",
  qty: 1,
  message: "",
  name: "Black Forest",
  sizeLabel: '8"',
  unitPriceSen: 17800,
  image: "08_november17",
  ...over,
});

/** A Storage whose every call throws, like Safari private mode used to. */
const hostile = /** @type {Storage} */ (
  /** @type {unknown} */ ({
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("denied");
    },
    removeItem() {
      throw new Error("denied");
    },
  })
);

function memoryStorage() {
  const map = new Map();
  return /** @type {Storage} */ (
    /** @type {unknown} */ ({
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    })
  );
}

test("the browser's price format matches the server's", () => {
  for (const sen of [0, 1, 50, 1000, 16800, 16850, 24805, 120000, 1234567]) assert.equal(rm(sen), serverRm(sen));
});

test("the box's limits match what checkout accepts", () => {
  assert.equal(QTY_MAX, catalog.QTY_MAX);
  assert.equal(MESSAGE_MAX, catalog.MESSAGE_MAX);
  assert.equal(DAY_MAX, UNPAID_CAKES_PER_DAY);
  const product = {
    ...line(),
    tagline: "",
    description: "",
    collection: "chocolate",
    images: [],
    inside: "",
    allergens: "",
    active: true,
    sort: 0,
    prices: { "8in": 17800 },
  };
  const products = new Map([["black-forest", /** @type {catalog.Product} */ (product)]]);
  const lines = (n) => Array.from({ length: n }, () => ({ slug: "black-forest", size: "8in", qty: 1 }));
  assert.equal(priceCart(lines(LINES_MAX), products, DEFAULT_SETTINGS).ok, true);
  assert.equal(priceCart(lines(LINES_MAX + 1), products, DEFAULT_SETTINGS).ok, false);
});

test("adding the same cake, size and message merges lines, and past the maximum says so", () => {
  let result = addLine([], line({ qty: 3 }));
  assert.ok(result.ok);
  const refused = addLine(result.lines, line({ qty: 3 }));
  assert.ok(!refused.ok);
  assert.match(refused.error, /up to 5 of the same cake, and your box already has 3/);
  result = addLine(result.lines, line({ qty: 2 }));
  assert.ok(result.ok);
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].qty, QTY_MAX);
  const withPlaque = addLine(result.lines, line({ message: "  Happy   30th " }));
  assert.ok(withPlaque.ok);
  assert.equal(withPlaque.lines.length, 2);
  assert.equal(withPlaque.lines[1].message, "Happy 30th");
});

test("a full box refuses a new line but still takes more of an existing one", () => {
  let lines = [];
  for (let i = 0; i < LINES_MAX; i++) {
    const r = addLine(lines, line({ message: `cake ${i}` }));
    assert.ok(r.ok);
    lines = r.lines;
  }
  const refused = addLine(lines, line({ message: "one more" }));
  assert.equal(refused.ok, false);
  assert.equal(addLine(lines, line({ message: "cake 0" })).ok, true);
});

test("totals, quantity changes and the order payload", () => {
  const lines = [line({ qty: 2 }), line({ size: "9in", unitPriceSen: 26800, message: "Hi" })];
  assert.deepEqual(boxTotals(lines), { cakes: 3, subtotalSen: 2 * 17800 + 26800 });
  assert.equal(setQty(lines, "black-forest|8in|", 99)[0].qty, QTY_MAX);
  assert.equal(setQty(lines, "black-forest|8in|", 0)[0].qty, 1);
  assert.deepEqual(toCartLines(lines), [
    { slug: "black-forest", size: "8in", qty: 2, message: "" },
    { slug: "black-forest", size: "9in", qty: 1, message: "Hi" },
  ]);
});

test("a box takes the shop's prices of now, line by line", () => {
  const lines = [line({ qty: 2 }), line({ message: "Hi", unitPriceSen: 18800 }), line({ slug: "mango-cream" })];
  const prices = [
    { slug: "black-forest", size: "8in", message: "", unitPriceSen: 19800 },
    { slug: "black-forest", size: "8in", message: "Hi", unitPriceSen: 20800 },
  ];
  assert.deepEqual(
    reprice(lines, prices).map((l) => [l.qty, l.unitPriceSen]),
    [
      [2, 19800],
      [1, 20800],
      [1, 17800],
    ],
  );
});

test("a corrupted or tampered box loads as only its valid lines", () => {
  assert.deepEqual(parseBox("nope"), []);
  const parsed = parseBox([null, { slug: "x" }, { ...line(), qty: 40, extra: "<script>" }, { ...line(), qty: -1 }]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].qty, QTY_MAX);
  assert.equal("extra" in parsed[0], false);
});

test("the box works without storage and survives storage that throws", () => {
  assert.deepEqual(loadBox(undefined), []);
  assert.deepEqual(loadBox(hostile), []);
  assert.doesNotThrow(() => saveBox(hostile, [line()]));
  assert.doesNotThrow(() => markPlaced(hostile, "BIC-AAAAAA"));
  assert.equal(clearIfPlaced(hostile, "BIC-AAAAAA"), false);
});

test("a paid order page empties only the box that became that order", () => {
  const storage = memoryStorage();
  saveBox(storage, [line()]);
  markPlaced(storage, "BIC-AAAAAA");
  assert.equal(clearIfPlaced(storage, "BIC-BBBBBB"), false);
  assert.equal(placedOrder(storage), "BIC-AAAAAA");
  assert.equal(loadBox(storage).length, 1);
  assert.equal(clearIfPlaced(storage, "BIC-AAAAAA"), true);
  assert.deepEqual(loadBox(storage), []);
  assert.equal(placedOrder(storage), null, "so checkout knows to start the next one afresh");
  saveBox(storage, [line()]);
  assert.equal(clearIfPlaced(storage, "BIC-AAAAAA"), false, "revisiting the order later leaves a new box alone");
});

test("checkout's details checks agree with the server's", () => {
  assert.equal(detailsError("name", "  "), "Add your name.");
  assert.equal(detailsError("name", "Mia"), "");
  for (const email of ["mia@gmail.com", "a.b+c@sub.example.my", "a@b", "a b@c.com", "mia@", "a@b.my?cc=x@y.my", ""]) {
    assert.equal(detailsError("email", email) === "", isEmail(email), email);
  }
  for (const phone of [
    "012 345 6789",
    "+60 12-345 6789",
    "0123456789",
    "+447911123456",
    "12345",
    "",
    "12 345 6789",
    "0060123456789",
    "65 9123 4567",
  ]) {
    assert.equal(detailsError("phone", phone) === "", normalisePhone(phone) !== null, phone);
  }
});

test("a slip in a common email domain is caught, and real domains are left alone", () => {
  assert.equal(suggestEmail("mia@gmial.com"), "mia@gmail.com");
  assert.equal(suggestEmail("Mia.Tan@Gmail.con"), "Mia.Tan@gmail.com");
  assert.equal(suggestEmail("mia@hotmial.com"), "mia@hotmail.com");
  assert.equal(suggestEmail("mia@yahoo.com.mu"), "mia@yahoo.com.my");
  assert.equal(suggestEmail("mia@gmail.com"), null);
  assert.equal(suggestEmail("mia@cynco.io"), null);
  assert.equal(suggestEmail("mia@company.com.my"), null);
  assert.equal(suggestEmail("not an email"), null);
});

test("an email address can't add anything to a mailto: link", () => {
  for (const email of ["a@b.my?bcc=c@d.my", "a@b.my&body=x", "a%0A@b.my"]) assert.equal(isEmail(email), false, email);
  assert.equal(mailto("mia+cake@gmail.com"), "mailto:mia%2Bcake@gmail.com");
  assert.equal(mailto("a@b.my?bcc=c@d.my"), "mailto:a@b.my%3Fbcc%3Dc@d.my");
  assert.equal(mailto("a@b.my", { subject: "Hi & bye", body: "x" }), "mailto:a@b.my?subject=Hi%20%26%20bye&body=x");
});

test("details are remembered after an order and forgotten on request; the draft survives bad storage", () => {
  const storage = memoryStorage();
  assert.equal(loadDetails(storage), null);
  saveDetails(storage, { name: "Mia", email: "mia@gmail.com", phone: "0123456789" });
  assert.deepEqual(loadDetails(storage), { name: "Mia", email: "mia@gmail.com", phone: "0123456789" });
  forgetDetails(storage);
  assert.equal(loadDetails(storage), null);
  saveDraft(storage, {
    date: "2026-12-20",
    slot: "11-13",
    name: "Mia",
    email: "m@x.my",
    phone: "012",
    note: "hi",
    placed: "BIC-AAAAAA",
  });
  savePreorder(storage, {
    popupId: "p1",
    lines: [{ slug: "a", qty: 1 }],
    windowId: "w",
    name: "Mia",
    email: "m@x.my",
    phone: "012",
  });
  forgetTyped(storage);
  const gone = { name: "", email: "", phone: "" };
  assert.deepEqual(loadDraft(storage), {
    date: "2026-12-20",
    slot: "11-13",
    note: "hi",
    placed: "BIC-AAAAAA",
    ...gone,
  });
  assert.deepEqual(loadPreorder(storage, "p1"), {
    popupId: "p1",
    lines: [{ slug: "a", qty: 1 }],
    windowId: "w",
    ...gone,
  });
  storage.setItem("bic.details", "{not json");
  assert.equal(loadDetails(storage), null);

  const empty = { date: "", slot: "", name: "", email: "", phone: "", note: "", placed: "" };
  assert.deepEqual(loadDraft(hostile), empty);
  assert.deepEqual(loadDraft(undefined), empty);
  saveDraft(hostile, { ...empty, name: "Mia" });
  saveDraft(storage, { ...empty, date: "2026-12-12", slot: "11-13", note: "No nuts" });
  assert.deepEqual(loadDraft(storage), { ...empty, date: "2026-12-12", slot: "11-13", note: "No nuts" });
  storage.setItem("bic.checkout", JSON.stringify({ date: "12/12/2026", slot: 4 }));
  assert.deepEqual(loadDraft(storage), empty, "a malformed draft starts afresh");
  saveDraft(storage, null);
  assert.equal(storage.getItem("bic.checkout"), null);
});

test("an unpaid checkout's own cakes stay free for whoever holds them, until the hold ends", () => {
  const storage = memoryStorage();
  const now = new Date("2026-12-09T04:00:00Z");
  const hold = { date: "2026-12-12", cakes: 4, until: "2026-12-09T04:20:00.000Z" };
  savePaying(storage, "cakes", { id: "BIC-AAAAAA", key: "k", hold });
  assert.deepEqual(loadPaying(storage, "cakes"), { id: "BIC-AAAAAA", key: "k" });
  assert.deepEqual(loadHold(storage, "cakes", now), hold);
  assert.equal(loadHold(storage, "popup-02", now), null);
  assert.equal(loadHold(storage, "cakes", new Date(hold.until)), null);

  /** @type {import("../site/js/shop/calendar.js").Day[]} */
  const days = [
    { date: "2026-12-11", status: "full", remaining: 0 },
    { date: "2026-12-12", status: "full", remaining: 0 },
    { date: "2026-12-13", status: "open", remaining: 12 },
    { date: "2026-12-14", status: "closed", remaining: 0 },
  ];
  const seen = (own) => daysFor(days, own).map((d) => `${d.status} ${d.remaining}`);
  assert.deepEqual(seen(hold), ["full 0", "open 4", `open ${DAY_MAX}`, "closed 0"]);
  assert.deepEqual(seen({ ...hold, date: "2026-12-14" }), ["full 0", "full 0", `open ${DAY_MAX}`, "closed 0"]);
  assert.deepEqual(seen(null), ["full 0", "full 0", `open ${DAY_MAX}`, "closed 0"]);

  savePaying(storage, "popup-02", { id: "BIC-BBBBBB", key: "k" });
  assert.equal(loadHold(storage, "popup-02", now), null, "a pop-up's checkout says nothing of a day");
  savePaying(storage, "cakes", null);
  assert.equal(loadPaying(storage, "popup-02"), null);
  assert.equal(loadHold(hostile, "cakes", now), null);
});

test("a pop-up pre-order is kept for its own pop-up only, and a bad one starts afresh", () => {
  const storage = memoryStorage();
  const draft = {
    popupId: "popup-02",
    lines: [{ slug: "mango", qty: 2 }],
    windowId: "15",
    name: "Mia",
    email: "mia@gmail.com",
    phone: "0123456789",
  };
  assert.equal(loadPreorder(storage, "popup-02"), null);
  savePreorder(storage, draft);
  assert.deepEqual(loadPreorder(storage, "popup-02"), draft);
  assert.equal(loadPreorder(storage, "popup-03"), null, "another pop-up's choice isn't put back");

  storage.setItem(
    "bic.preorder",
    JSON.stringify({
      popupId: "popup-02",
      lines: [{ slug: "mango", qty: 1.5 }, { slug: 3, qty: 1 }, "x", { slug: "ube", qty: 99 }],
    }),
  );
  assert.deepEqual(loadPreorder(storage, "popup-02"), {
    popupId: "popup-02",
    lines: [{ slug: "ube", qty: 20 }],
    windowId: "",
    name: "",
    email: "",
    phone: "",
  });
  storage.setItem("bic.preorder", "{not json");
  assert.equal(loadPreorder(storage, "popup-02"), null);
  assert.equal(loadPreorder(hostile, "popup-02"), null);
  savePreorder(hostile, draft);
  savePreorder(storage, null);
  assert.equal(storage.getItem("bic.preorder"), null);
});

test("a checkout waiting to be paid is kept for its own sale, and forgotten once it isn't waiting", () => {
  const storage = memoryStorage();
  savePaying(storage, "popup-02", { id: "BIC-ABC234", key: "secret" });
  assert.deepEqual(loadPaying(storage, "popup-02"), { id: "BIC-ABC234", key: "secret" });
  assert.equal(loadPaying(storage, "cakes"), null);
  savePaying(storage, "popup-02", null);
  assert.equal(loadPaying(storage, "popup-02"), null);
});

test("the calendar starts weeks on Monday and marks days the box won't fit", () => {
  const days = new Map([
    ["2026-12-09", { date: "2026-12-09", status: "open", remaining: 6 }],
    ["2026-12-10", { date: "2026-12-10", status: "open", remaining: 1 }],
    ["2026-12-11", { date: "2026-12-11", status: "full", remaining: 0 }],
  ]);
  const weeks = monthGrid("2026-12", days, 2);
  assert.equal(weeks[0][0], null, "1 December 2026 is a Tuesday");
  assert.equal(weeks[0][1]?.date, "2026-12-01");
  assert.ok(weeks.every((w) => w.length === 7));
  const cells = weeks.flat().filter((c) => c !== null);
  assert.equal(cells.length, 31);
  const status = Object.fromEntries(cells.map((c) => [c.date, c.status]));
  assert.equal(status["2026-12-09"], "open");
  assert.equal(status["2026-12-10"], "short");
  assert.equal(status["2026-12-11"], "full");
  assert.equal(status["2026-12-12"], "closed", "outside the API range");
  assert.deepEqual(
    monthsOf([
      { date: "2026-12-30", status: "open", remaining: 1 },
      { date: "2027-02-01", status: "open", remaining: 1 },
    ]),
    ["2026-12", "2027-01", "2027-02"],
  );
});

test("routes match only the storefront's paths and methods", () => {
  assert.deepEqual(matchRoute("GET", "/shop"), { page: "menu" });
  assert.deepEqual(matchRoute("GET", "/shop/black-forest"), { page: "cake", slug: "black-forest" });
  assert.deepEqual(matchRoute("GET", "/checkout"), { page: "checkout" });
  assert.deepEqual(matchRoute("GET", "/order/BIC-AB2CD3"), { page: "order", id: "BIC-AB2CD3" });
  assert.deepEqual(matchRoute("POST", "/custom"), { page: "custom-post" });
  assert.equal(matchRoute("GET", "/order/BIC-AB2CD3/return"), null, "orders.js owns the return route");
  assert.equal(matchRoute("POST", "/shop"), null);
  assert.equal(matchRoute("GET", "/shop/Black Forest"), null);
  assert.equal(matchRoute("GET", "/api/days"), null);
  assert.equal(matchRoute("GET", "/"), null);
});

test("secrets compare only when equal", () => {
  assert.equal(sameSecret("ABC", "ABC"), true);
  assert.equal(sameSecret("ABC", "ABD"), false);
  assert.equal(sameSecret("", ""), false);
  assert.equal(sameSecret("ABC", "ABCD"), false);
});

test("cards escape whatever Marina types into the menu", () => {
  const product = /** @type {catalog.Product} */ ({
    slug: "x",
    name: '<img src=x onerror="alert(1)">',
    tagline: "Tom & Jerry's",
    description: "",
    collection: "fruit",
    images: ["02_december01_studio"],
    inside: "",
    allergens: "",
    active: true,
    sort: 0,
    prices: { "8in": 16800, "9in": 24800 },
  });
  const out = cakeCard(product).value;
  assert.equal(out.includes("<img src=x"), false);
  assert.ok(out.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
  assert.ok(out.includes("Tom &amp; Jerry&#39;s"));
  assert.ok(out.includes("From</span> RM168"));
  assert.equal(out.includes("Serves"), false, "9 inch has no serving figure yet, so the card gives none");
  assert.ok(cakeCard({ ...product, prices: { "8in": 24800 } }).value.includes("Serves 14–18"));
  assert.ok(
    out.includes("02_december01_studio_s.webp 520w, /assets/img/02_december01_studio.webp 1200w"),
    "studio shots are square",
  );
});

test("every seeded cover photo exists in both sizes", async () => {
  const db = localDb();
  for (const row of (await db.prepare("SELECT images FROM products").all()).results) {
    for (const stem of JSON.parse(String(row.images))) {
      for (const file of [`${stem}.webp`, `${stem}_s.webp`]) {
        assert.ok(existsSync(new URL(`../site/assets/img/${file}`, import.meta.url)), `missing ${file}`);
      }
    }
  }
});

/** @param {Partial<import("../worker/db/orders.js").Order>} over */
const order = (over) =>
  /** @type {import("../worker/db/orders.js").Order} */ ({
    status: "pending_payment",
    paymentUrl: "https://pay",
    holdUntil: "2026-12-05T10:00:00.000Z",
    ...over,
  });

test("the order page offers payment only while the hold lasts", () => {
  const now = new Date("2026-12-05T09:00:00Z");
  assert.equal(orderStage(order({}), now), "pay");
  assert.equal(orderStage(order({ holdUntil: "2026-12-05T08:59:00.000Z" }), now), "lapsed");
  assert.equal(orderStage(order({ paymentUrl: null }), now), "lapsed");
  assert.equal(orderStage(order({ status: "baking" }), now), "track");
  assert.equal(orderStage(order({ status: "cancelled" }), now), "closed");
});

function setup() {
  const db = localDb();
  const env = /** @type {import("../worker/env.js").Env} */ (
    /** @type {unknown} */ ({
      DB: db,
      DEV: "1",
      SITE_URL: "https://bakedinchelsea.test",
      ADMIN_EMAILS: "m@example.com",
      MAIL_FROM: "",
    })
  );
  /** @type {Promise<unknown>[]} */
  const waited = [];
  const ctx = /** @type {ExecutionContext} */ (/** @type {unknown} */ ({ waitUntil: (p) => waited.push(p) }));
  /** @param {string} path @param {RequestInit} [init] */
  const get = async (path, init) => {
    const url = new URL(path, "https://bakedinchelsea.test");
    const response = await shopRoutes(new Request(url, init), env, ctx, url);
    return { response, text: response ? await response.text() : "" };
  };
  return { db, env, get, waited };
}

test("the menu lists every cake on sale, filters by collection and leaves other paths alone", async () => {
  const { db, get } = setup();
  await db.prepare("UPDATE products SET active = 0 WHERE slug = 'mango-cream'").run();
  const all = await get("/shop");
  assert.equal(all.response?.status, 200);
  assert.ok(all.text.includes("Triple Chocolate"));
  assert.equal(all.text.includes("Mango &amp; Cream"), false, "hidden cakes stay off the menu");
  assert.ok(all.text.includes('href="/custom"'));
  const fruit = await get("/shop?c=fruit");
  /** @param {string} slug */
  const card = (slug) =>
    fruit.text.match(new RegExp(`<li class="card"[^>]*>(?:(?!</li>)[\\s\\S])*href="/shop/${slug}"`))?.[0] ?? "";
  assert.ok(card("red-velvet-rose") && !card("red-velvet-rose").includes(" hidden>"), "the collection's cakes show");
  assert.ok(card("triple-chocolate").includes(" hidden>"), "other cakes are in the page, hidden, for the chips");
  assert.ok(fruit.text.includes('aria-current="page">Fruit'));
  assert.equal((await get("/admin")).response, null);
});

/** An edge cache in memory, installed as `caches.default` for one test. @param {import("node:test").TestContext} t */
function fakeEdge(t) {
  /** @type {Map<string, Response>} */
  const stored = new Map();
  const cache = {
    /** @param {URL} url */
    match: async (url) => stored.get(String(url))?.clone(),
    /** @param {URL} url @param {Response} response */
    put: async (url, response) => void stored.set(String(url), response),
    /** @param {URL} url */
    delete: async (url) => stored.delete(String(url)),
  };
  Object.defineProperty(globalThis, "caches", { value: { default: cache }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, "caches"));
  return stored;
}

test("menu and cake pages are kept at the edge per page and release, and only when they rendered", async (t) => {
  const stored = fakeEdge(t);
  const { db, env, get, waited } = setup();
  env.CF_VERSION_METADATA = { id: "v1", tag: "", timestamp: "" };
  const first = await get("/shop");
  await Promise.all(waited);
  assert.ok(first.text.includes("Triple Chocolate"));
  assert.deepEqual([...stored.keys()], ["https://bakedinchelsea.test/shop?release=v1"]);
  const kept = stored.get("https://bakedinchelsea.test/shop?release=v1");
  assert.equal(kept?.headers.get("cache-control"), "public, max-age=630", "kept through the stale window");

  await db.prepare("UPDATE products SET active = 0 WHERE slug = 'triple-chocolate'").run();
  const again = await get("/shop/");
  assert.ok(again.text.includes("Triple Chocolate"), "the kept copy answers without reading the menu");
  assert.equal(again.response?.headers.get("cache-control"), "public, max-age=60");
  assert.equal(again.response?.headers.get("x-rendered-at"), null, "the visitor never sees the copy's timestamp");
  assert.ok((await get("/shop?c=nonsense")).text.includes("Triple Chocolate"), "an unknown collection is the menu");
  assert.equal(
    (await get("/shop?c=fruit")).text.includes("Triple Chocolate"),
    false,
    "a page not kept yet reads the menu",
  );
  await Promise.all(waited);
  assert.ok(stored.has("https://bakedinchelsea.test/shop?c=fruit&release=v1"), "each collection is its own page");

  assert.equal((await get("/shop/triple-chocolate")).response?.status, 404);
  await Promise.all(waited);
  assert.equal(stored.has("https://bakedinchelsea.test/shop/triple-chocolate?release=v1"), false, "a 404 isn't kept");

  env.CF_VERSION_METADATA = { id: "v2", tag: "", timestamp: "" };
  assert.equal((await get("/shop")).text.includes("Triple Chocolate"), false, "a new release renders afresh");
});

test("a stale menu is served while a fresh one renders, and Marina's changes drop the kept pages", async (t) => {
  const stored = fakeEdge(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-18T10:00:00Z") });
  const { db, env, get, waited } = setup();
  const menu = "https://bakedinchelsea.test/shop?release=";
  await get("/shop");
  await get("/shop/triple-chocolate");
  await Promise.all(waited);
  await db.prepare("UPDATE products SET active = 0 WHERE slug = 'triple-chocolate'").run();

  t.mock.timers.tick(40_000);
  const stale = await get("/shop");
  assert.ok(stale.text.includes("Triple Chocolate"), "past 30 seconds the kept copy still answers at once");
  await Promise.all(waited);
  assert.equal((await stored.get(menu)?.clone().text())?.includes("Triple Chocolate"), false, "and was renewed");

  await db.prepare("UPDATE products SET active = 1 WHERE slug = 'triple-chocolate'").run();
  t.mock.timers.tick(700_000);
  assert.ok((await get("/shop")).text.includes("Triple Chocolate"), "past the stale window the visitor waits");

  await Promise.all(waited);
  assert.ok(stored.has(menu) && stored.has("https://bakedinchelsea.test/shop/triple-chocolate?release="));
  await forgetShopPages(env);
  assert.deepEqual([...stored.keys()], [], "every menu and cake page is forgotten");
});

test("checkout carries its collection days in the page, safe inside the script element", async () => {
  const { db, get } = setup();
  await saveSettings(db, { ...DEFAULT_SETTINGS, pickupArea: "</script><b>KL" });
  const page = await get("/checkout");
  assert.equal(page.response?.status, 200);
  const json = page.text.match(/<script type="application\/json" id="days-data">([\s\S]*?)<\/script>/)?.[1] ?? "";
  const days = JSON.parse(json);
  assert.ok(Array.isArray(days.days) && days.days.length > 0, "the days are there");
  assert.ok(Array.isArray(days.slots) && days.slots.length > 0, "and the slots");
  assert.equal(json.includes("<"), false, "nothing in the data can close the element");
});

test("a cake page shows sizes and prices, and hidden or missing cakes are 404", async () => {
  const { db, get } = setup();
  await db.prepare("INSERT INTO product_prices (slug, size, price_sen) VALUES ('black-forest', '8in', 30000)").run();
  const page = await get("/shop/black-forest");
  assert.equal(page.response?.status, 200);
  assert.ok(page.text.includes('data-price="48000"'));
  assert.ok(page.text.includes("Most popular"));
  assert.ok(page.text.includes(`maxlength="${catalog.MESSAGE_MAX}"`));
  assert.ok(page.text.includes("Order at least 3 days ahead"));
  assert.equal((await get("/shop/nope")).response?.status, 404);
  await db.prepare("UPDATE products SET active = 0 WHERE slug = 'black-forest'").run();
  assert.equal((await get("/shop/black-forest")).response?.status, 404);
});

test("the shop says the notice it needs in words, and nothing when it needs none", async () => {
  const said = async (/** @type {number} */ leadDays) => {
    const { db, get } = setup();
    await saveSettings(db, { ...DEFAULT_SETTINGS, leadDays });
    return `${(await get("/shop")).text} ${(await get("/shop/black-forest")).text}`;
  };
  const one = await said(1);
  assert.ok(one.includes("Baked for the day you choose, at least 1 day ahead."));
  assert.ok(one.includes("Choose a day at least 1 day ahead and a time."));
  assert.ok(one.includes("Order at least 1 day ahead"));
  const none = await said(0);
  assert.ok(none.includes("Baked for the day you choose. Collect in"));
  assert.ok(none.includes("Choose a day and a time."));
  assert.doesNotMatch(none, /days? ahead/);
});

test("an order page needs its key, and shows the address only once paid", async () => {
  const { db, get } = setup();
  await saveSettings(db, { ...DEFAULT_SETTINGS, pickupAddress: "12 Jalan Telawi", pickupArea: "Bangsar" });
  const now = new Date();
  await insertOrderIfRoom(
    db,
    {
      id: "BIC-AB2CD3",
      accessKey: "K".repeat(24),
      kind: "menu",
      name: "Aisha",
      email: "a@example.com",
      phone: "+60123456789",
      note: "",
      pickupDate: "2030-01-05",
      pickupSlot: "14-16",
      cakes: 1,
      totalSen: 18800,
      holdUntil: new Date(now.getTime() + 30 * 60_000).toISOString(),
      requestId: null,
      lines: [
        {
          slug: "black-forest",
          name: "Black Forest",
          size: "8in",
          sizeLabel: '8"',
          qty: 1,
          message: "<b>Hi</b>",
          unitPriceSen: 18800,
        },
      ],
    },
    6,
    now,
    "customer",
  );
  await db.prepare("UPDATE orders SET payment_url = 'https://pay.example/abc' WHERE id = 'BIC-AB2CD3'").run();
  assert.equal((await get("/order/BIC-AB2CD3")).response?.status, 404);
  assert.equal((await get(`/order/BIC-AB2CD3?k=${"J".repeat(24)}`)).response?.status, 404);

  const pending = await get(`/order/BIC-AB2CD3?k=${"K".repeat(24)}`);
  assert.equal(pending.response?.status, 200);
  assert.ok(pending.text.includes("Complete payment"));
  assert.ok(pending.text.includes("https://pay.example/abc"));
  assert.equal(pending.text.includes("12 Jalan Telawi"), false);
  assert.ok(pending.text.includes("&lt;b&gt;Hi&lt;/b&gt;"));
  assert.ok(pending.text.includes("Saturday 5 January"));
  assert.ok(pending.text.includes("2–4pm"));

  await moveOrder(db, "BIC-AB2CD3", ["pending_payment"], "paid", "payment", now);
  const paid = await get(`/order/BIC-AB2CD3?k=${"K".repeat(24)}`);
  assert.ok(paid.text.includes("12 Jalan Telawi"));
  assert.ok(paid.text.includes('data-paid-order="BIC-AB2CD3"'));
  assert.equal(paid.text.includes("Complete payment"), false);
  assert.equal((await getOrder(db, "BIC-AB2CD3"))?.status, "paid");

  await db.prepare("UPDATE orders SET status = 'expired' WHERE id = 'BIC-AB2CD3'").run();
  const lapsed = await get(`/order/BIC-AB2CD3?k=${"K".repeat(24)}`);
  assert.ok(
    lapsed.text.includes('<a href="/checkout">order again</a>'),
    "their box is still full, so back to checkout",
  );
});

test("a custom request is checked, saved with a REQ- id, and Marina is told", async () => {
  const { db, get, waited } = setup();
  const post = (/** @type {Record<string, string>} */ fields, origin = "https://bakedinchelsea.test") =>
    get("/custom", { method: "POST", headers: { origin }, body: new URLSearchParams(fields) });

  const bad = await post({ name: "<script>", email: "nope" });
  assert.equal(bad.response?.status, 400);
  assert.ok(bad.text.includes("Please check your email address."));
  assert.ok(bad.text.includes('value="&lt;script&gt;"'));
  assert.ok(bad.text.includes('aria-describedby="email-error" aria-invalid="true"'));
  assert.ok(bad.text.includes('aria-describedby="name-error">'), "every field can say what's wrong with it");

  const script = await get("/custom", {
    method: "POST",
    headers: { origin: "https://bakedinchelsea.test", accept: "application/json" },
    body: new URLSearchParams({
      name: "Nadia",
      email: "nope",
      phone: "0123456789",
      wantedDate: "2030-02-01",
      servings: "3",
    }),
  });
  assert.deepEqual(JSON.parse(script.text), {
    error: "Please fix the 2 fields marked above.",
    errors: {
      email: "Please check your email address.",
      flavour: "Tell us a little about the flavours or the design.",
    },
  });

  assert.equal((await post({ name: "x" }, "https://evil.example")).response?.status, 403);

  const good = await post({
    name: "Nadia",
    email: "Nadia@Example.com",
    phone: "012-345 6789",
    wantedDate: "2030-02-01",
    servings: "30",
    flavour: "Pistachio",
    design: "",
    budget: "",
  });
  assert.equal(good.response?.status, 303);
  assert.equal(good.response?.headers.get("location"), "/custom?sent=1");
  const rows = (await db.prepare("SELECT * FROM custom_requests").all()).results;
  assert.equal(rows.length, 1);
  assert.match(String(rows[0].id), /^REQ-[2-9A-Z]{6}$/);
  assert.equal(rows[0].email, "nadia@example.com");
  assert.equal(rows[0].phone, "+60123456789");
  assert.equal(waited.length, 1, "the notification runs after the response");
  await Promise.all(waited);

  const bot = await post({
    name: "Bot",
    email: "b@example.com",
    phone: "0123456789",
    wantedDate: "2030-02-01",
    servings: "1",
    flavour: "x",
    leave_empty: "spam.example",
  });
  assert.equal(bot.response?.status, 303, "bots get the same answer");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM custom_requests").first())?.n, 1, "but nothing is saved");
});

test("a quoted custom cake renders without a size, and an expired checkout says so", async () => {
  const { db, get } = setup();
  const now = new Date();
  await insertOrderIfRoom(
    db,
    {
      id: "BIC-QU2TE3",
      accessKey: "Q".repeat(24),
      kind: "custom",
      name: "Nadia",
      email: "n@example.com",
      phone: "+60123456789",
      note: "",
      pickupDate: "2030-01-05",
      pickupSlot: "11-13",
      cakes: 1,
      totalSen: 45000,
      holdUntil: new Date(now.getTime() + 3 * 86_400_000).toISOString(),
      requestId: null,
      lines: [
        {
          slug: "custom",
          name: "Two-tier pistachio rose",
          size: "custom",
          sizeLabel: "Custom",
          qty: 1,
          message: "",
          unitPriceSen: 45000,
        },
      ],
    },
    6,
    now,
    "admin",
  );
  await db.prepare("UPDATE orders SET payment_url = 'https://pay.example/q' WHERE id = 'BIC-QU2TE3'").run();
  const path = `/order/BIC-QU2TE3?k=${"Q".repeat(24)}`;
  const pending = await get(path);
  assert.ok(pending.text.includes("1 × Two-tier pistachio rose</span>"), "no size label for a custom line");
  assert.equal(pending.text.includes("Custom</span>"), false);
  assert.match(pending.text, /held until \w{3} \d{1,2} \w{3}, /, "a days-long hold names its date");

  await moveOrder(db, "BIC-QU2TE3", ["pending_payment"], "expired", "system", now);
  const expired = await get(path);
  assert.ok(expired.text.includes("This checkout expired."));
  assert.ok(expired.text.includes("new payment link"), "a quote customer is not sent back to the menu");
  assert.equal(expired.text.includes("Complete payment"), false);
});
