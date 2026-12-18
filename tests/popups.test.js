// Pop-ups end to end against a real SQLite: buying passes, paying, the door, cancelling and changing a pop-up, and
// the rules that have to hold whatever order things happen in.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { icsFor } from "../site/js/calendar.js";
import { schedule } from "../site/js/schedule.js";
import { localD1 } from "../tools/d1-local.mjs";
import { createAdminRoutes } from "../worker/admin/app.js";
import * as db from "../worker/db.js";
import { emailKey } from "../worker/domain/popup.js";
import { sendEmail } from "../worker/notify.js";
import * as orders from "../worker/orders/commands.js";
import { confirmPayment, PAID_AFTER_CANCEL } from "../worker/orders/commands.js";
import { expireHolds, reconcilePayments } from "../worker/orders/jobs.js";
import { popupRoutes } from "../worker/popups/public.js";
import { runPopupSchedules } from "../worker/popups/schedule.js";
import {
  addTally,
  getPopup,
  insertPassIfRoom,
  insertPopup,
  insertPriorityEntry,
  listPriority,
  passesOf,
  setPopupStatus,
  updatePopup,
  usageOf,
} from "../worker/popups/store.js";
import { removePersonalData } from "../worker/retention.js";
import { shopRoutes } from "../worker/shop/routes.js";
import { moveNow } from "./support/act.js";

const ORIGIN = "https://bakedinchelsea.com";
const ADMIN = "marina@example.com";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const realFetch = globalThis.fetch;
console.log = () => {};

/** @type {Map<string, string>} */
let chip;
/** @type {string[]} */
let telegrams;
/** Refunds CHIP was asked for, and how it answers the next one: a status, or "down" for no answer. */
/** @type {{ purchase: string, amount: unknown }[]} */
let refunds;
/** @type {number | "down"} */
let refundReply;
/** CHIP refuses to create purchases while this is set. */
let purchasesDown = false;
/** @type {{ to: string, subject: string, text: string }[]} */
let emails;
let env;
/** @type {Promise<unknown>[]} */
const pending = [];
const ctx = { waitUntil: (/** @type {Promise<unknown>} */ p) => void pending.push(p), passThroughOnException() {} };

beforeEach(() => {
  chip = new Map();
  telegrams = [];
  refunds = [];
  refundReply = 200;
  purchasesDown = false;
  emails = [];
  let purchases = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.telegram.org/")) {
      telegrams.push(JSON.parse(String(init?.body)).text);
      return Response.json({ ok: true });
    }
    if (url.endsWith("/purchases/") && init?.method === "POST") {
      if (purchasesDown) return Response.json({}, { status: 503 });
      const id = `purchase-${++purchases}`;
      chip.set(id, "created");
      return Response.json({ id, checkout_url: `https://gate.chip-in.asia/p/${id}/` });
    }
    const refund = url.match(/\/purchases\/([^/]+)\/refund\/$/);
    if (refund && init?.method === "POST") {
      if (refundReply === "down") throw new TypeError("fetch failed");
      if (refundReply !== 200) return Response.json({ __all__: { message: "no", code: "x" } }, { status: refundReply });
      refunds.push({ purchase: decodeURIComponent(refund[1]), amount: JSON.parse(String(init.body)).amount });
      chip.set(decodeURIComponent(refund[1]), "refunded");
      return Response.json({ type: "payment", payment: { payment_type: "refund" } });
    }
    const cancel = url.match(/\/purchases\/([^/]+)\/cancel\/$/);
    if (cancel) {
      chip.set(cancel[1], "cancelled");
      return Response.json({});
    }
    const get = url.match(/\/purchases\/([^/]+)\/$/);
    if (get) return Response.json({ status: chip.get(decodeURIComponent(get[1])) ?? "created" });
    throw new Error(`unexpected fetch ${url}`);
  };
  env = {
    DB: localD1(),
    DEV: "0",
    SITE_URL: ORIGIN,
    MAIL_FROM: "orders@bakedinchelsea.com",
    ADMIN_EMAILS: ADMIN,
    CHIP_BRAND_ID: "brand",
    CHIP_SECRET_KEY: "sk_test",
    REPLY_TO: "",
    TELEGRAM_BOT_TOKEN: "bot",
    TELEGRAM_CHAT_ID: "chat",
    EMAIL: {
      async send(/** @type {{ to: string, subject: string, text: string }} */ mail) {
        emails.push({ to: mail.to, subject: mail.subject, text: mail.text });
      },
    },
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

// ---- Helpers ----

/** A time as Marina types it: Malaysia wall clock with the offset, to the minute. */
const myt = (/** @type {number} */ t) => `${new Date(t + 8 * HOUR).toISOString().slice(0, 16)}:00+08:00`;
const hourFrom = (/** @type {number} */ t) => Math.ceil(t / HOUR) * HOUR;

/** @param {Partial<import("../worker/domain/popup.js").PopupFields>} [over] */
function fields(over = {}) {
  const start = hourFrom(Date.now() + 3 * DAY);
  return {
    title: "Pop-up №2",
    venue: "Paolo Paolo @ The Five",
    area: "Damansara Heights, Kuala Lumpur",
    mapsQuery: "",
    startsAt: myt(start),
    endsAt: myt(start + 3 * HOUR),
    notes: [{ icon: "slice", text: "Slices only" }],
    partners: [],
    cover: "",
    priceSen: 3000,
    perPersonMax: 2,
    walkinReserve: 0,
    opensAt: null,
    cutoffAt: null,
    earlyHours: 0,
    windowMinutes: /** @type {0 | 15 | 20} */ (0),
    windowCapacity: 0,
    flavours: [
      { slug: "black-forest", name: "Black Forest", stock: 6 },
      { slug: "mango", name: "Mango & Cream", stock: 6 },
    ],
    ...over,
  };
}

/** @param {string} id @param {Partial<import("../worker/domain/popup.js").PopupFields>} [over] */
async function createPopup(id, over = {}, { publish = true } = {}) {
  const now = new Date(Date.now() - MIN);
  assert.ok(await insertPopup(env.DB, id, fields(over), now));
  if (publish) assert.ok(await setPopupStatus(env.DB, id, ["draft"], "published", now));
  const popup = await getPopup(env.DB, id);
  assert.ok(popup);
  return popup;
}

let ip = 0;
/**
 * Buy through the public API, as the page does.
 * @param {{ popupId?: string, email?: string, phone?: string, name?: string, lines?: { slug: string, qty: number }[], windowId?: string, from?: string }} [o]
 */
async function buy(o = {}) {
  const url = new URL(`${ORIGIN}/api/popup-orders`);
  const body = {
    popupId: o.popupId ?? "popup-02",
    lines: o.lines ?? [{ slug: "black-forest", qty: 1 }],
    windowId: o.windowId ?? "any",
    name: o.name ?? "Aisha Rahman",
    email: o.email ?? "aisha@example.com",
    phone: o.phone ?? "012-345 6789",
  };
  const request = new Request(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": o.from ?? `10.0.0.${++ip}` },
  });
  const response = await popupRoutes(request, env, ctx, url);
  assert.ok(response);
  return { status: response.status, body: await response.json() };
}

/** Buy and pay; returns the pass id. @param {Parameters<typeof buy>[0]} [o] */
async function buyAndPay(o) {
  const bought = await buy(o);
  assert.equal(bought.status, 200, bought.body.error);
  await pay(bought.body.orderId);
  return bought.body.orderId;
}

/** @param {string} orderId */
async function pay(orderId) {
  const order = await db.getOrder(env.DB, orderId);
  assert.ok(order?.paymentId);
  chip.set(order.paymentId, "paid");
  await reconcilePayments(env, new Date());
}

const statusOf = async (/** @type {string} */ id) => (await db.getOrder(env.DB, id))?.status;

/** Slices on holding passes plus the tally, per flavour, against stock: the invariant. */
function overcommitted(popupId) {
  const now = new Date().toISOString();
  return env.DB.sqlite
    .prepare(
      `SELECT f.slug, f.stock,
         COALESCE((SELECT SUM(oi.qty) FROM order_items oi JOIN orders o ON o.id = oi.order_id
           WHERE o.popup_id = f.popup_id AND oi.slug = f.slug
             AND (o.status IN ('paid', 'collected') OR (o.status = 'pending_payment' AND o.hold_until > ?))), 0)
         + (SELECT COUNT(*) FROM popup_tally t WHERE t.popup_id = f.popup_id AND t.slug = f.slug) AS used
       FROM popup_flavours f WHERE f.popup_id = ?`,
    )
    .all(now, popupId)
    .filter((r) => r.used > r.stock);
}

