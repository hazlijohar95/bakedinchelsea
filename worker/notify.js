// @ts-check
// Sends emails to customers and Marina, and Telegram alerts to Marina. Each message goes at most once per order:
// it is recorded in the sent ledger before sending, and released if the send fails so a later run can retry.
// A failed notification is logged, never fatal to the order.

import {
  alertsSent,
  claim,
  claimAll,
  claimWithin,
  emailsSent,
  recordFailure,
  release,
  releaseAll,
  sentAt,
  wasSent,
} from "./db/ledger.js";
import { addDays, todayInMalaysia } from "./domain/dates.js";
import * as messages from "./emails/messages.js";
import { adminEmails } from "./env.js";
import { BATCH, ResendError, sendBatchWithResend, sendWithResend } from "./resend.js";
import { errorName, logEvent } from "./security/log.js";

/** @typedef {import("./env.js").Env} Env */
/** @typedef {Omit<import("./db/orders.js").Order, "events">} Order */
/** @typedef {import("./db/requests.js").CustomRequest} CustomRequest */
/** @typedef {import("./domain/settings.js").Settings} Settings */
/** @typedef {import("./db/ledger.js").Kind} Kind */
/** @typedef {import("./emails/layout.js").Rendered} Rendered */
/** @typedef {import("./emails/digest.js").DigestDay} DigestDay */
/** @typedef {{ to: string } & Rendered} Mail */

const SENDER_NAME = "Baked in Chelsea";

/** @type {Kind[]} */
const WAITLIST_KINDS = [
  "waitlist_joined",
  "waitlist_invite",
  "waitlist_release",
  "waitlist_again",
  "waitlist_turn",
  "waitlist_nudge",
  "waitlist_off",
  "waitlist_regret",
];

/**
 * Resend sends these, which can come by the thousand in a day, and Cloudflare the rest. Cloudflare takes 1,000 a day
 * from us, so a busy waitlist can't use up the emails for orders and passes.
 * @type {Set<Kind>}
 */
const BY_RESEND = new Set([...WAITLIST_KINDS, "account_code"]);

/** By Cloudflare. @param {Env} env @param {Mail} mail */
export async function sendEmail(env, mail) {
  if (env.DEV === "1") {
    console.log(`\n[email] to ${mail.to}: ${mail.subject}\n${mail.text}\n`);
    return;
  }
  await env.EMAIL.send({
    from: { email: env.MAIL_FROM, name: mail.fromName ?? SENDER_NAME },
    to: mail.to,
    subject: mail.subject,
    replyTo: env.REPLY_TO || undefined,
    html: mail.html,
    text: mail.text,
  });
}

/**
 * By whichever of the two sends this kind. Without Resend's key, as in tests, that is always Cloudflare.
 * @param {Env} env @param {Kind} kind @param {Mail} mail
 */
export const sendKind = (env, kind, mail) =>
  BY_RESEND.has(kind) && env.RESEND_API_KEY
    ? sendWithResend(env, { ...mail, from: env.MAIL_FROM, fromName: mail.fromName ?? SENDER_NAME })
    : sendEmail(env, mail);

/** @param {Env} env @param {string} text  Telegram HTML, from messages.js, which escapes every value. */
async function telegram(env, text) {
  if (env.DEV === "1" || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    console.log(`\n[telegram] ${text}\n`);
    return;
  }
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  if (!response.ok) throw new Error(`Telegram ${response.status}: ${await response.text()}`);
}

/** @typedef {{ kinds: Kind[], total: number, each: number }} Limit  Emails in 24 hours: of these kinds in all, and to one address. */

/**
 * The emails a stranger can set off by filling in a form, and how many may go in a day. Requests share Cloudflare's 1,000
 * a day with order emails, so they leave room for them. The others share Resend's month. What doesn't go is still
 * stored: Marina sees the request in the admin, and the cron sends a waitlist confirmation when there is room. Someone
 * who can't get a sign-in code still has the links in their emails.
 */
