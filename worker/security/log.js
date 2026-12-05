// @ts-check
// One JSON line per operational event, so Workers Logs can filter on `event`. Fields are limited to identifiers:
// an order id or purchase id is fine, a customer's name, email or phone never is.

/**
 * @typedef {"order_placed" | "payment_confirmed" | "payment_callback_failed" | "hold_expired" | "email_failed"
 *   | "rate_limited" | "rate_limit_unavailable" | "turnstile_rejected" | "turnstile_unavailable" | "request_failed"
 *   | "health_failed" | "payment_reconciled" | "chip_unreachable" | "chip_cancel_failed" | "cron_failed"
 *   | "ops_alert_failed"} EventName
 *
 * @typedef {object} EventFields
 * @property {string} [orderId]
 * @property {string} [purchaseId]
 * @property {string} [ref]  email_failed: the order id, custom request id or digest date the message belongs to.
 * @property {string} [path]
 * @property {number} [status]
 * @property {string} [limiter]
 * @property {boolean} [late]  payment_confirmed: paid after the hold lapsed, so the day may be over capacity.
 * @property {string} [error]  An error's name, never its message.
 * @property {string} [where]  Stack frames without the message.
 */

/** @param {EventName} event @param {EventFields} [fields] */
export function logEvent(event, fields = {}) {
  console.log(JSON.stringify({ event, ...fields }));
}
