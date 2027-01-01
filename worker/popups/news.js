// @ts-check
// Cron: tells everyone who asked to hear about later pop-ups about the next one, once Marina has said to
// (docs/popups.md, "Telling everyone who asked"). They go through Resend, so they use none of the day's emails for orders.

import { emailNotes } from "../db/email-notes.js";
import { claim, recordFailure, release } from "../db/ledger.js";
import { newsOffToSend, newsRef, newsToSend } from "../db/news.js";
import { listPopups } from "../db/popups.js";
import { getSettings } from "../db/settings.js";
import { earlyFrom } from "../domain/popup.js";
import { nextPopup, nextPopupOff } from "../emails/news.js";
import { ResendError, sendWithResend } from "../resend.js";
import { errorName, logEvent } from "../security/log.js";
import { liveState } from "./live.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").Phase} Phase */
/** @typedef {import("../db/news.js").NewsKind} NewsKind */
/** @typedef {import("../db/news.js").Reader} Reader */

/** One after another, so a run stays within the 10 a second Resend takes. */
export const NEWS_BATCH = 100;

/** Whether there is still something to come for. @param {Phase} phase */
export const worthTelling = (phase) => phase === "upcoming" || phase === "early" || phase === "open";

/**
 * One email, at most once. An address Resend refuses waits longer each time. Any other failure isn't the address's
 * fault, so it is thrown: the run stops, Marina hears that a job failed, and the next run carries on from here.
 * @param {Env} env @param {NewsKind} kind @param {Reader} reader @param {Popup} popup
 * @param {import("../emails/news.js").News} mail
 */
async function send(env, kind, reader, popup, mail) {
  const ref = newsRef(reader.id, popup.id);
  const delivery = { kind, ref, recipient: reader.email };
  if (!(await claim(env.DB, delivery, new Date()))) return;
  try {
    await sendWithResend(env, { from: env.NEWS_FROM, to: reader.email, ...mail }, `${kind}/${ref}`);
  } catch (error) {
    await release(env.DB, delivery);
    if (!(error instanceof ResendError && error.status === 422)) throw error;
    logEvent("email_failed", { ref: popup.id, error: errorName(error) });
    await recordFailure(env.DB, kind, ref, new Date());
  }
}

/** @param {Env} env @param {Date} now */
export async function sendPopupNews(env, now) {
  const popups = await listPopups(env.DB, { statuses: ["published", "cancelled"], endedAfter: now.toISOString() });
  let left = NEWS_BATCH;
  for (const popup of popups) {
    if (left <= 0) break;
    const off = popup.status === "cancelled";
    if (!off && !worthTelling((await liveState(env.DB, popup, now)).phase)) continue;
    const due = off
      ? await newsOffToSend(env.DB, popup.id, now, left)
      : await newsToSend(env.DB, { id: popup.id, early: earlyFrom(popup) !== null }, now, left);
    if (!due.length) continue;
    const [settings, notes] = await Promise.all([getSettings(env.DB), emailNotes(env.DB, popup.id)]);
    const sender = { siteUrl: env.SITE_URL, business: settings.receiptDetails };
    // Resend's rules ask for the business's name and address in every one. The Emails page says when they're missing.
    if (!off && !sender.business.trim()) continue;
    left -= due.length;
    for (const reader of due) {
      const mail = off ? nextPopupOff(reader, popup, sender) : nextPopup(reader, popup, sender, now, notes.news);
      await send(env, off ? "popup_news_off" : "popup_news", reader, popup, mail);
    }
  }
}