function admin() {
  const mails = [];
  const routes = createAdminRoutes({
    sendEmail: async (e, mail) => {
      if (mail.to === ADMIN) mails.push(mail);
      else await sendEmail(e, mail);
    },
    orders,
  });
  let cookie = "";
  /** @param {string} path @param {{ form?: Record<string, string | string[]> }} [o] */
  async function call(path, { form } = {}) {
    const url = new URL(path, ORIGIN);
    const headers = new Headers({ cookie });
    let body;
    if (form) {
      headers.set("origin", ORIGIN);
      body = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) for (const one of [v].flat()) body.append(k, one);
    }
    const response = await routes(new Request(url, { method: form ? "POST" : "GET", headers, body }), env, ctx, url);
    await Promise.all(pending.splice(0));
    assert.ok(response, `no admin route for ${path}`);
    return response;
  }
  return {
    call,
    async signIn() {
      await call("/admin/login", { form: { email: ADMIN } });
      const token = new URL(mails.at(-1).text.match(/http\S+/)[0]).searchParams.get("t");
      const response = await call("/admin/auth", { form: { t: token } });
      cookie = response.headers.get("set-cookie").split(";")[0];
    },
    /** @param {string} popupId @param {unknown[]} items */
    async sync(popupId, items) {
      const response = await call(`/admin/popups/${popupId}/door/sync`, {
        form: { payload: JSON.stringify({ items }) },
      });
      assert.equal(response.status, 200);
      return response.json();
    },
  };
}

/** The editor's form for a pop-up, as the admin page posts it. @param {import("../worker/domain/popup.js").Popup} p */
function editForm(p, over = {}) {
  const parts = (/** @type {string} */ iso) => {
    const local = new Date(Date.parse(iso) + 8 * HOUR).toISOString();
    return { date: local.slice(0, 10), time: local.slice(11, 16) };
  };
  return {
    id: p.id,
    title: p.title,
    venue: p.venue,
    area: p.area,
    mapsQuery: p.mapsQuery,
    date: parts(p.startsAt).date,
    start: parts(p.startsAt).time,
    end: parts(p.endsAt).time,
    price: String(p.priceSen / 100),
    perPersonMax: String(p.perPersonMax),
    walkinReserve: String(p.walkinReserve),
    earlyHours: String(p.earlyHours),
    windowMinutes: String(p.windowMinutes),
    windowCapacity: String(p.windowCapacity || 1),
    flavourSlug: p.flavours.map((f) => f.slug),
    flavourName: p.flavours.map((f) => f.name),
    flavourStock: p.flavours.map((f) => String(f.stock)),
    ...over,
  };
}

let uids = 0;
const uid = () => `tap-${String(++uids).padStart(8, "0")}`;

// ---- The migration ----

