// @ts-check
// What has been sent: each message is recorded before it goes, so it goes at most once.

/** @typedef {import("../database.js").Database} Database */

/**
 * @typedef {"confirmed" | "new_order" | "ready" | "cancelled" | "refunded" | "thank_you" | "request_received" | "new_request"
 *   | "quote" | "quote_reminder" | "reminder" | "digest" | "paid_after_cancel" | "ops" | "pass" | "popup_reminder"
 *   | "popup_changed" | "popup_cancelled" | "popup_thanks" | "pass_cancelled" | "popup_soldout" | "popup_cutoff" | "popup_late" | "popup_alike" | "order_changed"
 *   | "waitlist_joined" | "waitlist_invite" | "waitlist_release" | "waitlist_again" | "waitlist_turn" | "waitlist_nudge" | "waitlist_off" | "waitlist_regret" | "waitlist_full"
 *   | "account_code" | "occasion" | "priority_start" | "priority_open" | "priority_turn" | "priority_ending" | "priority_last" | "priority_off"
 *   | "news_start" | "popup_news" | "popup_news_off"} Kind
 * `ref` starts with the order id for messages about an order (a change notice adds "~revision", a reminder "~<the day it
 * is for>"); retention relies on it.
 * Waitlist messages use the signup's id, and retention deletes them with the signup.
 * An occasion reminder uses `<occasion id>~<its date this year>`, and goes when the occasion does.
 * A sign-in code uses the hash that names it (db/accounts.js), and goes after a day.
 * Priority-list messages use `<entry id>~<pop-up id>`, and go when the entry does.
 * News of a pop-up uses `<the reader's link id>~<pop-up id>`, and goes when the link does (db/news.js).
 * Seven more kinds are records rather than messages: "waitlist_failed" (see recordFailure), "signin" (db/sessions.js),
 * "priority_start" and "news_start", which say Marina has started a pop-up's emails to the priority list, or to
 * everyone who asked to hear (see db/priority.js and db/news.js), "rounds_start" and "rounds_open", a pop-up's
 * automatic invitations (see db/popups.js), and "release_pass", a pass bought from the slices opened to the whole
 * waitlist at once, whose recipient is the signup's id (see insertPassIfRoom in db/passes.js).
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
 * Record many deliveries of one kind at once. Returns the refs recorded now: the rest had been already, so the caller
 * must not send those.
 * @param {Database} db @param {Kind} kind @param {{ ref: string, recipient: string }[]} all @param {Date} now
 * @returns {Promise<Set<string>>}
 */
export async function claimAll(db, kind, all, now) {
  const { results } = await db
    .prepare(
      `INSERT INTO notifications (kind, ref, recipient, sent_at)
       SELECT ?1, j.d ->> 'ref', j.d ->> 'recipient', ?3 FROM jsonb_array_elements(?2::jsonb) AS j (d)
       ON CONFLICT DO NOTHING RETURNING ref`,
    )
    .bind(kind, JSON.stringify(all), now.toISOString())
    .all();
  return new Set(results.map((r) => String(r.ref)));
}

/** Forget those again, so a later run can send them. @param {Database} db @param {Kind} kind @param {string[]} refs */
export async function releaseAll(db, kind, refs) {
  await db
    .prepare("DELETE FROM notifications WHERE kind = ? AND ref IN (SELECT jsonb_array_elements_text(?::jsonb))")
    .bind(kind, JSON.stringify(refs))
    .run();
}

/** Whether a message about something has gone, or is going now. @param {Database} db @param {Kind} kind @param {string} ref */
export async function wasSent(db, kind, ref) {
  const row = await db
    .prepare("SELECT 1 AS sent FROM notifications WHERE kind = ? AND ref = ? LIMIT 1")
    .bind(kind, ref)
    .first();
  return row !== null;
}

