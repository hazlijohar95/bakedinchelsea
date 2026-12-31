import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { localDb } from "../tools/local-db.mjs";
import { getOrder } from "../worker/db/orders.js";
import { saveSettings } from "../worker/db/settings.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import worker from "../worker/index.js";
import { notifyOps } from "../worker/notify.js";
import { resend } from "../worker/orders/commands.js";
import { expireHolds, reconcilePayments, sendMissedConfirmations } from "../worker/orders/jobs.js";
import { handleChipCallback, orderApi } from "../worker/orders/routes.js";
import { moveNow, testAct } from "./support/act.js";

const ORIGIN = "https://bakedinchelsea.com";
const realFetch = globalThis.fetch;

/** @type {string[]} */
let logs = [];
console.log = (...args) => logs.push(args.join(" "));
const events = () => logs.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));

/** What CHIP says each purchase's status is; a missing purchase means CHIP is unreachable. @type {Map<string, string>} */
let chip;
let chipDown = false;
/** @type {string[]} */
let telegrams = [];
/** @type {{ to: string, subject: string }[]} */
let emails = [];
let emailFails = false;
let env;
/** @type {Promise<unknown>[]} */
let pending = [];
const ctx = { waitUntil: (p) => pending.push(p), passThroughOnException() {} };

