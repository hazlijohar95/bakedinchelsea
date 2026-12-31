// @ts-check
// Month grids for the checkout calendar. Dates stay "YYYY-MM-DD" strings and all maths runs in UTC,
// so the visitor's own time zone can never shift a collection day.

import { DAY_MAX } from "./box.js";

/** `most`: what one customer can order for the day. @typedef {{ date: string, status: "open" | "full" | "closed", remaining: number, most?: number }} Day */
/** @typedef {"open" | "full" | "closed" | "short"} CellStatus  "short": open, but not enough room for this box. */
/** @typedef {{ date: string, day: number, status: CellStatus, remaining: number } | null} Cell */

const DAY_MS = 86_400_000;

/** @param {string} date */
const utc = (date) => new Date(`${date}T00:00:00Z`);

/** @param {string} month "YYYY-MM" @param {number} delta */
export function addMonths(month, delta) {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 7);
}

/** Every month the bookable days touch, in order. @param {Day[]} days */
export function monthsOf(days) {
  if (!days.length) return [];
  const last = days[days.length - 1].date.slice(0, 7);
  const months = [days[0].date.slice(0, 7)];
  while (months[months.length - 1] < last) months.push(addMonths(months[months.length - 1], 1));
  return months;
}

/**
 * The days as this customer can book them. An unpaid checkout of their own holds cakes that a new one takes over, so
 * those count as free, and nobody can order more than DAY_MAX for one day, or fewer on a day with little room.
 * @param {Day[]} days @param {{ date: string, cakes: number } | null} hold @returns {Day[]}
 */
export const daysFor = (days, hold) =>
  days.map((day) => {
    if (day.status === "closed") return day;
    const remaining = Math.min(day.most ?? DAY_MAX, day.remaining + (hold?.date === day.date ? hold.cakes : 0));
    return { ...day, remaining, status: remaining ? "open" : "full" };
  });

/** Whether a day can take this many cakes. @param {Day | undefined} day @param {number} cakes @returns {CellStatus} */
export function cellStatus(day, cakes) {
  if (!day) return "closed";
  if (day.status === "open" && day.remaining < cakes) return "short";
  return day.status;
}

/**
 * A Monday-first grid for one month. Blank cells pad the first and last week; days outside the API range are closed.
 * @param {string} month "YYYY-MM"
 * @param {Map<string, Day>} days
 * @param {number} cakes  Cakes in the box.
 * @returns {Cell[][]}
 */
export function monthGrid(month, days, cakes) {
  const first = utc(`${month}-01`);
  const lead = (first.getUTCDay() + 6) % 7;
  /** @type {Cell[]} */
  const cells = Array.from({ length: lead }, () => null);
  for (let t = first.getTime(); new Date(t).toISOString().startsWith(month); t += DAY_MS) {
    const date = new Date(t).toISOString().slice(0, 10);
    const day = days.get(date);
    cells.push({ date, day: Number(date.slice(8)), status: cellStatus(day, cakes), remaining: day?.remaining ?? 0 });
  }
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

const long = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** "Saturday 12 December". @param {string} date */
export const longDate = (date) => long.format(utc(date));

/** "December 2026". @param {string} month */
export const monthLabel = (month) => monthName.format(utc(`${month}-01`));
