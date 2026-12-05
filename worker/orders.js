// @ts-check
// Placing, paying for and moving orders. The only code that changes an order's status.

import { ChipError, cancelPurchase, createPurchase, isClosed, isFake, isPaid, purchaseStatus } from "./chip.js";
import * as db from "./db.js";
import { addDays, bookableDays, capacityOn, isDate, todayInMalaysia } from "./domain/calendar.js";
import { MESSAGE_MAX } from "./domain/catalog.js";
import { rm } from "./domain/money.js";
import {
  acceptsPayment,
  canMove,
  EDITABLE,
  newAccessKey,
  newOrderId,
  priceCart,
  refundOwed,
  standingOf,
} from "./domain/order.js";
import { slotText } from "./domain/settings.js";
import { buildDigest } from "./emails/digest.js";
import { dueNow, getsReminder, quoteReminderDue, UPCOMING } from "./emails/schedule.js";
import { limitKey } from "./guard.js";
import { html, isEmail, json, normalisePhone, page, redirect, sameOrigin } from "./http.js";
import {
  notifyChanged,
  notifyDigest,
  notifyOps,
  notifyPaid,
  notifyPaidAfterCancel,
  notifyQuote,
  notifyQuoteReminder,
  notifyReinstated,
  notifyReminder,
  notifyStatus,
} from "./notify.js";
import { passPaid } from "./popups/notify.js";
import { errorFrames, errorName, logEvent } from "./security/log.js";

/** @typedef {import("./env.js").Env} Env */
/** @typedef {import("./domain/order.js").Standing} Standing */
/** @typedef {import("./index.js").Routes} Routes */

/** Unpaid checkouts one network may hold at once. Two allows a household ordering separately; more is someone hoarding days. */
const OPEN_CHECKOUTS_PER_CLIENT = 2;

