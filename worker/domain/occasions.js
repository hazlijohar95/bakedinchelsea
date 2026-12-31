// @ts-check
// Days that come round every year: when each is next, and when to remind someone of it (docs/accounts.md).

import { addDays, isDate } from "./dates.js";

/** @typedef {{ month: number, day: number }} YearDay */

/** How many days one person can save. */
export const OCCASIONS_MAX = 10;
/** How long before a day its reminder goes, or a week more than Marina's notice where that is longer. */
const REMIND_DAYS = 14;
/** How long someone's birthday has to have been saved before it earns double, so it isn't moved to suit an order. */
const BIRTHDAY_WAIT_DAYS = 30;
/** How long after removing their birthday one in another month earns nothing. */
export const BIRTHDAY_MOVE_DAYS = 365;

const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
/** A day in one year. 29 February is kept on the 28th in the years without one. @param {number} year @param {YearDay} d */
function inYear(year, { month, day }) {
  const date = `${year}-${two(month)}-${two(day)}`;
  return isDate(date) ? date : `${year}-02-28`;
}

/** Whether there is such a day in some year. @param {YearDay} d */
export const isYearDay = ({ month, day }) => isDate(`2000-${two(month)}-${two(day)}`);

/** The next time a day comes round, today included. @param {YearDay} d @param {string} today */
export function nextOn(d, today) {
  const year = Number(today.slice(0, 4));
  const date = inYear(year, d);
  return date >= today ? date : inYear(year + 1, d);
}

/** @param {number} leadDays  The notice Marina needs. */
export const remindDaysBefore = (leadDays) => Math.max(REMIND_DAYS, leadDays + 7);

/**
 * The days whose reminders can go today: soon enough to be useful, and far enough off that a cake can still be ordered.
 * `since`: when that day's reminders began. Someone who saved it later than that doesn't need reminding this year.
 * @param {string} today @param {number} leadDays @returns {(YearDay & { date: string, since: string })[]}
 */
export function reminderDays(today, leadDays) {
  const before = remindDaysBefore(leadDays);
  const days = [];
  for (let ahead = leadDays + 1; ahead <= before; ahead++) {
    const date = addDays(today, ahead);
    const since = new Date(`${addDays(date, -before)}T00:00:00+08:00`).toISOString();
    const [year, month, day] = date.split("-").map(Number);
    days.push({ month, day, date, since });
    if (month === 2 && day === 28 && !isDate(`${year}-02-29`)) days.push({ month: 2, day: 29, date, since });
  }
  return days;
}

/**
 * The birthday that can earn double points: its month, and the first collection day that counts.
 * @param {{ month: number, savedOn: string, removed?: { month: number, from: string, on: string } | null }} own
 *   `savedOn`: the day it was saved. `removed`: the birthday they took away before it, when that counted from, and the
 *   day it went.
 */
export function birthdayTreat({ month, savedOn, removed = null }) {
  const from = addDays(savedOn, BIRTHDAY_WAIT_DAYS);
  if (!removed) return { month, from };
  if (removed.month === month) return { month, from: [removed.from, from].sort()[0] };
  const moved = addDays(removed.on, BIRTHDAY_MOVE_DAYS);
  return { month, from: [moved, from].sort()[1] };
}
