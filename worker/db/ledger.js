// @ts-check
// What has been sent: each message is recorded before it goes, so it goes at most once.

/** @typedef {import("../database.js").Database} Database */

/**
 * @typedef {"confirmed" | "new_order" | "ready" | "cancelled" | "refunded" | "thank_you" | "request_received" | "new_request"
 *   | "quote" | "quote_reminder" | "reminder" | "digest" | "paid_after_cancel" | "ops" | "pass" | "popup_reminder"
 *   | "popup_changed" | "popup_cancelled" | "popup_thanks" | "pass_cancelled" | "popup_soldout" | "popup_cutoff" | "popup_late" | "order_changed"
 *   | "waitlist_joined" | "waitlist_resent" | "waitlist_invite" | "waitlist_nudge" | "waitlist_off" | "waitlist_regret"} Kind
 * `ref` starts with the order id for messages about an order (a change notice adds "~revision"); retention relies on it.
 * Waitlist messages use the signup's id, and retention deletes them with the signup.
 * @typedef {{ kind: Kind, ref: string, recipient: string }} Delivery
 */

/** Record a delivery. Returns false if it was already recorded, so the caller must not send. @param {Database} db @param {Delivery} d @param {Date} now */
export async function claim(db, d, now) {
  const { meta } = await db
    .prepare("INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(d.kind, d.ref, d.recipient, now.toISOString())
    .run();
  return meta.changes === 1;
}

/**
 * Forget a delivery, so a later run can try again. Returns whether it was recorded, so two callers forgetting the same
 * one can tell which of them did.
 * @param {Database} db @param {Delivery} d
 */
export async function release(db, d) {
  const { meta } = await db
    .prepare("DELETE FROM notifications WHERE kind = ? AND ref = ? AND recipient = ?")
    .bind(d.kind, d.ref, d.recipient)
    .run();
  return meta.changes === 1;
}

/**
 * The failed-email alerts `notifyOps` recorded as `email_failed:<what>:<order id>` since `since`, newest first, with
 * where each order stands now.
 * @param {Database} db @param {string} since @param {string} [orderId]  Just this order's.
 */
export async function failedEmailAlerts(db, since, orderId) {
  // 'email_failed:' is 13 characters and an order id 10, with a colon between what and the id.
  const { results } = await db
    .prepare(
      `SELECT o.id, o.name, o.status, o.closed_reason, o.pickup_date, substr(n.ref, 14, GREATEST(length(n.ref) - 24, 0)) AS what
       FROM notifications n JOIN orders o ON o.id = right(n.ref, 10)
       WHERE n.kind = 'ops' AND n.ref LIKE 'email_failed:%' AND n.sent_at >= ?1 AND (?2 = '' OR o.id = ?2)
       ORDER BY n.sent_at DESC LIMIT 40`,
    )
    .bind(since, orderId ?? "")
    .all();
  return results.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    status: String(r.status),
    closedReason: typeof r.closed_reason === "string" ? r.closed_reason : null,
    pickupDate: String(r.pickup_date),
    what: typeof r.what === "string" ? r.what : "",
  }));
}
