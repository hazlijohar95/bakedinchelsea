// @ts-check
// When the timed messages go out, in Malaysia time. The cron fires every 10 minutes, so each message has a window
// rather than a minute: a missed or failed run is picked up by the next one, and the sent ledger stops repeats.

import { addDays, todayInMalaysia } from "../domain/calendar.js";

/** @typedef {import("../domain/order.js").Status} Status */

/** Orders still to be collected. Reminders and the digest cover only these. @type {Status[]} */
export const UPCOMING = ["paid", "baking", "ready"];

const DIGEST = { from: 7, until: 12 };
const REMINDER = { from: 10, until: 21 };

/**
 * Whether an order gets a reminder. One paid after 10am the day before has only just had its confirmation, which
 * carries the same date, slot and address. The confirmation's copy uses this too, so it never promises a reminder
 * that won't come.
 * @param {{ pickupDate: string, paidAt: string | null }} order
 */
export const getsReminder = (order) =>
  order.paidAt !== null &&
  Date.parse(order.paidAt) <
    Date.parse(`${addDays(order.pickupDate, -1)}T${String(REMINDER.from).padStart(2, "0")}:00:00+08:00`);

/**
 * @param {Date} now
 * @returns {{ digest: { dates: [string, string] } | null, reminder: { pickupDate: string } | null }}
 */
export function dueNow(now) {
  const today = todayInMalaysia(now);
  const hour = new Date(now.getTime() + 8 * 60 * 60 * 1000).getUTCHours();
  return {
    digest: hour >= DIGEST.from && hour < DIGEST.until ? { dates: [today, addDays(today, 1)] } : null,
    reminder: hour >= REMINDER.from && hour < REMINDER.until ? { pickupDate: addDays(today, 1) } : null,
  };
}