beforeEach(async () => {
  chip = new Map();
  chipDown = false;
  telegrams = [];
  emails = [];
  emailFails = false;
  logs = [];
  pending = [];
  let purchases = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.telegram.org/")) {
      telegrams.push(JSON.parse(String(init?.body)).text);
      return Response.json({ ok: true });
    }
    if (chipDown) throw new TypeError("fetch failed");
    if (url.endsWith("/purchases/") && init?.method === "POST") {
      const id = `purchase-${++purchases}`;
      chip.set(id, "created");
      return Response.json({ id, checkout_url: `https://gate.chip-in.asia/p/${id}/` });
    }
    const cancel = url.match(/\/purchases\/([^/]+)\/cancel\/$/);
    if (cancel) {
      chip.set(cancel[1], "cancelled");
      return Response.json({});
    }
    const get = url.match(/\/purchases\/([^/]+)\/$/);
    if (get) {
      const known = chip.get(decodeURIComponent(get[1]));
      return known ? Response.json({ status: known }) : new Response("not found", { status: 404 });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  env = {
    DB: localDb(),
    DEV: "0",
    SITE_URL: ORIGIN,
    MAIL_FROM: "orders@bakedinchelsea.com",
    ADMIN_EMAILS: "marina@example.com",
    CHIP_BRAND_ID: "brand",
    CHIP_SECRET_KEY: "sk_test",
    REPLY_TO: "",
    TELEGRAM_BOT_TOKEN: "bot",
    TELEGRAM_CHAT_ID: "chat",
    EMAIL: {
      async send(/** @type {{ to: string, subject: string }} */ mail) {
        if (emailFails) throw new Error("domain not onboarded for aisha@example.com");
        emails.push({ to: mail.to, subject: mail.subject });
      },
    },
  };
  await saveSettings(env.DB, { ...DEFAULT_SETTINGS, cakeOrders: "open" });
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Place a real order through the API; returns its id and CHIP purchase id. */
async function placeOrder(email = "aisha@example.com") {
  const daysUrl = new URL(`${ORIGIN}/api/days`);
  const days = await (await orderApi(new Request(daysUrl), env, ctx, daysUrl))?.json();
  const body = {
    lines: [{ slug: "black-forest", size: "9in", qty: 1 }],
    pickupDate: days.days.find((d) => d.status === "open").date,
    pickupSlot: "11-13",
    name: "Aisha Rahman",
    email,
    phone: "012-345 6789",
    note: "",
  };
  const url = new URL(`${ORIGIN}/api/orders`);
  const request = new Request(url, { method: "POST", body: JSON.stringify(body), headers: { origin: ORIGIN } });
  const response = await orderApi(request, env, ctx, url);
  assert.ok(response);
  const { orderId } = await response.json();
  const order = await getOrder(env.DB, orderId);
  assert.ok(order?.paymentId);
  logs = [];
  return { orderId, paymentId: order.paymentId };
}

const status = async (id) => (await getOrder(env.DB, id))?.status;

test("a paid order whose callback never came is confirmed by the payment check", async () => {
  const { orderId, paymentId } = await placeOrder();
  chip.set(paymentId, "paid");
  await reconcilePayments(env, new Date());
  const order = await getOrder(env.DB, orderId);
  assert.equal(order?.status, "paid");
  assert.equal(order?.events.at(-1)?.actor, "payment check");
  assert.ok(
    emails.some((e) => e.to === "aisha@example.com"),
    "customer confirmation sent",
  );
  assert.ok(
    telegrams.some((t) => t.includes(`New order ${orderId}`)),
    "Marina's new-order alert sent",
  );
  assert.deepEqual(
    events().map((e) => e.event),
    ["payment_reconciled", "payment_confirmed"],
  );

  emails = [];
  await reconcilePayments(env, new Date());
  assert.deepEqual(emails, [], "a confirmed order is not checked or confirmed again");
});

test("unpaid orders are left alone", async () => {
  const { orderId } = await placeOrder();
  await reconcilePayments(env, new Date());
  assert.equal(await status(orderId), "pending_payment");
  assert.deepEqual(emails, []);
});

test("the cron confirms a paid order before its hold expires, not after", async () => {
  const { orderId, paymentId } = await placeOrder();
  await d1Expire(orderId, false);
  chip.set(paymentId, "paid");
  await worker.scheduled({ scheduledTime: Date.now(), cron: "*/10 * * * *" }, env, ctx);
  await Promise.all(pending);
  assert.equal(await status(orderId), "paid");
  assert.ok(!telegrams.some((t) => t.includes("Paid after the checkout hold expired")), "not flagged as late");
});

test("an order whose hold already lapsed is still confirmed, flagged late", async () => {
  const { orderId, paymentId } = await placeOrder();
  await d1Expire(orderId);
  chip.set(paymentId, "paid");
  await reconcilePayments(env, new Date());
  assert.equal(await status(orderId), "paid");
  assert.ok(telegrams.some((t) => t.includes("Paid after the checkout hold expired")));
});

test("a payment on a cancelled order reaches Marina once, however many checks run", async () => {
  const { orderId, paymentId } = await placeOrder();
  await moveNow(env, orderId, "cancelled", "marina@example.com");
  chip.set(paymentId, "paid");
  telegrams = [];
  await reconcilePayments(env, new Date());
  await reconcilePayments(env, new Date());
  assert.equal(await status(orderId), "cancelled");
  assert.equal(telegrams.filter((t) => t.includes("Paid after cancellation")).length, 1);
});

test("orders older than a day are not checked", async () => {
  const { paymentId } = await placeOrder();
  chip.set(paymentId, "paid");
  const lookups = [];
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    lookups.push(String(input));
    return fetchBefore(input, init);
  };
  await reconcilePayments(env, new Date(Date.now() + 2 * 24 * 60 * 60_000));
  assert.deepEqual(
    lookups.filter((u) => u.includes("/purchases/")),
    [],
  );
});

test("when CHIP doesn't answer, Marina gets one alert an hour and the check stops early", async () => {
  for (let i = 0; i < 5; i++) await placeOrder(`customer${i}@example.com`);
  chipDown = true;
  const lookups = [];
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/purchases/")) lookups.push(String(input));
    return fetchBefore(input, init);
  };
  const now = new Date("2026-12-05T06:05:00Z");
  await reconcilePayments(env, now);
  assert.equal(lookups.length, 3, "stops after three failures in a row");
  await reconcilePayments(env, new Date("2026-12-05T06:15:00Z"));
  assert.equal(telegrams.filter((t) => t.includes("CHIP isn't answering")).length, 1, "same hour, one alert");
  await reconcilePayments(env, new Date("2026-12-05T07:05:00Z"));
  assert.equal(telegrams.filter((t) => t.includes("CHIP isn't answering")).length, 2, "next hour, another");
  assert.ok(events().some((e) => e.event === "chip_unreachable"));
});

test("a single unanswered check with nothing else to compare still alerts", async () => {
  await placeOrder();
  chipDown = true;
  await reconcilePayments(env, new Date());
  assert.equal(telegrams.filter((t) => t.includes("CHIP isn't answering")).length, 1);
});

