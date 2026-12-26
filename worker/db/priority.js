// @ts-check
// The priority list: people Marina lets into a pop-up's pre-orders early.

import { emailKey } from "../domain/popup.js";
import { holding, num, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/order.js").Status} Status */

/**
 * Someone who signed up to be served first. `usedBy` is the pass holding their early access, if any.
 * @typedef {object} PriorityEntry
 * @property {string} id
 * @property {number} position  Serving order: the number on the sign-up sheet.
 * @property {string} name
 * @property {string} phone  Normalised, or "".
 * @property {string} email  Or "".
 * @property {string} note
 * @property {string} createdAt
 * @property {{ orderId: string, status: Status, popupId: string, popupTitle: string } | null} usedBy
 */

/** @typedef {{ name: string, phone: string, email: string, note: string }} PriorityFields */

/** @param {Record<string, unknown>} r @returns {PriorityEntry} */
const toEntry = (r) => ({
  id: text(r.id),
  position: num(r.position),
  name: text(r.name),
  phone: text(r.phone),
  email: text(r.email),
  note: text(r.note),
  createdAt: text(r.created_at),
  usedBy: r.order_id
    ? {
        orderId: text(r.order_id),
        status: /** @type {Status} */ (text(r.order_status)),
        popupId: text(r.popup_id),
        popupTitle: text(r.popup_title),
      }
    : null,
});

const ENTRY_SELECT = `SELECT e.id, e.position, e.name, e.phone, e.email, e.note, e.created_at,
    o.id AS order_id, o.status AS order_status, p.id AS popup_id, p.title AS popup_title
  FROM priority_list e
  LEFT JOIN orders o ON o.id = (SELECT o2.id FROM orders o2 WHERE o2.priority_id = e.id AND ${holding("o2")} LIMIT 1)
  LEFT JOIN popups p ON p.id = o.popup_id`;

/** The whole list in serving order. @param {Database} db @param {Date} now */
export async function listPriority(db, now) {
  const { results } = await db
    .prepare(`${ENTRY_SELECT} WHERE e.waitlist_entry_id IS NULL ORDER BY e.position, e.created_at`)
    .bind(now.toISOString())
    .all();
  return results.map(toEntry);
}

/** @param {Database} db @param {string} id @param {Date} now */
export async function getPriorityEntry(db, id, now) {
  const row = await db
    .prepare(`${ENTRY_SELECT} WHERE e.id = ?2 AND e.waitlist_entry_id IS NULL`)
    .bind(now.toISOString(), id)
    .first();
  return row ? toEntry(row) : null;
}

/**
 * The first entry that is this person's, counts at this pop-up, and whose early access no pass holds. A waitlist
 * invitation is theirs when they opened its link: `signupId` is the signup it proved. A hand-written place has no
 * link, so every detail written on it has to match; one of them is easily known. An invitation counts only at its own
 * pop-up and is used before a hand-written place, which would otherwise carry on to the pop-up after. `except` leaves
 * out the checkouts a new one is about to replace.
 * @param {Database} db @param {{ emailKey: string, phone: string, signupId: string | null }} who @param {string} popupId @param {Date} now
 * @param {string[]} [except]
 * @returns {Promise<string | null>} The entry's id.
 */
export async function priorityFor(db, who, popupId, now, except = []) {
  const row = await db
    .prepare(
      `SELECT e.id FROM priority_list e
       WHERE (e.waitlist_entry_id = ?6 OR (e.waitlist_entry_id IS NULL AND (e.phone <> '' OR e.email_key <> '')
           AND e.phone IN ('', ?2) AND e.email_key IN ('', ?3)))
         AND (e.popup_id IS NULL OR e.popup_id = ?5)
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = e.id AND ${holding("o")}
           AND o.id NOT IN (SELECT jsonb_array_elements_text(?4::jsonb)))
       ORDER BY e.popup_id IS NULL, e.position LIMIT 1`,
    )
    .bind(now.toISOString(), who.phone, who.emailKey, JSON.stringify(except), popupId, who.signupId)
    .first();
  return row ? text(row.id) : null;
}

/** @param {PriorityFields} f */
const entryValues = (f) => [f.name, f.phone, f.email, f.email ? emailKey(f.email) : "", f.note];

/** Add someone to the end of the hand-written list; invitations from the waitlist don't take a number. @param {Database} db @param {PriorityFields} f @param {Date} now */
export async function insertPriorityEntry(db, f, now) {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO priority_list (id, position, name, phone, email, email_key, note, created_at)
       SELECT ?1, COALESCE(MAX(position), 0) + 1, ?2, ?3, ?4, ?5, ?6, ?7 FROM priority_list WHERE waitlist_entry_id IS NULL`,
    )
    .bind(id, ...entryValues(f), now.toISOString())
    .run();
  return id;
}

/** @param {Database} db @param {string} id @param {PriorityFields} f */
export async function updatePriorityEntry(db, id, f) {
  const { meta } = await db
    .prepare("UPDATE priority_list SET name = ?2, phone = ?3, email = ?4, email_key = ?5, note = ?6 WHERE id = ?1")
    .bind(id, ...entryValues(f))
    .run();
  return meta.changes === 1;
}

/** A pass that used the entry keeps its early access: it was bought fairly. @param {Database} db @param {string} id */
export async function deletePriorityEntry(db, id) {
  await db.prepare("DELETE FROM priority_list WHERE id = ?").bind(id).run();
}
