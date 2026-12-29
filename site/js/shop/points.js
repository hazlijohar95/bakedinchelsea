// @ts-check
// Loyalty points, worked out the same way by the Worker and by checkout (docs/points.md). No DOM here.

/**
 * What a point takes off an order. It never changes, so points somebody already has never lose value; promotions
 * change how fast people earn instead.
 */
export const POINT_SEN = 5;

/**
 * Marina's rules (worker/domain/settings.js).
 * @typedef {object} PointsRules
 * @property {boolean} on  Off hides points and stops new orders earning or spending them. Balances are kept, and
 *   what an order was already promised still arrives.
 * @property {number} perTen  Points for every RM10 paid.
 * @property {number} expiryMonths  A balance lasts this long after it last changed. 0 is for ever.
 * @property {number} maxPercent  The most of an order that points can pay for.
 * @property {number} minOrderSen  The smallest order points can be used on.
 * @property {number[]} doubleDays  Collection days that earn double. 0 is Sunday.
 * @property {string[]} doubleCakes  Slugs of the cakes that earn double.
 * @property {boolean} doubleBirthday  Cakes collected in the month of the customer's birthday earn double.
 */

/** @param {number} points */
export const worthSen = (points) => points * POINT_SEN;

/** "1 point", "1,240 points" @param {number} points */
export const pointsText = (points) => `${points.toLocaleString("en-MY")} point${points === 1 ? "" : "s"}`;

/** The day of the week of "2026-12-04". @param {string} date */
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** A customer's birthday month, and the first collection day it counts from. @typedef {{ month: number, from: string }} Birthday */

/**
 * Whether a collection day falls in someone's birthday month. @param {string} date @param {Birthday | null | undefined} birthday
 */
export const isTreat = (date, birthday) =>
  !!birthday && date >= birthday.from && Number(date.slice(5, 7)) === birthday.month;

/**
 * What an order earns once it's collected, from what is actually paid for it. Nothing adds up to more than double.
 * @param {{ lines: { slug: string, qty: number, unitPriceSen: number }[], paidSen: number, date: string,
 *   birthday?: Birthday | null }} order
 *   `date`: the collection day, or "" while none is chosen, or for a pop-up, which has no double days.
 * @param {PointsRules} rules
 */
export function pointsFor({ lines, paidSen, date, birthday }, rules) {
  if (!rules.on) return 0;
  const doubleDay =
    date !== "" && (rules.doubleDays.includes(weekday(date)) || (rules.doubleBirthday && isTreat(date, birthday)));
  let fullSen = 0;
  let countedSen = 0;
  for (const line of lines) {
    const sen = line.qty * line.unitPriceSen;
    fullSen += sen;
    countedSen += doubleDay || rules.doubleCakes.includes(line.slug) ? sen * 2 : sen;
  }
  return fullSen > 0 ? Math.floor((countedSen * paidSen * rules.perTen) / (fullSen * 1000)) : 0;
}

/**
 * The most points an order can take, out of a balance.
 * @param {{ balance: number, subtotalSen: number }} order @param {PointsRules} rules
 */
export function usablePoints({ balance, subtotalSen }, rules) {
  if (!rules.on || balance <= 0 || subtotalSen < rules.minOrderSen) return 0;
  return Math.min(balance, Math.floor((subtotalSen * rules.maxPercent) / 100 / POINT_SEN));
}
