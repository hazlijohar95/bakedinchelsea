// @ts-check
// An order's lifecycle, and pricing a customer's box into order lines. Prices always come from the menu, never the browser.

import { isSizeId, MESSAGE_MAX, QTY_MAX, SIZES } from "./catalog.js";
import { addDays, daysBetween } from "./dates.js";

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
  ready: { label: "Ready for collection", holds: true },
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

/** Unpaid cake checkouts one network may hold at once. Two allows a household ordering separately; more is someone
 * hoarding days. Pop-ups have their own limit, OPEN_PASSES_PER_CLIENT in popup.js. */
export const OPEN_CHECKOUTS_PER_CLIENT = 2;

/** Unpaid cakes one network may hold for one day, so a checkout nobody pays for can't close an ordinary day. */
export const UNPAID_CAKES_PER_DAY = 5;
/** That limit for a day, which always leaves a cake for someone else unless there is only one. @param {number} capacity */
export const unpaidCakesMax = (capacity) => Math.min(UNPAID_CAKES_PER_DAY, Math.max(1, capacity - 1));

/**
 * How many holds long one checkout can last, however often it is changed. Going back and paying again replaces the
 * earlier checkout, and without an end that would keep cakes or slices held for free.
 */
const HOLDS_PER_CHECKOUT = 2;

/**
 * When a checkout's hold ends. One that replaces earlier checkouts counts from when the first of them began.
 * @param {Date} now @param {number} holdMinutes @param {string[]} began  When each replaced checkout began.
 */
export function holdEnd(now, holdMinutes, began) {
  const hold = holdMinutes * 60_000;
  const first = Math.min(now.getTime(), ...began.map((at) => Date.parse(at)));
  return new Date(Math.min(now.getTime() + hold, first + HOLDS_PER_CHECKOUT * hold));
}

/** A checkout or a change to one that would have less than this left to pay is refused. */
export const MIN_HOLD_MS = 5 * 60_000;

/** The least time a quote made at short notice gives to pay, while its collection day lasts. */
const QUOTE_MIN_MS = 12 * 60 * 60_000;

/**
 * When a custom quote stops being payable: after `quoteDays`, or as the day before collection ends if that is sooner,
 * so nobody pays for a day that has gone. Quoted too late for that, it lasts 12 hours, or until its day ends.
 * @param {Date} now @param {number} quoteDays @param {string} pickupDate
 */
export function quoteEnd(now, quoteDays, pickupDate) {
  const lastMinuteOf = (/** @type {string} */ date) => Date.parse(`${date}T23:59:00+08:00`);
  const dayBefore = Math.max(lastMinuteOf(addDays(pickupDate, -1)), now.getTime() + QUOTE_MIN_MS);
  return new Date(Math.min(now.getTime() + quoteDays * 24 * 60 * 60_000, dayBefore, lastMinuteOf(pickupDate)));
}

/** Said when a checkout has been changed until its time ran out. */
export const HELD_TOO_LONG =
  "This checkout can no longer be changed. Complete payment on the last payment page, or wait a few minutes and start again.";

/** Said when the checkout being changed was paid for while the change was on its way. */
export const ALREADY_PAID =
  "Your earlier checkout has been paid, so this one was cancelled. Check your email for confirmation.";

/**
 * The earlier checkout a buyer's browser says this one replaces: its id with its secret, which proves it's theirs
 * even after their phone changes network. Blank, matching nothing, when there is none.
 * @param {unknown} value  `replaces` from the request body. @returns {{ id: string, key: string }}
 */
export function replacedCheckout(value) {
  const v = value !== null && typeof value === "object" ? /** @type {Record<string, unknown>} */ (value) : {};
  return typeof v.id === "string" && typeof v.key === "string" && v.key
    ? { id: v.id.slice(0, 20), key: v.key.slice(0, 64) }
    : { id: "", key: "" };
}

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
 * How much of a cancelled cake's price the refund policy gives back, by whole days of notice: the first tier the
 * notice reaches. The promise is on the refunds page (site/refunds/index.html), so change both together.
 */
export const REFUND_TIERS = [
  { days: 3, percent: 100 },
  { days: 1, percent: 50 },
  { days: 0, percent: 0 },
];

/**
 * What the policy gives back when a customer cancels on `cancelledOn`, a day in Malaysia. Marina can give back more:
 * when she is the one cancelling, the page promises all of it.
 * @param {{ pickupDate: string, totalSen: number }} order @param {string} cancelledOn
 * @returns {{ days: number, percent: number, sen: number }}
 */
export function refundByPolicy(order, cancelledOn) {
  const days = Math.max(0, daysBetween(cancelledOn, order.pickupDate));
  const percent = REFUND_TIERS.find((t) => days >= t.days)?.percent ?? 0;
  return { days, percent, sen: Math.round((order.totalSen * percent) / 100) };
}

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
  if (!Array.isArray(body) || body.length === 0) return { ok: false, error: "Your cart is empty." };
  if (body.length > 10) return { ok: false, error: "Cart limit exceeded. Submit a custom request for larger orders." };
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
        error: `${product?.name ?? "A cake in your cart"} is no longer available. Remove it from your cart to continue.`,
      };
    const size = typeof line.size === "string" && isSizeId(line.size) ? line.size : undefined;
    const price = size && product.prices[size];
    if (!size || price === undefined)
      return { ok: false, error: `${product.name} isn’t available in this size. Edit your cart to select another.` };
    const qty = line.qty;
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > QTY_MAX) {
      return { ok: false, error: `Quantity must be between 1 and ${QTY_MAX} per cake.` };
    }
    const message = typeof line.message === "string" ? line.message.trim().replace(/\s+/g, " ") : "";
    if (message.length > MESSAGE_MAX)
      return { ok: false, error: `Plaque messages must be ${MESSAGE_MAX} characters or fewer.` };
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

/**
 * A past order's cakes as lines for the box, at today's menu and prices. Plaque messages are left out, since they were
 * written for that day. `partly`: something in it is no longer sold.
 * @param {{ slug: string, size: string, qty: number, message: string }[]} lines @param {Product[]} products
 * @returns {{ lines: { slug: string, size: SizeId, qty: number, message: string, name: string, sizeLabel: string,
 *   unitPriceSen: number, image: string }[], partly: boolean, plaques: boolean }}  `lines` as site/js/shop/box.js keeps them.
 */
export function orderAgain(lines, products) {
  const menu = new Map(products.filter((p) => p.active).map((p) => [p.slug, p]));
  const again = lines.flatMap(({ slug, size, qty }) => {
    const product = menu.get(slug);
    const unitPriceSen = isSizeId(size) ? product?.prices[size] : undefined;
    if (!product || !isSizeId(size) || unitPriceSen === undefined) return [];
    const { name, images } = product;
    return [{ slug, size, qty, message: "", name, sizeLabel: SIZES[size].label, unitPriceSen, image: images[0] ?? "" }];
  });
  return { lines: again, partly: again.length < lines.length, plaques: lines.some((l) => l.message !== "") };
}
