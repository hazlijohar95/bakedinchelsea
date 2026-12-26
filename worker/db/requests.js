// @ts-check
// Custom cake requests, and the quote orders made from them.

import { nullable, num, rowsOf, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/order.js").Status} Status */

/**
 * @typedef {object} CustomRequest
 * @property {string} id
 * @property {"new" | "quoted" | "declined"} status
 * @property {string} name
 * @property {string} email
 * @property {string} phone
 * @property {string} wantedDate
 * @property {string} servings
 * @property {string} flavour
 * @property {string} design
 * @property {string} budget
 * @property {string} createdAt
 * @property {string | null} orderId  Set once Marina has quoted it.
 *
 * A stored request with the latest order quoted from it, as the admin reads it back.
 * @typedef {CustomRequest & { quote: RequestQuote | null }} QuotedRequest
 *
 * @typedef {object} RequestQuote
 * @property {string} orderId
 * @property {Status} status
 * @property {string | null} paidAt
 * @property {string | null} holdUntil
 * @property {number} totalSen
 * @property {string} pickupDate
 * @property {string} pickupSlot
 * @property {string} description  The line the customer saw on the quote.
 */

/** @param {Record<string, unknown>} r @returns {QuotedRequest} */
function toRequest(r) {
  const status = r.status === "quoted" || r.status === "declined" ? r.status : "new";
  return {
    id: text(r.id),
    status,
    name: text(r.name),
    email: text(r.email),
    phone: text(r.phone),
    wantedDate: text(r.wanted_date),
    servings: text(r.servings),
    flavour: text(r.flavour),
    design: text(r.design),
    budget: text(r.budget),
    createdAt: text(r.created_at),
    orderId: nullable(r.order_id),
    quote:
      typeof r.order_id === "string"
        ? {
            orderId: r.order_id,
            status: /** @type {Status} */ (text(r.order_status)),
            paidAt: nullable(r.order_paid_at),
            holdUntil: nullable(r.order_hold_until),
            totalSen: num(r.order_total_sen),
            pickupDate: text(r.order_pickup_date),
            pickupSlot: text(r.order_pickup_slot),
            description: text(r.order_description),
          }
        : null,
  };
}

/** @param {Database} db @param {Omit<CustomRequest, "status" | "orderId">} r */
export async function insertRequest(db, r) {
  await db
    .prepare(
      `INSERT INTO custom_requests (id, status, name, email, phone, wanted_date, servings, flavour, design, budget, created_at)
       VALUES (?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(r.id, r.name, r.email, r.phone, r.wantedDate, r.servings, r.flavour, r.design, r.budget, r.createdAt)
    .run();
}

/** Each request with its latest quote. The inner lookup is a search of orders_by_request, not a scan of orders. */
const REQUEST_SELECT = `SELECT r.*, q.id AS order_id, q.status AS order_status, q.paid_at AS order_paid_at,
    q.hold_until AS order_hold_until, q.total_sen AS order_total_sen, q.pickup_date AS order_pickup_date,
    q.pickup_slot AS order_pickup_slot,
    (SELECT i.name FROM order_items i WHERE i.order_id = q.id ORDER BY i.line LIMIT 1) AS order_description
  FROM custom_requests r
  LEFT JOIN orders q ON q.id = (SELECT o.id FROM orders o WHERE o.request_id = r.id ORDER BY o.created_at DESC LIMIT 1)`;

/**
 * Requests still to quote: new, or quoted and not paid in time. The SQL twin of quoteState in admin/requests.js.
 * @param {string} now  A placeholder.
 */
const toQuote = (now) => `(r.status = 'new' OR (r.status <> 'declined' AND (q.id IS NULL
  OR (q.paid_at IS NULL AND NOT (q.status = 'pending_payment' AND COALESCE(q.hold_until, '') > ${now})))))`;

/**
 * A page of each half of the list: requests to quote, the soonest wanted first, and those answered, the newest first.
 * They are read apart, so however many arrive, none waiting for a quote drops off the end.
 * @param {Database} db @param {Date} now
 * @param {{ limit: number, toQuoteFrom: number, answeredFrom: number }} page
 */
export async function listRequests(db, now, { limit, toQuoteFrom, answeredFrom }) {
  const at = now.toISOString();
  const [waiting, answered] = await db.batch([
    db
      .prepare(
        `${REQUEST_SELECT} WHERE ${toQuote("?1")}
         ORDER BY CASE WHEN r.wanted_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN r.wanted_date ELSE '9999' END, r.created_at, r.id
         LIMIT ?2 OFFSET ?3`,
      )
      .bind(at, limit + 1, toQuoteFrom),
    db
      .prepare(`${REQUEST_SELECT} WHERE NOT ${toQuote("?1")} ORDER BY r.created_at DESC, r.id LIMIT ?2 OFFSET ?3`)
      .bind(at, limit + 1, answeredFrom),
  ]);
  const page = (/** @type {typeof waiting} */ result) => {
    const rows = rowsOf(result);
    return { requests: rows.slice(0, limit).map(toRequest), more: rows.length > limit };
  };
  return { toQuote: page(waiting), answered: page(answered) };
}

/** The newest requests in one state. @param {Database} db @param {"new" | "quoted" | "declined"} status @param {number} limit */
export async function latestRequests(db, status, limit) {
  const { results } = await db
    .prepare(`${REQUEST_SELECT} WHERE r.status = ? ORDER BY r.created_at DESC LIMIT ?`)
    .bind(status, limit)
    .all();
  return results.map(toRequest);
}

/** Requests still waiting for a quote. @param {Database} db @returns {Promise<number>} */
export async function countNewRequests(db) {
  const n = await db.prepare("SELECT COUNT(*) AS n FROM custom_requests WHERE status = 'new'").first("n");
  return Number(n ?? 0);
}

/** @param {Database} db @param {string} id */
export async function getRequest(db, id) {
  const row = await db.prepare(`${REQUEST_SELECT} WHERE r.id = ?`).bind(id).first();
  return row ? toRequest(row) : null;
}

/**
 * Mark a request quoted. A new or declined request can be quoted, and so can one whose every quote lapsed unpaid.
 * Returns false while a quote is paid or still payable, so a double-submitted quote stops here. A quoted request
 * with no order yet is mid-quote, so it is refused too. The new quote's own order, already inserted, is left out
 * of both checks: any other live order means another quote won.
 * @param {Database} db @param {string} id @param {string} orderId @param {Date} [now]
 */
export async function claimRequest(db, id, orderId, now = new Date()) {
  const { meta } = await db
    .prepare(
      `UPDATE custom_requests SET status = 'quoted' WHERE id = ?1 AND (status IN ('new', 'declined') OR (
         EXISTS (SELECT 1 FROM orders o WHERE o.request_id = ?1 AND o.id <> ?3) AND NOT EXISTS (
           SELECT 1 FROM orders o WHERE o.request_id = ?1 AND o.id <> ?3
             AND (o.paid_at IS NOT NULL OR (o.status = 'pending_payment' AND o.hold_until > ?2)))))`,
    )
    .bind(id, now.toISOString(), orderId)
    .run();
  return meta.changes === 1;
}

/**
 * Remove a quote's order that lost the claim, before any payment link or email existed, so it never reads as the
 * request's latest quote. Only an unpaid order with no CHIP purchase can go.
 * @param {Database} db @param {string} id
 */
export async function discardUnsentOrder(db, id) {
  const unsent = "SELECT id FROM orders WHERE id = ?1 AND status = 'pending_payment' AND payment_id IS NULL";
  await db.batch([
    db.prepare(`DELETE FROM order_items WHERE order_id IN (${unsent})`).bind(id),
    db.prepare(`DELETE FROM order_events WHERE order_id IN (${unsent})`).bind(id),
    db.prepare(`DELETE FROM orders WHERE id IN (${unsent})`).bind(id),
  ]);
}

/** @param {Database} db @param {string} id @param {"new" | "quoted" | "declined"} status */
export async function setRequestStatus(db, id, status) {
  await db.prepare("UPDATE custom_requests SET status = ? WHERE id = ?").bind(status, id).run();
}
