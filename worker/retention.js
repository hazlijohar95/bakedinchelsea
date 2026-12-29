// @ts-check
// Removes customers' personal data once the periods on the privacy page (/privacy/#keep) have passed. Rows are kept
// and blanked rather than deleted, so capacity, sales history and order links still add up. Idempotent: a Time
// Travel restore is wiped again by the next run.

import { purgeSignIns } from "./account/session.js";
import { redactDue } from "./db/retention.js";
import { hourInMalaysia } from "./domain/dates.js";
import { logEvent } from "./security/log.js";

/** @typedef {import("./database.js").Database} Database */
/** @typedef {import("./env.js").Env} Env */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The privacy page's periods. Change both together. [Marina to confirm] */
export const RETENTION = {
  /** Expired or cancelled checkouts that never took money, counted from when the checkout opened. */
  unpaidDays: 90,
  /** Custom requests, from when they arrived, unless an order made from one is still live or took money. */
  requestMonths: 12,
  /** Priority-list entries, from when they were added. A pass that used one keeps its own details as an order. */
  priorityMonths: 12,
  /** Waitlist signups, from when their waitlist closed. A pass bought with an invitation keeps its own details. */
  waitlistMonths: 12,
  /** Details saved in an account and a history of points, from when they last changed, and a record of signing in, from the last visit, once nothing else of that person's is left. */
  detailsMonths: 12,
  /** Orders that took money: tax records, kept until seven full years after the year of payment or collection. */
  paidYears: 7,
  /** The page promises "within" the first two periods, so they start this much early to absorb failed nights and the batch cap. */
  marginDays: 10,
  /** Once a day, at this hour in Malaysia: every query here scans its table. */
  hour: 3,
  /** Records per table per run, so a backlog clears over a few days rather than in one long transaction. */
  batch: 500,
};

/** @param {Date} now @returns {import("./db/retention.js").Cutoffs} */
function cutoffs(now) {
  const early = new Date(now.getTime() + RETENTION.marginDays * DAY_MS);
  const request = new Date(early);
  request.setUTCMonth(request.getUTCMonth() - RETENTION.requestMonths);
  const priority = new Date(early);
  priority.setUTCMonth(priority.getUTCMonth() - RETENTION.priorityMonths);
  const waitlist = new Date(early);
  waitlist.setUTCMonth(waitlist.getUTCMonth() - RETENTION.waitlistMonths);
  const details = new Date(early);
  details.setUTCMonth(details.getUTCMonth() - RETENTION.detailsMonths);
  return {
    details: details.toISOString(),
    unpaid: new Date(early.getTime() - RETENTION.unpaidDays * DAY_MS).toISOString(),
    request: request.toISOString(),
    priority: priority.toISOString(),
    waitlist: waitlist.toISOString(),
    paid: `${now.getUTCFullYear() - RETENTION.paidYears}-01-01`,
  };
}

/**
 * Blank or delete what is due now, in batches of RETENTION.batch per table.
 * @param {Database} db @param {Date} now
 * @returns {Promise<{ orders: number, requests: number, priority: number, waitlist: number, details: number, points: number }>}
 */
export const removePersonalData = (db, now) => redactDue(db, cutoffs(now), RETENTION.batch, now);

/** The cron entry point: runs during RETENTION.hour only. @param {Env} env @param {Date} now */
export async function enforceRetention(env, now) {
  if (hourInMalaysia(now) !== RETENTION.hour) return;
  await purgeSignIns(env.DB, now);
  const removed = await removePersonalData(env.DB, now);
  if (Object.values(removed).some((n) => n > 0)) logEvent("personal_data_removed", removed);
}