test("0008 widens orders.kind without dropping a row, a child row or a table that points at orders", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of files.filter((f) => f < "0008")) sqlite.exec(readFileSync(new URL(file, dir), "utf8"));
  // Stands in for a table another branch adds, such as push subscriptions keyed by order.
  sqlite.exec("CREATE TABLE order_watchers (order_id TEXT NOT NULL REFERENCES orders (id) ON DELETE CASCADE)");
  for (const [id, kind] of [
    ["BIC-MENU01", "menu"],
    ["BIC-CUST01", "custom"],
  ]) {
    sqlite
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes,
           total_sen, created_at, updated_at) VALUES (?, 'k', ?, 'paid', 'A', 'a@example.com', '1', '', '2026-12-10', '11-13', 1, 100, 't', 't')`,
      )
      .run(id, kind);
    sqlite
      .prepare(
        "INSERT INTO order_items (order_id, line, slug, name, size, size_label, qty, message, unit_price_sen) VALUES (?, 0, 'x', 'X', '6in', '6', 1, '', 100)",
      )
      .run(id);
    sqlite
      .prepare("INSERT INTO order_events (order_id, at, status, actor) VALUES (?, 't', 'paid', 'customer')")
      .run(id);
    sqlite.prepare("INSERT INTO order_watchers (order_id) VALUES (?)").run(id);
  }
  const count = (table) => sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  const before = ["orders", "order_items", "order_events", "order_watchers"].map(count);

  sqlite.exec(readFileSync(new URL("0008_popups.sql", dir), "utf8"));

  assert.deepEqual(["orders", "order_items", "order_events", "order_watchers"].map(count), before);
  assert.deepEqual(
    sqlite
      .prepare("SELECT id, kind FROM orders ORDER BY id")
      .all()
      .map((r) => [r.id, r.kind]),
    [
      ["BIC-CUST01", "custom"],
      ["BIC-MENU01", "menu"],
    ],
  );
  assert.throws(() => sqlite.prepare("UPDATE orders SET kind = 'other' WHERE id = 'BIC-MENU01'").run(), /CHECK/);
  assert.deepEqual(sqlite.prepare("PRAGMA foreign_key_check").all(), []);
});

test("the migration keeps every existing order and moves pop-up №1 into the database", async () => {
  const popup = await getPopup(env.DB, "popup-01");
  assert.ok(popup);
  assert.equal(popup.status, "published");
  assert.equal(popup.startsAt, "2026-12-05T15:00:00+08:00");
  assert.deepEqual(
    popup.partners.map((p) => p.handle),
    ["collective.my", "paolopaologelato"],
  );
  const kinds = env.DB.sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'orders'").get().sql;
  assert.match(kinds, /CHECK \(kind IN \('menu', 'custom', 'popup'\)\)/);
  assert.doesNotMatch(kinds, /kind_before_popups/);

  const url = new URL(`${ORIGIN}/api/popups`);
  const response = await popupRoutes(new Request(url), env, ctx, url);
  const { popups } = await response.json();
  const home = popups.find((p) => p.id === "popup-01");
  assert.deepEqual(Object.keys(home).slice(0, 9), [
    "id",
    "title",
    "start",
    "end",
    "venue",
    "area",
    "mapsQuery",
    "notes",
    "partners",
  ]);
  assert.equal(home.preorders, false, "pop-up №1 took no pre-orders");
  const [scheduled] = schedule([home]);
  assert.match(
    icsFor(scheduled, { siteName: "Baked in Chelsea", pageUrl: ORIGIN, now: new Date() }),
    /DTSTART:20261205T070000Z/,
  );
});

test("a menu order is untouched by pop-ups: kinds, capacity and the order list", async () => {
  await createPopup("popup-02");
  await buyAndPay();
  const orders = await db.listOrders(env.DB, {});
  assert.ok(
    orders.every((o) => o.kind !== "popup"),
    "passes stay out of the cake order list",
  );
});

// ---- Buying ----

test("two buyers racing for the last slice: exactly one gets it", async () => {
  await createPopup("popup-02", { flavours: [{ slug: "black-forest", name: "Black Forest", stock: 1 }] });
  const results = await Promise.all([
    buy({ email: "a@example.com", phone: "0121111111" }),
    buy({ email: "b@example.com", phone: "0122222222" }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.match(results.find((r) => r.status === 409).body.error, /sold out/);
  assert.deepEqual(overcommitted("popup-02"), []);
});

test("the per-person limit holds across checkouts, by email and by phone", async () => {
  await createPopup("popup-02");
  await buyAndPay({ email: "Aisha.R@gmail.com", phone: "012-345 6789", lines: [{ slug: "mango", qty: 2 }] });
  const sameEmail = await buy({ email: "aishar+again@gmail.com", phone: "019-999 9999" });
  assert.equal(sameEmail.status, 409);
  assert.match(sameEmail.body.error, /already have 2 slices/);
  const samePhone = await buy({ email: "someone.else@example.com", phone: "+60 12-345 6789" });
  assert.equal(samePhone.status, 409);

  // The guard is in the insert itself, not only in the friendly check before it.
  const popup = await getPopup(env.DB, "popup-02");
  assert.equal(
    await insertPassIfRoom(
      env.DB,
      {
        id: "BIC-ZZZZZ2",
        accessKey: "k".repeat(43),
        popupId: "popup-02",
        name: "Aisha",
        email: "aishar@gmail.com",
        emailKey: emailKey("aishar@gmail.com"),
        phone: "0100000000",
        pickupDate: popup.startsAt.slice(0, 10),
        windowId: "any",
        lines: [{ slug: "black-forest", name: "Black Forest", qty: 1 }],
        slices: 1,
        unitPriceSen: 3000,
        holdUntil: new Date(Date.now() + 20 * MIN).toISOString(),
        clientKey: null,
      },
      new Date(),
    ),
    false,
  );
});

test("going back and checking out again replaces the unpaid checkout instead of counting twice", async () => {
  await createPopup("popup-02");
  const first = await buy({ lines: [{ slug: "mango", qty: 2 }] });
  const second = await buy({ lines: [{ slug: "black-forest", qty: 2 }] });
  assert.equal(second.status, 200, second.body.error);
  assert.equal(await statusOf(first.body.orderId), "cancelled");
  const firstPayment = (await db.getOrder(env.DB, first.body.orderId))?.paymentId;
  assert.equal(chip.get(firstPayment), "cancelled", "the old checkout can't be paid any more");

  const stranger = await buy({ phone: "0199999999", lines: [{ slug: "mango", qty: 1 }] });
  assert.equal(stranger.status, 409, "the same email with another phone is held to the limit");
  assert.equal(await statusOf(second.body.orderId), "pending_payment", "and can't cancel the real buyer's checkout");
});

test("a change that is refused leaves the buyer's checkout as it was", async () => {
  await createPopup("popup-02", {
    flavours: [
      { slug: "black-forest", name: "Black Forest", stock: 1 },
      { slug: "mango", name: "Mango & Cream", stock: 3 },
    ],
  });
  const first = await buy({ lines: [{ slug: "mango", qty: 2 }] });
  assert.equal(first.status, 200, first.body.error);
  const other = await buy({ email: "b@example.com", phone: "0122222222", lines: [{ slug: "black-forest", qty: 1 }] });
  assert.equal(other.status, 200, other.body.error);

  const change = await buy({
    lines: [
      { slug: "mango", qty: 1 },
      { slug: "black-forest", qty: 1 },
    ],
  });
  assert.equal(change.status, 409);
  assert.match(change.body.error, /Black Forest has just sold out/);
  assert.equal(await statusOf(first.body.orderId), "pending_payment", "the first checkout still holds its slices");
  const firstPayment = (await db.getOrder(env.DB, first.body.orderId))?.paymentId;
  assert.equal(chip.get(firstPayment), "created", "and can still be paid");
});

test("a change CHIP can't start a payment for gives the buyer's checkout back", async () => {
  await createPopup("popup-02");
  const first = await buy({ lines: [{ slug: "mango", qty: 2 }] });
  assert.equal(first.status, 200, first.body.error);
  purchasesDown = true;
  const change = await buy({ lines: [{ slug: "mango", qty: 1 }] });
  assert.equal(change.status, 502);
  assert.equal(await statusOf(first.body.orderId), "pending_payment", "the first checkout holds its slices again");
  const firstPayment = (await db.getOrder(env.DB, first.body.orderId))?.paymentId;
  assert.equal(chip.get(firstPayment), "created", "and its payment was never stopped");

  purchasesDown = false;
  const changed = await buy({ lines: [{ slug: "mango", qty: 1 }] });
  assert.equal(changed.status, 200, changed.body.error);
  assert.equal(await statusOf(first.body.orderId), "cancelled");
  assert.equal(chip.get(firstPayment), "cancelled", "replaced once the new payment exists");
});

test("a buyer holding the last slices can still change their checkout", async () => {
  await createPopup("popup-02", {
    flavours: [
      { slug: "black-forest", name: "Black Forest", stock: 1 },
      { slug: "mango", name: "Mango & Cream", stock: 1 },
    ],
  });
  const first = await buy({
    lines: [
      { slug: "black-forest", qty: 1 },
      { slug: "mango", qty: 1 },
    ],
  });
  assert.equal(first.status, 200, first.body.error);
  const page = await popupRoutes(
    new Request(`${ORIGIN}/api/popups/popup-02`),
    env,
    ctx,
    new URL(`${ORIGIN}/api/popups/popup-02`),
  );
  assert.ok(page);
  assert.equal((await page.json()).phase, "sold_out");

  const change = await buy({ lines: [{ slug: "mango", qty: 1 }] });
  assert.equal(change.status, 200, change.body.error);
  assert.equal(await statusOf(first.body.orderId), "cancelled");
});

test("a collection window takes only its capacity", async () => {
  await createPopup("popup-02", { windowMinutes: 20, windowCapacity: 1 });
  assert.equal((await buy({ email: "a@example.com", phone: "0121111111", windowId: "20" })).status, 200);
  const full = await buy({ email: "b@example.com", phone: "0122222222", windowId: "20" });
  assert.equal(full.status, 409);
  assert.match(full.body.error, /filled up/);
  assert.equal((await buy({ email: "b@example.com", phone: "0122222222", windowId: "40" })).status, 200);
  assert.equal((await buy({ email: "c@example.com", phone: "0123333333", windowId: "7" })).status, 400);
});

test("the hold never outlasts the cut-off, and a checkout too close to it is refused", async () => {
  await createPopup("popup-02", { cutoffAt: myt(Date.now() + 12 * MIN) });
  const bought = await buy();
  assert.equal(bought.status, 200);
  const order = await db.getOrder(env.DB, bought.body.orderId);
  assert.ok(Date.parse(order.holdUntil) <= Date.parse(myt(Date.now() + 12 * MIN)));

  await createPopup("popup-03", { cutoffAt: myt(Date.now() + 3 * MIN) });
  const late = await buy({ popupId: "popup-03", email: "b@example.com", phone: "0122222222" });
  assert.equal(late.status, 409);
  assert.match(late.body.error, /Walk-ins are welcome/);
});

test("after the cut-off, or once sold out, the API refuses and the page says walk-ins are welcome", async () => {
  await createPopup("popup-02", { cutoffAt: myt(Date.now() - 2 * MIN) });
  const closed = await buy();
  assert.equal(closed.status, 409, closed.body.error);
  assert.equal(closed.body.error, "Pre-orders are closed. Walk-ins are welcome while slices last.");
  const url = new URL(`${ORIGIN}/popups/popup-02`);
  const page = await (await popupRoutes(new Request(url), env, ctx, url)).text();
  assert.match(page, /Pre-orders closed\.<\/strong> Walk-ins welcome while slices last\./);

  await createPopup("popup-03", { flavours: [{ slug: "mango", name: "Mango", stock: 1 }] });
  await buyAndPay({ popupId: "popup-03", lines: [{ slug: "mango", qty: 1 }] });
  const soldOut = await buy({
    popupId: "popup-03",
    email: "b@example.com",
    phone: "0122222222",
    lines: [{ slug: "mango", qty: 1 }],
  });
  assert.equal(soldOut.status, 409);
  assert.match(soldOut.body.error, /sold out/);
  assert.ok(
    telegrams.some((t) => t.includes("sold out")),
    "Marina hears once when pre-orders sell out",
  );
});

test("a payment after the hold expired is honoured, and Marina is told if it oversold a flavour", async () => {
  await createPopup("popup-02", { flavours: [{ slug: "mango", name: "Mango & Cream", stock: 1 }] });
  const slow = await buy({ lines: [{ slug: "mango", qty: 1 }] });
  env.DB.sqlite
    .prepare("UPDATE orders SET hold_until = ? WHERE id = ?")
    .run(new Date(Date.now() - MIN).toISOString(), slow.body.orderId);
  await expireHolds(env);
  await buyAndPay({ email: "b@example.com", phone: "0122222222", lines: [{ slug: "mango", qty: 1 }] });
  telegrams = [];
  await pay(slow.body.orderId);
  assert.equal(await statusOf(slow.body.orderId), "paid");
  assert.ok(emails.some((e) => e.to === "aisha@example.com" && /pass/i.test(e.subject)));
  const alert = telegrams.find((t) => t.includes(slow.body.orderId));
  assert.ok(alert, "late payment alert");
  assert.match(alert, /Mango &amp; Cream by 1/);
});

test("a payment landing after the hold lapsed but before the sweep still alerts Marina when it oversells", async () => {
  await createPopup("popup-02", { flavours: [{ slug: "mango", name: "Mango & Cream", stock: 1 }] });
  const slow = await buy({ lines: [{ slug: "mango", qty: 1 }] });
  env.DB.sqlite
    .prepare("UPDATE orders SET hold_until = ? WHERE id = ?")
    .run(new Date(Date.now() - MIN).toISOString(), slow.body.orderId);
  await buyAndPay({ email: "b@example.com", phone: "0122222222", lines: [{ slug: "mango", qty: 1 }] });
  telegrams = [];
  // CHIP's callback, before the expiry sweep has marked the checkout expired.
  await confirmPayment(env, slow.body.orderId, "chip");
  assert.equal(await statusOf(slow.body.orderId), "paid");
  assert.match(telegrams.find((t) => t.includes(slow.body.orderId)) ?? "", /Mango &amp; Cream by 1/);
});

test("a late payment for a pop-up that is cancelled or over is refunded, not confirmed", async () => {
  await createPopup("popup-02");
  const lapsed = (await buy()).body.orderId;
  env.DB.sqlite
    .prepare("UPDATE orders SET hold_until = ? WHERE id = ?")
    .run(new Date(Date.now() - MIN).toISOString(), lapsed);
  await expireHolds(env);
  assert.equal(await statusOf(lapsed), "expired");
  const a = admin();
  await a.signIn();
  await a.call("/admin/popups/popup-02/cancel", { form: {} });
  emails = [];
  telegrams = [];
  await pay(lapsed);
  assert.equal(await statusOf(lapsed), "cancelled");
  assert.ok(!emails.some((e) => /pass for/i.test(e.subject)), "no pass confirmation");
  assert.ok(
    emails.some((e) => e.to === "aisha@example.com" && /cancelled/.test(e.subject)),
    "told it's cancelled",
  );
  assert.ok(
    telegrams.some((t) => t.includes(lapsed)),
    "Marina hears about the money",
  );
  const page = await (await a.call("/admin/popups/popup-02")).text();
  assert.ok(page.includes((await db.getOrder(env.DB, lapsed)).paymentId), "on the refund list");

  await createPopup("popup-03");
  const over = (await buy({ popupId: "popup-03", email: "b@example.com", phone: "0122222222" })).body.orderId;
  env.DB.sqlite
    .prepare("UPDATE orders SET hold_until = ? WHERE id = ?")
    .run(new Date(Date.now() - MIN).toISOString(), over);
  await expireHolds(env);
  env.DB.sqlite
    .prepare("UPDATE popups SET starts_at = ?, ends_at = ? WHERE id = 'popup-03'")
    .run(myt(Date.now() - 3 * HOUR), myt(Date.now() - HOUR));
  emails = [];
  await pay(over);
  assert.equal(await statusOf(over), "cancelled");
  assert.ok(!emails.some((e) => e.to === "b@example.com"), "no pass for a pop-up that's over");
  assert.ok(telegrams.some((t) => t.includes(over)));
});

test("a pass stays out of the cake workflow in the admin", async () => {
  await createPopup("popup-02");
  const id = await buyAndPay();
  const a = admin();
  await a.signIn();
  const detail = await a.call(`/admin/orders/${id}`);
  assert.equal(detail.status, 303);
  assert.equal(detail.headers.get("location"), "/admin/popups/popup-02");
  assert.equal(await moveNow(env, id, "baking", ADMIN), false);
  assert.equal(await statusOf(id), "paid");
  const page = await (await a.call("/admin/popups/popup-02")).text();
  assert.ok(page.includes(`href="/pass/${id}?k=`), "the pass list opens the pass");
});

