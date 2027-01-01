// @ts-check
// A pop-up's emails to the priority list, to people invited from the waitlist and to everyone who asked to hear about
// later pop-ups, before they go: each one drawn as it will be sent, Marina's own words in it, and a test copy to
// herself. The last of them is sent from here too. For app/routes/_shell/popups/$id/emails.tsx.

import { withFlash } from "../admin/ui.js";
import { emailNotes, saveEmailNote } from "../db/email-notes.js";
import { newsCounts, startNews } from "../db/news.js";
import { getPopup } from "../db/popups.js";
import { getSettings } from "../db/settings.js";
import { waitlistCounts, waitlistForPopup } from "../db/waitlist.js";
import { dateTime } from "../domain/dates.js";
import { earlyFrom, ID, LAST_CALL_MS, opensAt } from "../domain/popup.js";
import { FROM_MARINA } from "../emails/layout.js";
import { nextPopup } from "../emails/news.js";
import { lastTurn, yourTurnNow } from "../emails/priority.js";
import { invitation, lastCall } from "../emails/waitlist.js";
import { field } from "../http.js";
import { sendKind } from "../notify.js";
import { sendWithResend } from "../resend.js";
import { errorName, logEvent } from "../security/log.js";
import { liveState } from "./live.js";
import { worthTelling } from "./news.js";

/** @typedef {import("../admin/app.js").AdminCtx} AdminCtx */
/** @typedef {import("../admin/app.js").ActionResult} ActionResult */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../db/email-notes.js").Audience} Audience */
/** @typedef {import("../emails/layout.js").Rendered} Rendered */

export const NOTE_MAX = 600;

/** Who a preview is written to. Its links carry no real place or invitation, so they open the page as anyone sees it. */
const SAMPLE = {
  id: "preview",
  name: "Aisha",
  email: "",
  waitlistId: "",
  accessKey: "preview",
  code: "",
  popupId: null,
};

/**
 * @typedef {{ kind: import("../db/ledger.js").Kind, audience: Audience, name: string, when: string, mail: Rendered, stopUrl?: string }} Preview
 *   By the ledger kind it is sent under. `stopUrl` is on those Resend sends.
 */

/** The one to everyone who asked. @param {AdminCtx} c @param {Popup} p @param {string} note @returns {Promise<Preview>} */
async function newsPreview(c, p, note) {
  const { receiptDetails } = await getSettings(c.env.DB);
  const mail = nextPopup(SAMPLE, p, { siteUrl: c.env.SITE_URL, business: receiptDetails }, c.now, note);
  return {
    kind: "popup_news",
    audience: "news",
    name: "The next pop-up",
    when: "When you press Email below. Anyone who asks later gets it too, until pre-orders close.",
    mail,
    stopUrl: mail.stopUrl,
  };
}

/**
 * The emails, in the order they are shown.
 * @param {AdminCtx} c @param {Popup} p @returns {Promise<Preview[]>}
 */
async function emailsOf(c, p) {
  const notes = await emailNotes(c.env.DB, p.id);
  const [early, news] = await Promise.all([earlyEmails(c, p, notes), newsPreview(c, p, notes.news)]);
  return [...early, news];
}

/**
 * To the priority list and to invitees, in the order they go. None without early access: these are about nothing else.
 * @param {AdminCtx} c @param {Popup} p @param {Record<Audience, string>} notes @returns {Promise<Preview[]>}
 */
async function earlyEmails(c, p, notes) {
  const [from, until] = [earlyFrom(p), opensAt(p)];
  if (!from || !until) return [];
  const waitlist = await waitlistForPopup(c.env.DB, p.id);
  const site = c.env.SITE_URL;
  const list = /** @type {const} */ ("list");
  const invited = /** @type {const} */ ("waitlist");
  const lastCallFrom = dateTime(new Date(Date.parse(until) - LAST_CALL_MS).toISOString());
  return [
    {
      kind: "priority_open",
      audience: list,
      name: "It's your turn",
      when: "When you press Email on the Priority list page, or on one person's. They can pre-order from then on.",
      mail: yourTurnNow(SAMPLE, p, site, notes.list),
    },
    {
      kind: "priority_last",
      audience: list,
      name: "Last call",
      when: `By itself from ${lastCallFrom}, to anyone emailed who hasn't pre-ordered.`,
      mail: lastTurn(SAMPLE, p, site),
    },
    ...(waitlist
      ? [
          {
            kind: /** @type {const} */ ("waitlist_invite"),
            audience: invited,
            name: "You're invited",
            when: `When you invite people on the Waitlist page, from ${dateTime(from)}. Anyone you invite before then gets it then.`,
            mail: invitation(
              SAMPLE,
              p,
              await waitlistCounts(c.env.DB, waitlist.id),
              site,
              // As it will read when it goes, which is never before early access opens.
              new Date(Math.max(c.now.getTime(), Date.parse(from))),
              notes.waitlist,
            ),
          },
          {
            kind: /** @type {const} */ ("waitlist_nudge"),
            audience: invited,
            name: "Last call",
            when: `By itself from ${lastCallFrom}, to anyone invited who hasn't pre-ordered.`,
            mail: lastCall(SAMPLE, p, site),
          },
        ]
      : []),
  ];
}

