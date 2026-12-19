// @ts-check
// What every query module shares: reading D1's untyped columns, and the SQL for a booking that holds capacity.

import { CONFIRMED } from "../domain/order.js";

/** @param {unknown} v */
export const text = (v) => (typeof v === "string" ? v : "");
/** @param {unknown} v */
export const nullable = (v) => (typeof v === "string" ? v : null);
/** @param {unknown} v */
export const num = (v) => (typeof v === "number" ? v : 0);
/** D1 batch results come back untyped. @param {{ results: unknown[] }} r */
export const rowsOf = (r) => /** @type {Record<string, unknown>[]} */ (r.results);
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
