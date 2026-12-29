// @ts-check
// Customers' accounts: the codes that sign them in, the devices signed in, and what an account shows. Only hashes of
// the secrets are stored; account/session.js makes the secrets and sets how long each lasts. An account is every record
// with the same email key, as in customers.js, so signing up or buying is all it takes to have one.

import { emailKeySql } from "./customers.js";
import { CONFIRMED_SQL, nullable, num, rowsOf, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/order.js").OrderKind} OrderKind */
/** @typedef {import("../domain/order.js").Status} Status */

// ---- Signing in ----

/**
 * Store a code unless the address was sent one too recently: since `gapFrom`, or, once it has had `busyAfter` of them
 * since `dayFrom`, since `busyGapFrom`. Returns whether it was stored.
 * @param {Database} db
 * @param {{ idHash: string, codeHash: string, email: string, emailKey: string, at: string, expiresAt: string,
 *   gapFrom: string, busyAfter: number, busyGapFrom: string, dayFrom: string }} c
 */
export async function insertCode(db, c) {
  const { meta } = await db
    .prepare(
      `INSERT INTO account_codes (id_hash, code_hash, email, email_key, sent_at, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6 FROM (
         SELECT COALESCE(MAX(sent_at), '') AS last, COUNT(*) AS sent FROM account_codes
         WHERE email_key = ?4 AND sent_at > ?7) AS day
       WHERE day.last <= ?8 AND (day.sent < ?9::int OR day.last <= ?10)`,
    )
    .bind(
      c.idHash,
      c.codeHash,
      c.email,
      c.emailKey,
      c.at,
      c.expiresAt,
      c.dayFrom,
      c.gapFrom,
      c.busyAfter,
      c.busyGapFrom,
    )
    .run();
  return meta.changes === 1;
}

/** A code whose email didn't go, so asking again needn't wait. @param {Database} db @param {string} idHash */
export async function deleteCode(db, idHash) {
  await db.prepare("DELETE FROM account_codes WHERE id_hash = ?").bind(idHash).run();
}

/** Where a browser's code was sent, or null once it is used or forgotten. @param {Database} db @param {string} idHash */
export async function codeSentTo(db, idHash) {
  const row = await db
    .prepare("SELECT email FROM account_codes WHERE id_hash = ? AND used_at IS NULL")
    .bind(idHash)
    .first();
  return row ? text(row.email) : null;
}

/**
 * Try a code: one statement counts the try and, if it's right, uses the code up, so guesses sent together can't get
 * past `maxTries`. "over" means it has expired, been used or been tried too often, and only a new one will do.
 * @param {Database} db @param {string} idHash @param {string} codeHash @param {string} at @param {number} maxTries
 * @returns {Promise<{ email: string, emailKey: string } | "wrong" | "over">}
 */
export async function tryCode(db, idHash, codeHash, at, maxTries) {
  const row = await db
    .prepare(
      `UPDATE account_codes SET tries = tries + 1, used_at = CASE WHEN code_hash = ?2 THEN ?3 END
       WHERE id_hash = ?1 AND used_at IS NULL AND tries < ?4::int AND expires_at > ?3
       RETURNING email, email_key, used_at, tries`,
    )
    .bind(idHash, codeHash, at, maxTries)
    .first();
  if (!row) return "over";
  if (row.used_at) return { email: text(row.email), emailKey: text(row.email_key) };
  return num(row.tries) < maxTries ? "wrong" : "over";
}

/**
 * Sign a device in. The code reached the address, so it also confirms every waitlist signup made with it.
 * @param {Database} db @param {{ idHash: string, email: string, emailKey: string, expiresAt: string }} s @param {string} at
 */
export async function insertSession(db, s, at) {
  await db.batch([
    db
      .prepare("INSERT INTO account_sessions (id_hash, email, email_key, expires_at) VALUES (?, ?, ?, ?)")
      .bind(s.idHash, s.email, s.emailKey, s.expiresAt),
    db
      .prepare("UPDATE waitlist_entries SET confirmed_at = ? WHERE email_key = ? AND confirmed_at IS NULL")
      .bind(at, s.emailKey),
  ]);
}

/** A session still live at `at`. @param {Database} db @param {string} idHash @param {string} at */
export async function findSession(db, idHash, at) {
  const row = await db
    .prepare("SELECT email, email_key, expires_at FROM account_sessions WHERE id_hash = ? AND expires_at > ?")
    .bind(idHash, at)
    .first();
  return row ? { email: text(row.email), emailKey: text(row.email_key), expiresAt: text(row.expires_at) } : null;
}

/** @param {Database} db @param {string} idHash @param {string} expiresAt */
export async function extendSession(db, idHash, expiresAt) {
  await db.prepare("UPDATE account_sessions SET expires_at = ? WHERE id_hash = ?").bind(expiresAt, idHash).run();
}

/** @param {Database} db @param {string} idHash */
export async function deleteSession(db, idHash) {
  await db.prepare("DELETE FROM account_sessions WHERE id_hash = ?").bind(idHash).run();
}

/** @param {Database} db @param {string} at @param {string} dayFrom  Codes sent before this no longer count towards the day's. */
export async function purgeSignIns(db, at, dayFrom) {
  await db.batch([
    db.prepare("DELETE FROM account_codes WHERE sent_at <= ?").bind(dayFrom),
    db.prepare("DELETE FROM account_sessions WHERE expires_at <= ?").bind(at),
    db.prepare("DELETE FROM notifications WHERE kind = 'account_code' AND sent_at <= ?").bind(dayFrom),
  ]);
}

// ---- What an account shows ----

/**
 * @typedef {object} AccountSignup
 * @property {string} id
 * @property {string} code
 * @property {string} accessKey
 * @property {string} name
 * @property {string} phone
 * @property {boolean} declined  The "not this time" email has gone. Until it does, Marina can still change her mind.
 * @property {string | null} invitedTo  The pop-up they're invited to.
 * @property {{ id: string, title: string, opensAt: string, closesAt: string, popupId: string | null,
 *   popupOver: boolean }} waitlist  `popupOver`: its pop-up was cancelled, or has been.
 *
 * @typedef {object} AccountOrder  A cake order or a pop-up pass, paid for or still held for them to pay.
 * @property {string} id
 * @property {string} accessKey
 * @property {OrderKind} kind
 * @property {Status} status
 * @property {boolean} noShow
 * @property {string} name
 * @property {string} phone
 * @property {string} pickupDate
 * @property {string} windowId
 * @property {number} count  Cakes, or slices.
 * @property {number} totalSen
 * @property {string | null} holdUntil
 * @property {string | null} paidAt
 * @property {boolean} refunded  Its money was sent back, all or some of it.
 * @property {number | null} refundedSen  How much, where it's known.
 * @property {string} what  "2 × Black Forest, 1 × The Vamp"
 * @property {{ id: string, title: string, venue: string, startsAt: string, endsAt: string,
 *   windowMinutes: 0 | 15 | 20, status: import("../domain/popup.js").PopupStatus } | null} popup
 *
 * @typedef {{ signups: AccountSignup[], orders: AccountOrder[], placeId: string | null }} AccountRecords
 *   `placeId`: their unused place on the hand-written priority list.
 */

/**
 * Everything an account shows, newest first. Only for a session: it holds the keys that open passes and invitations.
 * @param {Database} db @param {string} emailKey @param {Date} now @returns {Promise<AccountRecords>}
 */
export async function recordsOfAccount(db, emailKey, now) {
  const [signups, orders, places] = await db.batch([
    db
      .prepare(
        `SELECT e.id, e.code, e.access_key, e.name, e.phone, i.popup_id AS invited_to,
           EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_regret' AND n.ref = e.id) AS declined,
           w.id AS waitlist_id, w.title, w.opens_at, w.closes_at, w.popup_id, p.status AS popup_status, p.ends_at
         FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id LEFT JOIN popups p ON p.id = w.popup_id
         LEFT JOIN priority_list i ON i.waitlist_entry_id = e.id
         WHERE e.email_key = ? ORDER BY instant(w.opens_at) DESC`,
      )
      .bind(emailKey),
    db
      .prepare(
        `SELECT o.*, p.title AS popup_title, p.venue, p.starts_at, p.ends_at, p.window_minutes, p.status AS popup_status,
           EXISTS (SELECT 1 FROM order_events v WHERE v.order_id = o.id AND v.status = 'refunded') AS refunded,
           (SELECT string_agg(i.qty || ' × ' || i.name, ', ' ORDER BY i.line) FROM order_items i WHERE i.order_id = o.id) AS what
         FROM orders o LEFT JOIN popups p ON p.id = o.popup_id
         WHERE o.email <> '' AND ${emailKeySql("o.email")} = ?1 AND (o.paid_at IS NOT NULL
           OR o.status IN (${CONFIRMED_SQL}) OR (o.status = 'pending_payment' AND o.hold_until > ?2))
         ORDER BY o.created_at DESC`,
      )
      .bind(emailKey, now.toISOString()),
    db
      .prepare(
        `SELECT e.id FROM priority_list e WHERE e.waitlist_entry_id IS NULL AND e.email_key = ?1
           AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = e.id
             AND (o.status IN (${CONFIRMED_SQL}) OR (o.status = 'pending_payment' AND o.hold_until > ?2)))
         ORDER BY e.position LIMIT 1`,
      )
      .bind(emailKey, now.toISOString()),
  ]);
  return {
    signups: rowsOf(signups).map((r) => ({
      id: text(r.id),
      code: text(r.code),
      accessKey: text(r.access_key),
      name: text(r.name),
      phone: text(r.phone),
      declined: r.declined === 1,
      invitedTo: nullable(r.invited_to),
      waitlist: {
        id: text(r.waitlist_id),
        title: text(r.title),
        opensAt: text(r.opens_at),
        closesAt: text(r.closes_at),
        popupId: nullable(r.popup_id),
        popupOver: r.popup_status === "cancelled" || Date.parse(text(r.ends_at)) <= now.getTime(),
      },
    })),
    orders: rowsOf(orders).map((r) => ({
      id: text(r.id),
      accessKey: text(r.access_key),
      kind: r.kind === "custom" || r.kind === "popup" ? r.kind : "menu",
      status: /** @type {Status} */ (text(r.status)),
      noShow: r.closed_reason === "no_show",
      name: text(r.name),
      phone: text(r.phone),
      pickupDate: text(r.pickup_date),
      windowId: text(r.pickup_slot),
      count: num(r.cakes),
      totalSen: num(r.total_sen),
      holdUntil: nullable(r.hold_until),
      paidAt: nullable(r.paid_at),
      refunded: r.refunded === 1,
      refundedSen: r.refunded_sen === null ? null : num(r.refunded_sen),
      what: text(r.what),
      popup: r.popup_id
        ? {
            id: text(r.popup_id),
            title: text(r.popup_title),
            startsAt: text(r.starts_at),
            endsAt: text(r.ends_at),
            venue: text(r.venue),
            windowMinutes: r.window_minutes === 15 || r.window_minutes === 20 ? r.window_minutes : 0,
            status: r.popup_status === "published" || r.popup_status === "cancelled" ? r.popup_status : "draft",
          }
        : null,
    })),
    placeId: nullable(rowsOf(places)[0]?.id),
  };
}

/**
 * A person's signup on a waitlist, as the values that let its owner change it (joinWaitlist), or null.
 * @param {Database} db @param {string} emailKey @param {string} waitlistId
 */
export async function signupLink(db, emailKey, waitlistId) {
  const row = await db
    .prepare("SELECT id, access_key FROM waitlist_entries WHERE waitlist_id = ? AND email_key = ?")
    .bind(waitlistId, emailKey)
    .first();
  return row ? { id: text(row.id), key: text(row.access_key) } : null;
}
