// Pop-ups end to end against a real Postgres: buying passes, paying, the door, cancelling and changing a pop-up, and
// the rules that have to hold whatever order things happen in.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { icsFor } from "../site/js/calendar.js";
import { schedule } from "../site/js/schedule.js";
import { localDb } from "../tools/local-db.mjs";
import { accountRoutes } from "../worker/account/public.js";
import { failedEmails } from "../worker/admin/inbox.js";
import { loadOrder } from "../worker/admin/orders.js";
import { recordsOfAccount } from "../worker/db/accounts.js";
import { getOrder, listOrders, moveOrder } from "../worker/db/orders.js";
import { insertPassIfRoom, passesOf, redeemPass, undoRedeem } from "../worker/db/passes.js";
import { addTally, getPopup, insertPopup, setPopupStatus, updatePopup, usageOf } from "../worker/db/popups.js";
import { insertPriorityEntry, listPriority } from "../worker/db/priority.js";
import { nutsIn } from "../worker/domain/catalog.js";
import { PAID_AFTER_CANCEL } from "../worker/domain/order.js";
import { emailKey } from "../worker/domain/popup.js";
import { listingOf } from "../worker/domain/waitlist.js";
import worker from "../worker/index.js";
import { sendEmail } from "../worker/notify.js";
import * as orders from "../worker/orders/commands.js";
import { confirmPayment } from "../worker/orders/commands.js";
import { expireHolds, reconcilePayments, sendMissedConfirmations } from "../worker/orders/jobs.js";
import { orderApi } from "../worker/orders/routes.js";
import { cancelPass, cancelPopup, endPreorders, loadPopup, savePopup, unpublishPopup } from "../worker/popups/admin.js";
import { recordBounces } from "../worker/popups/bounces.js";
import { doorApiRoutes } from "../worker/popups/door.js";
import {
  addPriority,
  emailPriority,
  emailPriorityOne,
  loadPriorityEntry,
  loadPriorityList,
  removePriority,
  savePriority,
} from "../worker/popups/priority.js";
import { popupRoutes } from "../worker/popups/public.js";
import { runPopupSchedules } from "../worker/popups/schedule.js";
import { actOf } from "../worker/result.js";
import { removePersonalData } from "../worker/retention.js";
import { shopRoutes } from "../worker/shop/routes.js";
import { runWaitlistSchedules } from "../worker/waitlist/notify.js";
import { accountCookie } from "./support/account.js";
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
  paying.clear();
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
    DB: localDb(),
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
    listReserve: 0,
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

/** Each buyer's own network, by the details they type. @type {Map<string, string>} */
const networks = new Map();
/** @param {string} email @param {string} phone */
function networkOf(email, phone) {
  const who = `${email} ${phone}`;
  if (!networks.has(who)) networks.set(who, `10.0.0.${networks.size + 1}`);
  return /** @type {string} */ (networks.get(who));
}
/** The checkout each buyer's browser remembers for a pop-up (`bic.paying`). @type {Map<string, { id: string, key: string }>} */
const paying = new Map();
/**
 * Buy through the public API, as the page does. `from` is another device, on that network, which remembers nothing.
 * @param {{ popupId?: string, email?: string, phone?: string, name?: string, lines?: { slug: string, qty: number }[], windowId?: string, from?: string, replaces?: { id: string, key: string }, cookie?: string }} [o]
 */
async function buy(o = {}) {
  const url = new URL(`${ORIGIN}/api/popup-orders`);
  const browser = [o.popupId, o.email, o.phone].join();
  const body = {
    popupId: o.popupId ?? "popup-02",
    lines: o.lines ?? [{ slug: "black-forest", qty: 1 }],
    windowId: o.windowId ?? "any",
    name: o.name ?? "Aisha Rahman",
    email: o.email ?? "aisha@example.com",
    phone: o.phone ?? "012-345 6789",
    replaces: o.replaces ?? (o.from ? null : (paying.get(browser) ?? null)),
  };
  const request = new Request(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      "cf-connecting-ip": o.from ?? networkOf(body.email, body.phone),
      cookie: o.cookie ?? "",
    },
  });
  const response = await popupRoutes(request, env, ctx, url);
  assert.ok(response);
  const answer = { status: response.status, body: await response.json() };
  if (response.ok && !o.from) paying.set(browser, { id: answer.body.orderId, key: answer.body.orderKey });
  return answer;
}

/** Buy and pay; returns the pass id. @param {Parameters<typeof buy>[0]} [o] */
async function buyAndPay(o) {
  const bought = await buy(o);
  assert.equal(bought.status, 200, bought.body.error);
  await pay(bought.body.orderId);
  return bought.body.orderId;
}

/** A page or an answer from the pop-up's routes, as text. @param {string} path @param {HeadersInit} [headers] */
async function visit(path, headers) {
  const url = new URL(path, ORIGIN);
  const response = await popupRoutes(new Request(url, { headers }), env, ctx, url);
  assert.ok(response, path);
  return { status: response.status, text: await response.text() };
}

/** @param {string} orderId */
async function pay(orderId) {
  const order = await getOrder(env.DB, orderId);
  assert.ok(order?.paymentId);
  chip.set(order.paymentId, "paid");
  await reconcilePayments(env, new Date());
}

const statusOf = async (/** @type {string} */ id) => (await getOrder(env.DB, id))?.status;

/** Slices on holding passes plus the tally, per flavour, against stock: the invariant. */
async function overcommitted(popupId) {
  const now = new Date().toISOString();
  return (
    await env.DB.prepare(
      `SELECT f.slug, f.stock,
         COALESCE((SELECT SUM(oi.qty) FROM order_items oi JOIN orders o ON o.id = oi.order_id
           WHERE o.popup_id = f.popup_id AND oi.slug = f.slug
             AND (o.status IN ('paid', 'collected') OR (o.status = 'pending_payment' AND o.hold_until > ?))), 0)
         + (SELECT COUNT(*) FROM popup_tally t WHERE t.popup_id = f.popup_id AND t.slug = f.slug) AS used
       FROM popup_flavours f WHERE f.popup_id = ?`,
    )
      .bind(now, popupId)
      .all()
  ).results.filter((r) => r.used > r.stock);
}

/** A signed-in admin, as the admin's loaders and actions take her. @returns {import("../worker/admin/app.js").AdminCtx} */
function signedIn() {
  const now = new Date();
  const waitUntil = (/** @type {Promise<unknown>} */ work) => void pending.push(work);
  return {
    env,
    admin: ADMIN,
    deps: { sendEmail, orders, wait: async () => {} },
    now,
    waitUntil,
    act: actOf(ADMIN, now, waitUntil, async () => {}),
  };
}

/** A submitted form. Arrays become repeated fields. @param {Record<string, string | string[]>} fields */
function formOf(fields) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) for (const one of [value].flat()) data.append(name, one);
  return data;
}

/**
 * An admin action with its form, once the emails and other work it leaves running are done.
 * @param {(c: import("../worker/admin/app.js").AdminCtx, form: FormData) => Promise<import("../worker/admin/app.js").ActionResult>} action
 * @param {Record<string, string | string[]>} fields
 */
async function run(action, fields) {
  const result = await action(signedIn(), formOf(fields));
  await Promise.all(pending.splice(0));
  return result;
}

/** A pop-up's admin page, as its loader gives it. @param {string} id */
async function popupPage(id) {
  const page = await loadPopup(signedIn(), id);
  assert.ok(page, id);
  return page;
}

/** One of the door's JSON endpoints, answered as the admin gate would. @param {string} popupId @param {"sync" | "check"} kind @param {Record<string, string>} fields */
async function door(popupId, kind, fields) {
  const path = `/admin/popups/${popupId}/door/${kind}`;
  const route = doorApiRoutes.find((r) => r.method === "POST" && r.path.test(path));
  assert.ok(route, path);
  const response = await route.handle({
    ...signedIn(),
    url: new URL(path, ORIGIN),
    params: [popupId],
    form: formOf(fields),
  });
  await Promise.all(pending.splice(0));
  assert.equal(response.status, 200);
  return response.json();
}

/** @param {string} popupId @param {unknown[]} items */
const sync = (popupId, items) => door(popupId, "sync", { payload: JSON.stringify({ items }) });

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
    listReserve: String(p.listReserve),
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

  const url = new URL(`${ORIGIN}/api/popups`);
  const response = await popupRoutes(new Request(url), env, ctx, url);
  assert.equal(response?.headers.get("cache-control"), "public, max-age=30", "nothing personal: browsers may keep it");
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
  const orders = await listOrders(env.DB, {});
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
  assert.deepEqual(await overcommitted("popup-02"), []);
});

test("the per-person limit holds across checkouts by email and phone together, and Marina hears of passes sharing one", async () => {
  await createPopup("popup-02");
  await buyAndPay({ email: "Aisha.R@gmail.com", phone: "012-345 6789", lines: [{ slug: "mango", qty: 2 }] });
  const both = await buy({ email: "aishar+again@gmail.com", phone: "+60 12-345 6789" });
  assert.equal(both.status, 409);
  assert.match(both.body.error, /limit per person for this pop-up \(2 slices\)/);
  // One of the two is easily known: refusing over it would tell a stranger who has a pass, and use up someone's limit.
  telegrams = [];
  const samePhone = await buyAndPay({ email: "someone.else@example.com", phone: "012-345 6789" });
  const heard = telegrams.filter((t) => t.includes("Same email or phone"));
  assert.equal(heard.length, 1, "she decides whether it's one person");
  assert.match(heard[0], new RegExp(samePhone));
  telegrams = [];
  await buyAndPay({ email: "nobody@example.com", phone: "018-888 8888" });
  assert.ok(!telegrams.some((t) => t.includes("Same email or phone")));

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
        phone: "+60123456789",
        pickupDate: popup.startsAt.slice(0, 10),
        windowId: "any",
        lines: [{ slug: "black-forest", name: "Black Forest", qty: 1 }],
        slices: 1,
        unitPriceSen: 3000,
        holdUntil: new Date(Date.now() + 20 * MIN).toISOString(),
        clientKey: null,
        unpaidMax: 4,
      },
      new Date(),
    ),
    false,
  );
});

test("one network can't hold most of a pop-up unpaid, nor by letting checkouts lapse and opening more", async () => {
  await createPopup("popup-02"); // 12 slices, so 4 at most
  const from = "203.0.113.9";
  /** @param {number} n */
  const two = (n) =>
    buy({ email: `q${n}@example.com`, phone: `013000000${n}`, lines: [{ slug: "mango", qty: 2 }], from });
  const first = await two(1);
  assert.deepEqual([first.status, (await two(2)).status], [200, 200]);
  const refused = await two(3);
  assert.equal(refused.status, 429);
  assert.match(refused.body.error, /Too many open checkouts from your connection/);
  assert.equal((await buy({ email: "z@example.com", phone: "0139999999" })).status, 200, "nobody else is held up");

  await pay(first.body.orderId);
  assert.equal((await two(4)).status, 200, "paid slices no longer count");
  const lapse = (/** @type {number} */ ago) =>
    env.DB.prepare("UPDATE orders SET hold_until = ? WHERE paid_at IS NULL")
      .bind(new Date(Date.now() - ago).toISOString())
      .run();
  await lapse(MIN);
  await expireHolds(env, new Date());
  assert.deepEqual([(await two(5)).status, (await two(6)).status], [200, 429], "those just lapsed count half");
  await lapse(3 * HOUR);
  await expireHolds(env, new Date());
  assert.deepEqual([(await two(7)).status, (await two(8)).status], [200, 200]);
  await lapse(3 * HOUR);
  await expireHolds(env, new Date());
  const kept = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM orders WHERE status = 'expired' AND client_key IS NOT NULL",
  ).first();
  assert.equal(kept?.n, 0, "and the network is forgotten once it no longer counts");
});

test("a pop-up taken back to draft isn't shown to someone whose checkout for it lapsed", async () => {
  await createPopup("popup-02");
  const { orderId, orderKey } = (await buy()).body;
  await env.DB.prepare("UPDATE orders SET status = 'expired' WHERE id = ?").bind(orderId).run();
  assert.equal((await visit(`/pass/${orderId}?k=${orderKey}`, { accept: "application/json" })).status, 200);
  await env.DB.prepare("UPDATE popups SET status = 'draft', title = 'A secret'").run();
  assert.equal((await visit(`/pass/${orderId}?k=${orderKey}`, { accept: "application/json" })).status, 404);
  const url = new URL(`${ORIGIN}/pass/${orderId}?k=${orderKey}`);
  assert.equal(await popupRoutes(new Request(url), env, ctx, url), null);
});

test("going back and checking out again replaces the unpaid checkout instead of counting twice", async () => {
  await createPopup("popup-02");
  const first = await buy({ lines: [{ slug: "mango", qty: 2 }] });
  const second = await buy({ lines: [{ slug: "black-forest", qty: 2 }] });
  assert.equal(second.status, 200, second.body.error);
  assert.equal(await statusOf(first.body.orderId), "cancelled");
  const firstPayment = (await getOrder(env.DB, first.body.orderId))?.paymentId;
  assert.equal(chip.get(firstPayment), "cancelled", "the old checkout can't be paid any more");

  const lost = await buy({ replaces: { id: "BIC-AAAAAA", key: "" }, lines: [{ slug: "mango", qty: 2 }] });
  assert.equal(lost.status, 409, "without its secret, nothing is replaced");
  assert.match(lost.body.error, /already have an open checkout/);

  const stranger = await buy({ phone: "0199999999", lines: [{ slug: "mango", qty: 1 }] });
  assert.equal(stranger.status, 200, "a checkout nobody has paid for doesn't use up the limit of the email it names");
  assert.equal(await statusOf(second.body.orderId), "pending_payment", "and can't cancel the real buyer's checkout");
});

