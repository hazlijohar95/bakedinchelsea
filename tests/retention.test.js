import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { localD1 } from "../tools/d1-local.mjs";
import { orderDetailBody } from "../worker/admin/orders.js";
import { requestBody, requestsBody } from "../worker/admin/requests.js";
import * as db from "../worker/db.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { notifyStatus } from "../worker/notify.js";
import { PAID_AFTER_CANCEL } from "../worker/orders/commands.js";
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

/** @type {ReturnType<typeof localD1>} */
let d1;
beforeEach(() => {
  d1 = localD1();
  logs = [];
});

/** Every value it is given carries the id, so a sweep of the database shows which record a leftover belongs to. */
function seedOrder(
  /** @type {string} */ id,
  /** @type {{ status: string, createdAt: string, paidAt?: string, pickupDate?: string, kind?: string, requestId?: string }} */ o,
) {
  d1.sqlite
    .prepare(
      `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes,
         total_sen, request_id, paid_at, client_key, created_at, updated_at)
       VALUES (?, 'key', ?, ?, ?, ?, ?, ?, ?, '11-13', 1, 25800, ?, ?, ?, ?, ?)`,
    )
    .run(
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
    );
  d1.sqlite
    .prepare(
      `INSERT INTO order_items (order_id, line, slug, name, size, size_label, qty, message, unit_price_sen)
       VALUES (?, 1, 'black-forest', ?, '6in', '6 inch', 1, ?, 25800)`,
    )
    .run(id, `item-${id}`, `message-${id}`);
  d1.sqlite
    .prepare("INSERT INTO order_events (order_id, at, status, actor) VALUES (?, ?, ?, 'customer')")
    .run(id, o.createdAt, o.status);
  for (const recipient of [`${id.toLowerCase()}@example.com`, "telegram"]) {
    d1.sqlite
      .prepare("INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES ('confirmed', ?, ?, ?)")
      .run(id, recipient, o.createdAt);
  }
}

