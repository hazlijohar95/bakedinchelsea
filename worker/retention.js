// @ts-check
// Removes customers' personal data once the periods on the privacy page (/privacy/#keep) have passed. Rows are kept
// and blanked rather than deleted, so capacity, sales history and order links still add up. Idempotent: a Time
// Travel restore is wiped again by the next run.

import { hourInMalaysia } from "./emails/schedule.js";
import { PAID_AFTER_CANCEL } from "./orders/commands.js";
import { logEvent } from "./security/log.js";

/** @typedef {import("./env.js").Env} Env */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The privacy page's periods. Change both together. [Marina to confirm] */
export const RETENTION = {
  /** Expired or cancelled checkouts that never took money, counted from when the checkout opened. */
  unpaidDays: 90,
  /** Custom requests, from when they arrived, unless an order made from one is still live or took money. */
  requestMonths: 12,
  /** Priority-list entries, from when they were added. A pass that used one keeps its own details as an order. */
  priorityMonths: 12,
  /** Waitlist signups, from when their waitlist closed. A pass bought with an invitation keeps its own details. */
  waitlistMonths: 12,
  /** Orders that took money: tax records, kept until seven full years after the year of payment or collection. */
  paidYears: 7,
  /** The page promises "within" the first two periods, so they start this much early to absorb failed nights and the batch cap. */
  marginDays: 10,
  /** Once a day, at this hour in Malaysia: every query here scans its table. */
  hour: 3,
  /** Records per table per run, so a backlog clears over a few days rather than in one long transaction. */
  batch: 500,
};

/** When money was received: `paid_at`, or the event logged when a cancelled order was paid anyway. */
const MONEY_AT = `COALESCE(o.paid_at, (SELECT MIN(e.at) FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1))`;

const LAPSED = `(o.status IN ('expired', 'cancelled') AND ${MONEY_AT} IS NULL)`;

const DUE_ORDERS = `
  SELECT o.id FROM orders o
  WHERE o.redacted_at IS NULL AND (
    (${LAPSED} AND o.created_at < ?2)
    OR (${MONEY_AT} IS NOT NULL AND MAX(${MONEY_AT}, o.pickup_date) < ?3)
  )
  ORDER BY o.id LIMIT ?4`;

const DUE_REQUESTS = `
  SELECT r.id FROM custom_requests r
  WHERE r.redacted_at IS NULL AND r.created_at < ?2
    AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.request_id = r.id AND o.redacted_at IS NULL AND NOT ${LAPSED})
  ORDER BY r.id LIMIT ?3`;

/** @param {Date} now */
function cutoffs(now) {
  const early = new Date(now.getTime() + RETENTION.marginDays * DAY_MS);
  const request = new Date(early);
  request.setUTCMonth(request.getUTCMonth() - RETENTION.requestMonths);
  const priority = new Date(early);
  priority.setUTCMonth(priority.getUTCMonth() - RETENTION.priorityMonths);
  const waitlist = new Date(early);
  waitlist.setUTCMonth(waitlist.getUTCMonth() - RETENTION.waitlistMonths);
  return {
    unpaid: new Date(early.getTime() - RETENTION.unpaidDays * DAY_MS).toISOString(),
    request: request.toISOString(),
    priority: priority.toISOString(),
    waitlist: waitlist.toISOString(),
    paid: `${now.getUTCFullYear() - RETENTION.paidYears}-01-01`,
  };
}

/**
 * Each table is marked first and blanked by the mark, in one transaction, so a payment that lands mid-run can't be
 * blanked by a decision made before it. Ledger rows go with their record: they hold the customer's address.
 * Priority-list entries and waitlist signups are deleted outright: nothing counts them once they're gone. A signup's
 * emails in the ledger go first, in the same batch, since they hold its address.
 * @param {D1Database} db @param {Date} now
 * @returns {Promise<{ orders: number, requests: number, priority: number, waitlist: number }>}
 */
export async function removePersonalData(db, now) {
  const at = now.toISOString();
  const cut = cutoffs(now);
  const [markedOrders] = await db.batch([
    db
      .prepare(`UPDATE orders SET redacted_at = ?5 WHERE id IN (${DUE_ORDERS})`)
      .bind(PAID_AFTER_CANCEL, cut.unpaid, cut.paid, RETENTION.batch, at),
    db
      .prepare(
        `DELETE FROM notifications WHERE recipient <> 'telegram' AND substr(ref, 1, 10) IN (SELECT id FROM orders WHERE redacted_at = ?1)`,
      )
      .bind(at),
    db
      .prepare(
        `UPDATE order_items SET message = '',
           name = CASE WHEN (SELECT kind FROM orders WHERE id = order_id) = 'custom' THEN 'Custom cake' ELSE name END
         WHERE order_id IN (SELECT id FROM orders WHERE redacted_at = ?1)`,
      )
      .bind(at),
    db
      .prepare(
        `UPDATE orders SET name = '', email = '', phone = '', note = '', admin_note = '', client_key = NULL, email_key = NULL WHERE redacted_at = ?1`,
      )
      .bind(at),
  ]);
  const [markedRequests] = await db.batch([
    db
      .prepare(`UPDATE custom_requests SET redacted_at = ?4 WHERE id IN (${DUE_REQUESTS})`)
      .bind(PAID_AFTER_CANCEL, cut.request, RETENTION.batch, at),
    db
      .prepare(
        `DELETE FROM notifications WHERE recipient <> 'telegram'
         AND ref IN (SELECT id FROM custom_requests WHERE redacted_at = ?1)`,
      )
      .bind(at),
    db
      .prepare(
        `UPDATE custom_requests SET name = '', email = '', phone = '', servings = '', flavour = '', design = '', budget = ''
         WHERE redacted_at = ?1`,
      )
      .bind(at),
  ]);
  const priority = await db
    .prepare(
      "DELETE FROM priority_list WHERE id IN (SELECT id FROM priority_list WHERE created_at < ?1 ORDER BY id LIMIT ?2)",
    )
    .bind(cut.priority, RETENTION.batch)
    .run();
  const due = `SELECT e.id FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id
    WHERE julianday(w.closes_at) < julianday(?1) ORDER BY e.id LIMIT ?2`;
  const [, waitlist] = await db.batch([
    db
      .prepare(`DELETE FROM notifications WHERE kind LIKE 'waitlist_%' AND ref IN (${due})`)
      .bind(cut.waitlist, RETENTION.batch),
    db.prepare(`DELETE FROM waitlist_entries WHERE id IN (${due})`).bind(cut.waitlist, RETENTION.batch),
  ]);
  return {
    orders: markedOrders?.meta.changes ?? 0,
    requests: markedRequests?.meta.changes ?? 0,
    priority: priority.meta.changes ?? 0,
    waitlist: waitlist?.meta.changes ?? 0,
  };
}

/** The cron entry point: runs during RETENTION.hour only. @param {Env} env @param {Date} now */
export async function enforceRetention(env, now) {
  if (hourInMalaysia(now) !== RETENTION.hour) return;
  const removed = await removePersonalData(env.DB, now);
  if (removed.orders || removed.requests || removed.priority || removed.waitlist)
    logEvent("personal_data_removed", removed);
}
