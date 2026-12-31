// @ts-check
// CHIP Collect (gate.chip-in.asia). Docs: https://docs.chip-in.asia/openapi/chip-collect.yaml
// We never trust a callback body: it only tells us which purchase to re-fetch with our secret key.

import { errorName, logEvent } from "./security/log.js";

/** @typedef {import("./env.js").Env} Env */
/** @typedef {import("./domain/order.js").OrderLine} OrderLine */

const API = "https://gate.chip-in.asia/api/v1";

/** A call that doesn't answer in time is treated like CHIP being down, rather than holding up the cron or an admin page. */
const TIMEOUT_MS = 10_000;
/** Longer for opening a payment, which a customer is waiting for: giving up on one that was about to work loses a sale. */
const CREATE_TIMEOUT_MS = 20_000;

/** CHIP answered with an error status. `status` tells a missing purchase (404) from CHIP being unwell. */
export class ChipError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status) {
    super(message);
    this.name = "ChipError";
    this.status = status;
  }
}

/** Some card payments move on from "paid" to "cleared" and then "settled"; all three mean the money arrived. @param {string} status */
export const isPaid = (status) => status === "paid" || status === "cleared" || status === "settled";

/** Statuses after which a purchase can never be paid. @param {string} status */
export const isClosed = (status) => status === "cancelled" || status === "expired" || status === "refunded";

/** Without a CHIP key in dev, checkout goes to a local fake pay page instead. @param {Env} env */
export const isFake = (env) => env.DEV === "1" && !env.CHIP_SECRET_KEY;

/**
 * CHIP wants "<country code> <number>": "+60 123456789".
 * @param {string} phone  Already normalised to "+60…".
 */
const chipPhone = (phone) => (phone.startsWith("+60") ? `+60 ${phone.slice(3)}` : phone);

/**
 * @param {Env} env
 * @param {object} input
 * @param {string} input.orderId
 * @param {string} input.accessKey
 * @param {{ name: string, email: string, phone: string }} input.customer
 * @param {{ name: string, priceSen: number, qty: number }[]} input.products
 * @param {Date} input.due  Payment is refused after this (`due_strict`), matching the order's hold.
 * @returns {Promise<{ id: string, checkoutUrl: string }>}  Throws when CHIP refuses or doesn't answer in time. A purchase it made
 *   all the same can't be paid: nobody has its address, and it ends at `due`.
 */
export async function createPurchase(env, { orderId, accessKey, customer, products, due }) {
  const back = `${env.SITE_URL}/order/${orderId}/return?k=${accessKey}`;
  if (isFake(env)) return { id: `dev_${orderId}`, checkoutUrl: `${env.SITE_URL}/dev/pay/${orderId}?k=${accessKey}` };
  const response = await fetch(`${API}/purchases/`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.CHIP_SECRET_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      brand_id: env.CHIP_BRAND_ID,
      reference: orderId,
      client: { email: customer.email, full_name: customer.name, phone: chipPhone(customer.phone) },
      purchase: {
        currency: "MYR",
        products: products.map((p) => ({ name: p.name.slice(0, 256), price: p.priceSen, quantity: String(p.qty) })),
        due_strict: true,
      },
      due: Math.floor(due.getTime() / 1000),
      // These four sit at the top level; CHIP silently ignores them inside `purchase`.
      success_redirect: back,
      failure_redirect: back,
      cancel_redirect: back,
      success_callback: `${env.SITE_URL}/api/chip/callback`,
    }),
    signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
  });
  // CHIP's error body can echo the customer's email and phone, so only the status reaches the logs.
  if (!response.ok) throw new ChipError(`CHIP create purchase failed: ${response.status}`, response.status);
  const body = /** @type {{ id?: unknown, checkout_url?: unknown }} */ (await response.json());
  if (typeof body.id !== "string" || typeof body.checkout_url !== "string") throw new Error("CHIP response missing id");
  return { id: body.id, checkoutUrl: body.checkout_url };
}

/**
 * The purchase's status straight from CHIP, e.g. "paid", "expired", "created".
 * @param {Env} env
 * @param {string} purchaseId
 */
export async function purchaseStatus(env, purchaseId) {
  const response = await fetch(`${API}/purchases/${encodeURIComponent(purchaseId)}/`, {
    headers: { authorization: `Bearer ${env.CHIP_SECRET_KEY}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new ChipError(`CHIP get purchase failed: ${response.status}`, response.status);
  const body = /** @type {{ status?: unknown }} */ (await response.json());
  return typeof body.status === "string" ? body.status : "unknown";
}

/**
 * Refund a paid purchase, all of it or part: `amountSen` is always sent, because CHIP refunds everything without it,
 * and it refuses more than it still holds. CHIP answers 200 when it has taken the refund, with a Purchase whose status
 * is "pending_refund" when the money is still on its way; anything else throws. Its error body can echo the customer's
 * details, so only the status is kept. Docs: https://docs.chip-in.asia/chip-collect/api-reference/purchases/refund
 * @param {Env} env @param {string} purchaseId @param {number} amountSen
 * @returns {Promise<{ pending: boolean }>}
 */
export async function refundPurchase(env, purchaseId, amountSen) {
  if (isFake(env)) return { pending: false };
  const response = await fetch(`${API}/purchases/${encodeURIComponent(purchaseId)}/refund/`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.CHIP_SECRET_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ amount: amountSen }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new ChipError(`CHIP refund failed: ${response.status}`, response.status);
  const body = /** @type {{ status?: unknown }} */ (await response.json().catch(() => ({})));
  return { pending: body.status === "pending_refund" };
}

/**
 * Stop an unpaid purchase being paid, after its order is cancelled or replaced. Best effort: a purchase that can't be
 * cancelled still expires at its due time, and a payment that slips through is reported to Marina.
 * @param {Env} env
 * @param {string} purchaseId
 * @returns {Promise<boolean>} Whether CHIP says it is cancelled, so nobody need ask about it again.
 */
export async function cancelPurchase(env, purchaseId) {
  if (isFake(env)) return false;
  // The order is already cancelled here, so a failure is logged, not thrown: a payment that still arrives is caught as
  // paid after cancellation.
  try {
    const response = await fetch(`${API}/purchases/${encodeURIComponent(purchaseId)}/cancel/`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.CHIP_SECRET_KEY}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      logEvent("chip_cancel_failed", { purchaseId, status: response.status });
      return false;
    }
    const body = /** @type {{ status?: unknown } | null} */ (await response.json().catch(() => null));
    return body?.status === "cancelled";
  } catch (error) {
    logEvent("chip_cancel_failed", { purchaseId, error: errorName(error) });
    return false;
  }
}