test("a pass is a bearer ticket on its own page, offline-ready, with a calendar file", async () => {
  await createPopup("popup-02", { windowMinutes: 20, windowCapacity: 5 });
  const id = await buyAndPay({ windowId: "40" });
  const order = await db.getOrder(env.DB, id);
  const url = new URL(`${ORIGIN}/pass/${id}?k=${order.accessKey}`);
  const page = await (await popupRoutes(new Request(url), env, ctx, url)).text();
  assert.match(page, /<svg class="qr"/);
  assert.match(page, new RegExp(`<p class="pass__code"><span class="visually-hidden">Pass code </span>${id}</p>`));
  assert.match(page, /Whoever shows it collects the slices/);
  assert.match(page, /\/js\/shop\/pass\.js/);
  const popup = await getPopup(env.DB, "popup-02");
  assert.ok(popup);
  const from = new Date(Date.parse(popup.startsAt) - 2 * HOUR).toISOString();
  const until = new Date(Date.parse(popup.endsAt) + 2 * HOUR).toISOString();
  assert.ok(
    page.includes(`data-awake-from="${from}" data-awake-until="${until}"`),
    "the screen stays on in door hours only",
  );
  const wrongKey = new URL(`${ORIGIN}/pass/${id}?k=nope`);
  assert.equal(await popupRoutes(new Request(wrongKey), env, ctx, wrongKey), null);

  const icsUrl = new URL(`${ORIGIN}/pass/${id}/calendar.ics?k=${order.accessKey}`);
  const ics = await (await popupRoutes(new Request(icsUrl), env, ctx, icsUrl)).text();
  const windowStart = new Date(Date.parse(popup.startsAt) + 40 * MIN).toISOString().replace(/[-:]|\.\d{3}/g, "");
  assert.match(ics, new RegExp(`DTSTART:${windowStart}`));

  const mail = emails.find((e) => e.to === "aisha@example.com");
  assert.ok(mail.text.includes(`${ORIGIN}/pass/${id}?k=${order.accessKey}`));
  assert.ok(mail.text.includes("calendar.ics"));

  const orderUrl = new URL(`${ORIGIN}/order/${id}?k=${order.accessKey}`);
  const redirect = await shopRoutes(new Request(orderUrl), env, ctx, orderUrl);
  assert.equal(redirect?.headers.get("location"), `/pass/${id}?k=${order.accessKey}`);
});

// ---- Inventory rules ----

test("walk-ins can never take a slice a pass holds, whatever order things happen in", async () => {
  await createPopup("popup-02", {
    walkinReserve: 2,
    flavours: [
      { slug: "black-forest", name: "Black Forest", stock: 4 },
      { slug: "mango", name: "Mango & Cream", stock: 3 },
    ],
  });
  const popup = await getPopup(env.DB, "popup-02");
  let seed = 7;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const slugs = ["black-forest", "mango"];
  for (let step = 0; step < 300; step++) {
    const roll = random();
    const slug = slugs[Math.floor(random() * 2)];
    const now = new Date();
    if (roll < 0.4) {
      const qty = 1 + Math.floor(random() * 2);
      await insertPassIfRoom(
        env.DB,
        {
          id: `BIC-P${String(step).padStart(5, "0")}`,
          accessKey: "k".repeat(43),
          popupId: "popup-02",
          name: "Buyer",
          email: `b${step}@example.com`,
          emailKey: `b${step}@example.com`,
          phone: `01${String(step).padStart(8, "0")}`,
          pickupDate: popup.startsAt.slice(0, 10),
          windowId: "any",
          lines: [{ slug, name: slug, qty }],
          slices: qty,
          unitPriceSen: 3000,
          holdUntil: new Date(now.getTime() + (random() < 0.5 ? 20 * MIN : -MIN)).toISOString(),
          clientKey: null,
        },
        now,
      );
    } else if (roll < 0.75) {
      await addTally(
        env.DB,
        {
          id: `walk-${step}`,
          popupId: "popup-02",
          slug,
          kind: "walkin",
          orderId: null,
          at: now.toISOString(),
          actor: ADMIN,
        },
        now,
      );
    } else if (roll < 0.85) {
      env.DB.sqlite
        .prepare(
          "UPDATE orders SET status = 'paid' WHERE popup_id = 'popup-02' AND status = 'pending_payment' AND hold_until > ?",
        )
        .run(now.toISOString());
    } else {
      const usage = await usageOf(env.DB, "popup-02", now);
      const used = (usage.flavours.get(slug)?.held ?? 0) + (usage.flavours.get(slug)?.tally ?? 0);
      const current = await getPopup(env.DB, "popup-02");
      const target = Math.max(0, used - 1 + Math.floor(random() * 3));
      await updatePopup(
        env.DB,
        "popup-02",
        { ...current, flavours: current.flavours.map((f) => (f.slug === slug ? { ...f, stock: target } : f)) },
        { notify: false },
        now,
      );
    }
    assert.deepEqual(overcommitted("popup-02"), [], `step ${step}`);
  }
});

test("when every slice is on a pass, a walk-in tap is refused", async () => {
  await createPopup("popup-02", { flavours: [{ slug: "mango", name: "Mango", stock: 2 }] });
  await buyAndPay({ lines: [{ slug: "mango", qty: 2 }] });
  const now = new Date();
  const tap = {
    id: "walk-0001",
    popupId: "popup-02",
    slug: "mango",
    kind: "walkin",
    orderId: null,
    at: now.toISOString(),
    actor: ADMIN,
  };
  assert.equal(await addTally(env.DB, /** @type {const} */ (tap), now), "none_left");
});

