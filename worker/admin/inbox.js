// @ts-check
// "To sort out" on Today: the short list of things only Marina can sort out. Most rules clear themselves, by Marina acting on the
// order or by their window passing. A refund she owes stays until she marks it refunded, because money doesn't expire.

import { failedEmailAlerts } from "../db/ledger.js";
import { unrefunded } from "../db/orders.js";
import { addDays, isDate, shortDate, shortMoment, todayInMalaysia } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import { count } from "./shared/ui.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../db/orders.js").Order} Order */
/** @typedef {import("../db/requests.js").CustomRequest} CustomRequest */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../emails/messages.js").WatchedEmail} WatchedEmail */

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long each kind of item stays before it drops off by itself. */
export const WINDOW = {
  /** Money that arrived for an order or pass after it was cancelled. */
  paidAfterCancelDays: 14,
  /** A customer email that failed. Also dropped once the order has moved on. */
  failedEmailDays: 7,
  /** A past collection never marked collected. */
  uncollectedDays: 14,
  /**
   * A paid order she cancelled and hasn't marked refunded. Refunds are older than this tracking, so without a limit
   * every cancellation she ever refunded in CHIP would come back asking. The order page still shows it after.
   */
  refundOwedDays: 30,
};

/** Requests listed one by one before the rest fold into a single row. */
export const REQUESTS_SHOWN = 3;

/**
 * @typedef {object} InboxItem
 * @property {"problem" | "todo" | "news"} tone  A problem went wrong; a todo is ordinary work waiting; news needs nothing.
 * @property {string} href
 * @property {string} title  What to do, starting with a verb.
 * @property {string} detail  Why, or what it's about.
 */

/** @typedef {import("../db/orders.js").RefundOwed} RefundOwed */
/** @typedef {{ id: string, name: string, what: WatchedEmail }} FailedEmail */

/**
 * Refunds Marina owes: the SQL twin of `refundOwed` in domain/order.js, and of a pop-up's "Refunds to make". A pass
 * counts like an order: paid, then cancelled in the last while, or paid after it was cancelled.
 * @param {Database} db @param {Date} now @returns {Promise<RefundOwed[]>}
 */
export async function refundsOwed(db, now) {
  return unrefunded(db, {
    paidLateSince: new Date(now.getTime() - WINDOW.paidAfterCancelDays * DAY_MS).toISOString(),
    cancelledSince: new Date(now.getTime() - WINDOW.refundOwedDays * DAY_MS).toISOString(),
    today: todayInMalaysia(now),
  });
}

/** When a failed email still matters: until its order moves on. @type {Record<WatchedEmail, (o: { status: string, closedReason: unknown, pickupDate: string }, today: string) => boolean>} */
const STILL_MATTERS = {
  confirmation: (o, today) => ["paid", "baking", "ready"].includes(o.status) && o.pickupDate >= today,
  quote: (o) => o.status === "pending_payment",
  ready: (o, today) => o.status === "ready" && o.pickupDate >= today,
  cancelled: (o) => o.status === "cancelled" && o.closedReason === null,
  refunded: (o) => o.status === "cancelled" && o.closedReason === null,
  thank_you: (o) => o.status === "collected",
  changed: (o, today) => ["paid", "baking", "ready"].includes(o.status) && o.pickupDate >= today,
};

/** @param {unknown} what @returns {what is WatchedEmail} */
const isWatched = (what) => typeof what === "string" && Object.hasOwn(STILL_MATTERS, what);

/**
 * Customer emails that failed and still matter, from the alert `notifyOps` records as `email_failed:<what>:<order id>`.
 * Sending one again from the order page clears its record.
 * @param {Database} db @param {Date} now @param {string} today @param {string} [orderId]  Just this order's.
 * @returns {Promise<FailedEmail[]>}
 */
export async function failedEmails(db, now, today, orderId) {
  const since = new Date(now.getTime() - WINDOW.failedEmailDays * DAY_MS).toISOString();
  const alerts = await failedEmailAlerts(db, since, orderId);
  return alerts.flatMap((a) =>
    isWatched(a.what) && STILL_MATTERS[a.what](a, today) ? [{ id: a.id, name: a.name, what: a.what }] : [],
  );
}

/**
 * What each failed email is called, what Marina does about it, on its order's page and as a task on Today, and whether
 * it's a problem.
 * @type {Record<WatchedEmail, { title: string, todo: string, task: (name: string) => string, tone: "problem" | "todo" }>}
 */
export const FAILED = {
  confirmation: {
    title: "Confirmation email failed",
    todo: "Notify the customer that the order is confirmed.",
    task: (name) => `Notify ${name}: order confirmed`,
    tone: "problem",
  },
  quote: {
    title: "Quote email failed",
    todo: "Send the payment link to the customer manually.",
    task: (name) => `Send payment link to ${name}`,
    tone: "problem",
  },
  ready: {
    title: "Ready for collection email failed",
    todo: "Notify the customer that the order is ready for collection.",
    task: (name) => `Notify ${name}: ready for collection`,
    tone: "problem",
  },
  cancelled: {
    title: "Cancellation email failed",
    todo: "Notify the customer that the order is cancelled.",
    task: (name) => `Notify ${name}: order cancelled`,
    tone: "problem",
  },
  refunded: {
    title: "Refund email failed",
    todo: "Notify the customer that the refund has been issued.",
    task: (name) => `Notify ${name}: refund issued`,
    tone: "problem",
  },
  thank_you: {
    title: "Thank-you email failed",
    todo: "Resend the email if needed.",
    task: (name) => `Resend thank-you email to ${name} (optional)`,
    tone: "todo",
  },
  changed: {
    title: "Order update email failed",
    todo: "Notify the customer of the updated details.",
    task: (name) => `Notify ${name}: order updated`,
    tone: "problem",
  },
};

