import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { localDb } from "../tools/local-db.mjs";
import { getOrder } from "../worker/db/orders.js";
import { getRequest, insertRequest, setRequestStatus } from "../worker/db/requests.js";
import { saveSettings } from "../worker/db/settings.js";
import { quoteEnd } from "../worker/domain/order.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { confirmPayment } from "../worker/orders/commands.js";
import { expireHolds } from "../worker/orders/jobs.js";
import { devPayRoutes, orderApi } from "../worker/orders/routes.js";
import { moveNow, quoteNow } from "./support/act.js";

const ORIGIN = "http://localhost:4173";
/** @type {string[]} */
let logs = [];
console.log = (...args) => logs.push(args.join(" "));

/** @type {ReturnType<typeof localDb>} */
let d1;
let env;
/** @type {Promise<unknown>[]} */
let pending = [];
const ctx = { waitUntil: (/** @type {Promise<unknown>} */ p) => pending.push(p), passThroughOnException() {} };

beforeEach(async () => {
  d1 = localDb();
  await saveSettings(d1, { ...DEFAULT_SETTINGS, cakeOrders: "open" });
  env = {
    DB: d1,
    DEV: "1",
    SITE_URL: ORIGIN,
    ADMIN_EMAILS: "marina@example.com",
    CHIP_BRAND_ID: "",
    CHIP_SECRET_KEY: "",
    REPLY_TO: "",
  };
  logs = [];
  pending = [];
});

/** @param {string} path @param {RequestInit} [init] */
async function call(path, init) {
  const request = new Request(`${ORIGIN}${path}`, init);
  const url = new URL(request.url);
  const response = (await orderApi(request, env, ctx, url)) ?? (await devPayRoutes(request, env, ctx, url));
  await Promise.all(pending);
  assert.ok(response, `no route for ${path}`);
  return response;
}

async function firstOpenDay() {
  const days = await (await call("/api/days")).json();
  return days.days.find((/** @type {{status: string}} */ d) => d.status === "open").date;
}

/** @param {object} overrides @param {string} [ip] */
async function order(overrides = {}, ip) {
  const body = {
    lines: [{ slug: "black-forest", size: "9in", qty: 1, priceSen: 1 }],
    pickupDate: await firstOpenDay(),
    pickupSlot: "11-13",
    name: "Aisha Rahman",
    email: "Aisha@Example.com",
    phone: "012-345 6789",
    note: "",
    ...overrides,
  };
  const headers = { origin: ORIGIN, ...(ip ? { "cf-connecting-ip": ip } : {}) };
  return call("/api/orders", { method: "POST", body: JSON.stringify(body), headers });
}

const telegrams = () => logs.filter((l) => l.includes("[telegram]"));

test("days start after the lead time and list the slots", async () => {
  const body = await (await call("/api/days")).json();
  assert.equal(body.ordersOpen, true);
  assert.equal(body.slots.length, 3);
  assert.ok(body.days.length > 30);
});

test("an order is priced from the menu, holds its cakes, and goes to payment", async () => {
  const response = await order();
  assert.equal(response.status, 200);
  const { url, orderId } = await response.json();
  assert.match(url, /\/dev\/pay\/BIC-/);
  const saved = await getOrder(d1, orderId);
  assert.equal(saved?.status, "pending_payment");
  assert.equal(saved?.totalSen, 48000);
  assert.equal(saved?.email, "aisha@example.com");
  assert.equal(saved?.phone, "+60123456789");
  assert.equal(saved?.items[0].name, "Black Forest");
});

test("an order isn't placed at a price the customer wasn't shown", async () => {
  const lines = [{ slug: "black-forest", size: "9in", qty: 2, message: "Hi" }];
  const refused = await order({ lines, subtotalSen: 90000 });
  assert.equal(refused.status, 409);
  const { error, prices } = await refused.json();
  assert.match(error, /prices have changed/);
  assert.deepEqual(prices, [{ slug: "black-forest", size: "9in", message: "Hi", unitPriceSen: 49000 }]);
  assert.equal((await d1.prepare("SELECT COUNT(*) AS n FROM orders").first()).n, 0, "nothing is held");
  assert.equal((await order({ lines, subtotalSen: 98000 })).status, 200, "at the right price");
  assert.equal((await order({ lines })).status, 200, "from a page opened before checkout sent its subtotal");
});

test("an order says until when it holds its day", async () => {
  const { orderId, holdUntil } = await (await order()).json();
  assert.equal(holdUntil, (await getOrder(d1, orderId))?.holdUntil);
});