test("stock can't be edited below what is sold, and a pop-up with sales can't be unpublished", async () => {
  await createPopup("popup-02");
  await buyAndPay({ lines: [{ slug: "mango", qty: 2 }] });
  const a = admin();
  await a.signIn();
  const popup = await getPopup(env.DB, "popup-02");
  const tooFew = await a.call("/admin/popups/popup-02", {
    form: editForm(popup, { flavourStock: ["6", "1"] }),
  });
  assert.match(await tooFew.text(), /Mango &amp; Cream can&#39;t go below 2 slices/);
  assert.equal((await getPopup(env.DB, "popup-02")).flavours[1].stock, 6);

  const unpublish = await a.call("/admin/popups/popup-02/unpublish", { form: {} });
  assert.match(await unpublish.text(), /can&#39;t be unpublished\. Cancel it instead/);
  assert.equal((await getPopup(env.DB, "popup-02")).status, "published");

  // The same check runs inside the update, so a pass bought mid-edit can't be edited away.
  const usage = await usageOf(env.DB, "popup-02", new Date());
  assert.equal(usage.flavours.get("mango").held, 2);
  assert.equal(
    await updatePopup(
      env.DB,
      "popup-02",
      { ...popup, flavours: [popup.flavours[0], { ...popup.flavours[1], stock: 1 }] },
      { notify: false },
      new Date(),
    ),
    false,
  );
});

// ---- Early access ----

test("five stamps open the next pop-up early, to the same email and a phone that collected", async () => {
  const past = Date.now() - 60 * DAY;
  for (let i = 0; i < 5; i++) {
    const id = `past-${i}`;
    await insertPopup(
      env.DB,
      id,
      fields({ startsAt: myt(past + i * DAY), endsAt: myt(past + i * DAY + HOUR) }),
      new Date(past - DAY),
    );
    env.DB.sqlite.prepare("UPDATE popups SET status = 'published' WHERE id = ?").run(id);
    env.DB.sqlite
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes, total_sen,
           created_at, updated_at, popup_id, email_key, paid_at)
         VALUES (?, 'key', 'popup', 'collected', 'Aisha', 'aisha@example.com', '+60123456789', '', '2026-01-01', 'any', 1, 3000, ?, ?, ?, 'aisha@example.com', ?)`,
      )
      .run(
        `BIC-PAST0${i}`,
        new Date(past).toISOString(),
        new Date(past).toISOString(),
        id,
        new Date(past).toISOString(),
      );
  }
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });

  const ask = async (/** @type {string} */ email, /** @type {string} */ phone) => {
    const url = new URL(`${ORIGIN}/api/popup-early`);
    const request = new Request(url, {
      method: "POST",
      body: JSON.stringify({ popupId: "popup-02", email, phone }),
      headers: { origin: ORIGIN, "content-type": "application/json" },
    });
    return (await popupRoutes(request, env, ctx, url))?.json();
  };
  assert.deepEqual(await ask("AISHA@example.com", "012 345 6789"), { early: true }, "asked before choosing slices");
  const no = await ask("b@example.com", "0122222222");
  assert.equal(no.early, false);
  assert.match(no.message, /No early access on these details\. Pre-orders open to everyone/);
  assert.equal((await ask("aisha@example.com", "0199999999")).early, false, "the email alone isn't enough");
  const nullUrl = new URL(`${ORIGIN}/api/popup-early`);
  const nullBody = await popupRoutes(
    new Request(nullUrl, {
      method: "POST",
      body: "null",
      headers: { origin: ORIGIN, "content-type": "application/json" },
    }),
    env,
    ctx,
    nullUrl,
  );
  assert.equal(nullBody?.status, 404, "a body that isn't an object is a plain refusal");

  const stranger = await buy({ email: "b@example.com", phone: "0122222222" });
  assert.equal(stranger.status, 403);
  assert.match(stranger.body.error, /passport holders/);
  const otherPhone = await buy({ email: "aisha@example.com", phone: "0199999999" });
  assert.equal(otherPhone.status, 403);
  const holder = await buy({ email: "aisha@example.com", phone: "012 345 6789" });
  assert.equal(holder.status, 200, holder.body.error);
  await pay(holder.body.orderId);

  await createPopup("popup-03", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  const again = await buy({ popupId: "popup-03", email: "aisha@example.com", phone: "012 345 6789" });
  assert.equal(again.status, 403, "one early access per five stamps");
});

test("an unpaid early checkout uses the reward, but going back to change it doesn't", async () => {
  const past = Date.now() - 60 * DAY;
  for (let i = 0; i < 5; i++) {
    const id = `past-${i}`;
    await insertPopup(
      env.DB,
      id,
      fields({ startsAt: myt(past + i * DAY), endsAt: myt(past + i * DAY + HOUR) }),
      new Date(past - DAY),
    );
    env.DB.sqlite.prepare("UPDATE popups SET status = 'published' WHERE id = ?").run(id);
    env.DB.sqlite
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes, total_sen,
           created_at, updated_at, popup_id, email_key, paid_at)
         VALUES (?, 'key', 'popup', 'collected', 'Aisha', 'aisha@example.com', '+60123456789', '', '2026-01-01', 'any', 1, 3000, ?, ?, ?, 'aisha@example.com', ?)`,
      )
      .run(
        `BIC-PAST0${i}`,
        new Date(past).toISOString(),
        new Date(past).toISOString(),
        id,
        new Date(past).toISOString(),
      );
  }
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  await createPopup("popup-03", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  const holder = { email: "aisha@example.com", phone: "012 345 6789" };

  const first = await buy({ ...holder, popupId: "popup-02" });
  assert.equal(first.status, 200, first.body.error);
  const elsewhere = await buy({ ...holder, popupId: "popup-03" });
  assert.equal(elsewhere.status, 403, "the unpaid checkout at popup-02 already uses the reward");

  const changed = await buy({ ...holder, popupId: "popup-02", lines: [{ slug: "mango", qty: 2 }] });
  assert.equal(changed.status, 200, changed.body.error);
  assert.equal(await statusOf(first.body.orderId), "cancelled");
});

// ---- The door ----

test("the door asks CHIP about a pass that isn't paid here yet, even one whose checkout lapsed", async () => {
  await createPopup("popup-02");
  await createPopup("popup-03");
  const waiting = (await buy({ lines: [{ slug: "mango", qty: 1 }] })).body.orderId;
  const lapsed = (await buy({ email: "b@example.com", phone: "0122222222" })).body.orderId;
  const unpaid = (await buy({ email: "c@example.com", phone: "0133333333" })).body.orderId;
  const elsewhere = await buyAndPay({ popupId: "popup-03", email: "d@example.com", phone: "0144444444" });
  env.DB.sqlite
    .prepare("UPDATE orders SET status = 'expired', hold_until = ? WHERE id = ?")
    .run(new Date(Date.now() - MIN).toISOString(), lapsed);
  for (const id of [waiting, lapsed])
    chip.set(/** @type {string} */ ((await db.getOrder(env.DB, id))?.paymentId), "paid");
  const a = admin();
  await a.signIn();
  /** @param {string} order */
  const check = async (order) => (await a.call("/admin/popups/popup-02/door/check", { form: { order } })).json();

  const first = await check(waiting);
  assert.equal(first.outcome, "paid");
  assert.equal(first.guests.find((/** @type {{ id: string }} */ g) => g.id === waiting)?.status, "paid");
  assert.equal(await statusOf(waiting), "paid");
  assert.ok(
    emails.some((e) => e.subject.includes(waiting)),
    "the pass confirmation goes out as usual",
  );

  const late = await check(lapsed);
  assert.equal(late.outcome, "paid");
  assert.ok(
    late.guests.some((/** @type {{ id: string }} */ g) => g.id === lapsed),
    "a lapsed checkout joins the list once paid",
  );

  assert.equal((await check(unpaid)).outcome, "not_paid");
  assert.equal(await statusOf(unpaid), "pending_payment");
  assert.equal((await check(elsewhere)).outcome, "unknown", "another pop-up's pass isn't this door's");
});

test("the door tells a cancelled checkout from a cancelled pass that was paid", async () => {
  await createPopup("popup-02");
  const replaced = (await buy({})).body.orderId;
  const changed = await buy({ lines: [{ slug: "mango", qty: 2 }] });
  assert.equal(changed.status, 200, changed.body.error);
  assert.equal(await statusOf(replaced), "cancelled");
  const a = admin();
  await a.signIn();
  /** @param {string} order */
  const check = async (order) => (await a.call("/admin/popups/popup-02/door/check", { form: { order } })).json();
  assert.equal((await check(replaced)).outcome, "cancelled", "never paid, so nothing is being refunded");

  chip.set(/** @type {string} */ ((await db.getOrder(env.DB, replaced))?.paymentId), "paid");
  assert.equal(
    (await check(replaced)).outcome,
    "refunding",
    "paid after it was replaced: CHIP is asked, Marina refunds",
  );
  assert.ok((await db.getOrder(env.DB, replaced))?.events.some((e) => e.actor === PAID_AFTER_CANCEL));
});

test("double hand-over: online, offline on two devices, and a retried sync", async () => {
  const start = Date.now() - 30 * MIN;
  await createPopup("popup-02", { startsAt: myt(start), endsAt: myt(start + 3 * HOUR) });
  const id = await (async () => {
    // Bought before the start, while pre-orders were open.
    env.DB.sqlite.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'").run(myt(Date.now() + DAY));
    const bought = await buyAndPay();
    env.DB.sqlite.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'").run(myt(start));
    return bought;
  })();
  const a = admin();
  await a.signIn();

  const phoneA = { uid: uid(), type: "redeem", orderId: id, at: new Date(Date.now() - 5 * MIN).toISOString() };
  const phoneB = { uid: uid(), type: "redeem", orderId: id, at: new Date(Date.now() - 4 * MIN).toISOString() };
  const first = await a.sync("popup-02", [phoneA]);
  assert.equal(first.results[0].outcome, "collected");
  assert.equal(first.guests[0].status, "collected");

  const second = await a.sync("popup-02", [phoneB]);
  assert.equal(second.results[0].outcome, "already_collected");
  assert.equal(second.results[0].collectedAt, phoneA.at);
  assert.equal(second.guests[0].handovers, 2, "the second hand-over is on the record for Marina");

  const retried = await a.sync("popup-02", [phoneA]);
  assert.deepEqual(retried.results[0], { uid: phoneA.uid, outcome: "collected", collectedAt: phoneA.at });
  assert.equal(retried.guests[0].handovers, 2, "a retried sync records nothing new");

  const undo = await a.sync("popup-02", [
    { uid: uid(), type: "undo_redeem", orderId: id, at: new Date().toISOString() },
  ]);
  assert.equal(undo.results[0].outcome, "undone");
  assert.equal(await statusOf(id), "paid");

  const again = { uid: uid(), type: "redeem", orderId: id, at: new Date().toISOString() };
  const redone = await a.sync("popup-02", [again]);
  assert.equal(redone.results[0].outcome, "collected");
  assert.equal(redone.guests[0].collectedAt, again.at, "the time is the hand-over that stood, not the undone one");
  assert.equal(redone.guests[0].handovers, 1);
});

test("a swap at the hand-over stays on the pass for the next phone to see, and goes with an undo", async () => {
  const start = Date.now() - 30 * MIN;
  await createPopup("popup-02", { startsAt: myt(start), endsAt: myt(start + 3 * HOUR) });
  env.DB.sqlite.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'").run(myt(Date.now() + DAY));
  const id = await buyAndPay();
  env.DB.sqlite.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'").run(myt(start));
  const a = admin();
  await a.signIn();
  const before = await a.sync("popup-02", []);
  const guest = before.guests.find((/** @type {{ id: string }} */ g) => g.id === id);
  assert.deepEqual(guest.swappedIn, []);
  const from = guest.lines[0].slug;
  const to = before.popup.flavours.find((/** @type {{ slug: string }} */ f) => f.slug !== from).slug;
  const handed = await a.sync("popup-02", [
    { uid: uid(), type: "redeem", orderId: id, at: new Date().toISOString(), replace: [{ from, to }] },
  ]);
  assert.deepEqual(handed.guests.find((/** @type {{ id: string }} */ g) => g.id === id).swappedIn, [to]);
  const undone = await a.sync("popup-02", [
    { uid: uid(), type: "undo_redeem", orderId: id, at: new Date(Date.now() + 1000).toISOString() },
  ]);
  assert.deepEqual(undone.guests.find((/** @type {{ id: string }} */ g) => g.id === id).swappedIn, []);
});

test("the door refuses unpaid passes and taps outside the pop-up's hours", async () => {
  const start = Date.now() + DAY;
  await createPopup("popup-02", { startsAt: myt(start), endsAt: myt(start + 3 * HOUR) });
  const unpaid = (await buy()).body.orderId;
  const paid = await buyAndPay({ email: "b@example.com", phone: "0122222222" });
  const a = admin();
  await a.signIn();
  const sync = await a.sync("popup-02", [
    { uid: uid(), type: "redeem", orderId: paid, at: new Date().toISOString() },
    { uid: uid(), type: "redeem", orderId: unpaid, at: new Date(start).toISOString() },
    { uid: "x", type: "redeem", orderId: paid, at: new Date().toISOString() },
  ]);
  assert.deepEqual(
    sync.results.map((r) => r.outcome),
    ["outside_hours", "outside_hours", "invalid"],
  );
  assert.ok(
    sync.guests.some((g) => g.status === "unpaid" && g.phone === "+60123456789"),
    "found by phone at the table",
  );
});

test("a damaged slice is swapped from free stock, walk-ins are counted once, and undo takes one back", async () => {
  const start = Date.now() - 10 * MIN;
  await createPopup("popup-02", {
    startsAt: myt(start),
    endsAt: myt(start + 3 * HOUR),
    flavours: [
      { slug: "black-forest", name: "Black Forest", stock: 2 },
      { slug: "mango", name: "Mango & Cream", stock: 2 },
    ],
  });
  env.DB.sqlite.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'").run(myt(Date.now() + DAY));
  const id = await buyAndPay({ lines: [{ slug: "mango", qty: 2 }] });
  env.DB.sqlite.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'").run(myt(start));
  const a = admin();
  await a.signIn();
  const at = new Date().toISOString();
  const walk = { uid: uid(), type: "walkin", slug: "black-forest", at };
  const sync = await a.sync("popup-02", [
    { uid: uid(), type: "redeem", orderId: id, at, replace: [{ from: "mango", to: "black-forest" }] },
    walk,
    walk,
    { uid: uid(), type: "walkin", slug: "black-forest", at },
    { uid: uid(), type: "walkin", slug: "mango", at },
  ]);
  assert.deepEqual(
    sync.results.map((r) => r.outcome),
    ["collected", "recorded", "recorded", "none_left", "none_left"],
  );
  const bf = sync.inventory.find((f) => f.slug === "black-forest");
  assert.deepEqual([bf.walkins, bf.replacements, bf.left], [1, 1, 0]);
  const undone = await a.sync("popup-02", [{ uid: uid(), type: "undo_walkin", target: walk.uid, at }]);
  assert.equal(undone.inventory.find((f) => f.slug === "black-forest").left, 1);
  const handBack = await a.sync("popup-02", [{ uid: uid(), type: "undo_redeem", orderId: id, at }]);
  const after = handBack.inventory.find((f) => f.slug === "black-forest");
  assert.deepEqual([after.replacements, after.left], [0, 2], "an undone hand-over gives its swapped slice back");
  assert.deepEqual(overcommitted("popup-02"), []);
});

// ---- Changing and cancelling ----

test("a change of time after sales tells pass holders once, ten minutes after the last edit", async () => {
  await createPopup("popup-02");
  const id = await buyAndPay();
  const a = admin();
  await a.signIn();
  const popup = await getPopup(env.DB, "popup-02");
  emails = [];
  const later = new Date(Date.parse(popup.startsAt) + HOUR + 8 * HOUR).toISOString().slice(11, 16);
  const saved = await a.call("/admin/popups/popup-02", { form: editForm(popup, { start: later }) });
  assert.equal(saved.status, 303);
  const changed = await getPopup(env.DB, "popup-02");
  assert.equal(changed.revision, 1);

  await runPopupSchedules(env, new Date());
  assert.deepEqual(emails, [], "not while Marina may still be editing");
  await runPopupSchedules(env, new Date(Date.now() + 11 * MIN));
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, "aisha@example.com");
  assert.match(emails[0].subject, /is now/);
  assert.ok(emails[0].text.includes(id));
  await runPopupSchedules(env, new Date(Date.now() + 21 * MIN));
  assert.equal(emails.length, 1, "each change is sent once");

  const renamed = await a.call("/admin/popups/popup-02", {
    form: editForm(changed, { title: "Pop-up №2, now with gelato" }),
  });
  assert.equal(renamed.status, 303);
  assert.equal((await getPopup(env.DB, "popup-02")).revision, 1, "a new title alone isn't a change notice");
});

