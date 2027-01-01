// @ts-check
// One JSON line per operational event, so Workers Logs can filter on `event`. Fields are limited to identifiers:
// an order id or purchase id is fine, a customer's name, email or phone never is.

/**
 * @typedef {"order_placed" | "payment_confirmed" | "payment_callback_failed" | "hold_expired" | "email_failed"
 *   | "rate_limited" | "rate_limit_unavailable" | "turnstile_rejected" | "turnstile_unavailable" | "request_failed"
 *   | "health_failed" | "payment_reconciled" | "chip_unreachable" | "chip_cancel_failed" | "chip_refund_failed" | "cron_failed"
 *   | "ops_alert_failed" | "payment_check_failed" | "payment_notice_failed" | "payment_not_opened" | "personal_data_removed" | "waitlist_trap" | "website_unknown"
 *   | "points_expired" | "code_limit_reached" | "browser_error" | "bounces_unknown"} EventName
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
 * @property {string} [job]  cron_failed: which scheduled job.
 * @property {number} [orders]  personal_data_removed: how many orders were blanked.
 * @property {number} [requests]  personal_data_removed: how many custom requests were blanked.
 * @property {number} [priority]  personal_data_removed: how many priority-list entries were deleted.
 * @property {number} [waitlist]  personal_data_removed: how many waitlist signups were deleted.
 * @property {number} [points]  personal_data_removed: how many lines of points history were deleted.
 * @property {number} [people]  points_expired: how many people's points ran out.
 */

/** @param {EventName} event @param {EventFields} [fields] */
export function logEvent(event, fields = {}) {
  console.log(JSON.stringify({ event, ...fields }));
}

/** Error names and code locations only: messages can carry customer details echoed back by CHIP. @param {unknown} error */
export const errorName = (error) => (error instanceof Error ? error.name : typeof error);

/** @param {unknown} error */
export const errorFrames = (error) =>
  error instanceof Error && error.stack
    ? error.stack
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("at "))
        .slice(0, 5)
        .join(" | ")
    : "";