test("a day can't be oversold", async () => {
  const date = await firstOpenDay();
  const big = await order({
    pickupDate: date,
    lines: [{ slug: "black-forest", size: "9in", qty: 5 }],
    email: "a@example.com",
  });
  assert.equal(big.status, 200);
  const tooMany = await order({
    pickupDate: date,
    lines: [{ slug: "mango-cream", size: "9in", qty: 2 }],
    email: "b@example.com",
  });
  assert.equal(tooMany.status, 409);
  assert.match((await tooMany.json()).error, /1 more cake/);
  const fits = await order({
    pickupDate: date,
    lines: [{ slug: "mango-cream", size: "9in", qty: 1 }],
    email: "c@example.com",
  });
  assert.equal(fits.status, 200);
});

test("bad input and cross-site posts are refused", async () => {
  assert.equal((await order({ email: "nope" })).status, 400);
  assert.equal((await order({ phone: "123" })).status, 400);
  assert.equal((await order({ pickupSlot: "midnight" })).status, 409, "a time that has gone, so checkout looks again");
  assert.equal((await order({ pickupDate: "2020-01-01" })).status, 409, "a day that has gone");
  const forged = await call("/api/orders", { method: "POST", body: "{}", headers: { origin: "https://evil.example" } });
  assert.equal(forged.status, 403);
});

test("payment confirms once, however many times it is reported", async () => {
  const { orderId } = await (await order()).json();
  const saved = await getOrder(d1, orderId);
  const pay = `/dev/pay/${orderId}?k=${saved?.accessKey}`;
  assert.equal((await call(pay, { method: "POST" })).status, 303);
  await confirmPayment(env, orderId, "payment");
  await call(pay, { method: "POST" });
  const paid = await getOrder(d1, orderId);
  assert.equal(paid?.status, "paid");
  assert.ok(paid?.paidAt);
  assert.deepEqual(
    paid?.events.map((e) => e.status),
    ["pending_payment", "paid"],
  );
  assert.equal(telegrams().length, 1);
  assert.ok(logs.some((l) => l.includes("[email] to aisha@example.com")));
  assert.ok(logs.some((l) => l.includes("[email] to marina@example.com")));
});

test("the fake pay page needs the order's access key", async () => {
  const { orderId } = await (await order()).json();
  const request = new Request(`${ORIGIN}/dev/pay/${orderId}?k=wrong`);
  assert.equal(await devPayRoutes(request, env, ctx, new URL(request.url)), null);
});

test("an unpaid checkout expires, frees its cakes, and a late payment is still accepted with a warning", async () => {
  const date = await firstOpenDay();
  const { orderId } = await (
    await order({ pickupDate: date, lines: [{ slug: "black-forest", size: "9in", qty: 5 }] })
  ).json();
  await d1.prepare("UPDATE orders SET hold_until = '2000-01-01T00:00:00.000Z' WHERE id = ?").bind(orderId).run();
  await expireHolds(env);
  assert.equal((await getOrder(d1, orderId)).status, "expired");
  assert.equal((await order({ pickupDate: date, lines: [{ slug: "mango-cream", size: "9in", qty: 5 }] })).status, 200);
  await confirmPayment(env, orderId, "payment");
  assert.equal((await getOrder(d1, orderId)).status, "paid");
  assert.ok(telegrams().some((l) => l.includes("hold expired")));
});

test("Marina moves orders only along allowed steps", async () => {
  const { orderId } = await (await order()).json();
  assert.equal(await moveNow(env, orderId, "baking", "marina@example.com"), false);
  await confirmPayment(env, orderId, "payment");
  assert.equal(await moveNow(env, orderId, "baking", "marina@example.com"), true);
  assert.equal(await moveNow(env, orderId, "collected", "marina@example.com"), false);
  assert.equal(await moveNow(env, orderId, "ready", "marina@example.com"), true);
  assert.ok(logs.some((l) => l.includes("Your cake is ready")));
  const events = (await getOrder(d1, orderId))?.events ?? [];
  assert.equal(events.at(-1)?.actor, "marina@example.com");
});

