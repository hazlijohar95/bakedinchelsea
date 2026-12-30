// @ts-check
// The public ordering endpoints: collection days, checkout, the return from CHIP and its callback.

import { pointsFor, usablePoints, worthSen } from "../../site/js/shop/points.js";
import { accountSession } from "../account/session.js";
import { createPurchase, isFake, isPaid, purchaseStatus } from "../chip.js";
import { listProducts } from "../db/menu.js";
import { birthdayOf } from "../db/occasions.js";
import { getOrder, insertOrderIfRoom, liveHolds, orderIdForPayment, setPayment } from "../db/orders.js";
import { pointsForCheckout, pointsOf } from "../db/points.js";
import { capacityOn } from "../domain/calendar.js";
import { isDate } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import {
  ALREADY_PAID,
  acceptsPayment,
  HELD_TOO_LONG,
  holdEnd,
  MIN_HOLD_MS,
  newAccessKey,
  newOrderId,
  OPEN_CHECKOUTS_PER_CLIENT,
  priceCart,
  replacedCheckout,
  UNPAID_CAKES_PER_DAY,
} from "../domain/order.js";
import { emailKey } from "../domain/popup.js";
import { slotText } from "../domain/settings.js";
import { clientKeyOf } from "../guard.js";
import { html, isEmail, json, normalisePhone, page, redirect, sameOrigin } from "../http.js";
import { sameSecret } from "../security/secrets.js";
import { availability, checkoutDays } from "./availability.js";
import { cancelUnpaid, confirmPayment, replaceCheckouts } from "./commands.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../http.js").Routes} Routes */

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
    const order = await getOrder(env.DB, back[1]);
    if (!order || !sameSecret(url.searchParams.get("k") ?? "", order.accessKey)) return null;
    // A redirect is not proof of payment, so ask CHIP. The callback usually got there first.
    if (order.paymentId && acceptsPayment(order.status) && !isFake(env)) {
      const status = await purchaseStatus(env, order.paymentId).catch(() => "unknown");
      if (isPaid(status)) await confirmPayment(env, order.id, "payment");
    }
    return redirect(paidPath(order));
  }
  return null;
}

/** Where a customer follows an order: a pop-up pass has its own page. @param {{ id: string, accessKey: string, kind: string }} order */
export const orderPath = (order) => `/${order.kind === "popup" ? "pass" : "order"}/${order.id}?k=${order.accessKey}`;

/** Where paying leads. A pass says it worked, once; on one that isn't paid after all, the mark does nothing. @param {Parameters<typeof orderPath>[0]} order */
const paidPath = (order) => `${orderPath(order)}${order.kind === "popup" ? "&paid" : ""}`;

const POINTS_CHANGED = "Your points have changed since you opened this page. Refresh it and check the total again.";

/**
 * The points a checkout asks to use, once they've been checked: only by whoever is signed in, on an order with their
 * own email, and no more than the rules allow. The insert has the last word on whether they're still there.
 * @param {Env} env @param {Awaited<ReturnType<typeof accountSession>>} session
 * @param {{ asked: unknown, email: string, subtotalSen: number, rules: import("../../site/js/shop/points.js").PointsRules }} v
 * @param {Date} now @returns {Promise<{ points: number } | { error: string, status: number }>}
 */