test("a failed confirmation email tells Marina to contact the customer, once, without their details", async () => {
  const { orderId, paymentId } = await placeOrder();
  chip.set(paymentId, "paid");
  emailFails = true;
  await reconcilePayments(env, new Date());
  const alerts = telegrams.filter((t) => t.includes("Email not sent"));
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], new RegExp(orderId));
  assert.ok(!alerts[0].includes("aisha"), "no customer email in the alert");
  const failed = events().filter((e) => e.event === "email_failed");
  assert.ok(failed.length > 0 && failed.every((e) => e.ref === orderId && e.error === "Error"));
  for (const line of logs) assert.ok(!line.includes("aisha@"), "no customer email in the logs");
});

/** The database, lost as soon as an order is marked paid, as when a Worker stops there. */
function lostOncePaid() {
  let lost = false;
  const db = env.DB;
  const guard = (statement, marksPaid) => ({
    ...statement,
    bind: (...values) => guard(statement.bind(...values), marksPaid || values[0] === "paid"),
    ...Object.fromEntries(
      ["first", "all", "run"].map((how) => [
        how,
        async (...args) => {
          if (lost) throw new Error("database gone");
          const result = await statement[how](...args);
          if (marksPaid) lost = true;
          return result;
        },
      ]),
    ),
  });
  return {
    prepare: (sql) => guard(db.prepare(sql), false),
    batch: async (statements) => {
      if (lost) throw new Error("database gone");
      return db.batch(statements);
    },
  };
}
const inMinutes = (n) => new Date(Date.now() + n * 60_000);
const toAisha = () => emails.filter((e) => e.to === "aisha@example.com");

test("a payment nobody was told about, because its Worker stopped, is told by the next cron run, once", async () => {
  const { orderId, paymentId } = await placeOrder();
  await d1Expire(orderId);
  chip.set(paymentId, "paid");
  const url = new URL(`${ORIGIN}/api/chip/callback`);
  const callback = (given) =>
    handleChipCallback(new Request(url, { method: "POST", body: JSON.stringify({ id: paymentId }) }), given, ctx, url);
  await assert.rejects(callback({ ...env, DB: lostOncePaid() }), /database gone/);
  assert.equal(await status(orderId), "paid");
  assert.equal((await callback(env))?.status, 200, "CHIP tries again, and the order is already paid");
  await sendMissedConfirmations(env, new Date());
  assert.deepEqual([emails, telegrams], [[], []], "a payment this minute may still be on its way to them");

  await sendMissedConfirmations(env, inMinutes(10));
  assert.equal(toAisha().length, 1);
  const news = telegrams.filter((t) => t.includes(orderId));
  assert.equal(news.length, 1, "and Marina hears of the order");
  assert.match(news[0], /late|expired|lapsed/i, "with the warning that it was paid after its hold");
  const sent = emails.length;
  await sendMissedConfirmations(env, inMinutes(20));
  assert.equal(emails.length, sent);
});

test("a payment everyone heard about isn't told again, nor one whose email failed", async () => {
  const told = await placeOrder();
  chip.set(told.paymentId, "paid");
  await reconcilePayments(env, new Date());
  assert.equal(toAisha().length, 1);
  await sendMissedConfirmations(env, inMinutes(10));
  assert.equal(toAisha().length, 1);

  const failed = await placeOrder("bea@example.com");
  chip.set(failed.paymentId, "paid");
  emailFails = true;
  await reconcilePayments(env, new Date());
  emailFails = false;
  const toBea = () => emails.filter((e) => e.to === "bea@example.com").length;
  await sendMissedConfirmations(env, inMinutes(10));
  assert.equal(toBea(), 0, "it waits for Marina to send it again");
  assert.ok((await resend(env, { orderId: failed.orderId, what: "confirmation" }, testAct())).ok);
  await sendMissedConfirmations(env, inMinutes(20));
  assert.equal(toBea(), 1, "and once she has, the cron doesn't send another");
});

test("expired holds are logged", async () => {
  const { orderId } = await placeOrder();
  await d1Expire(orderId, false);
  await expireHolds(env);
  assert.deepEqual(events(), [{ event: "hold_expired", orderId }]);
});