test("a custom request becomes a payable order with a quote email", async () => {
  await insertRequest(d1, {
    id: "REQ-ABC234",
    name: "Lee Mei",
    email: "mei@example.com",
    phone: "0198765432",
    wantedDate: "2027-01-20",
    servings: "30",
    flavour: "Chocolate",
    design: "Two tiers",
    budget: "RM500",
    createdAt: new Date().toISOString(),
  });
  const result = await quoteNow(
    env,
    "REQ-ABC234",
    { totalSen: 48000, pickupDate: "2027-01-20", pickupSlot: "14-16", description: "Two-tier chocolate" },
    "marina@example.com",
  );
  assert.ok(result.ok);
  const saved = await getOrder(d1, result.orderId);
  assert.equal(saved?.kind, "custom");
  assert.equal(saved?.items[0].size, "custom");
  assert.match(saved?.paymentUrl ?? "", /\/dev\/pay\//);
  assert.equal((await getRequest(d1, "REQ-ABC234")).status, "quoted");
  assert.ok(logs.some((l) => l.includes("Your cake quote: RM480")));
});

test("checking out again replaces your earlier checkout instead of holding two days", async () => {
  const date = await firstOpenDay();
  const first = await (
    await order({ pickupDate: date, lines: [{ slug: "black-forest", size: "9in", qty: 5 }] })
  ).json();
  const replaces = { id: first.orderId, key: new URL(first.orderUrl, ORIGIN).searchParams.get("k") };
  const again = await order({ pickupDate: date, lines: [{ slug: "black-forest", size: "9in", qty: 5 }], replaces });
  assert.equal(again.status, 200);
  assert.equal((await getOrder(d1, first.orderId))?.status, "cancelled");
});

test("one customer's unpaid cakes never take a small day's every place", async () => {
  await saveSettings(d1, { ...DEFAULT_SETTINGS, cakeOrders: "open", dailyCapacity: 3 });
  const date = await firstOpenDay();
  const cakes = (/** @type {number} */ qty) =>
    order({ pickupDate: date, lines: [{ slug: "black-forest", size: "9in", qty }] }, "203.0.113.1");
  const { days } = await (await call("/api/days")).json();
  assert.equal(days.find((/** @type {{ date: string }} */ d) => d.date === date).most, 2, "the calendar knows too");
  const refused = await cakes(3);
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /up to 2 cakes for that day/);
  assert.equal((await cakes(2)).status, 200);
});

test("knowing someone's email isn't enough to cancel the checkout they are paying for", async () => {
  const theirs = await (await order({}, "203.0.113.1")).json();
  const other = await order({ phone: "019-876 5432" }, "203.0.113.2");
  assert.equal(other.status, 200);
  assert.equal((await getOrder(d1, theirs.orderId))?.status, "pending_payment");
});

test("a second checkout that is refused leaves the first one holding its day", async (t) => {
  const { orderId } = await (await order()).json();
  const status = async () => (await getOrder(d1, orderId))?.status;

  assert.equal((await order({ pickupDate: "2020-01-01" })).status, 409);
  assert.equal(await status(), "pending_payment", "a closed day");
  const tooMany = ["black-forest", "mango-cream"].map((slug) => ({ slug, size: "9in", qty: 5 }));
  assert.equal((await order({ lines: tooMany })).status, 409);
  assert.equal(await status(), "pending_payment", "more cakes than the day has");

  env.CHIP_SECRET_KEY = "key";
  t.mock.method(globalThis, "fetch", async () => new Response("down", { status: 503 }));
  assert.equal((await order()).status, 502);
  assert.equal(await status(), "pending_payment", "CHIP refusing it");
  const failed = logs.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
  assert.deepEqual(
    failed.map(({ event, status, error }) => ({ event, status, error })),
    [{ event: "payment_not_opened", status: 503, error: "ChipError" }],
  );
});

test("a checkout CHIP never answers gives up, and lets go of its cakes", async (t) => {
  const freeOn = async (/** @type {string} */ date) =>
    (await (await call("/api/days")).json()).days.find((/** @type {{ date: string }} */ d) => d.date === date)
      .remaining;
  const date = await firstOpenDay();
  const free = await freeOn(date);
  env.CHIP_SECRET_KEY = "key";
  t.mock.method(AbortSignal, "timeout", () => AbortSignal.abort(new DOMException("too slow", "TimeoutError")));
  t.mock.method(globalThis, "fetch", async (/** @type {string} */ _url, /** @type {RequestInit} */ init) => {
    init.signal?.throwIfAborted();
    throw new Error("this would have waited for ever");
  });
  const response = await order({ pickupDate: date });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /couldn't start the payment/);
  const { orderId, error } = JSON.parse(logs.find((l) => l.includes("payment_not_opened")) ?? "{}");
  assert.equal(error, "TimeoutError");
  assert.equal((await getOrder(d1, orderId))?.status, "cancelled");
  assert.equal(await freeOn(date), free);
});

test("one connection can't hold more than two open checkouts", async () => {
  const ip = "2001:db8:1:2::abcd";
  assert.equal((await order({ email: "one@example.com" }, ip)).status, 200);
  assert.equal((await order({ email: "two@example.com" }, "2001:db8:1:2::ffff")).status, 200);
  const third = await order({ email: "three@example.com" }, ip);
  assert.equal(third.status, 429);
  assert.equal((await order({ email: "four@example.com" }, "203.0.113.9")).status, 200);
});

