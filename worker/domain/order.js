// @ts-check
// An order's lifecycle, and pricing a customer's box into order lines. Prices always come from the menu, never the browser.

import { isSizeId, MESSAGE_MAX, QTY_MAX, SIZES } from "./catalog.js";

/** @typedef {import("./catalog.js").Product} Product */
/** @typedef {import("./catalog.js").SizeId} SizeId */
/** @typedef {import("./settings.js").Settings} Settings */

/**
 * @typedef {"pending_payment" | "paid" | "baking" | "ready" | "collected" | "expired" | "cancelled"} Status
 * @typedef {"menu" | "custom" | "popup"} OrderKind
 */

/**
 * `holds`: the order's cakes count against its collection day.
 * `next`: where Marina can move it from the admin. Payment moves pending_payment to paid, never a person.
 * @type {Record<Status, { label: string, holds: boolean, next: Status[] }>}
 */
export const STATUSES = {
  pending_payment: { label: "Awaiting payment", holds: true, next: ["cancelled"] },
  paid: { label: "Paid", holds: true, next: ["baking", "cancelled"] },
  baking: { label: "Baking", holds: true, next: ["ready", "paid"] },
  ready: { label: "Ready to collect", holds: true, next: ["collected", "baking"] },
  collected: { label: "Collected", holds: true, next: ["ready"] },
  expired: { label: "Expired", holds: false, next: [] },
  cancelled: { label: "Cancelled", holds: false, next: [] },
};

/** Statuses that hold capacity whatever the clock says. A pending order holds only until `hold_until`. */
export const CONFIRMED = /** @type {Status[]} */ (["paid", "baking", "ready", "collected"]);

/** @param {string} value @returns {value is Status} */
export const isStatus = (value) => Object.hasOwn(STATUSES, value);

/** @param {Status} from @param {Status} to */
export const canMove = (from, to) => STATUSES[from].next.includes(to);

/**
 * A payment provider reported this order paid. Only an unpaid order changes; a repeat or late webhook is a no-op.
 * An expired order is still accepted: the customer paid, so Marina must hear about it.
 * @param {Status} status
 */
export const acceptsPayment = (status) => status === "pending_payment" || status === "expired";

/**
 * @typedef {object} CartLine  What the browser sends.
 * @property {string} slug
 * @property {string} size
 * @property {number} qty
 * @property {string} [message]  For the chocolate plaque; empty means no plaque.
 *
 * @typedef {object} OrderLine  What gets stored.
 * @property {string} slug
 * @property {string} name
 * @property {SizeId | "custom" | "slice"} size  "custom" for a quoted custom cake, "slice" on a pop-up pass.
 * @property {string} sizeLabel
 * @property {number} qty
 * @property {string} message
 * @property {number} unitPriceSen  Cake plus plaque.
 */

/**
 * @param {unknown} body
 * @param {Map<string, Product>} products
 * @param {Settings} settings
 * @returns {{ ok: true, lines: OrderLine[], totalSen: number, cakes: number } | { ok: false, error: string }}
 */
export function priceCart(body, products, settings) {
  if (!Array.isArray(body) || body.length === 0) return { ok: false, error: "Your box is empty." };
  if (body.length > 10) return { ok: false, error: "That's a lot of cakes. Please send us a custom request." };
  /** @type {OrderLine[]} */
  const lines = [];
  for (const raw of body) {
    const line = /** @type {Partial<Record<keyof CartLine, unknown>>} */ (
      raw !== null && typeof raw === "object" ? raw : {}
    );
    const product = typeof line.slug === "string" ? products.get(line.slug) : undefined;
    if (!product?.active)
      return {
        ok: false,
        error: `${product?.name ?? "One of the cakes in your box"} is no longer on the menu. Edit your box to remove it.`,
      };
    const size = typeof line.size === "string" && isSizeId(line.size) ? line.size : undefined;
    const price = size && product.prices[size];
    if (!size || price === undefined)
      return { ok: false, error: `${product.name} isn't available in that size. Edit your box to choose another.` };
    const qty = line.qty;
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > QTY_MAX) {
      return { ok: false, error: `Choose between 1 and ${QTY_MAX} of each cake.` };
    }
    const message = typeof line.message === "string" ? line.message.trim().replace(/\s+/g, " ") : "";
    if (message.length > MESSAGE_MAX) return { ok: false, error: `Plaque messages fit ${MESSAGE_MAX} characters.` };
    lines.push({
      slug: product.slug,
      name: product.name,
      size,
      sizeLabel: SIZES[size].label,
      qty,
      message,
      unitPriceSen: price + (message ? settings.plaquePriceSen : 0),
    });
  }
  const cakes = lines.reduce((n, l) => n + l.qty, 0);
  const totalSen = lines.reduce((n, l) => n + l.unitPriceSen * l.qty, 0);
  return { ok: true, lines, totalSen, cakes };
}

// No 0/O or 1/I/L, so an order number read out over the phone can't be misheard.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** @param {number} length */
function randomCode(length) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export const newOrderId = () => `BIC-${randomCode(6)}`;

/** The secret in a customer's order link, so order numbers alone reveal nothing. */
export const newAccessKey = () => randomCode(24);
