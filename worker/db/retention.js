// @ts-check
// Blanks or deletes personal data that has passed its cutoff. retention.js decides the cutoffs from the privacy page's
// periods.

import { PAID_AFTER_CANCEL } from "../domain/order.js";
import { LIST_EMAIL } from "./priority.js";

/** @typedef {import("../database.js").Database} Database */

/**
 * ISO cutoffs: records from before each are due.
 * @typedef {{ unpaid: string, request: string, priority: string, waitlist: string, details: string, paid: string }} Cutoffs
 */

/** When money was received: `paid_at`, or the event logged when a cancelled order was paid anyway. */
const MONEY_AT = `COALESCE(o.paid_at, (SELECT MIN(e.at) FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1))`;

const LAPSED = `(o.status IN ('expired', 'cancelled') AND ${MONEY_AT} IS NULL)`;

const DUE_ORDERS = `
  SELECT o.id FROM orders o
  WHERE o.redacted_at IS NULL AND (
    (${LAPSED} AND o.created_at < ?2)
    OR (${MONEY_AT} IS NOT NULL AND GREATEST(${MONEY_AT}, o.pickup_date) < ?3)
  )
  ORDER BY o.id LIMIT ?4`;

/**
 * Nothing else is held about the person a row belongs to, and they aren't signed in anywhere: for what an account
 * keeps beyond its orders, requests and signups. `?2` is now.
 * @param {string} key  A column.
 */
const NOTHING_ELSE = (
  key,
) => `NOT EXISTS (SELECT 1 FROM account_sessions s WHERE s.email_key = ${key} AND s.expires_at > ?2)
  AND NOT EXISTS (SELECT 1 FROM waitlist_entries e WHERE e.email_key = ${key})
  AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.email_key = ${key})
  AND NOT EXISTS (SELECT 1 FROM custom_requests r WHERE r.email_key = ${key})`;

const DUE_REQUESTS = `
  SELECT r.id FROM custom_requests r
  WHERE r.redacted_at IS NULL AND r.created_at < ?2
    AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.request_id = r.id AND o.redacted_at IS NULL AND NOT ${LAPSED})
  ORDER BY r.id LIMIT ?3`;

/**
 * Each table is marked first and blanked by the mark, in one transaction, so a payment that lands mid-run can't be
 * blanked by a decision made before it. Ledger rows go with their record: they hold the customer's address.
 * Priority-list entries and waitlist signups are deleted outright: nothing counts them once they're gone. Their
 * emails in the ledger go first, in the same batch, since they hold the address.
 * @param {Database} db @param {Cutoffs} cut @param {number} batch @param {Date} now
 * @returns {Promise<{ orders: number, requests: number, priority: number, waitlist: number, details: number, points: number }>}
 */
