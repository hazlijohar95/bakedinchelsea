// @ts-check
// An order's lifecycle, and pricing a customer's box into order lines. Prices always come from the menu, never the browser.

import { isSizeId, MESSAGE_MAX, QTY_MAX, SIZES } from "./catalog.js";

/** @typedef {import("./catalog.js").Product} Product */
/** @typedef {import("./catalog.js").SizeId} SizeId */
/** @typedef {import("./catalog.js").RetiredSizeId} RetiredSizeId */
/** @typedef {import("./settings.js").Settings} Settings */

/**
 * @typedef {"pending_payment" | "paid" | "baking" | "ready" | "collected" | "expired" | "cancelled"} Status
 * @typedef {"menu" | "custom" | "popup"} OrderKind
 */

/**
 * `holds`: the order's cakes count against its collection day.
 * @type {Record<Status, { label: string, holds: boolean }>}
 */
export const STATUSES = {
  pending_payment: { label: "Awaiting payment", holds: true },
  paid: { label: "Paid", holds: true },
  baking: { label: "Baking", holds: true },
  ready: { label: "Ready to collect", holds: true },
  collected: { label: "Collected", holds: true },
  expired: { label: "Expired", holds: false },
  cancelled: { label: "Cancelled", holds: false },
};

/**
 * What Marina sees an order as: its status, except that a ready cake nobody came for is "no_show", stored as a
 * cancelled order with that reason.
 * @typedef {Status | "no_show"} Standing
 */

/**
 * Where Marina can move an order from the admin. Payment moves pending_payment to paid, never a person.
 * @type {Record<Standing, Standing[]>}
 */
export const MOVES = {
  pending_payment: ["cancelled"],
  paid: ["baking", "cancelled"],
  baking: ["ready", "paid", "cancelled"],
  ready: ["collected", "baking", "no_show"],
  collected: ["ready"],
  expired: [],
  cancelled: [],
  no_show: ["ready"],
};

/** Statuses that hold capacity whatever the clock says. A pending order holds only until `hold_until`. */
export const CONFIRMED = /** @type {Status[]} */ (["paid", "baking", "ready", "collected"]);

/** The actor on the event recorded when money arrives for an order that was already cancelled. */
export const PAID_AFTER_CANCEL = "payment received after cancellation";

/** Unpaid checkouts one network may hold at once, for cakes and for pop-up passes alike. Two allows a household
 * ordering separately; more is someone hoarding days or slices. */
export const OPEN_CHECKOUTS_PER_CLIENT = 2;

/** The longest private note Marina can keep on an order. */
export const NOTE_MAX = 300;

/** Booked orders Marina can still move to another day or re-letter: once a cake is ready, its plaque is piped. */
export const EDITABLE = /** @type {Status[]} */ (["paid", "baking"]);

/** @param {string} value @returns {value is Status} */
export const isStatus = (value) => Object.hasOwn(STATUSES, value);

/** @param {string} value @returns {value is Standing} */
export const isStanding = (value) => value === "no_show" || isStatus(value);

/** @param {{ status: Status, closedReason: "no_show" | null }} order @returns {Standing} */
export const standingOf = (order) =>
  order.status === "cancelled" && order.closedReason === "no_show" ? "no_show" : order.status;

/** @param {Standing} from @param {Standing} to */
export const canMove = (from, to) => MOVES[from].includes(to);

/**
 * A cancelled order whose money Marina still holds: it was paid, or paid after she cancelled, and isn't refunded yet.
 * A cake nobody came for keeps its money. Pop-up passes list their refunds on the pop-up instead.
 * @param {{ kind: OrderKind, status: Status, closedReason: "no_show" | null, refundedAt: string | null, paidAt: string | null }} order
 * @param {boolean} paidAfterCancel
 */
export const refundOwed = (order, paidAfterCancel) =>
  order.kind !== "popup" &&
  order.status === "cancelled" &&
  order.closedReason === null &&
  order.refundedAt === null &&
  (order.paidAt !== null || paidAfterCancel);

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
 * @property {SizeId | RetiredSizeId | "custom" | "slice"} size  "custom" for a quoted custom cake, "slice" on a pop-up pass.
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

/** Random letters and digits that can't be misread (no 0, O, 1, I or L). @param {number} length */
export function randomCode(length) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export const newOrderId = () => `BIC-${randomCode(6)}`;

/** The secret in a customer's order link, so order numbers alone reveal nothing. */
export const newAccessKey = () => randomCode(24);
