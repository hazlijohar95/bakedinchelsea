// @ts-check
// What every checkout does the same way, for a cake, a pop-up pass or a quote: who is buying, opening the CHIP payment,
// and letting go of a checkout that is cancelled or replaced. What can be bought, and how many, is each section's own.

import { ChipError, cancelPurchase, createPurchase } from "../chip.js";
import { closePaymentCheck, getOrder, moveOrder, setPayment } from "../db/orders.js";
import { ALREADY_PAID } from "../domain/order.js";
import { isEmail, normalisePhone, str } from "../http.js";
import { fail } from "../result.js";
import { errorName, logEvent } from "../security/log.js";

/** @typedef {import("../env.js").Env} Env */
/** @template {object} [T={}] @typedef {import("../result.js").Result<T>} Result */

/** An unpaid order or pass, as far as cancelling it goes. @typedef {{ id: string, paymentId: string | null }} Checkout */

/** Who is buying, as they typed it; `phone` is null when it isn't a phone number. @param {Record<string, unknown>} body */
export const buyerOf = (body) => ({
  name: str(body.name, 100),
  email: str(body.email, 254).toLowerCase(),
  phone: normalisePhone(str(body.phone, 30)),
});

/**
 * The buyer, once their details can be used.
 * @param {ReturnType<typeof buyerOf>} buyer
 * @returns {Result<{ customer: { name: string, email: string, phone: string } }>}
 */
export function checkBuyer({ name, email, phone }) {
  if (!name) return fail("invalid", "Please add your name.", "name");
  if (!isEmail(email)) return fail("invalid", "Please check your email address.", "email");
  if (!phone) return fail("invalid", "Please check your phone number, for example 012 345 6789.", "phone");
  return { ok: true, customer: { name, email, phone } };
}

/**
 * Cancel an unpaid order and its CHIP purchase, so the purchase can't be paid afterwards.
 * @param {Env} env @param {Checkout} order @param {string} actor @param {Date} now
 */
export async function cancelUnpaid(env, order, actor, now) {
  const cancelled = await moveOrder(env.DB, order.id, ["pending_payment"], "cancelled", actor, now);
  if (cancelled && order.paymentId && (await cancelPurchase(env, order.paymentId)))
    await closePaymentCheck(env.DB, order.id, now);
  return cancelled;
}

/**
 * Cancel the customer's earlier checkouts, now that the one replacing them can be paid. Until then they keep their
 * cakes or slices, so a new checkout that fails costs the customer nothing. Returns false when one of them was paid in
 * the meantime: that order stands, and the new checkout must not.
 * @param {Env} env @param {Checkout[]} earlier @param {Date} now
 */
async function replaceCheckouts(env, earlier, now) {
  for (const checkout of earlier) {
    if (await cancelUnpaid(env, checkout, "customer", now)) continue;
    if ((await getOrder(env.DB, checkout.id))?.paidAt) return false;
  }
  return true;
}

/**
 * Open the CHIP payment for an order or pass that has just been stored, then let go of the checkouts it replaces. When
 * that can't be done the new one is cancelled, so it holds nothing: `upstream` when the payment couldn't be opened, and
 * `conflict` when an earlier checkout was paid in the meantime.
 * @param {Env} env
 * @param {{ id: string, accessKey: string, name: string, email: string, phone: string, holdUntil: string }} order
 * @param {{ name: string, priceSen: number, qty: number }[]} products @param {Checkout[]} [earlier]
 * @returns {Promise<Result<{ url: string }>>}
 */
export async function openPayment(env, order, products, earlier = []) {
  /** @type {Checkout} */
  const placed = { id: order.id, paymentId: null };
  try {
    const purchase = await createPurchase(env, {
      orderId: order.id,
      accessKey: order.accessKey,
      customer: { name: order.name, email: order.email, phone: order.phone },
      products,
      due: new Date(order.holdUntil),
    });
    placed.paymentId = purchase.id;
    await setPayment(env.DB, order.id, purchase.id, purchase.checkoutUrl);
    if (await replaceCheckouts(env, earlier, new Date())) return { ok: true, url: purchase.checkoutUrl };
    await cancelUnpaid(env, placed, "system", new Date());
    return fail("conflict", ALREADY_PAID);
  } catch (error) {
    logEvent("payment_not_opened", {
      orderId: order.id,
      status: error instanceof ChipError ? error.status : undefined,
      error: errorName(error),
    });
    await cancelUnpaid(env, placed, "system", new Date());
    return fail("upstream", "We couldn't start the payment. Please try again in a minute.");
  }
}
