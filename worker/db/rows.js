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

const CONFIRMED_SQL = CONFIRMED.map((s) => `'${s}'`).join(", ");

/** An order that holds capacity: confirmed, or unpaid within its hold. The next `?` must be bound to now. */
export const HOLDING = `(status IN (${CONFIRMED_SQL}) OR (status = 'pending_payment' AND hold_until > ?))`;

/**
 * The same test for a table alias, with now bound to `?1`. A pass holds stock the way an order holds a day.
 * @param {string} alias
 */
export const holding = (alias) =>
  `(${alias}.status IN (${CONFIRMED_SQL}) OR (${alias}.status = 'pending_payment' AND ${alias}.hold_until > ?1))`;

/**
 * An UPDATE of one order, and the line it leaves in the order's history: written only if the update found the order, so
 * the two can't disagree. The update's values come first, then the event's `at`, `status` and `actor`.
 * @param {string} update
 */
export const withEvent = (update) => `WITH moved AS (${update} RETURNING id)
  INSERT INTO order_events (order_id, at, status, actor) SELECT id, ?, ?, ? FROM moved`;
