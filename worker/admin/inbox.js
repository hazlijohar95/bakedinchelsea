// @ts-check
// "Needs you": the short list of things only Marina can sort out. Most rules clear themselves, by Marina acting on the
// order or by their window passing. A refund she owes stays until she marks it refunded, because money doesn't expire.

import { addDays, isDate, todayInMalaysia } from "../domain/calendar.js";
import { rm } from "../domain/money.js";
import { PAID_AFTER_CANCEL } from "../orders/commands.js";
import { count, shortDate } from "./ui.js";

/** @typedef {import("../db.js").Order} Order */
/** @typedef {import("../db.js").CustomRequest} CustomRequest */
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
 * @property {string} title
 * @property {string} detail
 */

/**
 * A cancelled order whose money Marina still holds. `late`: it was paid after she cancelled, so while its day is ahead
 * (`bakeable`) she can bake it after all.
 * @typedef {{ id: string, name: string, totalSen: number, late: boolean, bakeable: boolean, popupId: string | null, popupTitle: string | null }} RefundOwed
 */
/** @typedef {{ id: string, name: string, what: WatchedEmail }} FailedEmail */

/**
 * Refunds Marina owes: the SQL twin of `refundOwed` in domain/order.js, and of a pop-up's "Refunds to make". A pass
 * counts like an order: paid, then cancelled in the last while, or paid after it was cancelled.
 * @param {D1Database} db @param {Date} now @returns {Promise<RefundOwed[]>}
 */
export async function refundsOwed(db, now) {
  const since = new Date(now.getTime() - WINDOW.paidAfterCancelDays * DAY_MS).toISOString();
  const refundSince = new Date(now.getTime() - WINDOW.refundOwedDays * DAY_MS).toISOString();
  const { results } = await db
    .prepare(
      `SELECT o.id, o.name, o.total_sen, o.popup_id, p.title AS popup_title, o.pickup_date >= ?3 AS ahead,
         EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1) AS late
       FROM orders o LEFT JOIN popups p ON p.id = o.popup_id
       WHERE o.status = 'cancelled' AND o.closed_reason IS NULL AND o.refunded_at IS NULL
         AND (o.paid_at IS NOT NULL OR EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1))
         AND (EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.status = 'cancelled' AND e.at >= ?4)
           OR (o.kind = 'popup' AND EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1 AND e.at >= ?2)))
       ORDER BY o.updated_at DESC LIMIT 100`,
    )
    .bind(PAID_AFTER_CANCEL, since, todayInMalaysia(now), refundSince)
    .all();
  return results.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    totalSen: Number(r.total_sen),
    late: Number(r.late) === 1,
    bakeable: Number(r.late) === 1 && Number(r.ahead) === 1,
    popupId: typeof r.popup_id === "string" ? r.popup_id : null,
    popupTitle: typeof r.popup_title === "string" ? r.popup_title : null,
  }));
}

/** When a failed email still matters: until its order moves on. @type {Record<WatchedEmail, (o: { status: string, closedReason: unknown, pickupDate: string }, today: string) => boolean>} */
const STILL_MATTERS = {
  confirmation: (o, today) => ["paid", "baking", "ready"].includes(o.status) && o.pickupDate >= today,
  quote: (o) => o.status === "pending_payment",
  ready: (o, today) => o.status === "ready" && o.pickupDate >= today,
  cancelled: (o) => o.status === "cancelled" && o.closedReason === null,
  thank_you: (o) => o.status === "collected",
  changed: (o, today) => ["paid", "baking", "ready"].includes(o.status) && o.pickupDate >= today,
};

/** @param {unknown} what @returns {what is WatchedEmail} */
const isWatched = (what) => typeof what === "string" && Object.hasOwn(STILL_MATTERS, what);

/**
 * Customer emails that failed and still matter, from the alert `notifyOps` records as `email_failed:<what>:<order id>`.
 * Sending one again from the order page clears its record.
 * @param {D1Database} db @param {Date} now @param {string} today @param {string} [orderId]  Just this order's.
 * @returns {Promise<FailedEmail[]>}
 */
export async function failedEmails(db, now, today, orderId) {
  const since = new Date(now.getTime() - WINDOW.failedEmailDays * DAY_MS).toISOString();
  // 'email_failed:' is 13 characters and an order id 10, with a colon between what and the id.
  const { results } = await db
    .prepare(
      `SELECT o.id, o.name, o.status, o.closed_reason, o.pickup_date, substr(n.ref, 14, length(n.ref) - 24) AS what
       FROM notifications n JOIN orders o ON o.id = substr(n.ref, -10)
       WHERE n.kind = 'ops' AND n.ref LIKE 'email_failed:%' AND n.sent_at >= ?1 AND (?2 = '' OR o.id = ?2)
       ORDER BY n.sent_at DESC LIMIT 40`,
    )
    .bind(since, orderId ?? "")
    .all();
  return results.flatMap((r) => {
    const o = { status: String(r.status), closedReason: r.closed_reason, pickupDate: String(r.pickup_date) };
    return isWatched(r.what) && STILL_MATTERS[r.what](o, today)
      ? [{ id: String(r.id), name: String(r.name), what: r.what }]
      : [];
  });
}

