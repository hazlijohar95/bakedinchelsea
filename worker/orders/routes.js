// @ts-check
// The public ordering endpoints: collection days, checkout, the return from CHIP and its callback.

import { createPurchase, isFake, isPaid, purchaseStatus } from "../chip.js";
import * as db from "../db.js";
import { addDays, bookableDays, capacityOn, isDate, todayInMalaysia } from "../domain/calendar.js";
import { rm } from "../domain/money.js";
import { acceptsPayment, newAccessKey, newOrderId, priceCart } from "../domain/order.js";
import { slotText } from "../domain/settings.js";
import { limitKey } from "../guard.js";
import { html, isEmail, json, normalisePhone, page, redirect, sameOrigin } from "../http.js";

import { cancelUnpaid, confirmPayment } from "./commands.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../index.js").Routes} Routes */

/** Unpaid checkouts one network may hold at once. Two allows a household ordering separately; more is someone hoarding days. */
const OPEN_CHECKOUTS_PER_CLIENT = 2;

/** @param {Request} request */
async function clientKeyOf(request) {
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(limitKey(ip)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Settings plus every bookable day with its live remaining capacity. @param {Env} env @param {Date} now */
export async function availability(env, now) {
  const from = todayInMalaysia(now);
  const { settings, overrides, booked } = await db.capacityState(env.DB, from, (s) => addDays(from, s.windowDays), now);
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
  const str = (/** @type {unknown} */ v, /** @type {number} */ max) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  const name = str(body.name, 100);
  const email = str(body.email, 254).toLowerCase();
  const phone = normalisePhone(str(body.phone, 30));
  const note = str(body.note, 500);
  const pickupDate = str(body.pickupDate, 10);
  const pickupSlot = str(body.pickupSlot, 20);
  const clientKey = await clientKeyOf(request);

  // Everything checkout reads, asked for at once rather than one query after another, so it waits for the database
  // once, not four times. The checks below still run in their order, so a refusal reads the same as before.
  let [{ settings, days, overrides }, menu, holds] = await Promise.all([
    availability(env, now),
    db.listProducts(env.DB),
    db.liveHolds(env.DB, { email, clientKey }, now),
  ]);
  if (!settings.ordersOpen) return json({ error: "Ordering is paused for now. Check back soon." }, { status: 400 });

  const priced = priceCart(body.lines, new Map(menu.map((p) => [p.slug, p])), settings);
  if (!priced.ok) return json({ error: priced.error }, { status: 400 });

  if (!name) return json({ error: "Please add your name." }, { status: 400 });
  if (!isEmail(email)) return json({ error: "Please check your email address." }, { status: 400 });
  if (!phone) return json({ error: "Please check your phone number, for example 012 345 6789." }, { status: 400 });
  if (!settings.slots.some((s) => s.id === pickupSlot))
    return json({ error: "Please choose a collection time." }, { status: 400 });

  // A customer who goes back and checks out again replaces their earlier checkout instead of holding two days.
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
