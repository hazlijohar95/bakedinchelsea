// @ts-check
// Orders in words: the lists, the steps an order takes, and what each screen and the customer's WhatsApp chat call things.

import { addDays, longDate, shortDate } from "../../domain/dates.js";
import { slotText } from "../../domain/settings.js";
import { EMAIL_HOLD_MS } from "../../result.js";

/** @typedef {import("../../db/orders.js").Order} Order */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../../domain/order.js").Standing} Standing */
/** @typedef {import("../../domain/settings.js").Settings} Settings */

/** The lists on the Orders screen, in chip order, with their chip labels. */
export const SHOWS = {
  upcoming: "Upcoming",
  new: "New",
  waiting: "Unpaid",
  past: "Past",
  cancelled: "Cancelled",
};
/** @typedef {keyof typeof SHOWS} Show */

/** What each list says when it is empty. @type {Record<Show, string>} */
export const EMPTY = {
  upcoming: "No upcoming orders.",
  new: "No new orders in the last 24 hours.",
  waiting: "No unpaid orders.",
  past: "No past orders.",
  cancelled: "No cancelled orders.",
};

/**
 * The hidden field that carries Marina's yes on a form that asks before it acts, and the field the action names when it
 * asks for that yes instead: to a full or closed day (`saveEdit`), or to what a quote says (`quoteRequest`).
 */
export const CONFIRM_FIELD = "confirm";

/** The one step forward from each standing, and its button: always a verb, so it can't read as the status beside it. @type {Partial<Record<Standing, { to: Standing, label: string }>>} */
export const FORWARD = {
  paid: { to: "baking", label: "Mark as baking" },
  baking: { to: "ready", label: "Mark as ready" },
  ready: { to: "collected", label: "Mark as collected" },
};

/** Where an undo takes each standing back to, and what the order page's undo button says. @type {Partial<Record<Standing, { to: Standing, label: string }>>} */
export const BACK = {
  baking: { to: "paid", label: "Revert to Confirmed" },
  ready: { to: "baking", label: "Revert to Baking" },
  collected: { to: "ready", label: "Revert to Ready" },
  no_show: { to: "ready", label: "Revert to Ready" },
};

/** What the customer hears when an order arrives at a standing, once the time to undo it is up. @type {Partial<Record<Standing, string>>} */
export const TELLS = {
  ready: `The customer is notified by email after ${EMAIL_HOLD_MS / 1000} seconds. Undo to cancel.`,
  collected: `A thank-you email is sent after ${EMAIL_HOLD_MS / 1000} seconds. Undo to cancel.`,
};

/** How the flash describes an order that has just arrived at a standing. @type {Partial<Record<Standing, string>>} */
export const ARRIVED = {
  paid: "confirmed",
  baking: "baking",
  ready: "ready for collection",
  collected: "collected",
  cancelled: "cancelled",
  no_show: "marked as no-show",
};

/** The retention job blanks old orders' names. @param {{ name: string }} o */
export const nameOf = (o) => o.name || "Details removed";

/** "Today", "Tomorrow" or "Sat 12 Dec". @param {string} date @param {string} today */
export const dayName = (date, today) =>
  date === today ? "Today" : date === addDays(today, 1) ? "Tomorrow" : shortDate(date);

/** "1× Triple Chocolate 8", 2× Black Forest 9"". @param {ListedOrder["items"]} items */
export const itemSummary = (items) => items.map((i) => `${i.qty}× ${i.name} ${i.sizeLabel}`).join(", ");

/**
 * Today's collections in the order of the day: by the slots as settings list them, not by slot id.
 * @param {ListedOrder[]} orders @param {Settings} settings
 * @returns {{ label: string, orders: ListedOrder[] }[]}
 */
export function timeline(orders, settings) {
  const known = settings.slots.map((s) => ({ label: s.label, orders: orders.filter((o) => o.pickupSlot === s.id) }));
  const other = orders.filter((o) => !settings.slots.some((s) => s.id === o.pickupSlot));
  return [...known, { label: "Another time", orders: other }].filter((slot) => slot.orders.length);
}

/**
 * The message a WhatsApp button starts with, so the chat doesn't open blank. Full names, as in every email: the first
 * word of a Malaysian Chinese name is the surname.
 * @param {ListedOrder} order @param {Settings} settings @param {string} today
 */
export function whatsappText(order, settings, today) {
  const slot = slotText(settings, order);
  const day = order.pickupDate === today ? "today" : longDate(order.pickupDate);
  const hello = `Hi ${order.name}, it's Marina from Baked in Chelsea.`;
  if (order.status === "ready")
    return `${hello} Your ${order.cakes > 1 ? "cakes are" : "cake is"} ready to collect ${day}, ${slot}, at ${settings.pickupAddress || settings.pickupArea}.`;
  if (order.status === "paid" || order.status === "baking")
    return `${hello} Your order ${order.id} is booked for ${day}, ${slot}.`;
  if (order.status === "pending_payment" && order.paymentUrl)
    return `${hello} Your order ${order.id} for ${day} isn't paid yet. You can pay here: ${order.paymentUrl}`;
  return `${hello} It's about your order ${order.id}.`;
}