/** @param {Request} request */
async function clientKeyOf(request) {
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(limitKey(ip)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Cancel an unpaid order and its CHIP purchase, so the purchase can't be paid afterwards.
 * @param {Env} env @param {{ id: string, paymentId: string | null }} order @param {string} actor @param {Date} now
 */
export async function cancelUnpaid(env, order, actor, now) {
  const cancelled = await db.moveOrder(env.DB, order.id, ["pending_payment"], "cancelled", actor, now);
  if (cancelled && order.paymentId) await cancelPurchase(env, order.paymentId);
  return cancelled;
}

/** Settings plus every bookable day with its live remaining capacity. @param {Env} env @param {Date} now */
export async function availability(env, now) {
  const settings = await db.getSettings(env.DB);
  const from = todayInMalaysia(now);
  const to = addDays(from, settings.windowDays);
  const [overrides, booked] = await Promise.all([
    db.dayOverrides(env.DB, from, to),
    db.bookedByDay(env.DB, from, to, now),
  ]);
  const days = bookableDays({ settings, now, overrides: new Map(overrides.map((o) => [o.date, o.capacity])), booked });
  return { settings, days, overrides };
}

/**
 * What checkout needs to offer collection days: GET /api/days, and inlined into /checkout.
 * @param {Awaited<ReturnType<typeof availability>>} availability
 */
export function checkoutDays({ settings, days }) {
  return {
    ordersOpen: settings.ordersOpen,
    leadDays: settings.leadDays,
    slots: settings.slots,
    days,
    pickupArea: settings.pickupArea,
    plaquePriceSen: settings.plaquePriceSen,
  };
}

/** @type {Routes} */
export async function orderApi(request, env, _ctx, url) {
  if (url.pathname === "/api/days" && request.method === "GET")
    return json(checkoutDays(await availability(env, new Date())));
  if (url.pathname === "/api/orders" && request.method === "POST") {
    if (!sameOrigin(request)) return json({ error: "Please order from bakedinchelsea.com." }, { status: 403 });
    return placeOrder(request, env);
  }
  const back = url.pathname.match(/^\/order\/(BIC-[A-Z0-9]{6})\/return$/);
  if (back && request.method === "GET") {
    const order = await db.getOrder(env.DB, back[1]);
    if (!order || order.accessKey !== url.searchParams.get("k")) return null;
    // A redirect is not proof of payment, so ask CHIP. The callback usually got there first.
    if (order.paymentId && acceptsPayment(order.status) && !isFake(env)) {
      const status = await purchaseStatus(env, order.paymentId).catch(() => "unknown");
      if (isPaid(status)) await confirmPayment(env, order.id, "payment");
    }
    return redirect(orderPath(order));
  }
  return null;
}

/** Where a customer follows an order: a pop-up pass has its own page. @param {{ id: string, accessKey: string, kind: string }} order */
export const orderPath = (order) => `/${order.kind === "popup" ? "pass" : "order"}/${order.id}?k=${order.accessKey}`;

/** @param {Request} request @param {Env} env */
async function placeOrder(request, env) {
  /** @type {Record<string, unknown>} */
  let body;
  try {
    const parsed = await request.json();
    body = parsed !== null && typeof parsed === "object" ? /** @type {Record<string, unknown>} */ (parsed) : {};
  } catch {
    return json({ error: "Something went wrong. Please refresh and try again." }, { status: 400 });
  }
  const now = new Date();
  let { settings, days, overrides } = await availability(env, now);
  if (!settings.ordersOpen) return json({ error: "Ordering is paused for now. Check back soon." }, { status: 400 });

  const products = new Map((await db.listProducts(env.DB)).map((p) => [p.slug, p]));
  const priced = priceCart(body.lines, products, settings);
  if (!priced.ok) return json({ error: priced.error }, { status: 400 });

  const str = (/** @type {unknown} */ v, /** @type {number} */ max) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  const name = str(body.name, 100);
  const email = str(body.email, 254).toLowerCase();
  const phone = normalisePhone(str(body.phone, 30));
  const note = str(body.note, 500);
  const pickupDate = str(body.pickupDate, 10);
  const pickupSlot = str(body.pickupSlot, 20);
  if (!name) return json({ error: "Please add your name." }, { status: 400 });
  if (!isEmail(email)) return json({ error: "Please check your email address." }, { status: 400 });
  if (!phone) return json({ error: "Please check your phone number, for example 012 345 6789." }, { status: 400 });
  if (!settings.slots.some((s) => s.id === pickupSlot))
    return json({ error: "Please choose a collection time." }, { status: 400 });

  // A customer who goes back and checks out again replaces their earlier checkout instead of holding two days.
  const clientKey = await clientKeyOf(request);
  const holds = await db.liveHolds(env.DB, { email, clientKey }, now);
  const mine = holds.filter((h) => h.email === email);
  for (const hold of mine) await cancelUnpaid(env, hold, "customer", now);
  if (clientKey && holds.length - mine.length >= OPEN_CHECKOUTS_PER_CLIENT) {
    return json(
      { error: "There are already checkouts open from your connection. Finish paying for those, or try again later." },
      { status: 429 },
    );
  }
  if (mine.length) ({ days, overrides } = await availability(env, now));

  const day = isDate(pickupDate) ? days.find((d) => d.date === pickupDate) : undefined;
  if (!day || day.status === "closed") return json({ error: "Please choose another collection day." }, { status: 400 });
  if (day.remaining < priced.cakes) {
    const error =
      day.remaining === 0
        ? "That day has just filled up. Please choose another."
        : `We can bake ${day.remaining} more cake${day.remaining === 1 ? "" : "s"} for that day. Please choose another day or fewer cakes.`;
    return json({ error }, { status: 409 });
  }

  const holdUntil = new Date(now.getTime() + settings.holdMinutes * 60_000);
  const order = {
    id: newOrderId(),
    accessKey: newAccessKey(),
    kind: /** @type {const} */ ("menu"),
    name,
    email,
    phone,
    note,
    pickupDate,
    pickupSlot,
    pickupSlotLabel: slotText(settings, { pickupSlot, pickupSlotLabel: null }),
    cakes: priced.cakes,
    totalSen: priced.totalSen,
    holdUntil: holdUntil.toISOString(),
    requestId: null,
    clientKey,
    lines: priced.lines,
  };
  const override = overrides.find((o) => o.date === pickupDate)?.capacity;
  const placed = await db.insertOrderIfRoom(env.DB, order, capacityOn(settings, pickupDate, override), now, "customer");
  if (!placed) return json({ error: "That day has just filled up. Please choose another." }, { status: 409 });

  try {
    const purchase = await createPurchase(env, {
      orderId: order.id,
      accessKey: order.accessKey,
      customer: { name, email, phone },
      products: priced.lines.map((l) => ({
        name: `${l.name} ${l.sizeLabel}${l.message ? " + plaque" : ""}`,
        priceSen: l.unitPriceSen,
        qty: l.qty,
      })),
      due: holdUntil,
    });
    await db.setPayment(env.DB, order.id, purchase.id, purchase.checkoutUrl);
    return json({ url: purchase.checkoutUrl, orderId: order.id, orderUrl: `/order/${order.id}?k=${order.accessKey}` });
  } catch (error) {
    console.error(error);
    await db.moveOrder(env.DB, order.id, ["pending_payment"], "cancelled", "system", new Date());
    return json({ error: "We couldn't start the payment. Please try again in a minute." }, { status: 502 });
  }
}

export const PAID_AFTER_CANCEL = "payment received after cancellation";

/**
 * Mark an order paid and tell everyone, once. Safe to call from the callback, the return redirect and a retry.
 * @param {Env} env @param {string} orderId @param {string} actor
 */
export async function confirmPayment(env, orderId, actor) {
  const before = await db.getOrder(env.DB, orderId);
  if (!before) return;
  if (before.status === "cancelled") {
    // The money is real, so Marina must hear about it; the ledger keeps a repeated callback from alerting twice.
    const settings = await db.getSettings(env.DB);
    if (!before.events.some((e) => e.actor === PAID_AFTER_CANCEL)) {
      await db.addEvent(env.DB, orderId, "cancelled", PAID_AFTER_CANCEL, new Date());
    }
    await notifyPaidAfterCancel(env, before, settings);
    return;
  }
  if (!acceptsPayment(before.status)) return;
  const changed = await db.moveOrder(env.DB, orderId, ["pending_payment", "expired"], "paid", actor, new Date());
  if (!changed) return;
  logEvent("payment_confirmed", { orderId, late: before.status === "expired" });
  const [order, settings] = await Promise.all([db.getOrder(env.DB, orderId), db.getSettings(env.DB)]);
  if (order?.kind === "popup") await passPaid(env, order, before.status === "expired");
  else if (order) await notifyPaid(env, order, settings, before.status === "expired");
}

/**
 * CHIP's success_callback. The body only names the purchase; its status comes from CHIP's API with our key,
 * so a forged callback can at most trigger a re-check.
 * @type {Routes}
 */
export async function handleChipCallback(request, env, _ctx, url) {
  if (url.pathname !== "/api/chip/callback" || request.method !== "POST") return null;
  /** @type {unknown} */
  let body = null;
  try {
    body = await request.json();
  } catch {}
  const purchaseId =
    body !== null && typeof body === "object" && "id" in body && typeof body.id === "string" ? body.id : null;
  if (!purchaseId) return json({ error: "missing id" }, { status: 400 });
  const orderId = await db.orderIdForPayment(env.DB, purchaseId);
  if (!orderId) return json({ ok: true });
  // CHIP retries a failed callback and the payment check catches up, so an unreachable CHIP is a 502, not an error page.
  const status = await purchaseStatus(env, purchaseId).catch(() => null);
  if (status === null) return json({ error: "could not check the purchase" }, { status: 502 });
  if (isPaid(status)) await confirmPayment(env, orderId, "payment");
  return json({ ok: true });
}

/** Cron: pending orders past their hold stop counting against the day. @param {Env} env */
export async function expireHolds(env) {
  const now = new Date();
  for (const id of await db.expiredHolds(env.DB, now)) {
    if (await db.moveOrder(env.DB, id, ["pending_payment"], "expired", "system", now))
      logEvent("hold_expired", { orderId: id });
  }
}

/** How far back the payment check looks, how many purchases one run asks CHIP about, and how many failures in a row mean CHIP is down. */
const RECONCILE = { lookbackMs: 24 * 60 * 60_000, batch: 25, downAfter: 3 };

/**
 * Cron: ask CHIP about recent orders we haven't seen paid. A callback lost to an outage or a bug would otherwise leave
 * a paying customer unconfirmed until someone noticed. confirmPayment is idempotent, so a callback that arrives at the
 * same moment is harmless, and a payment on a cancelled order still reaches Marina. Purchases CHIP has closed drop out,
 * so the batch only ever holds live ones. One order's failure doesn't stop the others.
 * @param {Env} env @param {Date} now
 */
export async function reconcilePayments(env, now) {
  if (isFake(env)) return;
  const since = new Date(now.getTime() - RECONCILE.lookbackMs).toISOString();
  const purchases = await db.unconfirmedPayments(env.DB, since, RECONCILE.batch);
  let failedInARow = 0;
  for (const { id, paymentId } of purchases) {
    let status;
    try {
      status = await purchaseStatus(env, paymentId);
      failedInARow = 0;
    } catch (error) {
      if (error instanceof ChipError && error.status === 404) {
        logEvent("payment_check_failed", { orderId: id, purchaseId: paymentId, status: 404 });
        continue;
      }
      failedInARow++;
      if (failedInARow < RECONCILE.downAfter && failedInARow < purchases.length) continue;
      logEvent("chip_unreachable", {
        error: errorName(error),
        status: error instanceof ChipError ? error.status : undefined,
      });
      await notifyOps(env, { kind: "chip_unreachable" }, now);
      return;
    }
    try {
      if (isPaid(status)) {
        logEvent("payment_reconciled", { orderId: id, purchaseId: paymentId });
        await confirmPayment(env, id, "payment check");
      } else if (isClosed(status)) {
        await db.closePaymentCheck(env.DB, id, now);
      }
    } catch (error) {
      logEvent("payment_check_failed", { orderId: id, error: errorName(error), where: errorFrames(error) });
    }
  }
}

/**
 * Cron: Marina's morning digest, customers' collection reminders and quote reminders, by Malaysia time. Safe to run as often as the cron
 * fires, overlapping or repeated: every send is recorded first.
 * @param {Env} env @param {Date} now
 */
export async function runSchedules(env, now) {
  const due = dueNow(now);
  const settings = await db.getSettings(env.DB);
  const unpaid = await db.listOrders(env.DB, { statuses: ["pending_payment"] });
  for (const order of unpaid.filter((o) => quoteReminderDue(o, now))) await notifyQuoteReminder(env, order, settings);
  if (due.digest) {
    const [today, tomorrow] = due.digest.dates;
    const orders = await db.listOrders(env.DB, { from: today, to: tomorrow, statuses: UPCOMING });
    if (orders.length) await notifyDigest(env, buildDigest(orders, settings, due.digest.dates));
  }
  if (due.reminder) {
    const { pickupDate } = due.reminder;
    const orders = await db.listOrders(env.DB, { from: pickupDate, to: pickupDate, statuses: UPCOMING });
    for (const order of orders.filter(getsReminder)) await notifyReminder(env, order, settings);
  }
}

/**
 * Marina moves an order from the admin. Returns false if the move isn't allowed or the order isn't where she saw it:
 * `from` is the standing her page showed, so a tap on a stale page never undoes someone else's move. The customer's
 * email goes to `later` when given, so the admin answers without waiting on it.
 * @param {Env} env @param {string} orderId @param {Standing} to @param {string} actor
 * @param {{ from?: Standing, later?: (work: Promise<unknown>) => void }} [options]
 */
export async function updateStatus(env, orderId, to, actor, { from, later } = {}) {
  const order = await db.getOrder(env.DB, orderId);
  // A pass has no baking or ready step; door mode and the pop-up's admin page move it.
  if (!order || order.kind === "popup") return false;
  const was = standingOf(order);
  if ((from !== undefined && from !== was) || !canMove(was, to)) return false;
  const now = new Date();
  const changed =
    to === "no_show" || was === "no_show"
      ? await db.setNoShow(env.DB, orderId, to === "no_show", actor, now)
      : was === "pending_payment" && to === "cancelled"
        ? await cancelUnpaid(env, order, actor, now)
        : await db.moveOrder(env.DB, orderId, [order.status], to, actor, now);
  // Nobody is told about a cake they didn't come for.
  if (changed && to !== "no_show") {
    const moved = { ...order, status: to, closedReason: null };
    const tell = db.getSettings(env.DB).then((settings) => notifyStatus(env, moved, settings));
    if (later) later(tell);
    else await tell;
  }
  return changed;
}

/**
 * The customer paid after Marina cancelled, and she has agreed to bake it after all: back to To bake, with the booking
 * confirmation they never got. Only while its day is still ahead. Capacity isn't checked; the admin warns her before she taps.
 * @param {Env} env @param {string} orderId @param {string} actor @param {(work: Promise<unknown>) => void} later
 */
export async function bakeAfterAll(env, orderId, actor, later) {
  const order = await db.getOrder(env.DB, orderId);
  const paidLate = order?.events.some((e) => e.actor === PAID_AFTER_CANCEL) ?? false;
  // A day that has passed can't be baked for: that money can only go back.
  if (!order || !paidLate || !refundOwed(order, paidLate) || order.pickupDate < todayInMalaysia(new Date()))
    return false;
  const changed = await db.moveOrder(env.DB, orderId, ["cancelled"], "paid", actor, new Date());
  if (changed) {
    later(
      Promise.all([db.getOrder(env.DB, orderId), db.getSettings(env.DB)]).then(([saved, settings]) =>
        saved ? notifyReinstated(env, saved, settings) : undefined,
      ),
    );
  }
  return changed;
}

/**
 * Marina changes a booked order's day, time or plaque messages, usually because the customer asked. Validated here,
 * then the customer is told. Capacity and closed days are the admin's to warn about, not to refuse.
 * @param {Env} env @param {string} orderId
 * @param {{ pickupDate: string, pickupSlot: string, messages: string[] }} change
 * @param {string} actor @param {Date} now @param {(work: Promise<unknown>) => void} later
 * @returns {Promise<{ ok: true, changed: boolean } | { ok: false, error: string, field?: string }>}
 */
export async function changeBooking(env, orderId, change, actor, now, later) {
  const [order, settings] = await Promise.all([db.getOrder(env.DB, orderId), db.getSettings(env.DB)]);
  if (!order || !EDITABLE.includes(order.status)) return { ok: false, error: "This order can't be changed any more." };
  if (!isDate(change.pickupDate) || change.pickupDate < todayInMalaysia(now))
    return { ok: false, error: "Choose a day from today on.", field: "date" };
  const slot = settings.slots.find((s) => s.id === change.pickupSlot);
  const keepsSlot = change.pickupSlot === order.pickupSlot;
  if (!slot && !keepsSlot) return { ok: false, error: "Choose a collection time.", field: "slot" };
  const messages = order.items.map((item, i) => (change.messages[i] ?? item.message).trim().replace(/\s+/g, " "));
  const long = messages.findIndex((m) => m.length > MESSAGE_MAX);
  if (long >= 0)
    return { ok: false, error: `Plaque messages fit ${MESSAGE_MAX} characters.`, field: `message-${long}` };
  const pickupSlotLabel = keepsSlot ? slotText(settings, order) : (slot?.label ?? change.pickupSlot);
  const same =
    change.pickupDate === order.pickupDate && keepsSlot && messages.every((m, i) => m === order.items[i]?.message);
  if (same) return { ok: true, changed: false };
  const saved = await db.changeOrder(
    env.DB,
    orderId,
    { pickupDate: change.pickupDate, pickupSlot: change.pickupSlot, pickupSlotLabel, messages },
    actor,
    now,
  );
  if (!saved) return { ok: false, error: "This order can't be changed any more." };
  later(
    db.getOrder(env.DB, orderId).then((updated) => (updated ? notifyChanged(env, updated, settings, now) : undefined)),
  );
  return { ok: true, changed: true };
}

/**
 * Turn a custom request into a payable order and email the customer a CHIP link.
 * Capacity is not enforced: Marina is choosing to take it on.
 * @param {Env} env
 * @param {string} requestId
 * @param {{ totalSen: number, pickupDate: string, pickupSlot: string, description: string }} quote
 * @param {string} actor
 * @returns {Promise<{ ok: true, orderId: string } | { ok: false, error: string }>}
 */
export async function quoteRequest(env, requestId, quote, actor) {
  const [request, settings] = await Promise.all([db.getRequest(env.DB, requestId), db.getSettings(env.DB)]);
  if (!request) return { ok: false, error: "Request not found." };
  if (!request.email)
    return { ok: false, error: "This request's contact details were removed under the retention policy." };
  if (!Number.isInteger(quote.totalSen) || quote.totalSen < 100)
    return { ok: false, error: "Enter an amount of at least RM1." };
  if (!isDate(quote.pickupDate)) return { ok: false, error: "Choose a collection date." };
  if (!settings.slots.some((s) => s.id === quote.pickupSlot)) return { ok: false, error: "Choose a collection time." };
  const description = quote.description.trim().slice(0, 200) || "Custom cake";
  const phone = normalisePhone(request.phone) ?? request.phone;
  const now = new Date();
  const holdUntil = new Date(now.getTime() + settings.quoteDays * 24 * 60 * 60_000);
  const order = {
    id: newOrderId(),
    accessKey: newAccessKey(),
    kind: /** @type {const} */ ("custom"),
    name: request.name,
    email: request.email,
    phone,
    note: "",
    pickupDate: quote.pickupDate,
    pickupSlot: quote.pickupSlot,
    pickupSlotLabel: slotText(settings, { pickupSlot: quote.pickupSlot, pickupSlotLabel: null }),
    cakes: 1,
    totalSen: quote.totalSen,
    holdUntil: holdUntil.toISOString(),
    requestId: request.id,
    lines: [
      {
        slug: "custom",
        name: description,
        size: /** @type {const} */ ("custom"),
        sizeLabel: "Custom",
        qty: 1,
        message: "",
        unitPriceSen: quote.totalSen,
      },
    ],
    clientKey: null,
  };
  // Order first, then the claim that checks no other live quote exists: two devices quoting at once can't both win.
  await db.insertOrderIfRoom(env.DB, order, Number.MAX_SAFE_INTEGER, now, actor);
  if (!(await db.claimRequest(env.DB, request.id, order.id, now))) {
    await db.discardUnsentOrder(env.DB, order.id);
    return { ok: false, error: "This request has already been quoted or declined." };
  }
  try {
    const purchase = await createPurchase(env, {
      orderId: order.id,
      accessKey: order.accessKey,
      customer: { name: order.name, email: order.email, phone },
      products: [{ name: description, priceSen: quote.totalSen, qty: 1 }],
      due: holdUntil,
    });
    await db.setPayment(env.DB, order.id, purchase.id, purchase.checkoutUrl);
  } catch (error) {
    console.error(error);
    await db.moveOrder(env.DB, order.id, ["pending_payment"], "cancelled", "system", new Date());
    await db.setRequestStatus(env.DB, request.id, request.status);
    return { ok: false, error: "CHIP didn't accept the payment link. Try again in a minute." };
  }
  const saved = await db.getOrder(env.DB, order.id);
  if (saved) await notifyQuote(env, saved, settings);
  return { ok: true, orderId: order.id };
}

/**
 * Local stand-in for CHIP's hosted page, so checkout works end to end without keys. Only exists when DEV=1 and no CHIP key.
 * @type {Routes}
 */
export async function devPayRoutes(request, env, _ctx, url) {
  const match = url.pathname.match(/^\/dev\/pay\/(BIC-[A-Z0-9]{6})$/);
  if (!match || !isFake(env)) return null;
  const order = await db.getOrder(env.DB, match[1]);
  if (!order || order.accessKey !== url.searchParams.get("k")) return null;
  if (request.method === "POST") {
    await confirmPayment(env, order.id, "payment");
    return redirect(orderPath(order));
  }
  return page(html`<html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>Fake CHIP payment</title>
    </head>
    <body style="font: 16px system-ui; max-width: 420px; margin: 48px auto; padding: 0 16px">
      <p style="background: #fde68a; padding: 8px 12px; border-radius: 6px">Development only. No money moves.</p>
      <h1>Pay ${rm(order.totalSen)}</h1>
      <p>Order ${order.id} for ${order.name}</p>
      <form method="post"><button style="font-size: 18px; padding: 12px 20px">Simulate successful payment</button></form>
      <p><a href="/order/${order.id}/return?k=${order.accessKey}">Cancel and go back</a></p>
    </body>
  </html>`);
}