test("cancelling refunds everyone who paid, stops unpaid checkouts, and lists the refunds", async () => {
  await createPopup("popup-02");
  const paid = await buyAndPay();
  const unpaid = (await buy({ email: "b@example.com", phone: "0122222222" })).body.orderId;
  const a = admin();
  await a.signIn();
  emails = [];
  const cancelled = await a.call("/admin/popups/popup-02/cancel", { form: {} });
  assert.equal(cancelled.status, 303);
  assert.equal(await statusOf(paid), "cancelled");
  assert.equal(await statusOf(unpaid), "cancelled");
  assert.equal(chip.get((await db.getOrder(env.DB, unpaid)).paymentId), "cancelled");
  assert.equal(emails.length, 1);
  assert.match(emails[0].text, /RM30/);
  const page = await (await a.call("/admin/popups/popup-02")).text();
  assert.match(page, /Refunds to make/);
  assert.ok(page.includes((await db.getOrder(env.DB, paid)).paymentId), "the CHIP purchase to refund");

  // A payment that lands after the cancel is still money Marina must return.
  await pay(unpaid);
  assert.equal(await statusOf(unpaid), "cancelled");
  const after = await (await a.call("/admin/popups/popup-02")).text();
  assert.ok(after.includes((await db.getOrder(env.DB, unpaid)).paymentId));
  await runPopupSchedules(env, new Date());
  assert.equal(emails.filter((e) => e.to === "b@example.com").length, 1, "the late payer hears about the refund too");
});