export const FORM_LIMITS = /** @satisfies {Record<string, Limit>} */ ({
  request_received: { kinds: ["request_received"], total: 100, each: 2 },
  new_request: { kinds: ["new_request"], total: 100, each: 50 },
  joined: { kinds: ["waitlist_joined"], total: 4000, each: 6 },
  account_code: { kinds: ["account_code"], total: 3000, each: 12 },
});

/** Whether today's emails of these kinds still have room. @param {Env} env @param {Limit} limit @param {Date} now */
export const hasRoom = async (env, limit, now) => (await emailsSent(env.DB, limit.kinds, now)) < limit.total;

/**
 * Returns whether it went now: false when it went before, or there is no room for it today.
 * @param {Env} env @param {import("./db/ledger.js").Delivery} delivery @param {() => Promise<void>} send
 * @param {Limit} [limit]
 */
async function once(env, delivery, send, limit) {
  const now = new Date();
  if (!(await (limit ? claimWithin(env.DB, delivery, limit, now) : claim(env.DB, delivery, now)))) return false;
  try {
    await send();
    return true;
  } catch (error) {
    // The recipient is a customer's address, so only what it was about goes in the log.
    await release(env.DB, delivery).catch((e) =>
      logEvent("email_failed", { ref: delivery.ref, error: `not released: ${errorName(e)}` }),
    );
    throw error;
  }
}

/**
 * An empty address is a record whose personal data the retention job removed: there is no one left to tell.
 * @param {Env} env @param {Kind} kind @param {string} ref @param {string} to @param {Rendered} rendered
 * @param {Limit} [limit]
 */
export const email = async (env, kind, ref, to, rendered, limit) =>
  to !== "" && once(env, { kind, ref, recipient: to }, () => sendKind(env, kind, { to, ...rendered }), limit);

/**
 * A waitlist or priority-list email, whose failure is remembered so the next run tries other people first.
 * @param {Env} env @param {Kind} kind @param {{ id: string, email: string }} to  The signup, or a priorityRef.
 * @param {Rendered} rendered @param {Limit} [limit]
 */
export const waitlistEmail = (env, kind, to, rendered, limit) =>
  email(env, kind, to.id, to.email, rendered, limit).catch(async (error) => {
    await recordFailure(env.DB, kind, to.id, new Date());
    throw error;
  });

/**
 * The same waitlist email to everyone at once, a hundred to a request, for one that has to reach them all in the same
 * minute. Each person hears once, like any other. If Resend refuses a hundred because of an address in it, they go one
 * by one, so the others still hear; if it can't be reached, a later run tries them again.
 * @template {{ id: string, email: string }} T
 * @param {Env} env @param {Kind} kind @param {T[]} people @param {(person: T) => Rendered} render
 */
export async function waitlistEmailAll(env, kind, people, render) {
  const oneByOne = (/** @type {T[]} */ some) =>
    settle(
      kind,
      some.map((e) => waitlistEmail(env, kind, e, render(e))),
    );
  for (let i = 0; i < people.length; i += BATCH) {
    const some = people.slice(i, i + BATCH);
    if (!env.RESEND_API_KEY) {
      await oneByOne(some);
      continue;
    }
    const claimed = await claimAll(
      env.DB,
      kind,
      some.map((e) => ({ ref: e.id, recipient: e.email })),
      new Date(),
    );
    const mine = some.filter((e) => claimed.has(e.id));
    if (!mine.length) continue;
    const refs = mine.map((e) => e.id);
    try {
      const mails = mine.map((e) => {
        const mail = render(e);
        return { ...mail, to: e.email, from: env.MAIL_FROM, fromName: mail.fromName ?? SENDER_NAME };
      });
      await sendBatchWithResend(env, mails, `${kind}/${await digestOf(refs.join())}`);
    } catch (error) {
      logEvent("email_failed", { ref: kind, error: errorName(error) });
      await releaseAll(env.DB, kind, refs);
      if (error instanceof ResendError && (error.status === 422 || error.status === 400)) await oneByOne(mine);
    }
  }
}

/** @param {string} s */
async function digestOf(s) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** @typedef {{ kinds: Kind[], total: number, batch: number }} Share  Emails in 24 hours of these kinds in all, and in one run. */