test("only the checkout's own secret replaces it, never the buyer's details, even from their network", async () => {
  await createPopup("popup-02");
  const first = await buy({ from: "203.0.113.1" });
  const elsewhere = await buy({ from: "203.0.113.2" });
  assert.equal(elsewhere.status, 200, elsewhere.body.error);
  assert.equal(await statusOf(first.body.orderId), "pending_payment", "the details alone cancel nothing");
  await buy({ from: "203.0.113.1" });
  assert.equal(await statusOf(first.body.orderId), "pending_payment", "a phone company's network is shared");

  const guessed = await buy({ from: "203.0.113.3", replaces: { id: first.body.orderId, key: "wrong" } });
  assert.equal(guessed.status, 200, guessed.body.error);
  assert.equal(await statusOf(first.body.orderId), "pending_payment", "nor does the wrong secret");

  const moved = await buy({ from: "203.0.113.4", replaces: { id: first.body.orderId, key: first.body.orderKey } });
  assert.equal(moved.status, 200, moved.body.error);
  assert.equal(await statusOf(first.body.orderId), "cancelled", "a phone that changed network still replaces its own");
});

test("a checkout changed again and again runs out of time instead of holding slices for good", async () => {
  await createPopup("popup-02");
  const first = await buy();
  const back = async (/** @type {string} */ id, /** @type {number} */ minutes) => {
    const at = new Date(Date.now() - minutes * MIN).toISOString();
    await env.DB.prepare("UPDATE order_events SET at = ? WHERE order_id = ?").bind(at, id).run();
  };
  await back(first.body.orderId, 30);
  const second = await buy();
  assert.equal(second.status, 200, second.body.error);
  const held = Date.parse((await getOrder(env.DB, second.body.orderId))?.holdUntil ?? "") - Date.now();
  assert.ok(held <= 10 * MIN && held > 8 * MIN, "two holds of 20 minutes, counted from the first checkout");
  await back(second.body.orderId, 37);
  const third = await buy();
  assert.equal(third.status, 409);
  assert.match(third.body.error, /can no longer be changed/);
  assert.equal(await statusOf(second.body.orderId), "pending_payment", "and can still be paid");
});

