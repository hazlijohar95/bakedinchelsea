import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { localDb } from "../tools/local-db.mjs";
import { getOrder } from "../worker/db/orders.js";
import { getRequest } from "../worker/db/requests.js";
import { PAID_AFTER_CANCEL } from "../worker/domain/order.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { notifyStatus } from "../worker/notify.js";
import { enforceRetention, removePersonalData } from "../worker/retention.js";
import { orderPage } from "../worker/shop/order.js";
import { quoteNow } from "./support/act.js";

/** @type {string[]} */
let logs = [];
console.log = (...args) => logs.push(args.join(" "));

// 3am on 6 December in Malaysia, the retention hour.
const NOW = new Date("2026-12-05T19:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (/** @type {number} */ days) => new Date(NOW.getTime() - days * DAY).toISOString();

/** @type {ReturnType<typeof localDb>} */
let d1;
beforeEach(() => {
  d1 = localDb();
  logs = [];
});

/** Every value it is given carries the id, so a sweep of the database shows which record a leftover belongs to. */
async function seedOrder(
  /** @type {string} */ id,
  /** @type {{ status: string, createdAt: string, paidAt?: string, pickupDate?: string, kind?: string, requestId?: string }} */ o,
) {
  await d1
    .prepare(
      `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes,
         total_sen, request_id, paid_at, client_key, created_at, updated_at)
       VALUES (?, 'key', ?, ?, ?, ?, ?, ?, ?, '11-13', 1, 25800, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      o.kind ?? "menu",
      o.status,
      `name-${id}`,
      `${id.toLowerCase()}@example.com`,
      `phone-${id}`,
      `note-${id}`,
      o.pickupDate ?? o.createdAt.slice(0, 10),
      o.requestId ?? null,
      o.paidAt ?? null,
      `client-${id}`,
      o.createdAt,
      o.createdAt,
    )
    .run();
  await d1
    .prepare(
      `INSERT INTO order_items (order_id, line, slug, name, size, size_label, qty, message, unit_price_sen)
       VALUES (?, 1, 'black-forest', ?, '6in', '6 inch', 1, ?, 25800)`,
    )
    .bind(id, `item-${id}`, `message-${id}`)
    .run();
  await d1
    .prepare("INSERT INTO order_events (order_id, at, status, actor) VALUES (?, ?, ?, 'customer')")
    .bind(id, o.createdAt, o.status)
    .run();
  for (const recipient of [`${id.toLowerCase()}@example.com`, "telegram"]) {
    await d1
      .prepare("INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES ('confirmed', ?, ?, ?)")
      .bind(id, recipient, o.createdAt)
      .run();
  }
}

async function seedRequest(/** @type {string} */ id, /** @type {string} */ createdAt) {
  await d1
    .prepare(
      `INSERT INTO custom_requests (id, status, name, email, phone, wanted_date, servings, flavour, design, budget,
         created_at) VALUES (?, 'new', ?, ?, ?, '2026-01-20', ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      `name-${id}`,
      `${id.toLowerCase()}@example.com`,
      `phone-${id}`,
      `servings-${id}`,
      `flavour-${id}`,
      `design-${id}`,
      `budget-${id}`,
      createdAt,
    )
    .run();
  await d1
    .prepare("INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES ('request_received', ?, ?, ?)")
    .bind(id, `${id.toLowerCase()}@example.com`, createdAt)
    .run();
}

async function everything() {
  const tables = ["orders", "order_items", "order_events", "custom_requests", "notifications"];
  const rows = await d1.batch(tables.map((t) => d1.prepare(`SELECT * FROM ${t}`)));
  return JSON.stringify(rows.map((r) => r.results)).toLowerCase();
}

/** Which of a record's seeded details are still somewhere in the database. @param {string} id */
const traces = async (id) => {
  const all = await everything();
  const key = id.toLowerCase();
  return ["name", "phone", "note", "message", "client", "servings", "flavour", "design", "budget", "email"].filter(
    (field) => all.includes(field === "email" ? `${key}@example.com` : `${field}-${key}`),
  );
};

test("personal data goes when its period ends, and stays until then", async () => {
  await seedOrder("UNPAID-OLD", { status: "expired", createdAt: ago(81) });
  await seedOrder("UNPAID-NEW", { status: "cancelled", createdAt: ago(79) });
  await seedOrder("PAID-AFTER-CANCEL", { status: "cancelled", createdAt: ago(400) });
  await d1
    .prepare("INSERT INTO order_events (order_id, at, status, actor) VALUES ('PAID-AFTER-CANCEL', ?, 'cancelled', ?)")
    .bind(ago(399), PAID_AFTER_CANCEL)
    .run();
  await seedOrder("PENDING-OLD", { status: "pending_payment", createdAt: ago(400) });
  await seedOrder("PAID-2018", {
    status: "collected",
    kind: "custom",
    createdAt: "2018-06-01T00:00:00.000Z",
    paidAt: "2018-06-02T00:00:00.000Z",
  });
  await seedOrder("PAID-YEAR-END", {
    status: "collected",
    createdAt: "2018-12-20T00:00:00.000Z",
    paidAt: "2018-12-20T00:00:00.000Z",
    pickupDate: "2019-01-05",
  });
  await seedOrder("PAID-RECENT", { status: "collected", createdAt: ago(100), paidAt: ago(100) });
  await seedRequest("REQ-OLD", ago(360));
  await seedRequest("REQ-NEW", ago(350));
  await seedRequest("REQ-PAID", ago(400));
  await seedRequest("REQ-LIVE", ago(400));
  await seedRequest("REQ-LAPSED", ago(400));
  await d1.prepare("UPDATE orders SET request_id = 'REQ-PAID' WHERE id = 'PAID-RECENT'").run();
  await d1.prepare("UPDATE orders SET request_id = 'REQ-LIVE' WHERE id = 'PENDING-OLD'").run();
  // A quote that lapsed unpaid keeps its own copy for 90 days; the request it came from doesn't wait for it.
  await d1.prepare("UPDATE orders SET request_id = 'REQ-LAPSED' WHERE id = 'UNPAID-NEW'").run();

  assert.deepEqual(await removePersonalData(d1, NOW), {
    orders: 2,
    requests: 2,
    priority: 0,
    waitlist: 0,
    details: 0,
    points: 0,
  });

  for (const gone of ["UNPAID-OLD", "PAID-2018", "REQ-OLD", "REQ-LAPSED"])
    assert.deepEqual(await traces(gone), [], gone);
  for (const kept of ["UNPAID-NEW", "PAID-AFTER-CANCEL", "PENDING-OLD", "PAID-YEAR-END", "PAID-RECENT"]) {
    assert.deepEqual(await traces(kept), ["name", "phone", "note", "message", "client", "email"], kept);
  }
  for (const kept of ["REQ-NEW", "REQ-PAID", "REQ-LIVE"])
    assert.deepEqual(await traces(kept), ["name", "phone", "servings", "flavour", "design", "budget", "email"], kept);

  const custom = await getOrder(d1, "PAID-2018");
  assert.equal(custom?.items[0].name, "Custom cake", "Marina's quote description can name the customer");
  assert.equal(custom?.totalSen, 25800, "the sale itself stays in the books");
  const telegram = await d1.prepare("SELECT COUNT(*) AS n FROM notifications WHERE ref = 'UNPAID-OLD'").first();
  assert.equal(telegram?.n, 1, "the Telegram ledger row holds no address and keeps the alert once-only");
});

test("a second run changes nothing, and a restored row is wiped again", async () => {
  await seedOrder("UNPAID-OLD", { status: "expired", createdAt: ago(81) });
  assert.deepEqual(await removePersonalData(d1, NOW), {
    orders: 1,
    requests: 0,
    priority: 0,
    waitlist: 0,
    details: 0,
    points: 0,
  });
  assert.deepEqual(await removePersonalData(d1, new Date(NOW.getTime() + 600_000)), {
    orders: 0,
    requests: 0,
    priority: 0,
    waitlist: 0,
    details: 0,
    points: 0,
  });
  for (const table of ["order_items", "order_events", "orders"]) {
    await d1.prepare(`DELETE FROM ${table} WHERE ${table === "orders" ? "id" : "order_id"} = 'UNPAID-OLD'`).run();
  }
  await d1.prepare("DELETE FROM notifications WHERE ref = 'UNPAID-OLD'").run();
  await seedOrder("UNPAID-OLD", { status: "expired", createdAt: ago(81) });
  assert.deepEqual(await removePersonalData(d1, new Date(NOW.getTime() + 1_200_000)), {
    orders: 1,
    requests: 0,
    priority: 0,
    waitlist: 0,
    details: 0,
    points: 0,
  });
  assert.deepEqual(await traces("UNPAID-OLD"), []);
});

test("a backlog clears in batches", async () => {
  const { RETENTION } = await import("../worker/retention.js");
  const batch = RETENTION.batch;
  RETENTION.batch = 2;
  try {
    for (const n of [1, 2, 3]) await seedOrder(`UNPAID-${n}`, { status: "expired", createdAt: ago(100) });
    assert.equal((await removePersonalData(d1, NOW)).orders, 2);
    assert.equal((await removePersonalData(d1, new Date(NOW.getTime() + 1))).orders, 1);
  } finally {
    RETENTION.batch = batch;
  }
});

test("the job runs once a day and logs counts, never details", async () => {
  await seedOrder("UNPAID-OLD", { status: "expired", createdAt: ago(81) });
  const env = /** @type {import("../worker/env.js").Env} */ ({ DB: d1 });
  await enforceRetention(env, new Date(NOW.getTime() - 60 * 60 * 1000));
  assert.notDeepEqual(traces("UNPAID-OLD"), [], "2am: not yet");
  await enforceRetention(env, NOW);
  assert.deepEqual(await traces("UNPAID-OLD"), []);
  assert.deepEqual(
    logs.map((l) => JSON.parse(l)),
    [{ event: "personal_data_removed", orders: 1, requests: 0, priority: 0, waitlist: 0, details: 0, points: 0 }],
  );
});

test("a blanked order still renders for its customer, and sends to no one", async () => {
  await seedOrder("PAID-2018", {
    status: "ready",
    createdAt: "2018-06-01T00:00:00.000Z",
    paidAt: "2018-06-02T00:00:00.000Z",
  });
  await removePersonalData(d1, NOW);
  const order = await getOrder(d1, "PAID-2018");
  assert.ok(order);
  // The admin side of a blanked order is in tests/app-orders.test.js.
  assert.ok(orderPage(order, DEFAULT_SETTINGS, NOW));
  const env = /** @type {import("../worker/env.js").Env} */ ({
    DB: d1,
    DEV: "1",
    SITE_URL: "http://localhost:8787",
    ADMIN_EMAILS: "marina@example.com",
  });
  await notifyStatus(env, order, DEFAULT_SETTINGS);
  assert.deepEqual(logs, []);
});

test("a blanked custom request can't be quoted", async () => {
  await seedRequest("REQ-OLD", ago(400));
  await removePersonalData(d1, NOW);
  const request = await getRequest(d1, "REQ-OLD");
  assert.ok(request);
  // The admin side of a blanked request is in tests/app-requests.test.js.
  const env = /** @type {import("../worker/env.js").Env} */ ({ DB: d1, DEV: "1", SITE_URL: "http://localhost:8787" });
  const quote = { totalSen: 48000, pickupDate: "2027-01-20", pickupSlot: "14-16", description: "Two tiers" };
  const result = await quoteNow(env, "REQ-OLD", quote, "marina@example.com");
  assert.equal(result.ok, false);
  assert.equal((await d1.prepare("SELECT COUNT(*) AS n FROM orders").first())?.n, 0);
});

test("a record of signing in goes once it's old, nothing else is left and nobody is signed in", async () => {
  const account = (/** @type {string} */ who, /** @type {number} */ days) =>
    d1
      .prepare("INSERT INTO accounts (email_key, email, created_at, seen_at) VALUES (?1, ?1, ?2, ?2)")
      .bind(`${who}@example.com`, ago(days))
      .run();
  await seedOrder("BIC-KEPT01", { status: "collected", createdAt: ago(500), paidAt: ago(500) });
  for (const who of ["bic-kept01", "gone"]) await account(who, 500);
  await account("recent", 100);
  assert.equal((await removePersonalData(d1, NOW)).details, 1);
  const { results } = await d1.prepare("SELECT email FROM accounts ORDER BY email").all();
  assert.deepEqual(
    results.map((r) => r.email),
    ["bic-kept01@example.com", "recent@example.com"],
  );
});

test("saved account details go once they're old, nothing else is left and nobody is signed in", async () => {
  const profile = (/** @type {string} */ who, /** @type {number} */ days) =>
    d1
      .prepare("INSERT INTO account_profiles (email_key, email, name, phone, updated_at) VALUES (?1, ?1, 'n', 'p', ?2)")
      .bind(`${who}@example.com`, ago(days))
      .run();
  await seedOrder("BIC-KEPT01", { status: "collected", createdAt: ago(500), paidAt: ago(500) });
  await profile("bic-kept01", 500);
  await profile("signedin", 500);
  await d1
    .prepare("INSERT INTO account_sessions (id_hash, email, email_key, expires_at) VALUES ('h', 'e', ?, ?)")
    .bind("signedin@example.com", ago(-1))
    .run();
  await profile("recent", 100);
  await profile("gone", 500);
  assert.equal((await removePersonalData(d1, NOW)).details, 1);
  const { results } = await d1.prepare("SELECT email FROM account_profiles ORDER BY email").all();
  assert.deepEqual(
    results.map((r) => r.email),
    ["bic-kept01@example.com", "recent@example.com", "signedin@example.com"],
  );
});