/**
 * What the cron may send, at one run every 10 minutes. More than a day's carries on the next day by itself. The
 * waitlist's go by Resend, a batch in about 10 seconds: a batch sent from a button has 30. The priority list and the
 * reminders of people's days go by Cloudflare, and leave room in its 1,000 a day for orders and passes.
 */
export const SHARES = /** @satisfies {Record<string, Share>} */ ({
  waitlist: { kinds: WAITLIST_KINDS, total: 6000, batch: 80 },
  list: {
    kinds: ["priority_open", "priority_turn", "priority_ending", "priority_last", "priority_off", "occasion"],
    total: 600,
    batch: 40,
  },
});

/** How many of those may go now: a batch, or what is left of the day's. @param {Env} env @param {Share} share @param {Date} now */
export const allowance = async (env, { kinds, total, batch }, now) =>
  Math.max(0, Math.min(batch, total - (await emailsSent(env.DB, kinds, now))));

/** @param {Env} env @param {Kind} kind @param {string} ref @param {string} text */
export const alert = (env, kind, ref, text) =>
  once(env, { kind, ref, recipient: "telegram" }, () => telegram(env, text));

/**
 * Run every send; log failures instead of throwing. `ref` is the order id, request id or digest date they belong to.
 * @param {string} ref @param {Promise<unknown>[]} sends
 */
export async function settle(ref, sends) {
  for (const result of await Promise.allSettled(sends)) {
    if (result.status === "rejected") logEvent("email_failed", { ref, error: errorName(result.reason) });
  }
}

/** Hour buckets, so an ongoing problem alerts once an hour rather than every request. @param {Date} now */
const hour = (now) => now.toISOString().slice(0, 13);

/** @param {messages.OpsAlert} alert @param {Date} now */
function opsRef(alert, now) {
  if (alert.kind === "email_failed") return `email_failed:${alert.what}:${alert.orderId}`;
  if (alert.kind === "site_error" || alert.kind === "admin_crash") return `${alert.kind}:${alert.section}:${hour(now)}`;
  return `${alert.kind}:${hour(now)}`;
}

/**
 * Tell Marina about a problem she has to act on, once per problem (or once an hour while it lasts). Never throws: it
 * runs on error paths, where the database itself may be the thing that's down.
 * @param {Env} env @param {messages.OpsAlert} problem @param {Date} now
 */
export async function notifyOps(env, problem, now) {
  const ref = opsRef(problem, now);
  try {
    await alert(env, "ops", ref, messages.opsAlertTelegram(problem, env.SITE_URL));
  } catch (error) {
    logEvent("ops_alert_failed", { ref, error: errorName(error) });
  }
}

/** The record of a failed email, which Today lists until it is cleared. @param {messages.WatchedEmail} what @param {string} orderId @param {Date} now */
const failureOf = (what, orderId, now) => ({
  kind: /** @type {const} */ ("ops"),
  ref: opsRef({ kind: "email_failed", orderId, what }, now),
  recipient: "telegram",
});

/**
 * An email about a pop-up pass, watched like an order's below: if it fails, Marina is alerted once. The cron tries most of
 * them again, so when one goes, its failure comes off Today.
 * @param {Env} env @param {messages.WatchedEmail} what @param {Kind} kind @param {string} ref
 * @param {{ id: string, email: string }} pass @param {Rendered} rendered
 */
export async function passEmail(env, what, kind, ref, pass, rendered) {
  const now = new Date();
  const sent = await email(env, kind, ref, pass.email, rendered).catch(async (error) => {
    await notifyOps(env, { kind: "email_failed", orderId: pass.id, what }, now);
    throw error;
  });
  if (sent) await release(env.DB, failureOf(what, pass.id, now));
}

/** @param {Env} env @param {Settings} settings @returns {messages.Context} */
const context = (env, settings) => ({ siteUrl: env.SITE_URL, settings });

/**
 * Customer emails that matter enough for Marina to follow up by hand if they fail: the ledger kind each is sent
 * under, and its words.
 * @type {Record<messages.WatchedEmail, { kind: Kind, render: (order: Order, ctx: messages.Context) => Rendered }>}
 */