test("an alert never throws, even when D1 is down", async () => {
  const broken = { ...env, DB: { prepare: () => ({ bind: () => ({ run: () => Promise.reject(new Error("D1")) }) }) } };
  await notifyOps(broken, { kind: "cron_failed" }, new Date());
  assert.equal(events()[0].event, "ops_alert_failed");
});

test("a failing scheduled job is logged and alerted", async () => {
  const real = env.DB;
  env.DB = {
    prepare: (sql) =>
      /(FROM|UPDATE) orders/.test(sql)
        ? { bind: () => ({ all: () => Promise.reject(new Error("D1")) }) }
        : real.prepare(sql),
    batch: (statements) => real.batch(statements),
  };
  await worker.scheduled({ scheduledTime: Date.now(), cron: "*/10 * * * *" }, env, ctx);
  await Promise.all(pending);
  assert.ok(events().some((e) => e.event === "cron_failed"));
  assert.equal(telegrams.filter((t) => t.includes("A scheduled job failed")).length, 1);
});

test("an error page alerts Marina once an hour per section", async () => {
  env.DB = localDb();
  const broken = {
    ...env,
    DB: { prepare: () => ({ bind: () => ({ first: () => Promise.reject(new Error("D1")) }) }) },
  };
  broken.DB.batch = () => Promise.reject(new Error("D1"));
  const ledger = env.DB;
  const realPrepare = ledger.prepare;
  const request = () => new Request(`${ORIGIN}/order/BIC-ABC123/return?k=x`);
  const mixed = {
    ...env,
    DB: {
      prepare: (sql) => (sql.includes("notifications") ? realPrepare(sql) : broken.DB.prepare(sql)),
      batch: broken.DB.batch,
    },
  };
  const first = await worker.fetch(request(), mixed, ctx);
  const second = await worker.fetch(request(), mixed, ctx);
  await Promise.all(pending);
  assert.equal(first.status, 500);
  assert.equal(second.status, 500);
  const alerts = telegrams.filter((t) => t.includes("Something went wrong on the site"));
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /visitor to \/order /);
});

/** Move an order's hold into the past; optionally mark it expired as the cron would. */
async function d1Expire(orderId, markExpired = true) {
  const past = new Date(Date.now() - 60_000).toISOString();
  await env.DB.prepare("UPDATE orders SET hold_until = ? WHERE id = ?").bind(past, orderId).run();
  if (markExpired) await expireHolds(env);
  logs = [];
  telegrams = [];
}

/** Count CHIP status lookups made while `run` executes. */
async function lookupsDuring(run) {
  const lookups = [];
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (/\/purchases\/[^/]+\/$/.test(String(input)) && !init?.method) lookups.push(String(input));
    return fetchBefore(input, init);
  };
  try {
    await run();
  } finally {
    globalThis.fetch = fetchBefore;
  }
  return lookups;
}

test("cancelling an order that was already paid never looks like a new payment", async () => {
  const { orderId, paymentId } = await placeOrder();
  chip.set(paymentId, "paid");
  await reconcilePayments(env, new Date());
  await moveNow(env, orderId, "cancelled", "marina@example.com");
  telegrams = [];
  emails = [];
  const lookups = await lookupsDuring(() => reconcilePayments(env, new Date()));
  assert.deepEqual(lookups, [], "a paid order is never checked again");
  assert.ok(!telegrams.some((t) => t.includes("Paid after cancellation")));
  const order = await getOrder(env.DB, orderId);
  assert.ok(!order?.events.some((e) => e.actor.includes("after cancellation")));
});

test("purchases CHIP has closed drop out, so a paid order can't be crowded out", async () => {
  const { orderId: paidId, paymentId: paidPurchase } = await placeOrder("first@example.com");
  for (let i = 0; i < 26; i++) {
    const { paymentId } = await placeOrder(`abandoned${i}@example.com`);
    chip.set(paymentId, i % 2 ? "expired" : "cancelled");
  }
  chip.set(paidPurchase, "paid");
  await reconcilePayments(env, new Date());
  await reconcilePayments(env, new Date());
  assert.equal(await status(paidId), "paid");
  const later = await lookupsDuring(() => reconcilePayments(env, new Date()));
  assert.deepEqual(later, [], "closed and paid purchases are not polled again");
});