test("a pop-up that has ended can't be cancelled, so its no-shows aren't refunded", async () => {
  await createPopup("popup-02");
  const id = await buyAndPay({});
  const startedAt = Date.now() - 5 * HOUR;
  env.DB.sqlite
    .prepare("UPDATE popups SET starts_at = ?, ends_at = ? WHERE id = 'popup-02'")
    .run(myt(startedAt), myt(startedAt + 2 * HOUR));
  emails.length = 0;
  const a = admin();
  await a.signIn();

  const response = await a.call("/admin/popups/popup-02/cancel", { form: {} });
  assert.equal(response.status, 400);
  assert.match(await response.text(), /has ended, so it can(&#39;|')t be cancelled/);
  assert.equal((await getPopup(env.DB, "popup-02"))?.status, "published");
  assert.equal(await statusOf(id), "paid");
  assert.deepEqual(emails, []);
});

test("one pass can be cancelled: its slices go back on sale and its holder is told once", async () => {
  await createPopup("popup-02");
  const aisha = await buyAndPay({ lines: [{ slug: "mango", qty: 2 }] });
  const bea = await buyAndPay({ email: "bea@example.com", phone: "0122222222", lines: [{ slug: "mango", qty: 2 }] });
  const heldBefore = (await usageOf(env.DB, "popup-02", new Date())).held;
  emails.length = 0;
  const a = admin();
  await a.signIn();

  const response = await a.call("/admin/popups/popup-02/cancel-pass", { form: { order: aisha } });
  assert.equal(response.status, 303);
  assert.equal(await statusOf(aisha), "cancelled");
  assert.equal((await usageOf(env.DB, "popup-02", new Date())).held, heldBefore - 2, "its slices are free again");
  assert.deepEqual(
    emails.map((e) => [e.to, e.subject]),
    [["aisha@example.com", `Your pass ${aisha} for Pop-up №2 is cancelled`]],
  );
  const page = await (await a.call("/admin/popups/popup-02")).text();
  assert.match(page, /Refunds to make/);
  assert.match(page, new RegExp(`${aisha}[\\s\\S]*Refund RM60`));

  env.DB.sqlite.prepare("UPDATE orders SET status = 'collected' WHERE id = ?").run(bea);
  const collected = await a.call("/admin/popups/popup-02/cancel-pass", { form: { order: bea } });
  assert.equal(collected.status, 400, "a collected pass stays collected");
  assert.equal(await statusOf(bea), "collected");

  emails.length = 0;
  await a.call("/admin/popups/popup-02/cancel", { form: {} });
  assert.deepEqual(emails, [], "cancelling the pop-up later doesn't email Aisha a second time");
});

test("a pass can't be cancelled once the pop-up has ended, and a failed cancellation email is sent again", async () => {
  await createPopup("popup-02");
  const aisha = await buyAndPay({});
  const bea = await buyAndPay({ email: "bea@example.com", phone: "0122222222" });
  env.DB.sqlite.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(bea);
  emails.length = 0;
  await runPopupSchedules(env, new Date());
  assert.deepEqual(
    emails.map((e) => e.to),
    ["bea@example.com"],
    "the cron tells a holder whose email didn't go",
  );
  await runPopupSchedules(env, new Date());
  assert.equal(emails.length, 1, "once");

  const a = admin();
  await a.signIn();
  env.DB.sqlite.prepare("UPDATE popups SET ends_at = ? WHERE id = 'popup-02'").run(myt(Date.now() - MIN));
  const late = await a.call("/admin/popups/popup-02/cancel-pass", { form: { order: aisha } });
  assert.equal(late.status, 400);
  assert.match(await late.text(), /has ended, so .* can(&#39;|')t be cancelled/);
  assert.equal(await statusOf(aisha), "paid");
  assert.doesNotMatch(await (await a.call("/admin/popups/popup-02")).text(), /Cancel pass/);
});

test("a repeated payment callback for a pass Marina cancelled isn't news", async () => {
  await createPopup("popup-02");
  const aisha = await buyAndPay({});
  const a = admin();
  await a.signIn();
  await a.call("/admin/popups/popup-02/cancel-pass", { form: { order: aisha } });
  telegrams.length = 0;
  await confirmPayment(env, aisha, "callback");
  assert.deepEqual(telegrams, [], "no paid-after-cancel alert");
  assert.ok(!(await db.getOrder(env.DB, aisha))?.events.some((e) => e.actor === PAID_AFTER_CANCEL));
});

test("a refund goes through CHIP once, and one CHIP refuses or doesn't answer stays owed", async () => {
  await createPopup("popup-02");
  const aisha = await buyAndPay({});
  const bea = await buyAndPay({ email: "bea@example.com", phone: "0122222222" });
  const a = admin();
  await a.signIn();
  await a.call("/admin/popups/popup-02/cancel-pass", { form: { order: aisha } });
  await a.call("/admin/popups/popup-02/cancel-pass", { form: { order: bea } });
  const purchaseOf = async (/** @type {string} */ id) => (await db.getOrder(env.DB, id))?.paymentId;

  const sent = await a.call("/admin/popups/popup-02/refund", { form: { order: aisha } });
  assert.equal(sent.status, 303);
  assert.match(sent.headers.get("location") ?? "", /m=refund_sent/);
  assert.deepEqual(refunds, [{ purchase: await purchaseOf(aisha), amount: 3000 }], "the whole amount, stated");
  const order = await db.getOrder(env.DB, aisha);
  assert.ok(order?.refundedAt);
  assert.ok(order.events.some((e) => e.status === "refunded" && e.actor === `${ADMIN} through CHIP`));
  await a.call("/admin/popups/popup-02/refund", { form: { order: aisha } });
  assert.equal(refunds.length, 1, "a second click sends nothing");

  refundReply = 400;
  const refusedNow = await a.call("/admin/popups/popup-02/refund", { form: { order: bea } });
  assert.equal(refusedNow.status, 400);
  assert.match(await refusedNow.text(), /CHIP refused the refund/);
  assert.equal((await db.getOrder(env.DB, bea))?.refundedAt, null, "still owed");

  refundReply = "down";
  const silent = await a.call("/admin/popups/popup-02/refund", { form: { order: bea } });
  assert.match(await silent.text(), /CHIP didn(&#39;|')t answer/);
  const stillOwed = await db.getOrder(env.DB, bea);
  assert.equal(stillOwed?.refundedAt, null);
  assert.ok(!stillOwed?.events.some((e) => e.status === "refunded"), "no refund left in its history");

  refundReply = 200;
  await a.call("/admin/popups/popup-02/refund", { form: { order: bea } });
  assert.equal(refunds.length, 2);
  assert.ok((await db.getOrder(env.DB, bea))?.refundedAt);
});

test("Marina's prep list goes once at the cut-off, and reminders go the day before", async () => {
  const start = hourFrom(Date.now() + DAY);
  await createPopup("popup-02", {
    startsAt: myt(start),
    endsAt: myt(start + 2 * HOUR),
    cutoffAt: myt(Date.now() + HOUR),
  });
  await buyAndPay();
  telegrams = [];
  await runPopupSchedules(env, new Date(Date.now() + 2 * HOUR));
  await runPopupSchedules(env, new Date(Date.now() + 2 * HOUR + 10 * MIN));
  assert.equal(telegrams.filter((t) => t.includes("Pre-orders closed")).length, 1);

  const midnight = Math.floor((Date.now() + 8 * HOUR) / DAY) * DAY - 8 * HOUR;
  const dayAfter = midnight + 2 * DAY + 12 * HOUR;
  await createPopup("popup-03", { startsAt: myt(dayAfter), endsAt: myt(dayAfter + 2 * HOUR) });
  await buyAndPay({ popupId: "popup-03", email: "b@example.com", phone: "0122222222" });
  emails = [];
  await runPopupSchedules(env, new Date(midnight + DAY + 9 * HOUR));
  assert.deepEqual(emails, [], "reminders start at 10am the day before");
  await runPopupSchedules(env, new Date(midnight + DAY + 12 * HOUR));
  await runPopupSchedules(env, new Date(midnight + DAY + 12 * HOUR + 10 * MIN));
  // Near midnight in Malaysia, popup-02's start rounds onto the same day, so its holder may get a reminder too.
  const toB = emails.filter((e) => e.to === "b@example.com");
  assert.equal(toB.length, 1, "one reminder, however often the schedule runs");
});

// ---- Retention ----

test("retention blanks a pass's email key and removes its change notices from the ledger", async () => {
  await createPopup("popup-02");
  const id = await buyAndPay();
  env.DB.sqlite
    .prepare(
      "INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES ('popup_changed', ?, 'aisha@example.com', ?)",
    )
    .run(`${id}~1`, new Date().toISOString());
  env.DB.sqlite
    .prepare("UPDATE orders SET paid_at = '2018-01-01T00:00:00Z', pickup_date = '2018-01-01' WHERE id = ?")
    .run(id);
  await removePersonalData(env.DB, new Date());
  const row = env.DB.sqlite.prepare("SELECT email, email_key, phone FROM orders WHERE id = ?").get(id);
  assert.deepEqual({ ...row }, { email: "", email_key: null, phone: "" });
  assert.equal(
    env.DB.sqlite
      .prepare("SELECT COUNT(*) AS n FROM notifications WHERE ref LIKE ? AND recipient <> 'telegram'")
      .get(`${id}%`).n,
    0,
  );
  assert.equal((await passesOf(env.DB, "popup-02", new Date()))[0].email, "");
});

// ---- The priority list ----

/** Five collected passes for one person, one per past pop-up, so the passport opens the next pop-up early. */
async function fiveStamps(/** @type {string} */ email, /** @type {string} */ phone) {
  const past = Date.now() - 60 * DAY;
  for (let i = 0; i < 5; i++) {
    const id = `past-${i}`;
    await insertPopup(
      env.DB,
      id,
      fields({ startsAt: myt(past + i * DAY), endsAt: myt(past + i * DAY + HOUR) }),
      new Date(past - DAY),
    );
    env.DB.sqlite.prepare("UPDATE popups SET status = 'published' WHERE id = ?").run(id);
    env.DB.sqlite
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes, total_sen,
           created_at, updated_at, popup_id, email_key, paid_at)
         VALUES (?, 'key', 'popup', 'collected', 'A', ?, ?, '', '2026-01-01', 'any', 1, 3000, ?, ?, ?, ?, ?)`,
      )
      .run(
        `BIC-PAST0${i}`,
        email,
        phone,
        new Date(past).toISOString(),
        new Date(past).toISOString(),
        id,
        email,
        new Date(past).toISOString(),
      );
  }
}

/** @param {string} email @param {string} phone @param {string} [popupId] */
async function askEarly(email, phone, popupId = "popup-02") {
  const url = new URL(`${ORIGIN}/api/popup-early`);
  const request = new Request(url, {
    method: "POST",
    body: JSON.stringify({ popupId, email, phone }),
    headers: { origin: ORIGIN, "content-type": "application/json" },
  });
  return (await popupRoutes(request, env, ctx, url))?.json();
}

const priorityOf = (/** @type {string} */ orderId) =>
  env.DB.sqlite.prepare("SELECT priority_id FROM orders WHERE id = ?").get(orderId)?.priority_id ?? null;

test("the priority list opens the next pop-up early, once, by phone or by email", async () => {
  const now = new Date();
  const nadia = await insertPriorityEntry(
    env.DB,
    { name: "Nadia", phone: "+60111111111", email: "nadia.z@gmail.com", note: "" },
    now,
  );
  const ben = await insertPriorityEntry(env.DB, { name: "Ben", phone: "+60122222222", email: "", note: "" }, now);
  await insertPriorityEntry(
    env.DB,
    { name: "Cara", phone: "", email: "cara@example.com", note: "Check the phone" },
    now,
  );
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });

  assert.deepEqual(await askEarly("someone@example.com", "011-1111 111"), { early: true }, "the phone alone matches");
  assert.deepEqual(
    await askEarly("NadiaZ+pop@gmail.com", "0199999999"),
    { early: true },
    "so does the email, as matched",
  );
  assert.deepEqual(await askEarly("cara@example.com", "0188888888"), { early: true });
  const stranger = await askEarly("x@example.com", "0177777777");
  assert.equal(stranger.early, false);
  assert.match(stranger.message, /priority list/);

  const refused = await buy({ email: "x@example.com", phone: "0177777777" });
  assert.equal(refused.status, 403);
  const first = await buy({ email: "ben@example.com", phone: "012 222 2222" });
  assert.equal(first.status, 200, first.body.error);
  assert.equal(priorityOf(first.body.orderId), ben);
  await pay(first.body.orderId);

  await createPopup("popup-03", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  const again = await buy({ popupId: "popup-03", email: "ben@example.com", phone: "012 222 2222" });
  assert.equal(again.status, 403, "one early pre-order per place on the list");

  const unpaid = await buy({ email: "nadia.z@gmail.com", phone: "0111111111" });
  assert.equal(unpaid.status, 200, unpaid.body.error);
  const elsewhere = await buy({ popupId: "popup-03", email: "nadia.z@gmail.com", phone: "0111111111" });
  assert.equal(elsewhere.status, 403, "an unpaid early checkout holds the place");
  const changed = await buy({ email: "nadia.z@gmail.com", phone: "0111111111", lines: [{ slug: "mango", qty: 2 }] });
  assert.equal(changed.status, 200, "going back to change it doesn't spend it twice");
  assert.equal(await statusOf(unpaid.body.orderId), "cancelled");
  assert.equal(priorityOf(changed.body.orderId), nadia);

  const list = await listPriority(env.DB, new Date());
  assert.deepEqual(
    list.map((e) => [e.position, e.name, e.usedBy?.status ?? null]),
    [
      [1, "Nadia", "pending_payment"],
      [2, "Ben", "paid"],
      [3, "Cara", null],
    ],
    "asking whether she has early access didn't spend Cara's",
  );
});

test("early access on the list leaves a passport's reward for another pop-up", async () => {
  await fiveStamps("aisha@example.com", "+60123456789");
  await insertPriorityEntry(env.DB, { name: "Aisha", phone: "+60123456789", email: "", note: "" }, new Date());
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  await createPopup("popup-03", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  const holder = { email: "aisha@example.com", phone: "012 345 6789" };
  const onList = await buy({ ...holder, popupId: "popup-02" });
  assert.equal(onList.status, 200, onList.body.error);
  assert.ok(priorityOf(onList.body.orderId), "the list is used first");
  await pay(onList.body.orderId);
  const passport = await buy({ ...holder, popupId: "popup-03" });
  assert.equal(passport.status, 200, passport.body.error);
  assert.equal(priorityOf(passport.body.orderId), null, "the passport's reward pays for this one");
  const third = await buy({ ...holder, popupId: "popup-03", email: "aisha@example.com" });
  assert.equal(third.status, 200, "changing that checkout keeps its early access");
});

test("two checkouts can't both take one place on the list", async () => {
  const id = await insertPriorityEntry(env.DB, { name: "Ben", phone: "+60122222222", email: "", note: "" }, new Date());
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48, perPersonMax: 4 });
  const popup = await getPopup(env.DB, "popup-02");
  assert.ok(popup);
  const pass = (/** @type {string} */ orderId, /** @type {string} */ email) => ({
    id: orderId,
    accessKey: "k",
    popupId: "popup-02",
    name: "Ben",
    email,
    emailKey: email,
    phone: "+60122222222",
    pickupDate: "2027-01-01",
    windowId: "any",
    lines: [{ slug: "black-forest", name: "Black Forest", qty: 1 }],
    slices: 1,
    unitPriceSen: 3000,
    holdUntil: new Date(Date.now() + 10 * MIN).toISOString(),
    clientKey: null,
    priorityId: id,
  });
  assert.ok(await insertPassIfRoom(env.DB, pass("BIC-RACE01", "a@example.com"), new Date()));
  assert.equal(await insertPassIfRoom(env.DB, pass("BIC-RACE02", "b@example.com"), new Date()), false);
});

test("Marina keeps the list in the admin: add, check, correct and remove", async () => {
  const a = admin();
  await a.signIn();
  await createPopup("popup-02");
  let page = await (await a.call("/admin/priority")).text();
  assert.match(page, /Nobody on the list yet/);
  assert.match(page, /has no early access/, "warns that the next pop-up has no early window");

  const bad = await a.call("/admin/priority", { form: { name: "Ben", phone: "12", email: "" } });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /Check the phone number/);
  const none = await a.call("/admin/priority", { form: { name: "Ben", phone: "", email: "" } });
  assert.match(await none.text(), /Add a phone number or an email/);

  const added = await a.call("/admin/priority", {
    form: { name: "Ben", phone: "012-222 2222", email: "Ben@Example.com", note: "Email unclear" },
  });
  assert.equal(added.status, 303);
  const [entry] = await listPriority(env.DB, new Date());
  assert.deepEqual(
    { name: entry.name, phone: entry.phone, email: entry.email, note: entry.note, position: entry.position },
    { name: "Ben", phone: "+60122222222", email: "ben@example.com", note: "Email unclear", position: 1 },
  );
  page = await (await a.call("/admin/priority")).text();
  assert.match(page, /1\. Ben/);
  assert.match(page, /1 with a note to check/);

  const saved = await a.call(`/admin/priority/${entry.id}`, {
    form: { name: "Ben Tan", phone: "0122222222", email: "ben@example.com", note: "" },
  });
  assert.equal(saved.status, 303);
  assert.equal((await listPriority(env.DB, new Date()))[0].name, "Ben Tan");

  await a.call(`/admin/priority/${entry.id}/delete`, { form: {} });
  assert.equal((await listPriority(env.DB, new Date())).length, 0);
});

test("retention removes priority-list entries a year after they were added", async () => {
  const now = new Date();
  await insertPriorityEntry(
    env.DB,
    { name: "Old", phone: "+60111111111", email: "", note: "" },
    new Date(now.getTime() - 400 * DAY),
  );
  await insertPriorityEntry(
    env.DB,
    { name: "New", phone: "+60122222222", email: "", note: "" },
    new Date(now.getTime() - 30 * DAY),
  );
  const removed = await removePersonalData(env.DB, now);
  assert.equal(removed.priority, 1);
  assert.deepEqual(
    (await listPriority(env.DB, now)).map((e) => e.name),
    ["New"],
  );
});