const WATCHED = {
  confirmation: { kind: "confirmed", render: messages.orderConfirmed },
  quote: { kind: "quote", render: messages.quote },
  ready: { kind: "ready", render: messages.orderReady },
  cancelled: { kind: "cancelled", render: messages.orderCancelled },
  refunded: { kind: "refunded", render: messages.orderRefunded },
  thank_you: { kind: "thank_you", render: (order, ctx) => messages.thankYou(order, ctx.siteUrl) },
  changed: { kind: "order_changed", render: messages.orderChanged },
};

/**
 * Send one of the watched emails; if it fails, alert Marina (which also puts it under "To sort out" on Today) and rethrow.
 * @param {Env} env @param {messages.WatchedEmail} what @param {Order} order @param {messages.Context} ctx
 * @param {string} [ref]  Defaults to the order id, so the email goes once per order.
 */
const watched = (env, what, order, ctx, ref = order.id) =>
  email(env, WATCHED[what].kind, ref, order.email, WATCHED[what].render(order, ctx)).catch(async (error) => {
    await notifyOps(env, { kind: "email_failed", orderId: order.id, what }, new Date());
    throw error;
  });

/**
 * Payment confirmed. `late` means it arrived after the hold lapsed, so the day may now be over capacity. `short`: the
 * points it used that its customer no longer had by then.
 * @param {Env} env @param {Order} order @param {Settings} settings @param {boolean} late @param {number} [short]
 */
export async function notifyPaid(env, order, settings, late, short = 0) {
  const ctx = context(env, settings);
  const forMarina = messages.newOrderForMarina(order, ctx, late, short);
  await settle(order.id, [
    watched(env, "confirmation", order, ctx),
    alert(env, "new_order", order.id, messages.newOrderTelegram(order, ctx, late, short)),
    ...adminEmails(env).map((to) => email(env, "new_order", order.id, to, forMarina)),
  ]);
}

/**
 * Money arrived for an order already cancelled. Marina decides: refund it, or bake it after all.
 * @param {Env} env @param {Order} order @param {Settings} settings
 */
export async function notifyPaidAfterCancel(env, order, settings) {
  const ctx = context(env, settings);
  const forMarina = messages.paidAfterCancelForMarina(order, ctx);
  await settle(order.id, [
    alert(env, "paid_after_cancel", order.id, messages.paidAfterCancelTelegram(order, ctx)),
    ...adminEmails(env).map((to) => email(env, "paid_after_cancel", order.id, to, forMarina)),
  ]);
}

/**
 * Tell the customer when Marina moves their order to a status they care about. Each goes once, so moving an order
 * back and forth in the admin doesn't repeat it.
 * @param {Env} env @param {Order} order @param {Settings} settings
 */
export async function notifyStatus(env, order, settings) {
  const what = TOLD[order.status];
  if (what) await settle(order.id, [watched(env, what, order, context(env, settings))]);
}

/** The email a status sends the customer. @type {Partial<Record<Order["status"], messages.WatchedEmail>>} */
const TOLD = { ready: "ready", cancelled: "cancelled", collected: "thank_you" };

/** Whether the customer has had the email a status sends. @param {Env} env @param {string} orderId @param {Order["status"]} status */
export async function statusTold(env, orderId, status) {
  const what = TOLD[status];
  return what ? wasSent(env.DB, WATCHED[what].kind, orderId) : false;
}

/**
 * Marina baked a paid-after-cancel order after all: the customer gets the booking confirmation they never had.
 * @param {Env} env @param {Order} order @param {Settings} settings
 */
export async function notifyReinstated(env, order, settings) {
  await settle(order.id, [watched(env, "confirmation", order, context(env, settings))]);
}

/** Marina refunded a cancelled order in CHIP and marked it here. @param {Env} env @param {Order} order @param {Settings} settings */
export async function notifyRefunded(env, order, settings) {
  await settle(order.id, [watched(env, "refunded", order, context(env, settings))]);
}

/**
 * Marina changed the order's day, time or plaques. Every change is its own email, so `now` makes the ref unique.
 * @param {Env} env @param {Order} order @param {Settings} settings @param {Date} now
 */
