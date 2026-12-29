// @ts-check
// Day overrides, and how many cakes each day and time already holds.

import { HOLDING, nullable, num, text } from "./rows.js";
import { SETTINGS_SQL, toSettings } from "./settings.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/settings.js").Settings} Settings */

/**
 * Days set apart from the weekly default. `capacity` null means the day only carries a note.
 * @param {Database} db @param {string} from @param {string} to
 */
export async function dayOverrides(db, from, to) {
  const { results } = await db.prepare(OVERRIDES_SQL).bind(from, to).all();
  return results.map(toOverride);
}

const OVERRIDES_SQL = "SELECT date, capacity, note FROM day_overrides WHERE date BETWEEN ? AND ? ORDER BY date";

/** @param {Record<string, unknown>} r */
const toOverride = (r) => ({
  date: text(r.date),
  capacity: r.capacity === null ? null : num(r.capacity),
  note: text(r.note),
});

/**
 * `capacity` null keeps the weekly default and only stores the note; with no note either, the day goes back to usual.
 * @param {Database} db @param {string} date @param {number | null} capacity @param {string} note
 */
export async function setDayOverride(db, date, capacity, note = "") {
  if (capacity === null && !note) {
    await db.prepare("DELETE FROM day_overrides WHERE date = ?").bind(date).run();
    return;
  }
  await db
    .prepare(
      "INSERT INTO day_overrides (date, capacity, note) VALUES (?, ?, ?) ON CONFLICT (date) DO UPDATE SET capacity = excluded.capacity, note = excluded.note",
    )
    .bind(date, capacity, note)
    .run();
}

/** Cakes holding each day. @param {Database} db @param {string} from @param {string} to @param {Date} now */
export async function bookedByDay(db, from, to, now) {
  const { results } = await db.prepare(BOOKED_SQL).bind(from, to, now.toISOString()).all();
  return toBooked(results);
}

/**
 * The same cakes per day, with how many of them are only held by a checkout still being paid.
 * @param {Database} db @param {string} from @param {string} to @param {Date} now
 * @returns {Promise<Map<string, { booked: number, unpaid: number }>>}
 */
export async function loadByDay(db, from, to, now) {
  const { results } = await db.prepare(BOOKED_SQL).bind(from, to, now.toISOString()).all();
  return new Map(results.map((r) => [text(r.pickup_date), { booked: num(r.cakes), unpaid: num(r.unpaid) }]));
}

const BOOKED_SQL = `SELECT pickup_date, SUM(cakes) AS cakes, SUM(CASE WHEN status = 'pending_payment' THEN cakes ELSE 0 END) AS unpaid FROM orders WHERE pickup_date BETWEEN ? AND ? AND kind <> 'popup' AND ${HOLDING} GROUP BY pickup_date`;

/** @param {Record<string, unknown>[]} rows */
const toBooked = (rows) => new Map(rows.map((r) => [text(r.pickup_date), num(r.cakes)]));

/**
 * Settings, with the day overrides and the cakes booked on every day from `from` to `to`, in one round trip. `to`
 * may depend on the settings, so it's a function of them, applied to rows read up to the last date kept.
 * @param {Database} db @param {string} from @param {(settings: Settings) => string} toOf @param {Date} now
 */
export async function capacityState(db, from, toOf, now) {
  const [settings, overrides, booked] = await db.batch([
    db.prepare(SETTINGS_SQL),
    db.prepare(OVERRIDES_SQL).bind(from, LAST_DATE),
    db.prepare(BOOKED_SQL).bind(from, LAST_DATE, now.toISOString()),
  ]);
  const parsed = toSettings(/** @type {Record<string, unknown> | undefined} */ (settings.results[0])?.value);
  const to = toOf(parsed);
  const within = (/** @type {Record<string, unknown>} */ r, /** @type {string} */ key) => text(r[key]) <= to;
  return {
    settings: parsed,
    overrides: /** @type {Record<string, unknown>[]} */ (overrides.results)
      .filter((r) => within(r, "date"))
      .map(toOverride),
    booked: toBooked(/** @type {Record<string, unknown>[]} */ (booked.results).filter((r) => within(r, "pickup_date"))),
  };
}

/** Later than any ISO date, as an open upper bound. */
const LAST_DATE = "9999-12-31";

/**
 * Upcoming orders per collection time and the label each was booked with, so Settings can say who a change affects.
 * @param {Database} db @param {string} from @param {Date} now
 */
export async function slotBookings(db, from, now) {
  const { results } = await db
    .prepare(
      `SELECT pickup_slot, pickup_slot_label, COUNT(*) AS orders FROM orders
       WHERE pickup_date >= ? AND kind <> 'popup' AND ${HOLDING} GROUP BY pickup_slot, pickup_slot_label`,
    )
    .bind(from, now.toISOString())
    .all();
  return results.map((r) => ({
    slot: text(r.pickup_slot),
    label: nullable(r.pickup_slot_label),
    orders: num(r.orders),
  }));
}