/** When a message about something last went, or null. @param {Database} db @param {Kind} kind @param {string} ref @returns {Promise<string | null>} */
export async function sentAt(db, kind, ref) {
  const row = await db
    .prepare("SELECT MAX(sent_at) AS at FROM notifications WHERE kind = ? AND ref = ?")
    .bind(kind, ref)
    .first();
  return typeof row?.at === "string" ? row.at : null;
}

/** The start of the last 24 hours, over which the email limits are counted. @param {Date} now */
const dayBefore = (now) => new Date(now.getTime() - 24 * 60 * 60_000).toISOString();

/**
 * Record a delivery like `claim`, but only while its limits for the last 24 hours have room: `total` emails of these
 * `kinds` to anyone, and `each` to one mailbox, however its address was written: "+tags" and Gmail's dots don't make
 * another. The day's emails are limited, so what a stranger can set off with a form must never use them up. Returns
 * false when it must not be sent.
 * @param {Database} db @param {Delivery} d @param {{ kinds: Kind[], total: number, each: number }} limit @param {Date} now
 */
export async function claimWithin(db, d, limit, now) {
  const { meta } = await db
    .prepare(
      `INSERT INTO notifications (kind, ref, recipient, sent_at)
       SELECT ?1, ?2, ?3, ?4 FROM (
         SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE person_key(recipient) = person_key(?3)) AS same FROM notifications
         WHERE kind IN (SELECT jsonb_array_elements_text(?5::jsonb)) AND recipient <> 'telegram' AND sent_at > ?6) AS sent
       WHERE sent.total < ?7::int AND sent.same < ?8::int
       ON CONFLICT DO NOTHING`,
    )
    .bind(
      d.kind,
      d.ref,
      d.recipient,
      now.toISOString(),
      JSON.stringify(limit.kinds),
      dayBefore(now),
      limit.total,
      limit.each,
    )
    .run();
  return meta.changes === 1;
}

/** Emails of these kinds sent in the last 24 hours, as `claimWithin` counts them. @param {Database} db @param {Kind[]} kinds @param {Date} now */
export async function emailsSent(db, kinds, now) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM notifications WHERE kind IN (SELECT jsonb_array_elements_text(?::jsonb))
         AND recipient <> 'telegram' AND sent_at > ?`,
    )
    .bind(JSON.stringify(kinds), dayBefore(now))
    .first();
  return typeof row?.n === "number" ? row.n : 0;
}

/** Telegram alerts of a kind sent in the last 24 hours. @param {Database} db @param {Kind} kind @param {Date} now */
export async function alertsSent(db, kind, now) {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = ? AND recipient = 'telegram' AND sent_at > ?")
    .bind(kind, dayBefore(now))
    .first();
  return typeof row?.n === "number" ? row.n : 0;
}

/**
 * Remember that a waitlist, priority-list or news email failed, so the cron waits before trying that address again (see `sendable`).
 * @param {Database} db @param {Kind} kind @param {string} ref @param {Date} now
 */
export async function recordFailure(db, kind, ref, now) {
  const at = now.toISOString();
  await db
    .prepare(
      "INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES ('waitlist_failed', ?, ?, ?) ON CONFLICT DO NOTHING",
    )
    .bind(ref, `${kind}~${at}`, at)
    .run();
}

/**
 * A waitlist email not waiting after a failure: 10 minutes after the first, then longer each time, up to a day. So an
 * address that never works can't keep its place at the front of a queue. `?1` is now.
 * @param {Kind} kind @param {string} ref  The SQL for the email's ref, such as the column holding the signup's id.
 */
export const sendable = (kind, ref) => `NOT EXISTS (
    SELECT 1 FROM notifications f WHERE f.kind = 'waitlist_failed' AND f.ref = ${ref} AND starts_with(f.recipient, '${kind}~')
    HAVING instant(MAX(f.sent_at)) + LEAST(COUNT(*) * COUNT(*) * 10 - 1, 1440) * interval '1 minute' > instant(?1))`;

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
