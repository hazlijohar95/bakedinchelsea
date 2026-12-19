// @ts-check
// What has been sent. These queries live here rather than in db.js only because db.js belongs to another branch.

/**
 * @typedef {"confirmed" | "new_order" | "ready" | "cancelled" | "thank_you" | "request_received" | "new_request"
 *   | "quote" | "quote_reminder" | "reminder" | "digest" | "paid_after_cancel" | "ops" | "pass" | "popup_reminder"
 *   | "popup_changed" | "popup_cancelled" | "pass_cancelled" | "popup_soldout" | "popup_cutoff" | "popup_late" | "order_changed"
 *   | "waitlist_joined" | "waitlist_resent" | "waitlist_invite" | "waitlist_nudge" | "waitlist_regret"} Kind
 * `ref` starts with the order id for messages about an order (a change notice adds "~revision"); retention relies on it.
 * Waitlist messages use the signup's id, and retention deletes them with the signup.
 * @typedef {{ kind: Kind, ref: string, recipient: string }} Delivery
 */

/** Record a delivery. Returns false if it was already recorded, so the caller must not send. @param {D1Database} db @param {Delivery} d @param {Date} now */
export async function claim(db, d, now) {
  const { meta } = await db
    .prepare("INSERT OR IGNORE INTO notifications (kind, ref, recipient, sent_at) VALUES (?, ?, ?, ?)")
    .bind(d.kind, d.ref, d.recipient, now.toISOString())
    .run();
  return meta.changes === 1;
}

/**
 * Forget a delivery, so a later run can try again. Returns whether it was recorded, so two callers forgetting the same
 * one can tell which of them did.
 * @param {D1Database} db @param {Delivery} d
 */
export async function release(db, d) {
  const { meta } = await db
    .prepare("DELETE FROM notifications WHERE kind = ? AND ref = ? AND recipient = ?")
    .bind(d.kind, d.ref, d.recipient)
    .run();
  return meta.changes === 1;
}