test("a card payment CHIP already reports as cleared or settled is confirmed", async () => {
  const a = await placeOrder("a@example.com");
  const b = await placeOrder("b@example.com");
  chip.set(a.paymentId, "cleared");
  chip.set(b.paymentId, "settled");
  await reconcilePayments(env, new Date());
  assert.equal(await status(a.orderId), "paid");
  assert.equal(await status(b.orderId), "paid");
});

test("a purchase CHIP doesn't know is skipped, not taken as CHIP being down", async () => {
  for (let i = 0; i < 3; i++) await placeOrder(`ghost${i}@example.com`);
  const { orderId, paymentId } = await placeOrder("real@example.com");
  for (const [id] of chip) if (id !== paymentId) chip.delete(id);
  chip.set(paymentId, "paid");
  await reconcilePayments(env, new Date());
  assert.equal(await status(orderId), "paid");
  assert.ok(!telegrams.some((t) => t.includes("CHIP isn't answering")));
  assert.equal(events().filter((e) => e.event === "payment_check_failed" && e.status === 404).length, 3);
});

test("one order failing to confirm doesn't stop the others or hold expiry", async () => {
  const first = await placeOrder("first@example.com");
  const second = await placeOrder("second@example.com");
  const stale = await placeOrder("stale@example.com");
  await d1Expire(stale.orderId, false);
  chip.set(first.paymentId, "paid");
  chip.set(second.paymentId, "paid");
  const real = env.DB;
  let broke = false;
  env.DB = {
    prepare: (sql) => {
      if (!broke && sql.startsWith("SELECT * FROM orders WHERE id")) {
        broke = true;
        throw new Error("D1 hiccup");
      }
      return real.prepare(sql);
    },
    batch: (statements) => real.batch(statements),
  };
  await worker.scheduled({ scheduledTime: Date.now(), cron: "*/10 * * * *" }, env, ctx);
  await Promise.all(pending);
  const statuses = [await status(first.orderId), await status(second.orderId)];
  assert.equal(statuses.filter((s) => s === "paid").length, 1, "the other order still confirmed");
  assert.equal(await status(stale.orderId), "expired", "hold expiry still ran");
  const failed = events().find((e) => e.event === "payment_check_failed");
  assert.equal(failed?.error, "Error");
  assert.match(failed?.where ?? "", /at /);
});

test("when CHIP is unreachable a callback answers 502 without an error page alert", async () => {
  const { paymentId } = await placeOrder();
  chipDown = true;
  const url = new URL(`${ORIGIN}/api/chip/callback`);
  const request = new Request(url, { method: "POST", body: JSON.stringify({ id: paymentId }) });
  const response = await handleChipCallback(request, env, ctx, url);
  assert.equal(response?.status, 502);
  assert.deepEqual(telegrams, []);
});

test("a failed scheduled job names the job and where it failed", async () => {
  const real = env.DB;
  env.DB = {
    prepare: (sql) =>
      /(FROM|UPDATE) orders/.test(sql)
        ? { bind: () => ({ all: () => Promise.reject(new Error("D1")) }) }
        : real.prepare(sql),
    batch: (statements) => real.batch(statements),
  };
  await worker.scheduled({ scheduledTime: Date.now(), cron: "*/10 * * * *" }, env, ctx);
  await Promise.all(pending);
  const failed = events().filter((e) => e.event === "cron_failed");
  const jobs = failed.map((e) => e.job);
  assert.ok(jobs.includes("payment check") && jobs.includes("hold expiry"), jobs.join(", "));
  assert.ok(failed.every((e) => e.where.startsWith("at ")));
});

test("the timed jobs don't touch a closed database", async () => {
  const waiting = [];
  const closed = { ...env, DB: undefined, DATABASE_URL: "", DATABASE_CLOSED: "1" };
  await worker.scheduled({ scheduledTime: Date.now(), cron: "*/10 * * * *" }, closed, {
    waitUntil: (p) => waiting.push(p),
  });
  assert.equal(waiting.length, 0);
});