/**
 * How the email to everyone who asked stands, and what stops it going, if anything. `settings`: it is put right there.
 * @param {AdminCtx} c @param {Popup} p
 * @returns {Promise<Awaited<ReturnType<typeof newsCounts>> & { blocked: { why: string, settings: boolean } | null }>}
 */
async function newsOf(c, p) {
  const [counts, { receiptDetails }, live] = await Promise.all([
    newsCounts(c.env.DB, { id: p.id, early: earlyFrom(p) !== null }, c.now),
    getSettings(c.env.DB),
    liveState(c.env.DB, p, c.now),
  ]);
  const blocked = (/** @type {string} */ why, settings = false) => ({ ...counts, blocked: { why, settings } });
  if (p.status === "draft") return blocked("Publish the pop-up first, so its page is there when the emails arrive.");
  if (live.phase === "sold_out") return blocked("It's sold out, so nobody new is being told.");
  if (!worthTelling(live.phase)) return blocked("It's too late to tell people about this pop-up.");
  if (!receiptDetails.trim())
    return blocked("These emails must say who you are: add your registered name and address first.", true);
  if (!counts.started && !counts.waiting)
    return blocked("Nobody to tell yet. People who tick “Email me about future pop-ups” show up here.");
  return { ...counts, blocked: null };
}

/** @param {AdminCtx} c @param {string} id */
export async function loadPopupEmails(c, id) {
  const popup = ID.test(id) ? await getPopup(c.env.DB, id) : null;
  if (!popup) return null;
  const [emails, notes, news] = await Promise.all([emailsOf(c, popup), emailNotes(c.env.DB, id), newsOf(c, popup)]);
  return {
    popup: { id, title: popup.title },
    notes,
    noteMax: NOTE_MAX,
    /** Where a test goes. */
    you: c.admin,
    news,
    emails: emails.map(({ kind, audience, name, when, mail }) => ({
      kind,
      audience,
      name,
      when,
      subject: mail.subject,
      html: mail.html,
    })),
  };
}

/** @param {string} id */
const pageOf = (id) => `/admin/popups/${id}/emails`;

/** Keep her words for one audience. Emails still to go carry them; those sent don't change. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function saveNote(c, form) {
  const id = field(form, "id", 40);
  const audience = field(form, "audience", 10);
  if (!ID.test(id) || !(await getPopup(c.env.DB, id))) return { to: "/admin/popups" };
  if (audience !== "list" && audience !== "waitlist" && audience !== "news")
    return { error: "Refresh the page and try again." };
  // A box for each on one page, so each has its own name.
  const box = `note_${audience}`;
  const typed = form.get(box);
  const note = typeof typed === "string" ? typed.replace(/\r\n?/g, "\n").trim() : "";
  if (note.length > NOTE_MAX) return { error: `Keep it to ${NOTE_MAX} characters.`, field: box };
  await saveEmailNote(c.env.DB, id, audience, note);
  return { to: withFlash(pageOf(id), note ? "email_note_saved" : "email_note_removed") };
}

/** One of the emails to whoever is signed in, and nobody else. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function sendTest(c, form) {
  const id = field(form, "id", 40);
  const kind = field(form, "kind", 30);
  const popup = ID.test(id) ? await getPopup(c.env.DB, id) : null;
  if (!popup) return { to: "/admin/popups" };
  const email = (await emailsOf(c, popup)).find((e) => e.kind === kind);
  if (!email) return { error: "That email isn't sent for this pop-up any more. Refresh the page." };
  try {
    const mail = { ...email.mail, to: c.admin, subject: `Test: ${email.mail.subject}` };
    // The way the real one goes, so a test shows that way works.
    if (email.stopUrl)
      await sendWithResend(c.env, { ...mail, from: c.env.NEWS_FROM, fromName: FROM_MARINA, stopUrl: email.stopUrl });
    else await sendKind(c.env, email.kind, mail);
  } catch (error) {
    logEvent("email_failed", { ref: `test:${kind}`, error: errorName(error) });
    return { error: "The test couldn't be sent. Nobody else was emailed. Try again in a few minutes." };
  }
  return { to: withFlash(pageOf(id), "email_test_sent") };
}

/**
 * Tell everyone who asked to hear about later pop-ups about this one. The cron sends them, a batch at a time.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function sendNews(c, form) {
  const id = field(form, "id", 40);
  const popup = ID.test(id) ? await getPopup(c.env.DB, id) : null;
  if (!popup) return { to: "/admin/popups" };
  const { blocked } = await newsOf(c, popup);
  if (blocked) return { error: blocked.why };
  await startNews(c.env.DB, id, c.now);
  return { to: withFlash(pageOf(id), "news_started") };
}