test("a checkout paid while it was being changed stands, and the new one is stopped", async () => {
  await createPopup("popup-02");
  const first = await buy();
  const paying = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/purchases/") && init?.method === "POST")
      await env.DB.prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?")
        .bind(new Date().toISOString(), first.body.orderId)
        .run();
    return paying(input, init);
  };
  const second = await buy({ lines: [{ slug: "mango", qty: 1 }] });
  assert.equal(second.status, 409);
  assert.match(second.body.error, /earlier checkout has been paid/);
  assert.equal(await statusOf(first.body.orderId), "paid");
  const holding = (await passesOf(env.DB, "popup-02", new Date())).filter((x) => x.status === "pending_payment");
  assert.deepEqual(holding, [], "nothing else is left holding slices");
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
  assert.match(change.body.error, /Black Forest is sold out/);
  assert.equal(await statusOf(first.body.orderId), "pending_payment", "the first checkout still holds its slices");
  const firstPayment = (await getOrder(env.DB, first.body.orderId))?.paymentId;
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
  const firstPayment = (await getOrder(env.DB, first.body.orderId))?.paymentId;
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

test("back from the payment page, the tab can ask where its checkout stands and what it holds", async () => {
  await createPopup("popup-02", { windowMinutes: 20, windowCapacity: 2 });
  const { orderId, orderKey } = (await buy({ lines: [{ slug: "mango", qty: 2 }], windowId: "20" })).body;
  const json = { accept: "application/json" };
  const ask = async (/** @type {string} */ key) => {
    const answer = await visit(`/pass/${orderId}?k=${key}`, json);
    return { status: answer.status, body: JSON.parse(answer.text) };
  };
  const waiting = (await ask(orderKey)).body;
  assert.match(waiting.until, /\d/);
  assert.deepEqual(waiting, {
    stage: "pay",
    until: waiting.until,
    lines: [{ slug: "mango", qty: 2 }],
    windowId: "20",
  });
  assert.equal((await ask("wrong")).status, 404, "only with the checkout's own secret");
  assert.match(
    (await visit("/popups/popup-02")).text,
    /id="pop-paying"[^>]*hidden>/,
    "with a place to say it's waiting",
  );
  assert.match((await visit(`/pass/${orderId}?k=${orderKey}`)).text, /Pay now/, "and its page to pay on");
  await pay(orderId);
  assert.equal((await ask(orderKey)).body.stage, "ready");
});

test("when every collection time is full, the page says so, though slices are left", async () => {
  await createPopup("popup-02", { windowMinutes: 20, windowCapacity: 1, walkinReserve: 1 });
  const note = /id="pop-full" (hidden)?>All collection times are full\. Walk-ins are welcome/;
  assert.equal(note.exec((await visit("/popups/popup-02")).text)?.[1], "hidden");
  await env.DB.prepare("UPDATE popups SET ends_at = ?")
    .bind(myt(hourFrom(Date.now() + 3 * DAY) + 20 * MIN))
    .run();
  assert.equal((await buy({ windowId: "0" })).status, 200);
  const full = (await visit("/popups/popup-02")).text;
  const said = note.exec(full);
  assert.ok(said && said[1] === undefined, "in view");
  assert.match(full, /5 left/);
});

test("once pre-orders have closed, each flavour's count is what's at the table, and only a pop-up that is on says now", async () => {
  await createPopup("popup-02", { perPersonMax: 6, walkinReserve: 6 });
  await buyAndPay({ lines: [{ slug: "black-forest", qty: 6 }] });
  const soldOut = (await visit("/popups/popup-02")).text;
  assert.match(soldOut, /Pre-orders are sold out/);
  assert.doesNotMatch(soldOut, /available on-site now|\d left/, "the slices aren't there yet");

  const counts = async () =>
    [...(await visit("/popups/popup-02")).text.matchAll(/data-left >([^<]+)</g)].map((m) => m[1]);
  await env.DB.prepare("UPDATE popups SET cutoff_at = ?")
    .bind(myt(Date.now() - 2 * MIN))
    .run();
  assert.deepEqual(await counts(), ["Sold out", "6 left"]);
  await env.DB.prepare("UPDATE popups SET starts_at = ?")
    .bind(myt(Date.now() - 2 * MIN))
    .run();
  assert.deepEqual(await counts(), ["Sold out", "6 left"]);
  assert.match((await visit("/popups/popup-02")).text, /<span data-at-table>6<\/span> slices available on-site now/);
});

test("a personal link's greeting fits the moment: before pre-orders, during them, and gone after", async () => {
  const ben = await insertPriorityEntry(
    env.DB,
    { name: "Ben", phone: "", email: "ben@example.com", note: "" },
    new Date(),
  );
  await createPopup("popup-02", { opensAt: myt(Date.now() + 2 * DAY), earlyHours: 24 });
  const page = async () => (await visit(`/popups/popup-02?p=${ben}`)).text;
  const before = await page();
  assert.match(before, /Early access opens <strong>[^<]+<\/strong>\. Use this link again when access opens/);
  assert.doesNotMatch(before, /filled in your details/, "there is no form yet");

  await env.DB.prepare("UPDATE popups SET early_hours = 72").run();
  assert.match(await page(), /Early access is open[\s\S]*details are pre-filled/);

  await env.DB.prepare("UPDATE popups SET opens_at = ?, cutoff_at = ?")
    .bind(myt(Date.now() - HOUR), myt(Date.now() - 2 * MIN))
    .run();
  const closed = await page();
  assert.match(closed, /Pre-orders are finished\.<\/strong> Your invitation can no longer be used\./);
  assert.doesNotMatch(closed, /priority list, Ben|aren't open right now/);
});

test("with no slices kept for walk-ins, a pop-up whose pre-orders are over only says when to collect", async () => {
  await createPopup("popup-02", { perPersonMax: 1 });
  const id = await buyAndPay({ lines: [{ slug: "mango", qty: 1 }] });
  const open = (await visit("/popups/popup-02")).text;
  assert.match(open, /No\. Slices are sold by pre-order only\./);
  assert.doesNotMatch(open, /walk-ins/i);

  const at = (/** @type {string} */ column) =>
    env.DB.prepare(`UPDATE popups SET ${column} = ?`)
      .bind(myt(Date.now() - 2 * MIN))
      .run();
  await at("cutoff_at");
  const closed = await visit("/popups/popup-02");
  await at("starts_at");
  const live = await visit("/popups/popup-02");
  for (const { text } of [closed, live]) {
    assert.match(text, /Pre-orders are finished\.<\/strong> If you have a pass, collect on \w+day \d+ \w+, /);
    assert.match(text, /class="shop has-bar"[\s\S]*href="\/account\/news">Email me next time</);
    assert.match(text, /The slices<[\s\S]*Mango &amp; Cream/, "pass holders can still look up the allergens");
    assert.doesNotMatch(text, /walk-ins|\d left|available on-site|id="pop-form"|How to order|a slice<\/p>/i);
  }
  assert.equal((await buy({ email: "b@example.com", phone: "0122222222" })).body.error, "Pre-orders are closed.");

  const pass = await getOrder(env.DB, id);
  assert.equal(pass?.status, "paid", "a pass already paid for is untouched");
  await at("ends_at");
  assert.match((await visit("/popups/popup-02")).text, /has ended<[\s\S]*href="\/account\/news"/);
});

test("when pre-orders close as they would open to everyone, nothing promises a sale to everyone", async () => {
  const opens = hourFrom(Date.now() + 2 * DAY);
  const ben = await insertPriorityEntry(
    env.DB,
    { name: "Ben", phone: "", email: "ben@example.com", note: "" },
    new Date(),
  );
  await createPopup("popup-02", { opensAt: myt(opens), cutoffAt: myt(opens + MIN), earlyHours: 24 });
  const pages = async () => [
    (await visit("/popups/popup-02")).text,
    (await visit(`/popups/popup-02?p=${ben}`)).text,
    String((await buy()).body.error),
  ];
  const before = await pages();
  await env.DB.prepare("UPDATE popups SET early_hours = 72").run();
  const early = await pages();
  for (const text of [...before, ...early]) assert.doesNotMatch(text, /to everyone/i);
  for (const [page] of [before, early]) {
    assert.match(page, /are by invitation<[\s\S]*href="\/account\/news">Email me next time<[\s\S]*How to order/);
    assert.doesNotMatch(page, /is full|Join the waitlist|id="pop-form"/, "slices are left and no waitlist has closed");
  }
  assert.equal(before[2], "Pre-orders are by invitation only.");
  assert.doesNotMatch(early[1], /account\/news|is full/, "someone invited has a slice to choose");
  assert.match(early[1], /id="pop-form"/);

  await env.DB.prepare("UPDATE popups SET cutoff_at = NULL").run();
  assert.match((await visit("/popups/popup-02")).text, /Open to everyone</);
});

test("a pop-up by invitation says it is full once its waitlist closes, and still does when sold out or closed", async () => {
  const opens = hourFrom(Date.now() + 2 * DAY);
  await createPopup("popup-02", { opensAt: myt(opens), cutoffAt: myt(opens + MIN), earlyHours: 72 });
  const page = async () => (await visit("/popups/popup-02")).text;
  const full = /content="[^"]*This pop-up is full\.[\s\S]*>This pop-up is full<[\s\S]*href="\/account\/news"/;

  await env.DB.prepare("UPDATE popups SET walkin_reserve = 1").run();
  const walkins = await page();
  assert.doesNotMatch(walkins, /is full/, "slices are kept for whoever walks in");
  assert.match(walkins, /are by invitation<[\s\S]*How to order/);
  await env.DB.prepare("UPDATE popups SET walkin_reserve = 0").run();

  await env.DB.prepare("UPDATE waitlists SET popup_id = 'popup-02', opens_at = ?, closes_at = ?")
    .bind(myt(Date.now() - 2 * DAY), myt(Date.now() + HOUR))
    .run();
  const open = await page();
  assert.match(open, /Join the waitlist<\/a>/);
  assert.doesNotMatch(open, /is full/);

  await env.DB.prepare("UPDATE waitlists SET closes_at = ?")
    .bind(myt(Date.now() - MIN))
    .run();
  const closed = await page();
  assert.match(closed, full);
  assert.match(closed, /or <a href="\/account\?next=popups\/popup-02">sign in to order<\/a> by /);
  // The next pop-up's waitlist opens, and takes /waitlist.
  const next = env.DB.prepare(
    `INSERT INTO waitlists (id, title, opens_at, closes_at, popup_id, flavours, created_at, updated_at)
     VALUES ('waitlist-02', 'Next', ?1, ?2, NULL, '[]', ?1, ?1)`,
  );
  await next.bind(myt(Date.now() - MIN), myt(Date.now() + DAY)).run();
  assert.equal(await page(), closed, "it changes nothing here");
  await env.DB.prepare("UPDATE waitlists SET closes_at = ? WHERE id = 'waitlist-01'")
    .bind(myt(Date.now() + HOUR))
    .run();
  assert.doesNotMatch(await page(), /Join the waitlist/, "open, but not the one at /waitlist");
  await env.DB.prepare("DELETE FROM waitlists WHERE id = 'waitlist-02'").run();
  await env.DB.prepare("UPDATE waitlists SET closes_at = ?")
    .bind(myt(Date.now() - MIN))
    .run();

  await env.DB.prepare("UPDATE popups SET early_hours = 24").run();
  assert.match(await page(), /Already invited\? You can order from /);
  await env.DB.prepare("UPDATE popups SET early_hours = 72").run();
  assert.match(closed, /joined the waitlist\. It’s now closed/);
  assert.match(closed, /class="bar join-bar">[\s\S]*<span>waitlist closed</, "a phone says so without scrolling");

  await env.DB.prepare("UPDATE popup_flavours SET stock = CASE slug WHEN 'mango' THEN 1 ELSE 0 END").run();
  const place = await insertPriorityEntry(
    env.DB,
    { name: "Ben", phone: "+60122222222", email: "", note: "" },
    new Date(),
  );
  const ben = await buyByLink(place, { email: "ben@example.com", phone: "012 222 2222" });
  assert.equal(ben.status, 200, ben.body.error);
  await pay(ben.body.orderId);
  assert.match(await page(), full, "sold out");

  await env.DB.prepare("UPDATE popups SET opens_at = ?, cutoff_at = ?")
    .bind(myt(Date.now() - HOUR), myt(Date.now() - HOUR + MIN))
    .run();
  const over = await page();
  assert.match(over, full);
  assert.match(over, /no slices will be on sale on the day[\s\S]*If you have a pass, collect on/);
});

test("invited only: whoever is let in can buy until pre-orders close, and nothing promises a sale to everyone", async () => {
  await createPopup("popup-02", { invitedOnly: true, cutoffAt: myt(Date.now() + 2 * DAY), listReserve: 11 });
  const ben = await insertPriorityEntry(
    env.DB,
    { name: "Ben", phone: "+60122222222", email: "", note: "" },
    new Date(),
  );
  const stranger = await buy();
  assert.equal(stranger.status, 403, JSON.stringify(stranger.body));
  const pages = [(await visit("/popups/popup-02")).text, await openLink("popup-02", ben)];
  for (const text of [...pages, String(stranger.body.error)]) assert.doesNotMatch(text, /to everyone/i);
  assert.match(pages[0], /By invitation only/);
  assert.match(pages[1], /id="pop-form"[^>]*data-opens=""/, "the page's script has no time to promise either");
  const api = JSON.parse((await visit("/api/popups/popup-02")).text);
  assert.deepEqual([api.phase, api.inviteOnly, api.opensAt], ["early", true, null]);

  const bought = await buyByLink(ben, { email: "ben@example.com", phone: "012 222 2222" });
  assert.equal(bought.status, 200, bought.body.error);

  // Ten are still kept for the list, so a passport gets the one other slice, and its reward is used by it.
  await fiveStamps("aisha@example.com", "+60123456789");
  const cookie = await accountCookie(env.DB, "aisha@example.com");
  const holder = { email: "aisha@example.com", phone: "012 345 6789", cookie };
  const two = await buy({ ...holder, lines: [{ slug: "black-forest", qty: 2 }] });
  assert.equal(two.status, 409, "the rest are the priority list's until pre-orders close");
  assert.equal((await buy(holder)).status, 200);
  await createPopup("popup-03", { invitedOnly: true });
  assert.equal((await buy({ ...holder, popupId: "popup-03" })).status, 403, "one reward, one pop-up");

  await env.DB.prepare("UPDATE popups SET invite_only = 0 WHERE id = 'popup-02'").run();
  assert.equal((await buy({ email: "new@example.com", phone: "0127777777" })).status, 200, "opened to everyone");
});

test("End pre-orders: nobody else can order, paid passes and checkouts stay, and it can be undone for invitees", async () => {
  await createPopup("popup-02", { opensAt: myt(hourFrom(Date.now() + DAY)), earlyHours: 48 });
  const place = (/** @type {string} */ name, /** @type {string} */ phone) =>
    insertPriorityEntry(env.DB, { name, phone, email: "", note: "" }, new Date());
  const [ben, cara, dan] = [
    await place("Ben", "+60122222222"),
    await place("Cara", "+60123333333"),
    await place("Dan", "+60124444444"),
  ];
  const paid = await buyByLink(ben, { email: "ben@example.com", phone: "012 222 2222" });
  await pay(paid.body.orderId);
  const paying = await buyByLink(cara, { email: "cara@example.com", phone: "012 333 3333" });
  assert.equal(paying.status, 200, paying.body.error);
  const open = await popupPage("popup-02");
  assert.deepEqual([open.ending?.paid, open.ending?.paying], [1, 1]);
  const before = await getPopup(env.DB, "popup-02");
  assert.ok(before);
  const opens = { opensDate: before.opensAt?.slice(0, 10) ?? "", opensTime: before.opensAt?.slice(11, 16) ?? "" };
  const editing = editForm(before, { ...opens, editor: "editor-1", base: before.updatedAt });
  assert.ok("to" in (await run(savePopup, editing)), "her editor saved last, and is still open");

  telegrams = [];
  const ended = await run(endPreorders, { id: "popup-02" });
  assert.match(ended.to ?? "", /popup-02\?m=preorders_ended$/);
  assert.match((await run(endPreorders, { id: "popup-02" })).to ?? "", /m=preorders_ended/, "pressed twice");
  const late = await buyByLink(dan, { email: "dan@example.com", phone: "012 444 4444" });
  assert.equal(late.body.error, "Pre-orders are closed.");
  assert.match((await visit("/popups/popup-02")).text, /Pre-orders|is full/);
  assert.doesNotMatch((await visit("/popups/popup-02")).text, /to everyone/i);
  assert.equal(await statusOf(paid.body.orderId), "paid");
  await pay(paying.body.orderId);
  assert.equal(await statusOf(paying.body.orderId), "paid", "someone paying as it ended keeps their slice");
  assert.equal((await popupPage("popup-02")).ending, null, "the button goes");
  await runPopupSchedules(env, new Date(Date.now() + MIN));
  assert.equal(telegrams.filter((t) => t.includes("Pre-orders closed")).length, 1, "the prep list goes");

  const stale = await run(savePopup, { ...editing, title: "Old tab" });
  assert.match(stale.error ?? "", /updated elsewhere/, "an editor left open can't put the old closing time back");

  // A later closing time lets in the people already invited, and nobody else.
  await env.DB.prepare("UPDATE popups SET cutoff_at = NULL WHERE id = 'popup-02'").run();
  const again = await buyByLink(dan, { email: "dan@example.com", phone: "012 444 4444" });
  assert.equal(again.status, 200, again.body.error);
  assert.equal((await buy()).status, 403);
});

test("End pre-orders is refused while there are none to end", async () => {
  await createPopup("popup-02", { opensAt: myt(Date.now() + 2 * DAY), earlyHours: 0 });
  assert.equal((await popupPage("popup-02")).ending, null);
  assert.match((await run(endPreorders, { id: "popup-02" })).error ?? "", /nothing to end/);
  await createPopup("popup-03", {}, { publish: false });
  assert.match((await run(endPreorders, { id: "popup-03" })).error ?? "", /nothing to end/);
  await createPopup("popup-04");
  assert.ok((await popupPage("popup-04")).ending, "open to everyone");
  assert.ok("to" in (await run(endPreorders, { id: "popup-04" })));
  assert.equal((await buy({ popupId: "popup-04" })).body.error, "Pre-orders are closed.");
});

test("a collection window takes only its capacity", async () => {
  await createPopup("popup-02", { windowMinutes: 20, windowCapacity: 1 });
  assert.equal((await buy({ email: "a@example.com", phone: "0121111111", windowId: "20" })).status, 200);
  const full = await buy({ email: "b@example.com", phone: "0122222222", windowId: "20" });
  assert.equal(full.status, 409);
  assert.match(full.body.error, /now full/);
  assert.equal((await buy({ email: "b@example.com", phone: "0122222222", windowId: "40" })).status, 200);
  assert.equal((await buy({ email: "c@example.com", phone: "0123333333", windowId: "7" })).status, 400);
});

test("the hold never outlasts the cut-off, and a checkout too close to it is refused", async () => {
  await createPopup("popup-02", { cutoffAt: myt(Date.now() + 12 * MIN) });
  const bought = await buy();
  assert.equal(bought.status, 200);
  const order = await getOrder(env.DB, bought.body.orderId);
  assert.ok(Date.parse(order.holdUntil) <= Date.parse(myt(Date.now() + 12 * MIN)));

  await createPopup("popup-03", { cutoffAt: myt(Date.now() + 3 * MIN), walkinReserve: 1 });
  const late = await buy({ popupId: "popup-03", email: "b@example.com", phone: "0122222222" });
  assert.equal(late.status, 409);
  assert.match(late.body.error, /Walk-ins are welcome/);
});

test("after the cut-off, or once sold out, the API refuses and the page says walk-ins are welcome", async () => {
  await createPopup("popup-02", { cutoffAt: myt(Date.now() - 2 * MIN), walkinReserve: 1 });
  const closed = await buy();
  assert.equal(closed.status, 409, closed.body.error);
  assert.equal(closed.body.error, "Pre-orders are closed. Walk-ins are welcome while slices last.");
  const url = new URL(`${ORIGIN}/popups/popup-02`);
  const page = await (await popupRoutes(new Request(url), env, ctx, url)).text();
  assert.match(page, /Pre-orders are closed\.<\/strong> Walk-ins are welcome while slices last\./);
  assert.match(page, /<h2 class="h2">The slices</);
  assert.doesNotMatch(page, /Choose your slice|data-step|type="radio"|per person/, "nothing to press once nobody can");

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

test("a poster cover shows whole with its words read out, and every cover's link preview is a real address", async () => {
  /** @param {string} id @param {string} cover */
  const shown = async (id, cover) => {
    await createPopup(id, { cover });
    const url = new URL(`${ORIGIN}/popups/${id}`);
    const response = await popupRoutes(new Request(url), env, ctx, url);
    assert.ok(response);
    const text = await response.text();
    return { text, preview: text.match(/property="og:image" content="([^"]+)"/)?.[1] };
  };
  const poster = await shown("popup-02", "poster_candle");
  assert.match(poster.text, /pop-hero__art--poster/);
  assert.match(poster.text, /poster_candle\.webp 1080w[^>]+alt="Our second pop-up\."/);
  assert.equal(poster.preview, `${ORIGIN}/assets/og/poster_candle.jpg`);
  const studio = await shown("popup-03", "02_december01_studio");
  assert.doesNotMatch(studio.text, /pop-hero__art--poster/);
  assert.equal(studio.preview, `${ORIGIN}/assets/og/02_december01_studio.jpg`);
});

test("a payment after the hold expired is honoured, and Marina is told if it oversold a flavour", async () => {
  await createPopup("popup-02", { flavours: [{ slug: "mango", name: "Mango & Cream", stock: 1 }] });
  const slow = await buy({ lines: [{ slug: "mango", qty: 1 }] });
  await env.DB.prepare("UPDATE orders SET hold_until = ? WHERE id = ?")
    .bind(new Date(Date.now() - MIN).toISOString(), slow.body.orderId)
    .run();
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
  await env.DB.prepare("UPDATE orders SET hold_until = ? WHERE id = ?")
    .bind(new Date(Date.now() - MIN).toISOString(), slow.body.orderId)
    .run();
  await buyAndPay({ email: "b@example.com", phone: "0122222222", lines: [{ slug: "mango", qty: 1 }] });
  telegrams = [];
  // CHIP's callback, before the expiry sweep has marked the checkout expired.
  await confirmPayment(env, slow.body.orderId, "chip");
  assert.equal(await statusOf(slow.body.orderId), "paid");
  assert.match(telegrams.find((t) => t.includes(slow.body.orderId)) ?? "", /Mango &amp; Cream by 1/);
});

test("a flavour already oversold isn't blamed on a later pass without it", async () => {
  await createPopup("popup-02", {
    flavours: [
      { slug: "mango", name: "Mango & Cream", stock: 1 },
      { slug: "black-forest", name: "Black Forest", stock: 6 },
    ],
  });
  const slow = await buy({ lines: [{ slug: "mango", qty: 1 }] });
  await env.DB.prepare("UPDATE orders SET hold_until = ? WHERE id = ?")
    .bind(new Date(Date.now() - MIN).toISOString(), slow.body.orderId)
    .run();
  await buyAndPay({ email: "b@example.com", phone: "0122222222", lines: [{ slug: "mango", qty: 1 }] });
  telegrams = [];
  await confirmPayment(env, slow.body.orderId, "chip");
  assert.match(telegrams[0], /Not enough slices for pass/);
  assert.doesNotMatch(telegrams[0], /expired|CHIP/, "it isn't called late when it was still waiting for payment");
  telegrams = [];
  await buyAndPay({ email: "c@example.com", phone: "0133333333", lines: [{ slug: "black-forest", qty: 1 }] });
  assert.deepEqual(telegrams, []);
});

test("Marina is told to refund a pass paid too late on its pop-up's page, not to bake it", async () => {
  await createPopup("popup-02");
  const id = (await buy()).body.orderId;
  await run(cancelPopup, { id: "popup-02" });
  emails = [];
  telegrams = [];
  await pay(id);
  const mail = emails.find((e) => e.to === ADMIN);
  assert.ok(mail);
  assert.equal(mail.subject, `Payment received for cancelled pass ${id} · RM30`);
  for (const words of [mail.text, telegrams[0]]) {
    assert.match(words, /too late for this pass/);
    assert.ok(words.includes(`${ORIGIN}/admin/popups/popup-02#refunds`));
    assert.doesNotMatch(words, /bake it|CHIP|, any/);
  }
});

test("a late payment for a pop-up that is cancelled or over is refunded, not confirmed", async () => {
  await createPopup("popup-02");
  const lapsed = (await buy()).body.orderId;
  await env.DB.prepare("UPDATE orders SET hold_until = ? WHERE id = ?")
    .bind(new Date(Date.now() - MIN).toISOString(), lapsed)
    .run();
  await expireHolds(env);
  assert.equal(await statusOf(lapsed), "expired");
  await run(cancelPopup, { id: "popup-02" });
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
  const owed = (await popupPage("popup-02")).refunds?.toDo.map((x) => x.paymentId) ?? [];
  assert.ok(owed.includes((await getOrder(env.DB, lapsed)).paymentId), "on the refund list");

  await createPopup("popup-03");
  const over = (await buy({ popupId: "popup-03", email: "b@example.com", phone: "0122222222" })).body.orderId;
  await env.DB.prepare("UPDATE orders SET hold_until = ? WHERE id = ?")
    .bind(new Date(Date.now() - MIN).toISOString(), over)
    .run();
  await expireHolds(env);
  await env.DB.prepare("UPDATE popups SET starts_at = ?, ends_at = ? WHERE id = 'popup-03'")
    .bind(myt(Date.now() - 3 * HOUR), myt(Date.now() - HOUR))
    .run();
  emails = [];
  await pay(over);
  assert.equal(await statusOf(over), "cancelled");
  assert.ok(!emails.some((e) => e.to === "b@example.com"), "no pass for a pop-up that's over");
  assert.ok(telegrams.some((t) => t.includes(over)));
});

test("a pass nobody was sent goes with the next cron run, but not once the pop-up is over", async () => {
  await createPopup("popup-02");
  // Marked paid, and then the Worker stopped.
  const paidUntold = async (/** @type {Parameters<typeof buy>[0]} */ who) => {
    const id = (await buy(who)).body.orderId;
    assert.ok(await moveOrder(env.DB, id, ["pending_payment"], "paid", "payment", new Date()));
    return id;
  };
  const first = await paidUntold({});
  const passes = (/** @type {string} */ to) => emails.filter((e) => e.to === to).length;
  await sendMissedConfirmations(env, new Date(Date.now() + 10 * MIN));
  await sendMissedConfirmations(env, new Date(Date.now() + 20 * MIN));
  assert.equal(passes("aisha@example.com"), 1);
  assert.equal(await statusOf(first), "paid");

  const second = await paidUntold({ email: "b@example.com", phone: "0122222222" });
  await env.DB.prepare("UPDATE orders SET paid_at = ? WHERE id = ?")
    .bind(new Date(Date.now() - 2 * HOUR).toISOString(), second)
    .run();
  await env.DB.prepare("UPDATE popups SET starts_at = ?, ends_at = ? WHERE id = 'popup-02'")
    .bind(myt(Date.now() - 3 * HOUR), myt(Date.now() - HOUR))
    .run();
  await sendMissedConfirmations(env, new Date());
  assert.equal(passes("b@example.com"), 0);
  assert.equal(await statusOf(second), "paid", "paid in time, so it isn't taken for a late payment and refunded");
});

test("a pass stays out of the cake workflow in the admin", async () => {
  await createPopup("popup-02");
  const id = await buyAndPay();
  assert.deepEqual(await loadOrder(signedIn(), id), { redirect: "/admin/popups/popup-02" });
  assert.equal(await moveNow(env, id, "baking", ADMIN), false);
  assert.equal(await statusOf(id), "paid");
  const listed = (await popupPage("popup-02")).passes?.shown.find((x) => x.id === id);
  assert.ok(listed?.accessKey, "the pass list opens the pass");
});

test("each slice opens what's in it, and names the nuts its allergens forget", async () => {
  const about = (/** @type {string} */ slug, /** @type {Record<string, string>} */ words) =>
    env.DB.prepare("UPDATE products SET name = ?, description = ?, inside = '', allergens = ? WHERE slug = ?")
      .bind(words.name, words.description, words.allergens, slug)
      .run();
  await about("caramel-popcorn", {
    name: "The Caramelo",
    description: "Topped with candied walnuts, pecans & macadamias.\n\nadditional caramel add rm20",
    allergens: "Egg, dairy, gluten.",
  });
  const flavours = [
    { slug: "caramelo", name: "Caramelo", stock: 5 },
    { slug: "the-vamp", name: "The Vamp", stock: 5 },
  ];
  await createPopup("popup-02", { perPersonMax: 1, flavours });
  await createPopup("popup-03", { perPersonMax: 1, flavours, opensAt: myt(Date.now() + DAY) });
  const read = async (/** @type {string} */ id) => {
    const url = new URL(`${ORIGIN}/popups/${id}`);
    return (await (await popupRoutes(new Request(url), env, ctx, url))?.text()) ?? "";
  };
  const sheet = (/** @type {string} */ page, /** @type {string} */ slug) =>
    page.match(new RegExp(`<template id="slice-about-${slug}"[\\s\\S]*?</template>`))?.[0] ?? "";
  for (const page of [await read("popup-02"), await read("popup-03")]) {
    assert.match(page, /<a [^>]*href="\/allergens\/" data-sheet="slice-about-caramelo"/);
    const caramelo = sheet(page, "caramelo");
    assert.match(caramelo, /Contains nuts: walnuts, pecans and macadamias\./);
    assert.match(caramelo, /candied walnuts, pecans &amp; macadamias\.<\/p>/);
    assert.match(caramelo, /Allergens:<\/strong> Egg, dairy, gluten\./);
    assert.doesNotMatch(caramelo, /rm20/, "notes on ordering a whole cake stay off a slice");
    const vamp = sheet(page, "the-vamp");
    assert.match(vamp, /No description available/);
    assert.match(vamp, /Every cake contains egg, dairy and gluten/);
    assert.doesNotMatch(vamp, /Contains nuts/);
  }
});

test("a hidden cake gives its words to a slice, unless one on sale has the name", () => {
  const cake = (/** @type {string} */ slug, /** @type {string} */ name, active = true) => ({
    slug,
    name,
    description: slug,
    inside: "",
    allergens: "",
    active,
  });
  const menu = [cake("old", "Black Forest", false), cake("black-forest", "Black Forest"), cake("v", "The Vamp", false)];
  const found = (/** @type {string} */ name) => listingOf({ slug: "x", name }, menu)?.slug ?? null;
  assert.equal(found("The Black Forest"), "black-forest");
  assert.equal(found("Vamp"), "v");
  assert.equal(found("Mango"), null);
  assert.equal(nutsIn({ description: "Coconut, doughnuts and nutmeg", inside: "" }), "");
  assert.equal(nutsIn({ description: "A walnut, more Walnuts", inside: "Almond cream" }), "walnuts and almonds");
});

test("paying leads to a pass that says it worked, and only while it's ready", async () => {
  await createPopup("popup-02");
  const bought = await buy();
  const { orderId } = bought.body;
  const order = await getOrder(env.DB, orderId);
  const back = new URL(`${ORIGIN}/order/${orderId}/return?k=${order.accessKey}`);
  const to = (await orderApi(new Request(back), env, ctx, back))?.headers.get("location") ?? "";
  assert.equal(to, `/pass/${orderId}?k=${order.accessKey}&paid`);
  const read = async (/** @type {string} */ path) => {
    const url = new URL(path, ORIGIN);
    return (await (await popupRoutes(new Request(url), env, ctx, url))?.text()) ?? "";
  };
  assert.doesNotMatch(await read(to), /Order confirmed/, "back from CHIP without paying");
  await pay(orderId);
  assert.match(await read(to), /Order confirmed/);
  assert.doesNotMatch(await read(to.replace("&paid", "")), /Order confirmed/, "opened again from the email");
});

test("a pass is a bearer ticket on its own page, offline-ready, with a calendar file", async () => {
  await createPopup("popup-02", { windowMinutes: 20, windowCapacity: 5 });
  const id = await buyAndPay({ windowId: "40" });
  const order = await getOrder(env.DB, id);
  const url = new URL(`${ORIGIN}/pass/${id}?k=${order.accessKey}`);
  const page = await (await popupRoutes(new Request(url), env, ctx, url)).text();
  assert.match(page, /<svg class="qr"/);
  assert.match(page, new RegExp(`<p class="pass__code"><span class="visually-hidden">Pass code </span>${id}</p>`));
  assert.match(page, /Anyone presenting this pass can collect/);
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
    listReserve: 0,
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
      await env.DB.prepare(
        "UPDATE orders SET status = 'paid' WHERE popup_id = 'popup-02' AND status = 'pending_payment' AND hold_until > ?",
      )
        .bind(now.toISOString())
        .run();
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
    assert.deepEqual(await overcommitted("popup-02"), [], `step ${step}`);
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
  const popup = await getPopup(env.DB, "popup-02");
  const tooFew = await run(savePopup, editForm(popup, { flavourStock: ["6", "1"] }));
  assert.ok("errors" in tooFew);
  assert.match(tooFew.errors["flavour-1"], /Mango & Cream stock can't be less than 2/);
  assert.equal((await getPopup(env.DB, "popup-02")).flavours[1].stock, 6);

  const unpublish = await run(unpublishPopup, { id: "popup-02" });
  assert.ok("error" in unpublish);
  assert.match(unpublish.error, /can't be unpublished\. Cancel the pop-up instead/);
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

test("five stamps open the next pop-up early, to whoever is signed in with that email and gives a phone that collected", async () => {
  const past = Date.now() - 60 * DAY;
  for (let i = 0; i < 5; i++) {
    const id = `past-${i}`;
    await insertPopup(
      env.DB,
      id,
      fields({ startsAt: myt(past + i * DAY), endsAt: myt(past + i * DAY + HOUR) }),
      new Date(past - DAY),
    );
    await env.DB.prepare("UPDATE popups SET status = 'published' WHERE id = ?").bind(id).run();
    await env.DB.prepare(
      `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes, total_sen,
           created_at, updated_at, popup_id, email_key, paid_at)
         VALUES (?, 'key', 'popup', 'collected', 'Aisha', 'aisha@example.com', '+60123456789', '', '2026-01-01', 'any', 1, 3000, ?, ?, ?, 'aisha@example.com', ?)`,
    )
      .bind(
        `BIC-PAST0${i}`,
        new Date(past).toISOString(),
        new Date(past).toISOString(),
        id,
        new Date(past).toISOString(),
      )
      .run();
  }
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });

  const cookie = await accountCookie(env.DB, "aisha@example.com");
  assert.equal((await askEarly("aisha@example.com", "012 345 6789")).early, false, "typing them proves nothing");
  assert.deepEqual(
    await askEarly("AISHA@example.com", "012 345 6789", { cookie }),
    { early: true, share: "forOthers" },
    "asked before choosing slices",
  );
  const no = await askEarly("b@example.com", "0122222222", { cookie });
  assert.equal(no.early, false);
  assert.match(no.message, /No early access found for these details\.[\s\S]*Pre-orders open to everyone/);
  assert.equal((await askEarly("aisha@example.com", "0199999999", { cookie })).early, false, "nor another phone");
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
  assert.match(stranger.body.error, /No early access found/);
  const signedOut = await buy({ email: "aisha@example.com", phone: "012 345 6789" });
  assert.equal(signedOut.status, 403);
  const holder = await buy({ email: "aisha@example.com", phone: "012 345 6789", cookie });
  assert.equal(holder.status, 200, holder.body.error);
  await pay(holder.body.orderId);

  await createPopup("popup-03", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  const again = await buy({ popupId: "popup-03", email: "aisha@example.com", phone: "012 345 6789", cookie });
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
    await env.DB.prepare("UPDATE popups SET status = 'published' WHERE id = ?").bind(id).run();
    await env.DB.prepare(
      `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes, total_sen,
           created_at, updated_at, popup_id, email_key, paid_at)
         VALUES (?, 'key', 'popup', 'collected', 'Aisha', 'aisha@example.com', '+60123456789', '', '2026-01-01', 'any', 1, 3000, ?, ?, ?, 'aisha@example.com', ?)`,
    )
      .bind(
        `BIC-PAST0${i}`,
        new Date(past).toISOString(),
        new Date(past).toISOString(),
        id,
        new Date(past).toISOString(),
      )
      .run();
  }
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  await createPopup("popup-03", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  const cookie = await accountCookie(env.DB, "aisha@example.com");
  const holder = { email: "aisha@example.com", phone: "012 345 6789", cookie };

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
  await env.DB.prepare("UPDATE orders SET status = 'expired', hold_until = ? WHERE id = ?")
    .bind(new Date(Date.now() - MIN).toISOString(), lapsed)
    .run();
  for (const id of [waiting, lapsed]) chip.set(/** @type {string} */ ((await getOrder(env.DB, id))?.paymentId), "paid");
  /** @param {string} order */
  const check = (order) => door("popup-02", "check", { order });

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
  /** @param {string} order */
  const check = (order) => door("popup-02", "check", { order });
  assert.equal((await check(replaced)).outcome, "cancelled", "never paid, so nothing is being refunded");

  chip.set(/** @type {string} */ ((await getOrder(env.DB, replaced))?.paymentId), "paid");
  assert.equal(
    (await check(replaced)).outcome,
    "refunding",
    "paid after it was replaced: CHIP is asked, Marina refunds",
  );
  assert.ok((await getOrder(env.DB, replaced))?.events.some((e) => e.actor === PAID_AFTER_CANCEL));
});

test("double hand-over: online, offline on two devices, and a retried sync", async () => {
  const start = Date.now() - 30 * MIN;
  await createPopup("popup-02", { startsAt: myt(start), endsAt: myt(start + 3 * HOUR) });
  const id = await (async () => {
    // Bought before the start, while pre-orders were open.
    await env.DB.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'")
      .bind(myt(Date.now() + DAY))
      .run();
    const bought = await buyAndPay();
    await env.DB.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'").bind(myt(start)).run();
    return bought;
  })();

  const phoneA = { uid: uid(), type: "redeem", orderId: id, at: new Date(Date.now() - 5 * MIN).toISOString() };
  const phoneB = { uid: uid(), type: "redeem", orderId: id, at: new Date(Date.now() - 4 * MIN).toISOString() };
  const first = await sync("popup-02", [phoneA]);
  assert.equal(first.results[0].outcome, "collected");
  assert.equal(first.guests[0].status, "collected");

  const second = await sync("popup-02", [phoneB]);
  assert.equal(second.results[0].outcome, "already_collected");
  assert.equal(second.results[0].collectedAt, phoneA.at);
  assert.equal(second.guests[0].handovers, 2, "the second hand-over is on the record for Marina");

  const retried = await sync("popup-02", [phoneA]);
  assert.deepEqual(retried.results[0], { uid: phoneA.uid, outcome: "collected", collectedAt: phoneA.at });
  assert.equal(retried.guests[0].handovers, 2, "a retried sync records nothing new");

  const undo = await sync("popup-02", [{ uid: uid(), type: "undo_redeem", orderId: id, at: new Date().toISOString() }]);
  assert.equal(undo.results[0].outcome, "undone");
  assert.equal(await statusOf(id), "paid");

  const again = { uid: uid(), type: "redeem", orderId: id, at: new Date().toISOString() };
  const redone = await sync("popup-02", [again]);
  assert.equal(redone.results[0].outcome, "collected");
  assert.equal(redone.guests[0].collectedAt, again.at, "the time is the hand-over that stood, not the undone one");
  assert.equal(redone.guests[0].handovers, 1);
});

test("a hand-over and its answer are kept together, so a Worker that stops before replying leaves no false alarm", async () => {
  const start = Date.now() - 30 * MIN;
  await createPopup("popup-02", { startsAt: myt(Date.now() + DAY), endsAt: myt(Date.now() + DAY + 3 * HOUR) });
  const id = await buyAndPay();
  await env.DB.prepare("UPDATE popups SET starts_at = ?, ends_at = ? WHERE id = 'popup-02'")
    .bind(myt(start), myt(start + 3 * HOUR))
    .run();
  const at = new Date(Date.now() - MIN).toISOString();
  const tap = { id: uid(), orderId: id, popupId: "popup-02", at, actor: "door" };
  // What the first sync did before it stopped, without its reply.
  const [a, b] = await Promise.all([
    redeemPass(env.DB, { ...tap, swaps: [] }, new Date()),
    redeemPass(env.DB, { ...tap, swaps: [] }, new Date()),
  ]);
  assert.deepEqual([a.outcome, b.outcome], ["collected", "collected"], "even sent twice at once");
  const again = await sync("popup-02", [{ uid: tap.id, type: "redeem", orderId: id, at }]);
  assert.deepEqual(again.results[0], { uid: tap.id, outcome: "collected", collectedAt: at });
  assert.equal(again.guests[0].handovers, 1);

  const undo = { ...tap, id: uid() };
  assert.equal(await undoRedeem(env.DB, undo), "undone");
  assert.equal(await undoRedeem(env.DB, undo), "undone", "the same tap, the same answer");
  assert.equal(await undoRedeem(env.DB, { ...tap, id: uid() }), "not_collected");
  assert.equal(await statusOf(id), "paid");
});

test("a swap at the hand-over stays on the pass for the next phone to see, and goes with an undo", async () => {
  const start = Date.now() - 30 * MIN;
  await createPopup("popup-02", { startsAt: myt(start), endsAt: myt(start + 3 * HOUR) });
  await env.DB.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'")
    .bind(myt(Date.now() + DAY))
    .run();
  const id = await buyAndPay();
  await env.DB.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'").bind(myt(start)).run();
  const before = await sync("popup-02", []);
  const guest = before.guests.find((/** @type {{ id: string }} */ g) => g.id === id);
  assert.deepEqual(guest.swappedIn, []);
  const from = guest.lines[0].slug;
  const to = before.popup.flavours.find((/** @type {{ slug: string }} */ f) => f.slug !== from).slug;
  const handed = await sync("popup-02", [
    { uid: uid(), type: "redeem", orderId: id, at: new Date().toISOString(), replace: [{ from, to }] },
  ]);
  assert.deepEqual(handed.guests.find((/** @type {{ id: string }} */ g) => g.id === id).swappedIn, [to]);
  const undone = await sync("popup-02", [
    { uid: uid(), type: "undo_redeem", orderId: id, at: new Date(Date.now() + 1000).toISOString() },
  ]);
  assert.deepEqual(undone.guests.find((/** @type {{ id: string }} */ g) => g.id === id).swappedIn, []);
});

test("the door refuses unpaid passes and taps outside the pop-up's hours", async () => {
  const start = Date.now() + DAY;
  await createPopup("popup-02", { startsAt: myt(start), endsAt: myt(start + 3 * HOUR) });
  const unpaid = (await buy()).body.orderId;
  const paid = await buyAndPay({ email: "b@example.com", phone: "0122222222" });
  const synced = await sync("popup-02", [
    { uid: uid(), type: "redeem", orderId: paid, at: new Date().toISOString() },
    { uid: uid(), type: "redeem", orderId: unpaid, at: new Date(start).toISOString() },
    { uid: "x", type: "redeem", orderId: paid, at: new Date().toISOString() },
  ]);
  assert.deepEqual(
    synced.results.map((r) => r.outcome),
    ["outside_hours", "outside_hours", "invalid"],
  );
  assert.ok(
    synced.guests.some((g) => g.status === "unpaid" && g.phone === "+60123456789"),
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
  await env.DB.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'")
    .bind(myt(Date.now() + DAY))
    .run();
  const id = await buyAndPay({ lines: [{ slug: "mango", qty: 2 }] });
  await env.DB.prepare("UPDATE popups SET starts_at = ? WHERE id = 'popup-02'").bind(myt(start)).run();
  const at = new Date().toISOString();
  const walk = { uid: uid(), type: "walkin", slug: "black-forest", at };
  const synced = await sync("popup-02", [
    { uid: uid(), type: "redeem", orderId: id, at, replace: [{ from: "mango", to: "black-forest" }] },
    walk,
    walk,
    { uid: uid(), type: "walkin", slug: "black-forest", at },
    { uid: uid(), type: "walkin", slug: "mango", at },
  ]);
  assert.deepEqual(
    synced.results.map((r) => r.outcome),
    ["collected", "recorded", "recorded", "none_left", "none_left"],
  );
  const bf = synced.inventory.find((f) => f.slug === "black-forest");
  assert.deepEqual([bf.walkins, bf.replacements, bf.left], [1, 1, 0]);
  const undone = await sync("popup-02", [{ uid: uid(), type: "undo_walkin", target: walk.uid, at }]);
  assert.equal(undone.inventory.find((f) => f.slug === "black-forest").left, 1);
  const handBack = await sync("popup-02", [{ uid: uid(), type: "undo_redeem", orderId: id, at }]);
  const after = handBack.inventory.find((f) => f.slug === "black-forest");
  assert.deepEqual([after.replacements, after.left], [0, 2], "an undone hand-over gives its swapped slice back");
  assert.deepEqual(await overcommitted("popup-02"), []);
});

// ---- Changing and cancelling ----

test("a change of time after sales tells pass holders once, ten minutes after the last edit", async () => {
  await createPopup("popup-02");
  const id = await buyAndPay();
  const popup = await getPopup(env.DB, "popup-02");
  emails = [];
  const later = new Date(Date.parse(popup.startsAt) + HOUR + 8 * HOUR).toISOString().slice(11, 16);
  const saved = await run(savePopup, editForm(popup, { start: later }));
  assert.equal("to" in saved && saved.to, "/admin/popups/popup-02?m=saved");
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

  const renamed = await run(savePopup, editForm(changed, { title: "Pop-up №2, now with gelato" }));
  assert.ok("to" in renamed, "saved");
  assert.equal((await getPopup(env.DB, "popup-02")).revision, 1, "a new title alone isn't a change notice");
});

test("cancelling refunds everyone who paid, stops unpaid checkouts, and lists the refunds", async () => {
  await createPopup("popup-02");
  const paid = await buyAndPay();
  const unpaid = (await buy({ email: "b@example.com", phone: "0122222222" })).body.orderId;
  emails = [];
  const cancelled = await run(cancelPopup, { id: "popup-02" });
  assert.equal("to" in cancelled && cancelled.to, "/admin/popups/popup-02?m=popup_cancelled");
  assert.equal(await statusOf(paid), "cancelled");
  assert.equal(await statusOf(unpaid), "cancelled");
  assert.equal(chip.get((await getOrder(env.DB, unpaid)).paymentId), "cancelled");
  assert.equal(emails.length, 1);
  assert.match(emails[0].text, /RM30/);
  const refunds = (await popupPage("popup-02")).refunds;
  assert.ok(refunds, "Refunds to make");
  const purchase = (await getOrder(env.DB, paid)).paymentId;
  assert.ok(
    refunds.toDo.some((x) => x.paymentId === purchase),
    "the CHIP purchase to refund",
  );

  // A payment that lands after the cancel is still money Marina must return.
  await pay(unpaid);
  assert.equal(await statusOf(unpaid), "cancelled");
  const after = (await popupPage("popup-02")).refunds?.toDo.map((x) => x.paymentId) ?? [];
  assert.ok(after.includes((await getOrder(env.DB, unpaid)).paymentId));
  await runPopupSchedules(env, new Date());
  assert.equal(emails.filter((e) => e.to === "b@example.com").length, 1, "the late payer hears about the refund too");
});

test("a pop-up's cancellation or change email that fails alerts Marina once, and leaves Today when it goes", async () => {
  await createPopup("popup-02");
  const id = await buyAndPay();
  const send = env.EMAIL.send;
  const down = async () => {
    throw new Error("send failed");
  };
  const failed = async () => (await failedEmails(env.DB, new Date(), "2020-01-01", id)).map((f) => f.what);
  const alerts = () => telegrams.filter((t) => t.includes(`Email not sent: ${id}`)).length;

  await env.DB.prepare("UPDATE popups SET changed_at = ?, revision = 1 WHERE id = 'popup-02'")
    .bind(new Date(Date.now() + MIN).toISOString())
    .run();
  telegrams = [];
  env.EMAIL.send = down;
  await runPopupSchedules(env, new Date(Date.now() + 20 * MIN));
  await runPopupSchedules(env, new Date(Date.now() + 30 * MIN));
  assert.equal(alerts(), 1);
  assert.deepEqual(await failed(), ["changed"]);
  env.EMAIL.send = send;
  await runPopupSchedules(env, new Date(Date.now() + 40 * MIN));
  assert.deepEqual(await failed(), []);

  telegrams = [];
  env.EMAIL.send = down;
  await run(cancelPopup, { id: "popup-02" });
  await runPopupSchedules(env, new Date());
  assert.equal(alerts(), 1);
  assert.deepEqual(await failed(), ["cancelled"]);
  env.EMAIL.send = send;
  emails = [];
  await runPopupSchedules(env, new Date());
  assert.equal(emails.length, 1);
  assert.deepEqual(await failed(), []);
});

test("a pass can't be cancelled once the pop-up has ended, and a failed cancellation email is sent again", async () => {
  await createPopup("popup-02");
  const aisha = await buyAndPay({});
  const bea = await buyAndPay({ email: "bea@example.com", phone: "0122222222" });
  await env.DB.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").bind(bea).run();
  emails.length = 0;
  await runPopupSchedules(env, new Date());
  assert.deepEqual(
    emails.map((e) => e.to),
    ["bea@example.com"],
    "the cron tells a holder whose email didn't go",
  );
  await runPopupSchedules(env, new Date());
  assert.equal(emails.length, 1, "once");

  await env.DB.prepare("UPDATE popups SET ends_at = ? WHERE id = 'popup-02'")
    .bind(myt(Date.now() - MIN))
    .run();
  const late = await run(cancelPass, { id: "popup-02", order: aisha });
  assert.ok("error" in late);
  assert.match(late.error, /can't be cancelled because the pop-up has ended/);
  assert.equal(await statusOf(aisha), "paid");
  assert.equal((await popupPage("popup-02")).passes?.cancellable, false, "no Cancel pass on the page");
});

test("a repeated payment callback for a pass Marina cancelled isn't news", async () => {
  await createPopup("popup-02");
  const aisha = await buyAndPay({});
  await run(cancelPass, { id: "popup-02", order: aisha });
  telegrams.length = 0;
  await confirmPayment(env, aisha, "callback");
  assert.deepEqual(telegrams, [], "no paid-after-cancel alert");
  assert.ok(!(await getOrder(env.DB, aisha))?.events.some((e) => e.actor === PAID_AFTER_CANCEL));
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

  await env.DB.prepare("UPDATE popups SET starts_at = ?, ends_at = ? WHERE id = 'popup-03'")
    .bind(myt(dayAfter + 7 * DAY), myt(dayAfter + 7 * DAY + 2 * HOUR))
    .run();
  emails = [];
  await runPopupSchedules(env, new Date(midnight + 8 * DAY + 12 * HOUR));
  await runPopupSchedules(env, new Date(midnight + 8 * DAY + 12 * HOUR + 10 * MIN));
  assert.equal(emails.filter((e) => e.to === "b@example.com").length, 1, "and another when it's put off a week");
});

test("the day after, whoever collected gets one thank-you, and an older pop-up gets none", async () => {
  const midnight = Math.floor((Date.now() + 8 * HOUR) / DAY) * DAY - 8 * HOUR;
  const start = midnight + 2 * DAY + 11 * HOUR;
  await createPopup("popup-02", { startsAt: myt(start), endsAt: myt(start + 3 * HOUR) });
  const came = await buyAndPay({});
  await buyAndPay({ email: "missed@example.com", phone: "0122222222" });
  await env.DB.prepare("UPDATE orders SET status = 'collected' WHERE id = ?").bind(came).run();
  emails = [];
  await runPopupSchedules(env, new Date(start + 4 * HOUR));
  assert.deepEqual(emails, [], "not the same day");
  await runPopupSchedules(env, new Date(start + DAY + 24 * HOUR));
  assert.deepEqual(emails, [], "nor two days later, so past pop-ups never get one");
  await runPopupSchedules(env, new Date(start + DAY + HOUR));
  await runPopupSchedules(env, new Date(start + DAY + HOUR + 10 * MIN));
  assert.deepEqual(
    emails.map((e) => [e.to, e.subject]),
    [["aisha@example.com", "How was the slice?"]],
  );
  assert.match(emails[0].text, /what should we change for next time\? Just reply to this email/);
});

// ---- Retention ----

test("retention blanks a pass's email key and removes its change notices from the ledger", async () => {
  await createPopup("popup-02");
  const id = await buyAndPay();
  await env.DB.prepare(
    "INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES ('popup_changed', ?, 'aisha@example.com', ?)",
  )
    .bind(`${id}~1`, new Date().toISOString())
    .run();
  await env.DB.prepare("UPDATE orders SET paid_at = '2018-01-01T00:00:00Z', pickup_date = '2018-01-01' WHERE id = ?")
    .bind(id)
    .run();
  await removePersonalData(env.DB, new Date());
  const row = await env.DB.prepare("SELECT email, email_key, phone FROM orders WHERE id = ?").bind(id).first();
  assert.deepEqual({ ...row }, { email: "", email_key: null, phone: "" });
  assert.equal(
    (
      await env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE ref LIKE ? AND recipient <> 'telegram'")
        .bind(`${id}%`)
        .first()
    ).n,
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
    await env.DB.prepare("UPDATE popups SET status = 'published' WHERE id = ?").bind(id).run();
    await env.DB.prepare(
      `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes, total_sen,
           created_at, updated_at, popup_id, email_key, paid_at)
         VALUES (?, 'key', 'popup', 'collected', 'A', ?, ?, '', '2026-01-01', 'any', 1, 3000, ?, ?, ?, ?, ?)`,
    )
      .bind(
        `BIC-PAST0${i}`,
        email,
        phone,
        new Date(past).toISOString(),
        new Date(past).toISOString(),
        id,
        email,
        new Date(past).toISOString(),
      )
      .run();
  }
}

/** @param {string} email @param {string} phone @param {{ popupId?: string, cookie?: string }} [o] */
async function askEarly(email, phone, { popupId = "popup-02", cookie = "" } = {}) {
  const url = new URL(`${ORIGIN}/api/popup-early`);
  const request = new Request(url, {
    method: "POST",
    body: JSON.stringify({ popupId, email, phone }),
    headers: { origin: ORIGIN, "content-type": "application/json", cookie },
  });
  return (await popupRoutes(request, env, ctx, url))?.json();
}

const priorityOf = async (/** @type {string} */ orderId) =>
  (await env.DB.prepare("SELECT priority_id FROM orders WHERE id = ?").bind(orderId).first())?.priority_id ?? null;

test("the priority list opens the next pop-up early, once, to whoever is signed in with the email on it", async () => {
  const now = new Date();
  const nadia = await insertPriorityEntry(
    env.DB,
    { name: "Nadia", phone: "+60111111111", email: "nadia.z@gmail.com", note: "" },
    now,
  );
  const ben = await insertPriorityEntry(env.DB, { name: "Ben", phone: "+60122222222", email: "", note: "" }, now);
  await insertPriorityEntry(env.DB, { name: "Cara", phone: "", email: "cara@example.com", note: "" }, now);
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });

  const cookie = await accountCookie(env.DB, "nadia.z@gmail.com");
  assert.equal((await askEarly("nadia.z@gmail.com", "011-1111 111")).early, false, "typing both proves nothing");
  assert.equal((await askEarly("ben@example.com", "0122222222")).early, false, "nor does a phone");
  assert.equal((await askEarly("cara@example.com", "0188888888", { cookie })).early, false, "nor her own account");
  assert.deepEqual(
    await askEarly("NadiaZ+pop@gmail.com", "0199999999", { cookie }),
    { early: true, share: "left" },
    "signed in, whatever phone she uses",
  );
  const cara = await accountCookie(env.DB, "cara@example.com");
  assert.deepEqual(await askEarly("cara@example.com", "0188888888", { cookie: cara }), { early: true, share: "left" });
  const stranger = await askEarly("x@example.com", "0177777777");
  assert.equal(stranger.early, false);
  assert.match(stranger.message, /No early access found/);

  const refused = await buy({ email: "x@example.com", phone: "0177777777" });
  assert.equal(refused.status, 403);
  const first = await buyByLink(ben, { email: "ben@example.com", phone: "012 222 2222" });
  assert.equal(first.status, 200, first.body.error);
  assert.equal(await priorityOf(first.body.orderId), ben);
  await pay(first.body.orderId);

  await createPopup("popup-03", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  const again = await buyByLink(ben, { popupId: "popup-03", email: "ben@example.com", phone: "012 222 2222" });
  assert.equal(again.status, 403, "one early pre-order per place on the list");

  const hers = { email: "nadia.z@gmail.com", phone: "0111111111", cookie };
  const unpaid = await buy(hers);
  assert.equal(unpaid.status, 200, unpaid.body.error);
  const elsewhere = await buy({ ...hers, popupId: "popup-03" });
  assert.equal(elsewhere.status, 403, "an unpaid early checkout holds the place");
  const changed = await buy({ ...hers, lines: [{ slug: "mango", qty: 2 }] });
  assert.equal(changed.status, 200, "going back to change it doesn't spend it twice");
  assert.equal(await statusOf(unpaid.body.orderId), "cancelled");
  assert.equal(await priorityOf(changed.body.orderId), nadia);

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

/** A pop-up's page as someone opens it from their own link. @param {string} popupId @param {string} placeId */
async function openLink(popupId, placeId) {
  const url = new URL(`${ORIGIN}/popups/${popupId}?p=${placeId}`);
  return (await (await popupRoutes(new Request(url), env, ctx, url))?.text()) ?? "";
}

/** Buy with a priority-list link's proof, as the page does. @param {string} placeId @param {{ popupId?: string, email: string, phone: string }} who @param {string} [from] */
async function buyByLink(placeId, who, from = networkOf(who.email, who.phone)) {
  const url = new URL(`${ORIGIN}/api/popup-orders`);
  const body = { popupId: "popup-02", lines: [{ slug: "mango", qty: 1 }], windowId: "any", name: "N", ...who };
  const request = new Request(url, {
    method: "POST",
    body: JSON.stringify({ ...body, invite: { p: placeId } }),
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      "cf-connecting-ip": from,
    },
  });
  const response = await popupRoutes(request, env, ctx, url);
  assert.ok(response);
  return { status: response.status, body: await response.json() };
}

test("a priority-list link lets them in whatever details they type, once, and then leads to their pass", async () => {
  const misread = await insertPriorityEntry(
    env.DB,
    { name: "Nadia", phone: "+60111111117", email: "nadla@example.com", note: "" },
    new Date(),
  );
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  await createPopup("popup-03", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  const page = await openLink("popup-02", misread);
  assert.match(page, /You’re on the priority list, Nadia/);
  assert.match(page, /noindex/);
  assert.match(page, /id="pop-form"/, "straight to choosing slices");
  assert.doesNotMatch(
    await openLink("popup-02", crypto.randomUUID()),
    /You’re on the priority list/,
    "a made-up link is nobody's",
  );

  const right = { email: "nadia@example.com", phone: "011-1111 1111" };
  assert.equal((await buy(right)).status, 403, "her details alone prove nothing");
  const bought = await buyByLink(misread, right);
  assert.equal(bought.status, 200, bought.body.error);
  assert.equal(await priorityOf(bought.body.orderId), misread);
  await pay(bought.body.orderId);
  assert.match(await openLink("popup-02", misread), new RegExp(`/pass/${bought.body.orderId}`), "back to her pass");
  const friend = await buyByLink(misread, { email: "friend@example.com", phone: "0133333333" });
  assert.equal(friend.status, 403, "one pre-order per place");
  assert.doesNotMatch(
    await openLink("popup-03", misread),
    /You’re on the priority list/,
    "used, so not at the next pop-up",
  );
});

test("Marina tells the list: they can pre-order at once, each hears once, and never someone who has bought", async () => {
  const now = new Date();
  /** @param {string} name @param {string} email @param {string} phone */
  const add = (name, email, phone) => insertPriorityEntry(env.DB, { name, email, phone, note: "" }, now);
  const ben = await add("Ben", "ben@example.com", "+60122222222");
  await add("Cara", "cara@example.com", "");
  const dee = await add("Dee", "", "+60144444444");
  await createPopup("popup-02", { opensAt: myt(hourFrom(Date.now() + 2 * DAY)), earlyHours: 24 });

  await runWaitlistSchedules(env, now);
  assert.deepEqual(emails, [], "nothing goes before she says so");
  const early = await buyByLink(ben, { email: "ben@example.com", phone: "0122222222" });
  assert.equal(early.status, 409, "nor can they order");
  const before = await loadPriorityList(signedIn());
  assert.deepEqual(before.emails, { started: false, told: 0, of: 2 });
  assert.match(before.entries.find((e) => e.id === dee)?.message ?? "", /Your turn to pre-order starts/);
  assert.equal(before.entries.find((e) => e.id === ben)?.message, null, "he hears by email");

  assert.match((await run(emailPriority, { popupId: "popup-01" })).error, /has changed/);
  assert.ok("to" in (await run(emailPriority, { popupId: "popup-02" })));
  assert.deepEqual(emails.map((m) => m.to).sort(), ["ben@example.com", "cara@example.com"]);
  assert.ok(emails.every((m) => /^It's your turn/.test(m.subject)));
  assert.match(emails.find((m) => m.to === "ben@example.com")?.text ?? "", new RegExp(`popup-02\\?p=${ben}`));
  const after = await loadPriorityList(signedIn());
  assert.deepEqual(after.emails, { started: true, told: 2, of: 2 });
  assert.equal(after.next?.listOpen, true);
  const message = after.entries.find((e) => e.id === dee)?.message ?? "";
  assert.match(message, /You can pre-order now/);
  assert.match(message, new RegExp(`popup-02\\?p=${dee}`));

  // Added later: the cron tells her too, and nobody else twice.
  emails = [];
  await add("Eve", "eve@example.com", "");
  await runWaitlistSchedules(env, now);
  await runWaitlistSchedules(env, now);
  assert.deepEqual(
    emails.map((m) => m.to),
    ["eve@example.com"],
  );

  // Ben buys, a day before early access opens to anyone else. Its opening is no news to the list.
  const bought = await buyByLink(ben, { email: "ben@example.com", phone: "0122222222" });
  assert.equal(bought.status, 200, bought.body.error);
  await pay(bought.body.orderId);
  emails = [];
  await runWaitlistSchedules(env, new Date(Date.now() + 1.5 * DAY));
  assert.deepEqual(emails, []);

  // Cancelled: whoever was told and hasn't bought hears once. Ben hears about his refund instead.
  emails = [];
  await env.DB.prepare("UPDATE popups SET status = 'cancelled' WHERE id = 'popup-02'").run();
  await runWaitlistSchedules(env, new Date());
  await runWaitlistSchedules(env, new Date());
  assert.deepEqual(emails.map((m) => m.to).sort(), ["cara@example.com", "eve@example.com"]);
  assert.ok(emails.every((m) => /is cancelled$/.test(m.subject)));

  await run(removePriority, { id: ben });
  const kept = await env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE ref LIKE ?").bind(`${ben}%`).first();
  assert.equal(kept?.n, 0, "removing someone removes the record of their emails, which holds the address");
});

test("once the list is told, only the list can order: everyone else still sees the waitlist's page", async () => {
  const ben = await insertPriorityEntry(
    env.DB,
    { name: "Ben", phone: "", email: "ben@example.com", note: "" },
    new Date(),
  );
  await fiveStamps("aisha@example.com", "+60123456789");
  await createPopup("popup-02", { opensAt: myt(Date.now() + 2 * DAY), earlyHours: 24 });
  assert.match(await openLink("popup-02", ben), /Early access opens/);
  await run(emailPriority, { popupId: "popup-02" });

  /** @param {string} path */
  const get = async (path) => {
    const url = new URL(`${ORIGIN}${path}`);
    return (await popupRoutes(new Request(url), env, ctx, url)) ?? new Response("");
  };
  const theirs = await openLink("popup-02", ben);
  assert.match(theirs, /id="pop-form"/);
  assert.match(theirs, /data-phase="early" data-for-list/);
  assert.match(theirs, /Early access is open until/);
  const everyones = await (await get("/popups/popup-02")).text();
  assert.doesNotMatch(everyones, /id="pop-form"/);
  assert.match(everyones, /data-phase="upcoming"/);
  assert.match(everyones, /Priority list access <span class="pop-now">Now/);
  assert.match(everyones, /On the priority list\? Open your invitation link/);
  assert.match(await (await get("/popups/popup-02?early")).text(), /id="pop-form"/, "they said they are on it");
  const live = await (await get("/api/popups/popup-02")).json();
  assert.deepEqual([live.phase, live.selling, live.listPhase], ["upcoming", false, "early"]);

  const stamps = {
    email: "aisha@example.com",
    phone: "012 345 6789",
    cookie: await accountCookie(env.DB, "aisha@example.com"),
  };
  assert.equal((await askEarly(stamps.email, stamps.phone, stamps)).early, false);
  assert.equal((await buy(stamps)).status, 403, "a full passport waits for early access");
  assert.equal((await buy({ email: "x@example.com", phone: "0177777777" })).status, 403);
  const cookie = await accountCookie(env.DB, "ben@example.com");
  const signed = await buy({ email: "ben@example.com", phone: "0122222222", cookie });
  assert.equal(signed.status, 200, signed.body.error);
  assert.equal(await priorityOf(signed.body.orderId), ben, "signed in, without the link");
});

test("Marina can tell one person: only they hear and only they can order, and the rest hear later", async () => {
  /** @param {string} name @param {string} email @param {string} [phone] */
  const add = (name, email, phone = "") => insertPriorityEntry(env.DB, { name, email, phone, note: "" }, new Date());
  const cara = await add("Cara", "cara@example.com");
  const ben = await add("Ben", "ben@example.com");
  const dee = await add("Dee", "", "+60144444444");
  await createPopup("popup-02", { opensAt: myt(Date.now() + 2 * DAY), earlyHours: 24 });
  const linkOf = async (/** @type {string} */ id) => (await loadPriorityEntry(signedIn(), id))?.link;
  assert.deepEqual([(await linkOf(ben))?.letIn, (await linkOf(ben))?.works], [false, false]);

  assert.match((await run(emailPriorityOne, { id: ben, popupId: "popup-01" })).error, /has changed/);
  assert.match((await run(emailPriorityOne, { id: ben, popupId: "popup-02" })).to, /m=priority_emailed_one/);
  await run(emailPriorityOne, { id: ben, popupId: "popup-02" });
  await runWaitlistSchedules(env, new Date());
  assert.deepEqual(
    emails.map((m) => [m.to, /^It's your turn/.test(m.subject)]),
    [["ben@example.com", true]],
    "once, and nobody else",
  );
  const link = await linkOf(ben);
  assert.deepEqual([link?.letIn, link?.works, link?.telling], [true, true, "sent"]);
  const list = await loadPriorityList(signedIn());
  assert.deepEqual(list.emails, { started: false, told: 1, of: 2 }, "the button for everyone is still there");
  assert.equal(list.next?.listOpen, false);

  assert.match(await openLink("popup-02", ben), /data-phase="early" data-for-list/);
  const hers = await openLink("popup-02", cara);
  assert.match(hers, /data-phase="upcoming"/);
  assert.doesNotMatch(hers, /data-for-list|id="pop-form"/);
  const url = new URL(`${ORIGIN}/popups/popup-02?early`);
  const early = (await (await popupRoutes(new Request(url), env, ctx, url))?.text()) ?? "";
  assert.doesNotMatch(early, /data-for-list|id="pop-form"|Priority list\?/, "nothing changes for the public");

  const refused = await buyByLink(cara, { email: "cara@example.com", phone: "0133333333" });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Pre-orders open/);
  const signed = await buy({
    email: "cara@example.com",
    phone: "0133333333",
    cookie: await accountCookie(env.DB, "cara@example.com"),
  });
  assert.equal(signed.status, 409, "nor signed in");
  const bought = await buyByLink(ben, { email: "ben@example.com", phone: "0122222222" });
  assert.equal(bought.status, 200, bought.body.error);
  await pay(bought.body.orderId);
  assert.match((await run(emailPriorityOne, { id: ben, popupId: "popup-02" })).error, /already used/);

  // Someone with only a phone is let in the same way, and hears by WhatsApp.
  assert.match((await linkOf(dee))?.message ?? "", /Your turn to pre-order starts/);
  assert.match((await run(emailPriorityOne, { id: dee, popupId: "popup-02" })).to, /m=priority_let_in/);
  assert.match((await linkOf(dee))?.message ?? "", /You can pre-order now/);

  emails = [];
  await run(emailPriority, { popupId: "popup-02" });
  assert.deepEqual(
    emails.map((m) => m.to),
    ["cara@example.com"],
    "then the rest",
  );
});

test("someone told on their own can order from their account, and stays let in when their address is corrected", async () => {
  const wrong = await insertPriorityEntry(
    env.DB,
    { name: "Ben", phone: "", email: "bem@example.com", note: "" },
    new Date(),
  );
  await createPopup("popup-02", { opensAt: myt(Date.now() + 2 * DAY), earlyHours: 24 });
  await run(emailPriorityOne, { id: wrong, popupId: "popup-02" });
  emails = [];
  await run(savePriority, { id: wrong, name: "Ben", phone: "", email: "ben@example.com", note: "" });
  await runWaitlistSchedules(env, new Date());
  assert.deepEqual(
    emails.map((m) => m.to),
    ["ben@example.com"],
    "the right address hears",
  );
  const records = await recordsOfAccount(env.DB, "ben@example.com", new Date());
  assert.deepEqual(records.toldOf, ["popup-02"]);
  assert.notEqual(records.placeId, wrong);
  assert.match(await openLink("popup-02", records.placeId ?? ""), /id="pop-form"/);
  const cookie = await accountCookie(env.DB, "ben@example.com");
  /** @param {string} who  A session's cookie. */
  const account = async (who) => {
    const url = new URL(`${ORIGIN}/account`);
    return (await (await accountRoutes(new Request(url, { headers: { cookie: who } }), env, ctx, url))?.text()) ?? "";
  };
  assert.match(await account(cookie), /data-popup="popup-02" data-phase="early" data-on-list data-for-list/);
  await insertPriorityEntry(env.DB, { name: "Cara", phone: "", email: "cara@example.com", note: "" }, new Date());
  const hers = await account(await accountCookie(env.DB, "cara@example.com"));
  assert.match(hers, /data-popup="popup-02" data-phase="upcoming" data-on-list/);
  assert.doesNotMatch(hers, /data-for-list/);
  const bought = await buy({ email: "ben@example.com", phone: "0122222222", cookie });
  assert.equal(bought.status, 200, bought.body.error);
});

test("the pop-up's page compares the groups, from joining to collecting", async () => {
  const ben = await insertPriorityEntry(
    env.DB,
    { name: "Ben", phone: "", email: "ben@example.com", note: "" },
    new Date(),
  );
  await insertPriorityEntry(env.DB, { name: "Cara", phone: "+60133333333", email: "", note: "" }, new Date());
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  await run(emailPriority, { popupId: "popup-02" });
  const byLink = await buyByLink(ben, { email: "ben@example.com", phone: "0122222222" });
  await pay(byLink.body.orderId);
  await env.DB.prepare("UPDATE popups SET opens_at = ? WHERE id = 'popup-02'")
    .bind(myt(Date.now() - HOUR))
    .run();
  const later = await buyAndPay({ email: "dee@example.com", phone: "0144444444" });
  await env.DB.prepare("UPDATE orders SET status = 'collected' WHERE id = ?").bind(later).run();
  await buy({ email: "eve@example.com", phone: "0155555555" });
  assert.deepEqual((await popupPage("popup-02")).groups, [
    { name: "Priority list", joined: 2, invited: 1, paid: 1, collected: 0 },
    { name: "General", joined: null, invited: null, paid: 1, collected: 1 },
  ]);
  await run(removePriority, { id: ben });
  assert.equal((await popupPage("popup-02")).groups[0].paid, 1, "his pass still counts as the list's");
});

test("with one slice each, the page says slice, not slices", async () => {
  await createPopup("popup-02", { perPersonMax: 1 });
  const url = new URL(`${ORIGIN}/popups/popup-02`);
  const one = (await (await popupRoutes(new Request(url), env, ctx, url))?.text()) ?? "";
  assert.match(one, /Choose your slice</);
  assert.match(one, /One slice per person/);
  assert.match(one, /<input type="radio" name="slice" id="slice-black-forest" value="black-forest"/);
  assert.match(one, /<label class="pop-flavour__name" for="slice-black-forest">Black Forest</);
  assert.doesNotMatch(one, /data-step/, "one tap on the slice, not a count of one");
  assert.doesNotMatch(one, /your slices/);
});

test("the list isn't told to come while it's sold out, and a corrected address gets its own email", async () => {
  const one = [{ slug: "mango", name: "Mango", stock: 1 }];
  const ben = await insertPriorityEntry(
    env.DB,
    { name: "Ben", phone: "", email: "ben@example.com", note: "" },
    new Date(),
  );
  const cara = await insertPriorityEntry(
    env.DB,
    { name: "Cara", phone: "", email: "cara@exmple.com", note: "" },
    new Date(),
  );
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48, flavours: one });
  const bought = await buyByLink(ben, { email: "ben@example.com", phone: "0122222222" });
  assert.equal(bought.status, 200, bought.body.error);
  await run(emailPriority, { popupId: "popup-02" });
  assert.deepEqual(emails, [], "his unpaid checkout holds the last slice");
  await env.DB.prepare("UPDATE orders SET status = 'expired' WHERE id = ?").bind(bought.body.orderId).run();
  await runWaitlistSchedules(env, new Date());
  assert.deepEqual(emails.map((m) => m.to).sort(), ["ben@example.com", "cara@exmple.com"], "it came back");
  emails = [];
  await run(savePriority, { id: cara, name: "Cara", phone: "", email: "cara@example.com", note: "" });
  await runWaitlistSchedules(env, new Date());
  assert.deepEqual(
    emails.map((m) => m.to),
    ["cara@example.com"],
  );
});

test("once the list is told, whoever Marina adds or corrects hears at once, and the page says who was emailed where", async () => {
  await createPopup("popup-02", { opensAt: myt(Date.now() + 2 * DAY), earlyHours: 24 });
  const cara = { name: "Cara", phone: "", email: "cara@exmple.com", note: "" };
  assert.match((await run(addPriority, cara)).to, /m=priority_added#/);
  const [{ id }] = await listPriority(env.DB, new Date());
  await run(savePriority, { ...cara, id, note: "Prefers mango" });
  assert.deepEqual(emails, [], "nobody hears before she says so");
  await run(emailPriority, { popupId: "popup-02" });
  emails = [];

  assert.match((await run(savePriority, { ...cara, id, note: "" })).to, /m=saved/);
  assert.deepEqual(emails, [], "the address is the same");
  assert.match((await run(savePriority, { ...cara, id, email: "cara@example.com" })).to, /m=priority_saved_emailed/);
  assert.deepEqual(
    emails.map((m) => m.to),
    ["cara@example.com"],
    "without waiting for the cron",
  );
  const [now] = await listPriority(env.DB, new Date());
  assert.match(emails[0].text, new RegExp(`popup-02\\?p=${now.id}`), "with the link that works");

  emails = [];
  const ben = { name: "Ben", phone: "", email: "ben@example.com", note: "" };
  assert.match((await run(addPriority, ben)).to, /m=priority_added_emailed#add/);
  await run(addPriority, { name: "Dee", phone: "0144444444", email: "", note: "" });
  await runWaitlistSchedules(env, new Date());
  assert.deepEqual(
    emails.map((m) => m.to),
    ["ben@example.com"],
  );
  const list = await loadPriorityList(signedIn());
  assert.deepEqual(
    list.entries.map((e) => [e.name, e.telling, e.letIn]),
    [
      ["Cara", "sent", true],
      ["Ben", "sent", true],
      ["Dee", null, true],
    ],
  );
  assert.deepEqual(list.emails, { started: true, told: 2, of: 2 });
});

test("a corrected address isn't said to be emailed until it is, or held up by the old one's failures", async () => {
  await createPopup("popup-02", { opensAt: myt(Date.now() + 2 * DAY), earlyHours: 24 });
  const send = env.EMAIL.send;
  const down = async () => {
    throw new Error("send failed");
  };
  const cara = { name: "Cara", phone: "", email: "cara@exmple.com", note: "" };
  await run(addPriority, cara);
  const entry = async () => {
    const [{ id }] = await listPriority(env.DB, new Date());
    return { id, link: (await loadPriorityEntry(signedIn(), id))?.link };
  };
  env.EMAIL.send = down;
  const first = await entry();
  assert.match((await run(emailPriorityOne, { id: first.id, popupId: "popup-02" })).to, /m=priority_email_failed/);
  assert.equal((await entry()).link?.telling, "failed");
  const saved = (await run(savePriority, { ...cara, id: first.id, email: "cara@exampl.com" })).to;
  const second = await entry();
  assert.equal(saved, `/admin/priority/${second.id}?m=priority_saved_unsent`, "to her page, under her new id");
  assert.equal(second.link?.telling, "failed");

  env.EMAIL.send = send;
  assert.match(
    (await run(savePriority, { ...cara, id: second.id, email: "cara@example.com" })).to,
    /m=priority_saved_emailed/,
    "the failures were the old address's",
  );
  assert.deepEqual(
    emails.map((m) => m.to),
    ["cara@example.com"],
  );
  assert.equal((await entry()).link?.telling, "sent");

  // A failed address tried by hand goes now, not when the cron's wait is over.
  env.EMAIL.send = down;
  await run(addPriority, { name: "Ben", phone: "", email: "ben@example.com", note: "" });
  const ben = (await listPriority(env.DB, new Date()))[1].id;
  await run(emailPriorityOne, { id: ben, popupId: "popup-02" });
  env.EMAIL.send = send;
  emails = [];
  await runWaitlistSchedules(env, new Date());
  assert.deepEqual(emails, [], "the cron waits");
  assert.match((await run(emailPriorityOne, { id: ben, popupId: "popup-02" })).to, /m=priority_emailed_one/);
  assert.equal(emails.length, 1);
});

test("an email that bounced counts as failed, for the address it went to only, and can be sent by WhatsApp", async () => {
  await createPopup("popup-02", { opensAt: myt(Date.now() + 2 * DAY), earlyHours: 24 });
  /** @param {string} name @param {string} email */
  const add = (name, email) => run(addPriority, { name, email, phone: "0144444444", note: "" });
  await add("Ben", "ben@example.com");
  await add("Cara", "cara@example.com");
  await add("Dee", "dee@example.com");
  await run(emailPriority, { popupId: "popup-02" });
  const now = new Date();
  const at = (/** @type {number} */ ms) => new Date(now.getTime() + ms).toISOString();
  const telling = async () =>
    (await loadPriorityList(signedIn())).entries.map((e) => [e.name, e.telling, e.message !== null]);
  const sent = [
    ["Ben", "sent", false],
    ["Cara", "sent", false],
    ["Dee", "sent", false],
  ];

  /** As Cloudflare sends it. @param {string} what @param {string} recipient @param {number} ms */
  const event = (what, recipient, ms) => ({
    type: `cf.email.sending.message.${what}`,
    payload: { recipient },
    metadata: { eventTimestamp: at(ms) },
  });
  await recordBounces(
    env,
    [event("delivered", "ben@example.com", MIN), event("bounced", "", 0), { type: 1 }, null],
    now,
  );
  assert.deepEqual(await telling(), sent, "only an email that was lost changes anything");

  // Dee's mailbox filled up a week after hers arrived, so hers isn't the one that bounced.
  const bounced = [
    event("bounced", "Ben@Example.com", MIN),
    event("bounced", "stranger@example.com", 0),
    event("bounced", "dee@example.com", 7 * DAY),
  ];
  const batch = (/** @type {unknown[]} */ bodies) => ({ messages: bodies.map((body) => ({ body })) });
  const queue = /** @type {(batch: unknown, env: unknown) => Promise<void>} */ (/** @type {unknown} */ (worker.queue));
  await queue(batch(bounced), env);
  await queue(batch(bounced), env);
  assert.deepEqual(await telling(), [["Ben", "failed", true], ...sent.slice(1)]);
  assert.deepEqual((await loadPriorityList(signedIn())).emails, { started: true, told: 2, of: 3 });

  emails = [];
  await runWaitlistSchedules(env, now);
  assert.deepEqual(emails, [], "not tried again at once");
  const ben = (await listPriority(env.DB, now))[0];
  await run(savePriority, { id: ben.id, name: "Ben", phone: "0144444444", email: "ben.tan@example.com", note: "" });
  await recordBounces(env, bounced, now);
  assert.deepEqual(await telling(), sent, "the old address's bounce isn't the new one's");
  assert.deepEqual(
    emails.map((m) => m.to),
    ["ben.tan@example.com"],
  );
});

test("whoever was told and hasn't ordered gets one last call, in the last hours before everyone can", async () => {
  const opens = hourFrom(Date.now() + 2 * DAY);
  await createPopup("popup-02", { opensAt: myt(opens), earlyHours: 24 });
  const ben = await insertPriorityEntry(
    env.DB,
    { name: "Ben", phone: "", email: "ben@example.com", note: "" },
    new Date(),
  );
  const cara = { name: "Cara", phone: "", email: "cara@example.com", note: "" };
  await insertPriorityEntry(env.DB, cara, new Date());
  await run(emailPriority, { popupId: "popup-02" });
  const bought = await buyByLink(ben, { email: "ben@example.com", phone: "0122222222" });
  await pay(bought.body.orderId);
  emails = [];
  await runWaitlistSchedules(env, new Date(opens - 13 * HOUR));
  assert.deepEqual(emails, [], "not yet");
  // Dan is told now, in the last hours, so a last call as well would be one too many.
  await insertPriorityEntry(env.DB, { ...cara, name: "Dan", email: "dan@example.com" }, new Date());
  await env.DB.prepare(
    "INSERT INTO notifications SELECT 'priority_open', id || '~popup-02', email, ? FROM priority_list WHERE name = 'Dan'",
  )
    .bind(new Date(opens - 12 * HOUR).toISOString())
    .run();
  await runWaitlistSchedules(env, new Date(opens - 11 * HOUR));
  await runWaitlistSchedules(env, new Date(opens - 10 * HOUR));
  assert.deepEqual(
    emails.map((m) => [m.to, /^Your early access to .* ends/.test(m.subject)]),
    [["cara@example.com", true]],
    "once, and not to Ben, who has a pass",
  );
  const [, hers] = await listPriority(env.DB, new Date());
  assert.match(emails[0].text, new RegExp(`popup-02\\?p=${hers.id}`));
  emails = [];
  await runWaitlistSchedules(env, new Date(opens + MIN));
  assert.deepEqual(emails, [], "nothing once everyone can order");
});

test("an address that looks like a slip is asked about before anything is saved or sent", async () => {
  await createPopup("popup-02", { opensAt: myt(Date.now() + 2 * DAY), earlyHours: 24 });
  await run(emailPriority, { popupId: "popup-02" });
  const ben = { id: crypto.randomUUID(), name: "Ben", phone: "", email: "ben@gmial.com", note: "" };
  const asked = await run(addPriority, ben);
  assert.equal(asked.field, "email");
  assert.match(asked.error, /Did you mean ben@gmail\.com\?/);
  assert.match(
    (await run(addPriority, { ...ben, keepEmail: "ben@gmal.com" })).error,
    /Did you mean/,
    "another address",
  );
  assert.deepEqual([emails, await listPriority(env.DB, new Date())], [[], []]);

  assert.match((await run(addPriority, { ...ben, keepEmail: "ben@gmial.com" })).to, /m=priority_added_emailed/);
  assert.match((await run(savePriority, { ...ben, note: "Hi" })).to, /m=saved/, "kept, so not asked again");
  assert.match((await run(savePriority, { ...ben, email: "ben@gmal.com" })).error, /Did you mean ben@gmail\.com/);
  assert.match((await run(savePriority, { ...ben, email: "ben@gmail.com" })).to, /m=priority_saved_emailed/);
});

test("Marina can email someone again, once for each time she asks", async () => {
  await createPopup("popup-02", {
    opensAt: myt(Date.now() + 2 * DAY),
    earlyHours: 24,
    flavours: [{ slug: "mango", name: "Mango", stock: 1 }],
  });
  await run(addPriority, { name: "Ben", phone: "", email: "ben@example.com", note: "" });
  const [{ id }] = await listPriority(env.DB, new Date());
  const link = async () => (await loadPriorityEntry(signedIn(), id))?.link;
  await run(emailPriorityOne, { id, popupId: "popup-02" });
  const sentAt = (await link())?.sentAt ?? "";
  assert.ok(sentAt, "the page says when");
  await new Promise((done) => setTimeout(done, 5));
  const again = { id, popupId: "popup-02", sentAt };
  assert.match((await run(emailPriorityOne, again)).to, /m=resent/);
  assert.equal(emails.length, 2);
  assert.match((await run(emailPriorityOne, again)).to, /m=priority_not_emailed/, "the same press, sent twice");
  await runWaitlistSchedules(env, new Date());
  assert.equal(emails.length, 2);

  // With the last slice gone nobody is told to come, and the page says so rather than "on its way".
  await run(addPriority, { name: "Cara", phone: "", email: "cara@example.com", note: "" });
  const bought = await buyByLink(id, { email: "ben@example.com", phone: "0122222222" });
  await pay(bought.body.orderId);
  await run(emailPriority, { popupId: "popup-02" });
  const dan = await insertPriorityEntry(
    env.DB,
    { name: "Dan", phone: "", email: "dan@example.com", note: "" },
    new Date(),
  );
  await env.DB.prepare("INSERT INTO notifications VALUES ('priority_open', ?, 'dan@example.com', '2027-01-01')")
    .bind(`${dan}~popup-02`)
    .run();
  await run(emailPriorityOne, { id: dan, popupId: "popup-02", sentAt: "2027-01-01" });
  await run(addPriority, { name: "Ben's sister", phone: "", email: "ben@example.com", note: "" });
  const list = await loadPriorityList(signedIn());
  assert.deepEqual(
    list.entries.map((e) => [e.name, e.usedBy?.status ?? e.telling]),
    [
      ["Ben", "paid"],
      ["Cara", "no_slices"],
      ["Dan", "sent"],
      ["Ben's sister", "bought"],
    ],
  );
  assert.deepEqual(list.emails, { started: true, told: 2, of: 3 }, "nobody is counted who won't be emailed");
  assert.equal(emails.length, 3, "only Ben's two and his pass");
});

test("correcting where a personal link went gives the place a new one, and the pass that used it moves along", async () => {
  const fields = { name: "Ben", phone: "+60122222222", email: "bem@example.com", note: "" };
  const wrong = await insertPriorityEntry(env.DB, fields, new Date());
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  await run(emailPriority, { popupId: "popup-02" });
  const idNow = async () => String((await env.DB.prepare("SELECT id FROM priority_list").first())?.id);

  await run(savePriority, { ...fields, id: wrong, phone: "0123333333", note: "Prefers mango" });
  assert.equal(await idNow(), wrong, "the email the link went to is the same");
  await run(savePriority, { ...fields, id: wrong, email: "ben@example.com" });
  const right = await idNow();
  assert.notEqual(right, wrong);
  assert.doesNotMatch(await openLink("popup-02", wrong), /priority list, Ben/, "the stranger's link is nobody's");
  const bought = await buyByLink(right, { email: "ben@example.com", phone: "0122222222" });
  assert.equal(bought.status, 200, bought.body.error);
  const refs = await env.DB.prepare("SELECT ref FROM notifications WHERE recipient = 'bem@example.com'").all();
  assert.deepEqual(
    refs.results.map((r) => r.ref),
    [`${right}~popup-02`],
    "what was sent still goes when the entry does",
  );
  await run(savePriority, { ...fields, id: right, email: "ben.new@example.com" });
  assert.equal(await priorityOf(bought.body.orderId), await idNow(), "the place stays used");
});

test("early access on the list leaves a passport's reward for another pop-up", async () => {
  await fiveStamps("aisha@example.com", "+60123456789");
  await insertPriorityEntry(env.DB, { name: "Aisha", phone: "", email: "aisha@example.com", note: "" }, new Date());
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  await createPopup("popup-03", { opensAt: myt(Date.now() + DAY), earlyHours: 48 });
  const cookie = await accountCookie(env.DB, "aisha@example.com");
  const holder = { email: "aisha@example.com", phone: "012 345 6789", cookie };
  const onList = await buy({ ...holder, popupId: "popup-02" });
  assert.equal(onList.status, 200, onList.body.error);
  assert.ok(await priorityOf(onList.body.orderId), "the list is used first");
  await pay(onList.body.orderId);
  const passport = await buy({ ...holder, popupId: "popup-03" });
  assert.equal(passport.status, 200, passport.body.error);
  assert.equal(await priorityOf(passport.body.orderId), null, "the passport's reward pays for this one");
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
    unpaidMax: 4,
    priorityId: id,
  });
  assert.ok(await insertPassIfRoom(env.DB, pass("BIC-RACE01", "a@example.com"), new Date()));
  assert.equal(await insertPassIfRoom(env.DB, pass("BIC-RACE02", "b@example.com"), new Date()), false);
});

test("people on one phone company's address don't block each other: not on the list, and not in the general sale", async () => {
  const from = "10.9.9.9";
  const many = ["black-forest", "mango"].map((slug) => ({ slug, name: slug, stock: 30 }));
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48, flavours: many });
  for (let i = 0; i < 15; i++) {
    const phone = `+6012000${String(i).padStart(4, "0")}`;
    const place = await insertPriorityEntry(env.DB, { name: `P${i}`, phone, email: "", note: "" }, new Date());
    const bought = await buyByLink(place, { email: `p${i}@example.com`, phone }, from);
    assert.equal(bought.status, 200, bought.body.error);
  }
  // Pre-orders open to everyone now. The places above are still being paid for, and don't count against the network.
  await env.DB.prepare("UPDATE popups SET opens_at = ? WHERE id = 'popup-02'")
    .bind(myt(Date.now() - HOUR))
    .run();
  const statuses = [];
  for (let i = 0; i < 13; i++)
    statuses.push(
      (await buy({ email: `q${i}@example.com`, phone: `+6013000${String(i).padStart(4, "0")}`, from })).status,
    );
  assert.deepEqual(statuses, [...Array(12).fill(200), 429], "a network still can't hold slices without end");
});

test("when early access takes every slice, the page and Marina's alert say sold out before it opens to everyone", async () => {
  const add = (/** @type {string} */ name, /** @type {string} */ phone) =>
    insertPriorityEntry(env.DB, { name, phone, email: "", note: "" }, new Date());
  const [place, next] = [await add("Ben", "+60122222222"), await add("Cara", "+60133333333")];
  const one = [{ slug: "mango", name: "Mango", stock: 1 }];
  await createPopup("popup-02", { opensAt: myt(Date.now() + DAY), earlyHours: 48, flavours: one });
  const ben = await buyByLink(place, { email: "ben@example.com", phone: "012 222 2222" });
  assert.equal(ben.status, 200, ben.body.error);
  await pay(ben.body.orderId);
  const url = new URL(`${ORIGIN}/popups/popup-02`);
  const text = await (await popupRoutes(new Request(url), env, ctx, url))?.text();
  assert.match(text ?? "", /Pre-orders are sold out/);
  const late = await buyByLink(next, { email: "cara@example.com", phone: "013 333 3333" });
  assert.equal(late.status, 409);
  assert.match(late.body.error, /sold out/);
  const told = await env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'popup_soldout'").first();
  assert.equal(told?.n, 1);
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
