// @ts-check
// A customer's account as Marina sees it: whether they have signed in, whether their code reached them, and what they
// saved. She can put their name or phone right, stop the emails about future pop-ups, and sign out a lost phone. She
// can't sign in as them or see a code. docs/accounts.md explains accounts; customers.js has the rest of their page.

import { CODE_TRIES, codeWait } from "../account/session.js";
import { accountCounts, accountUse, correctDetails, deleteSessionsOf, stopUpdates } from "../db/accounts.js";
import { contactOf, emailOf } from "../db/customers.js";
import { emailsSent } from "../db/ledger.js";
import { occasionsOf } from "../db/occasions.js";
import { clock, dateTime, dayMonthYear, monthName } from "../domain/dates.js";
import { emailKey, mailbox } from "../domain/popup.js";
import { field, normalisePhone } from "../http.js";
import { FORM_LIMITS } from "../notify.js";
import { withFlash } from "./ui.js";

/** @typedef {import("./app.js").AdminCtx} AdminCtx */
/** @typedef {import("./app.js").ActionResult} ActionResult */
/** @typedef {import("../db/accounts.js").AccountUse} AccountUse */

const DAY_MS = 24 * 60 * 60_000;
/** Someone who visited within this many days counts as using their account now. */
const LATELY_DAYS = 30;

/**
 * What became of the last code someone asked for, for when they say they can't sign in. Null when they are in, or
 * haven't asked in the last day. One whose email didn't go isn't kept, so it never shows as sent.
 * @param {AccountUse["code"]} code @param {number} waitMs  Until they can have another. @param {Date} now
 */
function codeText(code, waitMs, now) {
  if (!code || code.usedAt || now.getTime() - Date.parse(code.sentAt) >= DAY_MS) return null;
  const sent = `They were emailed a code on ${dateTime(code.sentAt)}`;
  const next =
    waitMs === Number.POSITIVE_INFINITY
      ? "They've had all the codes we send to one address in a day, so the next is tomorrow."
      : waitMs > 0
        ? `They can ask for another at ${clock(new Date(now.getTime() + waitMs).toISOString())}.`
        : "";
  const became =
    code.tries >= CODE_TRIES
      ? `${sent} and typed it wrong ${CODE_TRIES} times, so it has stopped working.`
      : Date.parse(code.expiresAt) <= now.getTime()
        ? `${sent} and didn't use it in time.`
        : `${sent} and haven't used it yet. It works until ${clock(code.expiresAt)}, in the browser that asked for it.`;
  return [became, next].filter(Boolean).join(" ");
}

/**
 * The account behind an email, or null for someone known only by phone, who can't have one.
 * @param {AdminCtx} c @param {string} email
 */
export async function loadAccount(c, email) {
  if (!email) return null;
  const key = emailKey(email);
  const [use, occasions] = await Promise.all([
    accountUse(c.env.DB, key, c.now.toISOString()),
    occasionsOf(c.env.DB, key),
  ]);
  const wait = use.code ? await codeWait(c.env.DB, email, use.code.clientKey, c.now) : 0;
  const { seen, saved, devices } = use;
  return {
    devices,
    firstSeen: seen && dayMonthYear(seen.first),
    lastSeen: seen && dayMonthYear(seen.last),
    code: codeText(use.code, wait, c.now),
    saved: saved && `Saved ${dayMonthYear(saved.at)} by ${saved.by === "customer" ? "them" : saved.by}.`,
    /** Birthdays and anniversaries they asked to be reminded of. Never the id: it is the key to a reminder's link. */
    dates: occasions.map((o) => ({ label: o.label, day: `${o.day} ${monthName(o.month)}` })),
  };
}

/** How much accounts are used, and how near the day's sign-in emails are to running out. @param {AdminCtx} c */
export async function loadAccountsUse(c) {
  const limit = FORM_LIMITS.account_code;
  const [counts, codes] = await Promise.all([
    accountCounts(c.env.DB, new Date(c.now.getTime() - LATELY_DAYS * DAY_MS).toISOString()),
    emailsSent(c.env.DB, limit.kinds, c.now),
  ]);
  return { ...counts, days: LATELY_DAYS, codes, codesMax: limit.total };
}

const GONE = { error: "That customer isn't there any more." };

/**
 * Whose account a form is about: `id` is any record of theirs, as in their page's address.
 * @param {AdminCtx} c @param {FormData} form
 */
async function whose(c, form) {
  const id = field(form, "id", 40);
  const who = await contactOf(c.env.DB, id);
  const email = who ? await emailOf(c.env.DB, who) : "";
  return email ? { page: `/admin/customers/${id}`, email: mailbox(email), emailKey: emailKey(email) } : null;
}

/**
 * Put someone's name and phone right. It fills in their next order; orders already placed keep the details they have.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function saveCustomerDetails(c, form) {
  const who = await whose(c, form);
  if (!who) return GONE;
  const name = field(form, "name", 100);
  if (!name) return { error: "Add their name.", field: "name" };
  const phone = normalisePhone(field(form, "phone", 30));
  if (!phone) return { error: "Check the phone number, for example 012 345 6789.", field: "phone" };
  await correctDetails(c.env.DB, { ...who, name, phone, by: c.admin }, c.now.toISOString());
  return { to: withFlash(who.page, "saved") };
}

/**
 * Stop the emails about future pop-ups. Only the customer can ask for them, so there is no way to start them here.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function stopCustomerUpdates(c, form) {
  const who = await whose(c, form);
  if (!who) return GONE;
  await stopUpdates(c.env.DB, who.emailKey);
  return { to: withFlash(who.page, "updates_stopped") };
}

/** Sign out every device of theirs, for a lost phone. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function signOutCustomer(c, form) {
  const who = await whose(c, form);
  if (!who) return GONE;
  await deleteSessionsOf(c.env.DB, who.emailKey);
  return { to: withFlash(who.page, "customer_signed_out") };
}