export async function redactDue(db, cut, batch, now) {
  const at = now.toISOString();
  const [markedOrders] = await db.batch([
    db
      .prepare(`UPDATE orders SET redacted_at = ?5 WHERE id IN (${DUE_ORDERS})`)
      .bind(PAID_AFTER_CANCEL, cut.unpaid, cut.paid, batch, at),
    db
      .prepare(
        `DELETE FROM notifications WHERE recipient <> 'telegram' AND kind <> 'release_pass'
           AND substr(ref, 1, 10) IN (SELECT id FROM orders WHERE redacted_at = ?1)`,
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
        `UPDATE orders SET name = '', email = '', phone = '', note = '', admin_note = '', client_key = NULL WHERE redacted_at = ?1`,
      )
      .bind(at),
  ]);
  const [markedRequests] = await db.batch([
    db
      .prepare(`UPDATE custom_requests SET redacted_at = ?4 WHERE id IN (${DUE_REQUESTS})`)
      .bind(PAID_AFTER_CANCEL, cut.request, batch, at),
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
  const old = "SELECT id FROM priority_list WHERE created_at < ?1 ORDER BY id LIMIT ?2";
  const [, priority] = await db.batch([
    db
      .prepare(`DELETE FROM notifications WHERE ${LIST_EMAIL} AND split_part(ref, '~', 1) IN (${old})`)
      .bind(cut.priority, batch),
    db.prepare(`DELETE FROM priority_list WHERE id IN (${old})`).bind(cut.priority, batch),
  ]);
  const due = `SELECT e.id FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id
    WHERE instant(w.closes_at) < instant(?1) ORDER BY e.id LIMIT ?2`;
  const [, waitlist] = await db.batch([
    db.prepare(`DELETE FROM notifications WHERE kind LIKE 'waitlist_%' AND ref IN (${due})`).bind(cut.waitlist, batch),
    db.prepare(`DELETE FROM waitlist_entries WHERE id IN (${due})`).bind(cut.waitlist, batch),
  ]);
  // What an account keeps goes last, once nothing it belongs to is left and nobody is signed in to it.
  const [details, points, occasions, accounts] = await db.batch([
    db
      .prepare(
        `DELETE FROM account_profiles WHERE email_key IN (SELECT p.email_key FROM account_profiles p
           WHERE p.updated_at < ?1 AND ${NOTHING_ELSE("p.email_key")} ORDER BY p.email_key LIMIT ?3)`,
      )
      .bind(cut.details, at, batch),
    db
      .prepare(
        `DELETE FROM points_ledger WHERE email_key IN (
           SELECT p.email_key FROM (SELECT email_key FROM points_ledger GROUP BY email_key HAVING MAX(at) < ?1) AS p
           WHERE ${NOTHING_ELSE("p.email_key")} ORDER BY p.email_key LIMIT ?3)`,
      )
      .bind(cut.details, at, batch),
    db
      .prepare(
        `DELETE FROM occasions WHERE email_key IN (SELECT p.email_key FROM occasions p
           WHERE p.created_at < ?1 AND ${NOTHING_ELSE("p.email_key")} ORDER BY p.email_key LIMIT ?3)`,
      )
      .bind(cut.details, at, batch),
    db
      .prepare(
        `DELETE FROM accounts WHERE email_key IN (SELECT p.email_key FROM accounts p
           WHERE p.seen_at < ?1 AND ${NOTHING_ELSE("p.email_key")} ORDER BY p.email_key LIMIT ?3)`,
      )
      .bind(cut.details, at, batch),
    // The link to stop emails about pop-ups, once what they agreed on is gone, and then the emails that carried it.
    db.prepare(
      `DELETE FROM news_links l WHERE NOT EXISTS (SELECT 1 FROM account_profiles p WHERE p.email_key = l.email_key)
         AND NOT EXISTS (SELECT 1 FROM waitlist_entries e WHERE e.email_key = l.email_key)`,
    ),
    db.prepare(
      `DELETE FROM notifications n WHERE (n.kind IN ('popup_news', 'popup_news_off')
           OR (n.kind = 'waitlist_failed' AND starts_with(n.recipient, 'popup_news')))
         AND NOT EXISTS (SELECT 1 FROM news_links l WHERE l.id = split_part(n.ref, '~', 1))`,
    ),
    db.prepare("DELETE FROM removed_birthdays WHERE instant(removed_at) < instant(?) - interval '366 days'").bind(at),
    // The reminders sent about a day that is gone.
    db.prepare(
      `DELETE FROM notifications n WHERE (n.kind = 'occasion' OR (n.kind = 'waitlist_failed' AND starts_with(n.recipient, 'occasion~')))
         AND NOT EXISTS (SELECT 1 FROM occasions o WHERE o.id = split_part(n.ref, '~', 1))`,
    ),
  ]);
  return {
    points: points.meta.changes,
    details: details.meta.changes + occasions.meta.changes + accounts.meta.changes,
    orders: markedOrders?.meta.changes ?? 0,
    requests: markedRequests?.meta.changes ?? 0,
    priority: priority?.meta.changes ?? 0,
    waitlist: waitlist?.meta.changes ?? 0,
  };
}