/**
 * What each failed email is called, what Marina does about it, and whether it's a problem.
 * @type {Record<WatchedEmail, { title: string, todo: string, tone: "problem" | "todo" }>}
 */
export const FAILED = {
  confirmation: {
    title: "Confirmation email didn't send",
    todo: "Let them know the order is booked.",
    tone: "problem",
  },
  quote: { title: "Quote email didn't send", todo: "Send them the payment link yourself.", tone: "problem" },
  ready: { title: "Ready email didn't send", todo: "Let them know it's ready to collect.", tone: "problem" },
  cancelled: { title: "Cancellation email didn't send", todo: "Let them know it's cancelled.", tone: "problem" },
  thank_you: { title: "Thank-you email didn't send", todo: "Send it again, or let it go.", tone: "todo" },
  changed: { title: "Change email didn't send", todo: "Let them know the new details.", tone: "problem" },
};

/** The first day a past, uncollected order still counts as needing her. @param {string} today */
export const uncollectedFrom = (today) => addDays(today, -WINDOW.uncollectedDays);

/** Where a refund is sorted: a pass on its pop-up, anything else on the order. @param {RefundOwed} o */
const refundHref = (o) => (o.popupId ? `/admin/popups/${o.popupId}#refunds` : `/admin/orders/${o.id}`);

/** @param {RefundOwed} o */
const refundDetail = (o) =>
  o.popupId
    ? `${o.name} · ${rm(o.totalSen)}, ${o.popupTitle ?? "pop-up"} pass. Refund it on the pop-up's page.`
    : o.bakeable
      ? `${o.name} · ${rm(o.totalSen)}. Refund it or bake it.`
      : `${o.name} · ${rm(o.totalSen)}. Refund it in CHIP, then mark it refunded.`;

/**
 * Problems first, then work waiting.
 * @param {object} v
 * @param {RefundOwed[]} v.refunds
 * @param {FailedEmail[]} v.failedEmails
 * @param {ListedOrder[]} v.uncollected  Past collections still not marked collected.
 * @param {CustomRequest[]} v.requests  The newest requests waiting for a quote; only the first few are listed.
 * @param {number} v.requestCount  How many requests are waiting in all.
 * @returns {InboxItem[]}
 */
export function needsYou(v) {
  /** @type {InboxItem[]} */
  const items = [];
  /** @param {RefundOwed} o @returns {InboxItem} */
  const one = (o) => ({
    tone: "problem",
    href: refundHref(o),
    title: o.late ? "Paid after you cancelled" : "Refund owed",
    detail: refundDetail(o),
  });
  // A cancelled pop-up can owe every pass holder: one row per pop-up, pointing at its refund list.
  /** @type {Map<string, RefundOwed[]>} */
  const byPopup = new Map();
  for (const o of v.refunds) {
    if (o.popupId) byPopup.set(o.popupId, [...(byPopup.get(o.popupId) ?? []), o]);
    else items.push(one(o));
  }
  for (const passes of byPopup.values()) {
    const [first] = passes;
    items.push(
      passes.length === 1
        ? one(first)
        : {
            tone: "problem",
            href: refundHref(first),
            title: "Refunds owed",
            detail: `${first.popupTitle ?? "Pop-up"} · ${count(passes.length, "pass", "passes")} · ${rm(
              passes.reduce((n, o) => n + o.totalSen, 0),
            )}. Refund them on the pop-up's page.`,
          },
    );
  }
  for (const o of v.failedEmails) {
    const failed = FAILED[o.what];
    items.push({
      tone: failed.tone,
      href: `/admin/orders/${o.id}`,
      title: failed.title,
      detail: `${o.name}. ${failed.todo}`,
    });
  }
  for (const o of v.uncollected) {
    items.push({
      tone: "problem",
      href: `/admin/orders/${o.id}`,
      title: "Not marked collected",
      detail: `${o.name} · ${shortDate(o.pickupDate)}`,
    });
  }
  for (const r of v.requests.slice(0, REQUESTS_SHOWN)) {
    items.push({
      tone: "todo",
      href: `/admin/requests/${r.id}`,
      title: "Custom cake to quote",
      detail: `${r.name} · for ${isDate(r.wantedDate) ? shortDate(r.wantedDate) : r.wantedDate}`,
    });
  }
  const shown = Math.min(v.requests.length, REQUESTS_SHOWN);
  if (v.requestCount > shown) {
    items.push({
      tone: "todo",
      href: "/admin/requests",
      title: `${count(v.requestCount - shown, "more request")} to quote`,
      detail: "See all custom requests",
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