function seedRequest(/** @type {string} */ id, /** @type {string} */ createdAt) {
  d1.sqlite
    .prepare(
      `INSERT INTO custom_requests (id, status, name, email, phone, wanted_date, servings, flavour, design, budget,
         created_at) VALUES (?, 'new', ?, ?, ?, '2026-01-20', ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      `name-${id}`,
      `${id.toLowerCase()}@example.com`,
      `phone-${id}`,
      `servings-${id}`,
      `flavour-${id}`,
      `design-${id}`,
      `budget-${id}`,
      createdAt,
    );
  d1.sqlite
    .prepare("INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES ('request_received', ?, ?, ?)")
    .run(id, `${id.toLowerCase()}@example.com`, createdAt);
}

const everything = () =>
  JSON.stringify(
    ["orders", "order_items", "order_events", "custom_requests", "notifications"].map((t) =>
      d1.sqlite.prepare(`SELECT * FROM ${t}`).all(),
    ),
  ).toLowerCase();

/** Which of a record's seeded details are still somewhere in the database. @param {string} id */
const traces = (id) => {
  const all = everything();
  const key = id.toLowerCase();
  return ["name", "phone", "note", "message", "client", "servings", "flavour", "design", "budget", "email"].filter(
    (field) => all.includes(field === "email" ? `${key}@example.com` : `${field}-${key}`),
  );
};

test("personal data goes when its period ends, and stays until then", async () => {
  seedOrder("UNPAID-OLD", { status: "expired", createdAt: ago(81) });
  seedOrder("UNPAID-NEW", { status: "cancelled", createdAt: ago(79) });
  seedOrder("PAID-AFTER-CANCEL", { status: "cancelled", createdAt: ago(400) });
  d1.sqlite
    .prepare("INSERT INTO order_events (order_id, at, status, actor) VALUES ('PAID-AFTER-CANCEL', ?, 'cancelled', ?)")
    .run(ago(399), PAID_AFTER_CANCEL);
  seedOrder("PENDING-OLD", { status: "pending_payment", createdAt: ago(400) });
  seedOrder("PAID-2018", {
    status: "collected",
    kind: "custom",
    createdAt: "2018-06-01T00:00:00.000Z",
    paidAt: "2018-06-02T00:00:00.000Z",
  });
  seedOrder("PAID-YEAR-END", {
    status: "collected",
    createdAt: "2018-12-20T00:00:00.000Z",
    paidAt: "2018-12-20T00:00:00.000Z",
    pickupDate: "2019-01-05",
  });
  seedOrder("PAID-RECENT", { status: "collected", createdAt: ago(100), paidAt: ago(100) });
  seedRequest("REQ-OLD", ago(360));
  seedRequest("REQ-NEW", ago(350));
  seedRequest("REQ-PAID", ago(400));
  seedRequest("REQ-LIVE", ago(400));
  seedRequest("REQ-LAPSED", ago(400));
  d1.sqlite.prepare("UPDATE orders SET request_id = 'REQ-PAID' WHERE id = 'PAID-RECENT'").run();
  d1.sqlite.prepare("UPDATE orders SET request_id = 'REQ-LIVE' WHERE id = 'PENDING-OLD'").run();
  // A quote that lapsed unpaid keeps its own copy for 90 days; the request it came from doesn't wait for it.
  d1.sqlite.prepare("UPDATE orders SET request_id = 'REQ-LAPSED' WHERE id = 'UNPAID-NEW'").run();

  assert.deepEqual(await removePersonalData(d1, NOW), { orders: 2, requests: 2, priority: 0 });

  for (const gone of ["UNPAID-OLD", "PAID-2018", "REQ-OLD", "REQ-LAPSED"]) assert.deepEqual(traces(gone), [], gone);
  for (const kept of ["UNPAID-NEW", "PAID-AFTER-CANCEL", "PENDING-OLD", "PAID-YEAR-END", "PAID-RECENT"]) {
    assert.deepEqual(traces(kept), ["name", "phone", "note", "message", "client", "email"], kept);
  }
  for (const kept of ["REQ-NEW", "REQ-PAID", "REQ-LIVE"])
    assert.deepEqual(traces(kept), ["name", "phone", "servings", "flavour", "design", "budget", "email"], kept);

  const custom = await db.getOrder(d1, "PAID-2018");
  assert.equal(custom?.items[0].name, "Custom cake", "Marina's quote description can name the customer");
  assert.equal(custom?.totalSen, 25800, "the sale itself stays in the books");
  const telegram = d1.sqlite.prepare("SELECT COUNT(*) AS n FROM notifications WHERE ref = 'UNPAID-OLD'").get();
  assert.equal(telegram?.n, 1, "the Telegram ledger row holds no address and keeps the alert once-only");
});

test("a second run changes nothing, and a restored row is wiped again", async () => {
  seedOrder("UNPAID-OLD", { status: "expired", createdAt: ago(81) });
  assert.deepEqual(await removePersonalData(d1, NOW), { orders: 1, requests: 0, priority: 0 });
  assert.deepEqual(await removePersonalData(d1, new Date(NOW.getTime() + 600_000)), {
    orders: 0,
    requests: 0,
    priority: 0,
  });
  for (const table of ["order_items", "order_events", "orders"]) {
    d1.sqlite.prepare(`DELETE FROM ${table} WHERE ${table === "orders" ? "id" : "order_id"} = 'UNPAID-OLD'`).run();
  }
  d1.sqlite.prepare("DELETE FROM notifications WHERE ref = 'UNPAID-OLD'").run();
  seedOrder("UNPAID-OLD", { status: "expired", createdAt: ago(81) });
  assert.deepEqual(await removePersonalData(d1, new Date(NOW.getTime() + 1_200_000)), {
    orders: 1,
    requests: 0,
    priority: 0,
  });
  assert.deepEqual(traces("UNPAID-OLD"), []);
});

test("a backlog clears in batches", async () => {
  const { RETENTION } = await import("../worker/retention.js");
  const batch = RETENTION.batch;
  RETENTION.batch = 2;
  try {
    for (const n of [1, 2, 3]) seedOrder(`UNPAID-${n}`, { status: "expired", createdAt: ago(100) });
    assert.equal((await removePersonalData(d1, NOW)).orders, 2);
    assert.equal((await removePersonalData(d1, new Date(NOW.getTime() + 1))).orders, 1);
  } finally {
    RETENTION.batch = batch;
  }
});

test("the job runs once a day and logs counts, never details", async () => {
  seedOrder("UNPAID-OLD", { status: "expired", createdAt: ago(81) });
  const env = /** @type {import("../worker/env.js").Env} */ ({ DB: d1 });
  await enforceRetention(env, new Date(NOW.getTime() - 60 * 60 * 1000));
  assert.notDeepEqual(traces("UNPAID-OLD"), [], "2am: not yet");
  await enforceRetention(env, NOW);
  assert.deepEqual(traces("UNPAID-OLD"), []);
  assert.deepEqual(
    logs.map((l) => JSON.parse(l)),
    [{ event: "personal_data_removed", orders: 1, requests: 0, priority: 0 }],
  );
});

test("a blanked order still renders, and sends to no one", async () => {
  seedOrder("PAID-2018", {
    status: "ready",
    createdAt: "2018-06-01T00:00:00.000Z",
    paidAt: "2018-06-02T00:00:00.000Z",
  });
  await removePersonalData(d1, NOW);
  const order = await db.getOrder(d1, "PAID-2018");
  assert.ok(order);
  const detail = orderDetailBody({
    order,
    settings: DEFAULT_SETTINGS,
    today: "2026-12-06",
    admin: "marina@example.com",
  }).value;
  assert.match(detail, /<h1>Details removed<\/h1>/);
  assert.match(detail, /Contact details removed/);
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

test("a blanked custom request still renders, and can't be quoted", async () => {
  seedRequest("REQ-OLD", ago(400));
  await removePersonalData(d1, NOW);
  const request = await db.getRequest(d1, "REQ-OLD");
  assert.ok(request);
  assert.ok(requestsBody(await db.listRequests(d1)));
  const draft = { amount: "", pickupDate: "", pickupSlot: "", description: "" };
  assert.ok(requestBody({ request, settings: DEFAULT_SETTINGS, draft, today: "2026-12-06" }));
  const env = /** @type {import("../worker/env.js").Env} */ ({ DB: d1, DEV: "1", SITE_URL: "http://localhost:8787" });
  const quote = { totalSen: 48000, pickupDate: "2027-01-20", pickupSlot: "14-16", description: "Two tiers" };
  const result = await quoteNow(env, "REQ-OLD", quote, "marina@example.com");
  assert.equal(result.ok, false);
  assert.equal(d1.sqlite.prepare("SELECT COUNT(*) AS n FROM orders").get()?.n, 0);
});