export async function notifyChanged(env, order, settings, now) {
  await settle(order.id, [
    watched(env, "changed", order, context(env, settings), `${order.id}~changed-${now.toISOString()}`),
  ]);
}

/**
 * Send a failed email again from the order page. Clearing the failure is the compare-and-set: of two taps, only the
 * one that clears it sends. A failure records it again, so Today still shows it.
 * @param {Env} env @param {Order} order @param {Settings} settings @param {messages.WatchedEmail} what @param {Date} now
 * @returns {Promise<"sent" | "failed" | "not_failed">}
 */
export async function resendEmail(env, order, settings, what, now) {
  if (!(await release(env.DB, failureOf(what, order.id, now)))) return "not_failed";
  try {
    await watched(env, what, order, context(env, settings), `${order.id}~resent-${now.toISOString()}`);
    return "sent";
  } catch (error) {
    logEvent("email_failed", { ref: order.id, error: errorName(error) });
    return "failed";
  }
}

/** Requests in 24 hours that each get their own Telegram alert. Past it, one says to look in the admin. */
export const REQUEST_ALERTS = 30;

/** A custom-cake request arrived. @param {Env} env @param {CustomRequest} request */
export async function notifyRequest(env, request) {
  const forMarina = messages.newRequestForMarina(request, env.SITE_URL);
  const now = new Date();
  const many = (await alertsSent(env.DB, "new_request", now)) >= REQUEST_ALERTS;
  await settle(request.id, [
    many
      ? alert(env, "ops", `many_requests:${todayInMalaysia(now)}`, messages.manyRequestsTelegram(env.SITE_URL))
      : alert(env, "new_request", request.id, messages.newRequestTelegram(request, env.SITE_URL)),
    ...adminEmails(env).map((to) => email(env, "new_request", request.id, to, forMarina, FORM_LIMITS.new_request)),
    email(
      env,
      "request_received",
      request.id,
      request.email,
      messages.requestReceived(request, env.SITE_URL),
      FORM_LIMITS.request_received,
    ),
  ]);
}

/** Marina quoted a custom cake; send the customer the payment link. @param {Env} env @param {Order} order @param {Settings} settings */
export async function notifyQuote(env, order, settings) {
  await settle(order.id, [watched(env, "quote", order, context(env, settings))]);
}

/** An unpaid custom quote is close to expiring. @param {Env} env @param {Order} order @param {Settings} settings */
export async function notifyQuoteReminder(env, order, settings) {
  await settle(order.id, [
    email(env, "quote_reminder", order.id, order.email, messages.quoteReminder(order, context(env, settings))),
  ]);
}

/**
 * A day-before reminder, once for each day it is about, so an order or pop-up moved to a later day is reminded again.
 * Reminders were recorded under the order's id alone until January 2027: one of those sent the day before `date` was this one.
 * @param {Env} env @param {"reminder" | "popup_reminder"} kind @param {{ id: string, email: string }} to
 * @param {string} date  The day to collect. @param {Rendered} rendered
 */
export async function remind(env, kind, to, date, rendered) {
  const before = await sentAt(env.DB, kind, to.id);
  if (before && addDays(todayInMalaysia(new Date(before)), 1) === date) return false;
  return email(env, kind, `${to.id}~${date}`, to.email, rendered);
}

/** The day before collection. @param {Env} env @param {Order} order @param {Settings} settings */
export async function notifyReminder(env, order, settings) {
  await settle(order.id, [
    remind(env, "reminder", order, order.pickupDate, messages.collectionReminder(order, context(env, settings))),
  ]);
}

/**
 * Marina's morning digest, by Telegram and email.
 * @param {Env} env @param {DigestDay[]} days  Today, then tomorrow.
 * @param {import("./emails/messages.js").WaitlistNews | null} [waitlist]
 */
export async function notifyDigest(env, days, waitlist = null) {
  const today = days[0]?.date;
  if (!today) return;
  const digest = messages.morningDigest(days, env.SITE_URL, waitlist);
  await settle(today, [
    alert(env, "digest", today, messages.morningDigestTelegram(days, env.SITE_URL, waitlist)),
    ...adminEmails(env).map((to) => email(env, "digest", today, to, digest)),
  ]);
}
