// @ts-check
// Which collection days a customer can pick. Days are "YYYY-MM-DD" in Malaysia time, which has no daylight saving.

/** @typedef {import("./settings.js").Settings} Settings */
/** @typedef {"open" | "full" | "closed"} DayStatus */
/** @typedef {{ date: string, status: DayStatus, remaining: number }} Day */

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** @param {Date} now */
export const todayInMalaysia = (now) => new Date(now.getTime() + MYT_OFFSET_MS).toISOString().slice(0, 10);

/** @param {string} date @param {number} days */
export const addDays = (date, days) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** @param {string} date */
export const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** @param {string} value */
export const isDate = (value) =>
  DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && addDays(value, 0) === value;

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
    days.push({ date, status, remaining });
  }
  return days;
}
