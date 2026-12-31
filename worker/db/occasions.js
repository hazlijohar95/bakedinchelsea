// @ts-check
// The days customers asked to be reminded of every year.

import { todayInMalaysia } from "../domain/dates.js";
import { birthdayTreat, OCCASIONS_MAX } from "../domain/occasions.js";
import { newSecret } from "../security/secrets.js";
import { sendable } from "./ledger.js";
import { CONFIRMED_SQL, num, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */

/**
 * @typedef {object} Occasion
 * @property {string} id
 * @property {string} label
 * @property {number} month
 * @property {number} day
 * @property {boolean} own  The customer's own birthday.
 */

/** @param {Record<string, unknown>} r @returns {Occasion} */
const toOccasion = (r) => ({
  id: text(r.id),
  label: text(r.label),
  month: num(r.month),
  day: num(r.day),
  own: r.own === 1,
});

/** @param {Database} db @param {string} emailKey */
export async function occasionsOf(db, emailKey) {
  const { results } = await db
    .prepare("SELECT id, label, month, day, own FROM occasions WHERE email_key = ? ORDER BY month, day, created_at")
    .bind(emailKey)
    .all();
  return results.map(toOccasion);
}

/**
 * Save a day. The same day sent twice, by a second tap on Save, is saved once. Returns false when they have as many as
 * they can, or their own birthday on another day already.
 * @param {Database} db @param {Omit<Occasion, "id"> & { email: string, emailKey: string }} o @param {Date} now
 */
export async function addOccasion(db, o, now) {
  const { meta } = await db
    .prepare(
      `INSERT INTO occasions (id, email_key, email, label, month, day, own, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5::int, ?6::int, ?7::int, ?8
       WHERE (SELECT COUNT(*) FROM occasions WHERE email_key = ?2) < ?9::int
         AND NOT EXISTS (SELECT 1 FROM occasions
           WHERE email_key = ?2 AND label = ?4 AND month = ?5::int AND day = ?6::int AND own = ?7::int)
       ON CONFLICT DO NOTHING`,
    )
    .bind(newSecret(), o.emailKey, o.email, o.label, o.month, o.day, o.own ? 1 : 0, now.toISOString(), OCCASIONS_MAX)
    .run();
  if (meta.changes === 1) return true;
  const saved = await occasionsOf(db, o.emailKey);
  return saved.some((s) => s.label === o.label && s.month === o.month && s.day === o.day && s.own === o.own);
}

/** Whether a reminder's link still has a day to remove. @param {Database} db @param {string} id */
export const occasionExists = async (db, id) =>
  (await db.prepare("SELECT 1 AS found FROM occasions WHERE id = ?").bind(id).first()) !== null;

/** Forget a day and the reminders sent about it. @param {Database} db @param {string} id */
export const removeOccasion = (db, id) =>
  db.batch([
    db
      .prepare("DELETE FROM notifications WHERE kind IN ('occasion', 'waitlist_failed') AND starts_with(ref, ?)")
      .bind(`${id}~`),
    db.prepare("DELETE FROM occasions WHERE id = ?").bind(id),
  ]);

/**
 * When someone's own birthday can earn double points, or null when they haven't saved it.
 * @param {Database} db @param {string} emailKey @returns {Promise<ReturnType<typeof birthdayTreat> | null>}
 */
export async function birthdayOf(db, emailKey) {
  const row = await db
    .prepare("SELECT month, created_at FROM occasions WHERE email_key = ? AND own = 1")
    .bind(emailKey)
    .first();
  return row
    ? birthdayTreat({ month: num(row.month), savedOn: todayInMalaysia(new Date(text(row.created_at))) })
    : null;
}

/** What a reminder is recorded as: once for each year's day. @param {string} id @param {string} date */
export const reminderRef = (id, date) => `${id}~${date}`;

/**
 * Reminders to send now, the soonest day first. Someone who already has a cake for around that day isn't reminded.
 * @param {Database} db @param {ReturnType<typeof import("../domain/occasions.js").reminderDays>} days
 * @param {number} limit @param {Date} now
 * @returns {Promise<(Occasion & { email: string, emailKey: string, date: string })[]>}
 */
export async function dueReminders(db, days, limit, now) {
  const { results } = await db
    .prepare(
      `SELECT o.id, o.label, o.month, o.day, o.own, o.email, o.email_key, d.date
       FROM jsonb_to_recordset(?2::jsonb) AS d (month int, day int, date text, since text)
       JOIN occasions o ON o.month = d.month AND o.day = d.day AND o.created_at < d.since
       WHERE NOT EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'occasion' AND n.ref = o.id || '~' || d.date)
         AND ${sendable("occasion", "o.id || '~' || d.date")}
         AND NOT EXISTS (SELECT 1 FROM orders c WHERE c.email_key = o.email_key AND c.kind <> 'popup'
           AND c.status IN (${CONFIRMED_SQL}) AND c.pickup_date::date BETWEEN d.date::date - 7 AND d.date::date + 7)
       ORDER BY d.date, o.created_at LIMIT ?3::int`,
    )
    .bind(now.toISOString(), JSON.stringify(days), limit)
    .all();
  return results.map((r) => ({
    ...toOccasion(r),
    email: text(r.email),
    emailKey: text(r.email_key),
    date: text(r.date),
  }));
}