test("paying for a cancelled order alerts Marina once and leaves it cancelled", async () => {
  const { orderId } = await (await order()).json();
  assert.equal(await moveNow(env, orderId, "cancelled", "marina@example.com"), true);
  await confirmPayment(env, orderId, "payment");
  await confirmPayment(env, orderId, "payment");
  const saved = await getOrder(d1, orderId);
  assert.equal(saved?.status, "cancelled");
  assert.equal(saved?.events.filter((e) => e.actor.includes("after cancellation")).length, 1);
  assert.equal(telegrams().filter((l) => l.includes("Paid after cancellation")).length, 1);
});

test("a quote can't be paid once its collection day has gone", () => {
  const end = (/** @type {string} */ now, /** @type {string} */ date) =>
    quoteEnd(new Date(`${now}+08:00`), 3, date).toISOString();
  const myt = (/** @type {string} */ at) => new Date(`${at}+08:00`).toISOString();
  assert.equal(end("2027-01-04T10:00:00", "2027-01-20"), myt("2027-01-07T10:00:00"), "its three days");
  assert.equal(end("2027-01-04T10:00:00", "2027-01-06"), myt("2027-01-05T23:59:00"), "the night before");
  assert.equal(end("2027-01-05T23:00:00", "2027-01-06"), myt("2027-01-06T11:00:00"), "never minutes to pay");
  assert.equal(end("2027-01-06T09:00:00", "2027-01-06"), myt("2027-01-06T21:00:00"), "for the same day");
  assert.equal(end("2027-01-06T15:00:00", "2027-01-06"), myt("2027-01-06T23:59:00"), "never past its day");
});

test("a quote can only be sent once per request", async () => {
  await insertRequest(d1, {
    id: "REQ-DUP234",
    name: "Lee Mei",
    email: "mei@example.com",
    phone: "0198765432",
    wantedDate: "2027-01-20",
    servings: "30",
    flavour: "Chocolate",
    design: "Two tiers",
    budget: "RM500",
    createdAt: new Date().toISOString(),
  });
  const quote = { totalSen: 48000, pickupDate: "2027-01-20", pickupSlot: "14-16", description: "Two-tier chocolate" };
  const [a, b] = await Promise.all([
    quoteNow(env, "REQ-DUP234", quote, "marina@example.com"),
    quoteNow(env, "REQ-DUP234", quote, "marina@example.com"),
  ]);
  assert.equal([a, b].filter((r) => r.ok).length, 1);
  const orders = await d1.prepare("SELECT COUNT(*) AS n FROM orders WHERE request_id = 'REQ-DUP234'").first();
  assert.equal(orders?.n, 1);
});

test("when CHIP refuses a quote's payment link, the request goes back to how it was and keeps no order", async () => {
  await insertRequest(d1, {
    id: "REQ-DEC234",
    name: "Lisa Ho",
    email: "lisa@example.com",
    phone: "0198765432",
    wantedDate: "2027-01-20",
    servings: "20",
    flavour: "Vanilla",
    design: "Simple",
    budget: "",
    createdAt: new Date().toISOString(),
  });
  await setRequestStatus(d1, "REQ-DEC234", "declined");
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("down", { status: 503 });
  try {
    const result = await quoteNow(
      { ...env, CHIP_SECRET_KEY: "test", CHIP_BRAND_ID: "brand" },
      "REQ-DEC234",
      { totalSen: 30000, pickupDate: "2027-01-20", pickupSlot: "14-16", description: "Vanilla cake" },
      "marina@example.com",
    );
    assert.equal(result.ok, false);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal((await getRequest(d1, "REQ-DEC234"))?.status, "declined");
});

test("while cake orders open soon, everything works up to paying, and paying says so without keeping anything", async () => {
  await d1.prepare("DELETE FROM settings").run();
  const days = await (await call("/api/days")).json();
  assert.equal(days.ordersOpen, true, "checkout still shows its calendar, form and total");

  const refused = await order();
  assert.equal(refused.status, 403);
  assert.deepEqual(await refused.json(), {
    error: "Cake orders open soon. We can't take payment just yet.",
    soon: true,
  });
  assert.equal((await d1.prepare("SELECT COUNT(*) AS n FROM orders").first()).n, 0, "no order, no hold on the day");

  await saveSettings(d1, { ...DEFAULT_SETTINGS, cakeOrders: "soon", ordersOpen: false });
  assert.equal((await (await order()).json()).soon, undefined, "a pause wins over opening soon");
});