async function pointsAsked(env, session, { asked, email, subtotalSen, rules }, now) {
  if (asked === undefined || asked === 0) return { points: 0 };
  if (typeof asked !== "number" || !Number.isSafeInteger(asked) || asked < 0)
    return { error: POINTS_CHANGED, status: 400 };
  if (!session) return { error: "Sign in to your account again to use your points.", status: 401 };
  if (emailKey(email) !== session.emailKey)
    return {
      error: `Your points can only be used on an order with your account’s email, ${session.email}.`,
      status: 400,
    };
  const balance = await pointsForCheckout(env.DB, session.emailKey, now);
  return asked <= usablePoints({ balance, subtotalSen }, rules)
    ? { points: asked }
    : { error: POINTS_CHANGED, status: 400 };
}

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
  const clientKey = await clientKeyOf(request, env);

  // Everything checkout reads, asked for at once rather than one query after another, so it waits for the database
  // once, not four times. The checks below still run in their order, so a refusal reads the same as before.
  const [{ settings, days, overrides }, menu, holds] = await Promise.all([
    availability(env, now),
    listProducts(env.DB),
    liveHolds(env.DB, { email, phone, clientKey, replaces: replacedCheckout(body.replaces) }, now),
  ]);
  if (!settings.ordersOpen) return json({ error: "Ordering is paused for now. Check back soon." }, { status: 400 });
  // Everything up to here works as if the shop were open. `soon` has checkout say so kindly instead of as an error.
  if (settings.cakeOrders === "soon")
    return json({ error: "Cake orders open soon. We can't take payment just yet.", soon: true }, { status: 403 });

  const priced = priceCart(body.lines, new Map(menu.map((p) => [p.slug, p])), settings);
  if (!priced.ok) return json({ error: priced.error }, { status: 400 });

  if (!name) return json({ error: "Please add your name." }, { status: 400 });
  if (!isEmail(email)) return json({ error: "Please check your email address." }, { status: 400 });
  if (!phone) return json({ error: "Please check your phone number, for example 012 345 6789." }, { status: 400 });
  if (!settings.slots.some((s) => s.id === pickupSlot))
    return json({ error: "Please choose a collection time." }, { status: 400 });

  // A customer who goes back and checks out again replaces their earlier checkout instead of holding two days. It has
  // to be theirs (see openCheckout in db/rows.js): knowing someone's email and phone isn't enough to cancel theirs.
  const mine = holds.filter((h) => h.own);
  if (clientKey && holds.length - mine.length >= OPEN_CHECKOUTS_PER_CLIENT) {
    return json(
      { error: "There are already checkouts open from your connection. Finish paying for those, or try again later." },
      { status: 429 },
    );
  }

  const day = isDate(pickupDate) ? days.find((d) => d.date === pickupDate) : undefined;
  if (!day || day.status === "closed") return json({ error: "Please choose another collection day." }, { status: 400 });
  const remaining = day.remaining + mine.filter((h) => h.pickupDate === day.date).reduce((n, h) => n + h.cakes, 0);
  if (remaining < priced.cakes) {
    const error =
      remaining === 0
        ? "That day has just filled up. Please choose another."
        : `We can bake ${remaining} more cake${remaining === 1 ? "" : "s"} for that day. Please choose another day or fewer cakes.`;
    return json({ error }, { status: 409 });
  }
  const unpaid = holds.filter((h) => !h.own && h.pickupDate === day.date).reduce((n, h) => n + h.cakes, 0);
  if (clientKey && unpaid + priced.cakes > UNPAID_CAKES_PER_DAY)
    return json(
      {
        error: `You can order up to ${UNPAID_CAKES_PER_DAY} cakes for one day here. For more, send Marina a custom request.`,
      },
      { status: 409 },
    );

  const session = await accountSession(request, env, now);
  const spend = await pointsAsked(
    env,
    session,
    { asked: body.points, email, subtotalSen: priced.totalSen, rules: settings.points },
    now,
  );
  if ("error" in spend) return json({ error: spend.error }, { status: spend.status });
  const discountSen = worthSen(spend.points);
  const totalSen = priced.totalSen - discountSen;
  // Only for whoever is signed in: an order in someone else's name mustn't give away when their birthday is.
  const birthday = session && emailKey(email) === session.emailKey ? await birthdayOf(env.DB, session.emailKey) : null;

  const holdUntil = holdEnd(
    now,
    settings.holdMinutes,
    mine.map((h) => h.began),
  );
  if (holdUntil.getTime() - now.getTime() < MIN_HOLD_MS) return json({ error: HELD_TOO_LONG }, { status: 409 });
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
    totalSen,
    pointsSpent: spend.points,
    discountSen,
    pointsEarn: pointsFor({ lines: priced.lines, paidSen: totalSen, date: pickupDate, birthday }, settings.points),
    holdUntil: holdUntil.toISOString(),
    requestId: null,
    clientKey,
    lines: priced.lines,
  };
  const override = overrides.find((o) => o.date === pickupDate)?.capacity;
  const capacity = capacityOn(settings, pickupDate, override);
  const replaces = mine.map((h) => h.id);
  if (!(await insertOrderIfRoom(env.DB, order, capacity, now, "customer", replaces))) {
    // Another checkout of theirs, on another device, may be holding the points.
    if (spend.points && (await pointsOf(env.DB, emailKey(email), now)).balance < spend.points)
      return json({ error: POINTS_CHANGED }, { status: 400 });
    return json({ error: "That day has just filled up. Please choose another." }, { status: 409 });
  }

  /** The new order as `cancelUnpaid` takes it. @type {{ id: string, paymentId: string | null }} */
  const placed = { id: order.id, paymentId: null };
  try {
    const purchase = await createPurchase(env, {
      orderId: order.id,
      accessKey: order.accessKey,
      customer: { name, email, phone },
      // With points used, CHIP is given one line at the price left to pay, so its total can't differ from ours.
      products: discountSen
        ? [
            {
              name: `${priced.lines.map((l) => `${l.qty} × ${l.name}`).join(", ")}, after ${rm(discountSen)} off with points`,
              priceSen: totalSen,
              qty: 1,
            },
          ]
        : priced.lines.map((l) => ({
            name: `${l.name} ${l.sizeLabel}${l.message ? " + plaque" : ""}`,
            priceSen: l.unitPriceSen,
            qty: l.qty,
          })),
      due: holdUntil,
    });
    placed.paymentId = purchase.id;
    await setPayment(env.DB, order.id, purchase.id, purchase.checkoutUrl);
    if (!(await replaceCheckouts(env, mine, new Date()))) {
      await cancelUnpaid(env, placed, "system", new Date());
      return json({ error: ALREADY_PAID }, { status: 409 });
    }
    return json({ url: purchase.checkoutUrl, orderId: order.id, orderUrl: `/order/${order.id}?k=${order.accessKey}` });
  } catch (error) {
    console.error(error);
    await cancelUnpaid(env, placed, "system", new Date());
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
  const orderId = await orderIdForPayment(env.DB, purchaseId);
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
  const order = await getOrder(env.DB, match[1]);
  if (!order || !sameSecret(url.searchParams.get("k") ?? "", order.accessKey)) return null;
  if (request.method === "POST") {
    await confirmPayment(env, order.id, "payment");
    return redirect(paidPath(order));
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
