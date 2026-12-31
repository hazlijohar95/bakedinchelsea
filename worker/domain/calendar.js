// @ts-check
// Which collection days a customer can pick. Days are "YYYY-MM-DD" in Malaysia time.

import { addDays, todayInMalaysia, weekday } from "./dates.js";
import { unpaidCakesMax } from "./order.js";

/** @typedef {import("./settings.js").Settings} Settings */
/** @typedef {"open" | "full" | "closed"} DayStatus */
/** `most`: what one customer can order for the day. @typedef {{ date: string, status: DayStatus, remaining: number, most: number }} Day */

/**
 * Cakes Marina can bake for a day. An override also opens a normally-closed weekday, for a one-off Monday.
 * @param {Settings} settings @param {string} date @param {number | null | undefined} override
 */
export const capacityOn = (settings, date, override) =>
  override ?? (settings.pickupWeekdays.includes(weekday(date)) ? settings.dailyCapacity : 0);

/**
 * Every bookable day from the lead-time cutoff to the end of the window, with its status.
 * @param {object} input
 * @param {Settings} input.settings
 * @param {Date} input.now
 * @param {Map<string, number | null>} input.overrides  Capacity for specific days; 0 closes the day, null follows the week.
 * @param {Map<string, number>} input.booked  Cakes already holding each day.
 * @returns {Day[]}
 */
export function bookableDays({ settings, now, overrides, booked }) {
  const first = addDays(todayInMalaysia(now), settings.leadDays);
  const last = addDays(todayInMalaysia(now), settings.windowDays);
  /** @type {Day[]} */
  const days = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const capacity = capacityOn(settings, date, overrides.get(date));
    const remaining = Math.max(0, capacity - (booked.get(date) ?? 0));
    const status = capacity === 0 ? "closed" : remaining === 0 ? "full" : "open";
    days.push({ date, status, remaining, most: capacity === 0 ? 0 : unpaidCakesMax(capacity) });
  }
  return days;
}
