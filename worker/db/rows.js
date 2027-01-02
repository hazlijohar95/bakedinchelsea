// @ts-check
// What every query module shares: reading untyped columns, and the SQL for a booking that holds capacity.

import { CONFIRMED } from "../domain/order.js";

/** @param {unknown} v */
export const text = (v) => (typeof v === "string" ? v : "");
/** @param {unknown} v */
export const nullable = (v) => (typeof v === "string" ? v : null);
/** @param {unknown} v */
export const num = (v) => (typeof v === "number" ? v : 0);
/** @param {{ results: Record<string, unknown>[] }} r */
export const rowsOf = (r) => r.results;
/** @param {unknown} v */
export const record = (v) => (v !== null && typeof v === "object" ? /** @type {Record<string, unknown>} */ (v) : {});

/** @param {unknown} v @returns {unknown[]} */
export function jsonList(v) {
  try {
    const parsed = JSON.parse(text(v));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const CONFIRMED_SQL = CONFIRMED.map((s) => `'${s}'`).join(", ");

/** An order that holds capacity: confirmed, or unpaid within its hold. The next `?` must be bound to now. */
export const HOLDING = `(status IN (${CONFIRMED_SQL}) OR (status = 'pending_payment' AND hold_until > ?))`;

/**
 * The same test for a table alias, with now bound to `?1`. A pass holds stock the way an order holds a day.
 * @param {string} alias
 */
export const holding = (alias) =>
  `(${alias}.status IN (${CONFIRMED_SQL}) OR (${alias}.status = 'pending_payment' AND ${alias}.hold_until > ?1))`;

/**
 * An unpaid checkout, for the open-checkout queries: whether it is the buyer's own, which a new one replaces, and when
 * it began. Only its secret makes it theirs: an email and a phone are no secret, and a phone company puts strangers on
 * one network. `?1` now, `?2` the network, `?3` and `?4` the secret and id it was opened with.
 */
export const OWN_CHECKOUT = `id, payment_id, (id = ?4 AND access_key = ?3) AS own,
  (SELECT MIN(e.at) FROM order_events e WHERE e.order_id = orders.id) AS began`;

/** Which rows `OWN_CHECKOUT` reads: open checkouts of this network, or the one named by its secret. */
export const OPEN_CHECKOUT = `status = 'pending_payment' AND hold_until > ?1
  AND (client_key IS NOT DISTINCT FROM ?2::text OR (id = ?4 AND access_key = ?3))`;

/**
 * Leaves out the unpaid checkouts a new one replaces. One paid in the meantime still counts.
 * @param {string} alias @param {string} ids  The placeholder holding their ids as JSON.
 */
export const notReplaced = (alias, ids) =>
  `NOT (${alias}.status = 'pending_payment' AND ${alias}.id IN (SELECT jsonb_array_elements_text(${ids}::jsonb)))`;

/**
 * When a new checkout began: with the first one it replaces, or now. The first line of its history.
 * @param {string} ids @param {string} at
 */
export const beganAt = (ids, at) => `LEAST(${at}::text, (SELECT MIN(e.at) FROM order_events e
  WHERE e.order_id IN (SELECT jsonb_array_elements_text(${ids}::jsonb))))`;

/**
 * An UPDATE of one order, and the line it leaves in the order's history: written only if the update found the order, so
 * the two can't disagree. The update's values come first, then the event's `at`, `status` and `actor`.
 * @param {string} update
 */
export const withEvent = (update) => `WITH moved AS (${update} RETURNING id)
  INSERT INTO order_events (order_id, at, status, actor) SELECT id, ?, ?, ? FROM moved`;

/** Each pass bought from the slices opened to the whole waitlist at once, and whose link it was. */
const RELEASE_PASSES = "FROM notifications rp WHERE rp.kind = 'release_pass'";
/** Whether a pass is one of those. insertPassIfRoom records it with the pass. @param {string} alias  The orders alias. */
export const released = (alias) => `${alias}.id IN (SELECT rp.ref ${RELEASE_PASSES})`;
/** The same, by this signup's link. @param {string} alias @param {string} entry  The SQL for the signup's id. */
export const releasedTo = (alias, entry) =>
  `(${alias}.id, ${entry}) IN (SELECT rp.ref, rp.recipient ${RELEASE_PASSES})`;

/**
 * A pass that used a hand-written place on the priority list, not a waitlist invitation. One whose place was removed
 * since still counts as the list's.
 * @param {string} alias  The orders alias.
 */
export const onList = (alias) => `(${alias}.priority_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM priority_list pl WHERE pl.id = ${alias}.priority_id AND pl.waitlist_entry_id IS NOT NULL))`;
