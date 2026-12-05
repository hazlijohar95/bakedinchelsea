// @ts-check
// Sends emails to customers and Marina, and Telegram alerts to Marina. Each message goes at most once per order:
// it is recorded in the sent ledger before sending, and released if the send fails so a later run can retry.
// A failed notification is logged, never fatal to the order.

import { claim, release } from "./emails/ledger.js";
import * as messages from "./emails/messages.js";
import { logEvent } from "./security/log.js";

/** @typedef {import("./env.js").Env} Env */
/** @typedef {Omit<import("./db.js").Order, "events">} Order */
/** @typedef {import("./db.js").CustomRequest} CustomRequest */
/** @typedef {import("./domain/settings.js").Settings} Settings */
/** @typedef {import("./emails/ledger.js").Kind} Kind */
/** @typedef {import("./emails/layout.js").Rendered} Rendered */
/** @typedef {import("./emails/digest.js").DigestDay} DigestDay */
/** @typedef {{ to: string, subject: string, html: string, text: string }} Mail */

export const { longDate } = messages;

/** @param {Env} env */
export const adminEmails = (env) =>
  env.ADMIN_EMAILS.split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

/** @param {Env} env @param {Mail} mail */
export async function sendEmail(env, mail) {
  if (env.DEV === "1") {
    console.log(`\n[email] to ${mail.to}: ${mail.subject}\n${mail.text}\n`);
    return;
  }
  await env.EMAIL.send({
    from: { email: env.MAIL_FROM, name: "Baked in Chelsea" },
    to: mail.to,
    subject: mail.subject,
    replyTo: env.REPLY_TO || undefined,
    html: mail.html,
    text: mail.text,
  });
}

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

/**
 * @param {Env} env @param {import("./emails/ledger.js").Delivery} delivery @param {() => Promise<void>} send
 */
async function once(env, delivery, send) {
  if (!(await claim(env.DB, delivery, new Date()))) return;
  try {
    await send();
  } catch (error) {
    await release(env.DB, delivery).catch((e) => console.error("could not release notification", delivery, e));
    throw error;
  }
}

/** @param {Env} env @param {Kind} kind @param {string} ref @param {string} to @param {Rendered} rendered */
const email = (env, kind, ref, to, rendered) =>
  once(env, { kind, ref, recipient: to }, () => sendEmail(env, { to, ...rendered }));

/** @param {Env} env @param {Kind} kind @param {string} ref @param {string} text */
const alert = (env, kind, ref, text) => once(env, { kind, ref, recipient: "telegram" }, () => telegram(env, text));

/** Run every send; log failures instead of throwing. @param {Promise<unknown>[]} sends */
async function settle(sends) {
  for (const result of await Promise.allSettled(sends)) {
    if (result.status === "rejected") {
      const reason = result.reason;
      logEvent("email_failed", { error: reason instanceof Error ? reason.name : "unknown" });
    }
  }
}

/** @param {Env} env @param {Settings} settings @returns {messages.Context} */
const context = (env, settings) => ({ siteUrl: env.SITE_URL, settings });

/**
 * Payment confirmed. `late` means it arrived after the hold lapsed, so the day may now be over capacity.
 * @param {Env} env @param {Order} order @param {Settings} settings @param {boolean} late
 */
export async function notifyPaid(env, order, settings, late) {
  const ctx = context(env, settings);
  const forMarina = messages.newOrderForMarina(order, ctx, late);
  await settle([
    email(env, "confirmed", order.id, order.email, messages.orderConfirmed(order, ctx)),
    alert(env, "new_order", order.id, messages.newOrderTelegram(order, ctx, late)),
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
  await settle([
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
  const ctx = context(env, settings);
  if (order.status === "ready")
    await settle([email(env, "ready", order.id, order.email, messages.orderReady(order, ctx))]);
  if (order.status === "cancelled")
    await settle([email(env, "cancelled", order.id, order.email, messages.orderCancelled(order, ctx))]);
  if (order.status === "collected")
    await settle([email(env, "thank_you", order.id, order.email, messages.thankYou(order))]);
}

/** A custom-cake request arrived. @param {Env} env @param {CustomRequest} request */
export async function notifyRequest(env, request) {
  const forMarina = messages.newRequestForMarina(request, env.SITE_URL);
  await settle([
    alert(env, "new_request", request.id, messages.newRequestTelegram(request, env.SITE_URL)),
    ...adminEmails(env).map((to) => email(env, "new_request", request.id, to, forMarina)),
    email(env, "request_received", request.id, request.email, messages.requestReceived(request)),
  ]);
}

/** Marina quoted a custom cake; send the customer the payment link. @param {Env} env @param {Order} order @param {Settings} settings */
export async function notifyQuote(env, order, settings) {
  await settle([email(env, "quote", order.id, order.email, messages.quote(order, context(env, settings)))]);
}

/** An unpaid custom quote is close to expiring. @param {Env} env @param {Order} order @param {Settings} settings */
export async function notifyQuoteReminder(env, order, settings) {
  await settle([
    email(env, "quote_reminder", order.id, order.email, messages.quoteReminder(order, context(env, settings))),
  ]);
}

/** The day before collection. @param {Env} env @param {Order} order @param {Settings} settings */
export async function notifyReminder(env, order, settings) {
  await settle([
    email(env, "reminder", order.id, order.email, messages.collectionReminder(order, context(env, settings))),
  ]);
}

/** Marina's morning digest, by Telegram and email. @param {Env} env @param {DigestDay[]} days  Today, then tomorrow. */
export async function notifyDigest(env, days) {
  const today = days[0]?.date;
  if (!today) return;
  const digest = messages.morningDigest(days, env.SITE_URL);
  await settle([
    alert(env, "digest", today, messages.morningDigestTelegram(days, env.SITE_URL)),
    ...adminEmails(env).map((to) => email(env, "digest", today, to, digest)),
  ]);
}