/** The first day a past, uncollected order still counts as needing her. @param {string} today */
export const uncollectedFrom = (today) => addDays(today, -WINDOW.uncollectedDays);

/** Where a refund is sorted: a pass on its pop-up, anything else on the order. @param {RefundOwed} o */
const refundHref = (o) => (o.popupId ? `/admin/popups/${o.popupId}#refunds` : `/admin/orders/${o.id}`);

/** The retention job blanks old orders' names. @param {{ name: string }} o */
const who = (o) => o.name || "a customer";

/** @param {RefundOwed} o @returns {InboxItem} */
function refundItem(o) {
  const why = o.late ? "Paid after cancellation." : "Cancelled after payment.";
  const base = { tone: /** @type {const} */ ("problem"), href: refundHref(o) };
  if (o.popupId) {
    return {
      ...base,
      title: `Refund ${rm(o.totalSen)} to ${who(o)}`,
      detail: `${o.popupTitle ?? "Pop-up"} pass. ${why}`,
    };
  }
  if (o.bakeable)
    return { ...base, title: `Refund or reinstate order for ${who(o)}`, detail: `${rm(o.totalSen)}. ${why}` };
  return {
    ...base,
    title: `Refund ${who(o)}`,
    detail: `${rm(o.totalSen)}. ${why}`,
  };
}

/**
 * Problems first, then work waiting.
 * @param {object} v
 * @param {RefundOwed[]} v.refunds
 * @param {FailedEmail[]} v.failedEmails
 * @param {ListedOrder[]} v.uncollected  Past collections still not marked collected.
 * @param {CustomRequest[]} v.requests  The newest requests waiting for a quote; only the first few are listed.
 * @param {number} v.requestCount  How many requests are waiting in all.
 * @param {{ people: number, slices: number, until: string, inviteOnly: boolean } | null} [v.invite]  Who the waitlist says to invite now.
 * @returns {InboxItem[]}
 */
export function needsYou(v) {
  /** @type {InboxItem[]} */
  const items = [];
  // A cancelled pop-up can owe every pass holder: one row per pop-up, pointing at its refund list.
  /** @type {Map<string, RefundOwed[]>} */
  const byPopup = new Map();
  for (const o of v.refunds) {
    if (o.popupId) byPopup.set(o.popupId, [...(byPopup.get(o.popupId) ?? []), o]);
    else items.push(refundItem(o));
  }
  for (const passes of byPopup.values()) {
    const [first] = passes;
    items.push(
      passes.length === 1
        ? refundItem(first)
        : {
            tone: "problem",
            href: refundHref(first),
            title: `Refund ${count(passes.length, "pass", "passes")}, ${rm(passes.reduce((n, o) => n + o.totalSen, 0))}`,
            detail: first.popupTitle ?? "Pop-up",
          },
    );
  }
  for (const o of v.failedEmails) {
    const failed = FAILED[o.what];
    items.push({
      tone: failed.tone,
      href: `/admin/orders/${o.id}`,
      title: failed.task(who(o)),
      detail: `${failed.title}.`,
    });
  }
  for (const o of v.uncollected) {
    items.push({
      tone: "problem",
      href: `/admin/orders/${o.id}`,
      title: `Confirm collection: ${who(o)}`,
      detail: `Due ${shortDate(o.pickupDate)}. Not marked as collected.`,
    });
  }
  if (v.invite) {
    items.push({
      tone: "todo",
      href: "/admin/waitlist",
      title: `Send ${count(v.invite.people, "waitlist invitation")}`,
      detail: `${count(v.invite.slices, "slice")} unallocated. ${v.invite.inviteOnly ? "Pre-orders close" : "Early access ends"} ${shortMoment(v.invite.until)}.`,
    });
  }
  for (const r of v.requests.slice(0, REQUESTS_SHOWN)) {
    items.push({
      tone: "todo",
      href: `/admin/requests/${r.id}`,
      title: `Send custom cake quote to ${who(r)}`,
      detail: `For ${isDate(r.wantedDate) ? shortDate(r.wantedDate) : r.wantedDate}.`,
    });
  }
  const shown = Math.min(v.requests.length, REQUESTS_SHOWN);
  if (v.requestCount > shown) {
    items.push({
      tone: "todo",
      href: "/admin/requests",
      title: `${count(v.requestCount - shown, "more request")} awaiting a quote`,
      detail: "View all custom requests.",
    });
  }
  return items;
}

/** Orders paid in the last day: good to know, nothing to do. @param {number} newOrders @returns {InboxItem | null} */
export const newsOf = (newOrders) =>
  newOrders > 0
    ? {
        tone: "news",
        href: "/admin/orders?show=new",
        title: `${count(newOrders, "new order")} since yesterday`,
        detail: "Paid in the last 24 hours",
      }
    : null;
