// @ts-check
// CHIP Collect (gate.chip-in.asia). Docs: https://docs.chip-in.asia/openapi/chip-collect.yaml
// We never trust a callback body: it only tells us which purchase to re-fetch with our secret key.

/** @typedef {import("./env.js").Env} Env */
/** @typedef {import("./domain/order.js").OrderLine} OrderLine */

const API = "https://gate.chip-in.asia/api/v1";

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
 * @returns {Promise<{ id: string, checkoutUrl: string }>}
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
  });
  if (!response.ok) throw new Error(`CHIP create purchase failed: ${response.status} ${await response.text()}`);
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
  });
  if (!response.ok) throw new Error(`CHIP get purchase failed: ${response.status}`);
  const body = /** @type {{ status?: unknown }} */ (await response.json());
  return typeof body.status === "string" ? body.status : "unknown";
}
