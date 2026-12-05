// @ts-check
// "Needs you": the short list of things only Marina can sort out. Nothing here has a done button, because the
// schema has nowhere to record one. Each rule instead clears itself: by Marina acting, or by its window passing.

import { addDays, isDate } from "../domain/calendar.js";
import { rm } from "../domain/money.js";
import { PAID_AFTER_CANCEL } from "../orders.js";
import { count, shortDate } from "./ui.js";

/** @typedef {import("../db.js").Order} Order */
/** @typedef {import("../db.js").CustomRequest} CustomRequest */
/** @typedef {Omit<Order, "events">} ListedOrder */

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long each kind of item stays before it drops off by itself. */
export const WINDOW = {
  /** Money that arrived for a cancelled order: long enough to refund it or agree to bake. */
  paidAfterCancelDays: 14,
  /** A customer email that failed. Also dropped once the order has moved on. */
  failedEmailDays: 7,
  /** A past collection never marked collected. */
  uncollectedDays: 14,
};

/** Requests listed one by one before the rest fold into a single row. */
const REQUESTS_SHOWN = 3;

/**
 * @typedef {object} InboxItem
 * @property {"problem" | "todo"} tone  A problem is something that went wrong; a todo is ordinary work waiting.
 * @property {string} href
 * @property {string} title
 * @property {string} detail
 */

/** @typedef {{ id: string, name: string, totalSen: number }} PaidAfterCancel */
/** @typedef {{ id: string, name: string, what: "confirmation" | "quote" }} FailedEmail */

/**
 * Cancelled orders that were paid anyway, by the event `confirmPayment` logs.
 * @param {D1Database} db @param {Date} now @returns {Promise<PaidAfterCancel[]>}
 */
export async function paidAfterCancel(db, now) {
  const since = new Date(now.getTime() - WINDOW.paidAfterCancelDays * DAY_MS).toISOString();
  const { results } = await db
    .prepare(
      `SELECT o.id, o.name, o.total_sen FROM orders o
       WHERE o.status = 'cancelled'
         AND EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1 AND e.at >= ?2)
       ORDER BY o.pickup_date LIMIT 20`,
    )
    .bind(PAID_AFTER_CANCEL, since)
    .all();
  return results.map((r) => ({ id: String(r.id), name: String(r.name), totalSen: Number(r.total_sen) }));
}

/**
 * Confirmation and quote emails that failed, from the alert `notifyOps` records as `email_failed:<what>:<order id>`.
 * One stops mattering when its order moves on: a quote once it's paid or lapsed, a confirmation once the cake is
 * collected, cancelled or its day has passed.
 * @param {D1Database} db @param {Date} now @param {string} today @returns {Promise<FailedEmail[]>}
 */
export async function failedEmails(db, now, today) {
  const since = new Date(now.getTime() - WINDOW.failedEmailDays * DAY_MS).toISOString();
  const { results } = await db
    .prepare(
      `SELECT o.id, o.name, 'confirmation' AS what FROM notifications n
         JOIN orders o ON n.ref = 'email_failed:confirmation:' || o.id
       WHERE n.kind = 'ops' AND n.sent_at >= ?1 AND o.status IN ('paid', 'baking', 'ready') AND o.pickup_date >= ?2
       UNION ALL
       SELECT o.id, o.name, 'quote' AS what FROM notifications n
         JOIN orders o ON n.ref = 'email_failed:quote:' || o.id
       WHERE n.kind = 'ops' AND n.sent_at >= ?1 AND o.status = 'pending_payment'
       LIMIT 20`,
    )
    .bind(since, today)
    .all();
  return results.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    what: r.what === "quote" ? "quote" : "confirmation",
  }));
}

/** The first day a past, uncollected order still counts as needing her. @param {string} today */
export const uncollectedFrom = (today) => addDays(today, -WINDOW.uncollectedDays);

/**
 * Problems first, then work waiting, then news.
 * @param {object} v
 * @param {PaidAfterCancel[]} v.paidAfterCancel
 * @param {FailedEmail[]} v.failedEmails
 * @param {ListedOrder[]} v.uncollected  Past collections still not marked collected.
 * @param {CustomRequest[]} v.requests  Requests waiting for a quote.
 * @param {number} v.newOrders  Orders paid in the last day.
 * @returns {InboxItem[]}
 */
export function needsYou(v) {
  /** @type {InboxItem[]} */
  const items = [];
  for (const o of v.paidAfterCancel) {
    items.push({
      tone: "problem",
      href: `/admin/orders/${o.id}`,
      title: "Paid after you cancelled",
      detail: `${o.name} · ${rm(o.totalSen)}. Refund it or bake it.`,
    });
  }
  for (const o of v.failedEmails) {
    items.push({
      tone: "problem",
      href: `/admin/orders/${o.id}`,
      title: o.what === "quote" ? "Quote email didn't send" : "Confirmation email didn't send",
      detail:
        o.what === "quote"
          ? `${o.name}. Send them the payment link yourself.`
          : `${o.name}. Let them know the order is booked.`,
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
  if (v.requests.length > REQUESTS_SHOWN) {
    items.push({
      tone: "todo",
      href: "/admin/requests",
      title: `${count(v.requests.length - REQUESTS_SHOWN, "more request")} to quote`,
      detail: "See all custom requests",
    });
  }
  if (v.newOrders > 0) {
    items.push({
      tone: "todo",
      href: "/admin/orders?show=new",
      title: `${count(v.newOrders, "new order")} since yesterday`,
      detail: "Paid in the last 24 hours",
    });
  }
  return items;
}
