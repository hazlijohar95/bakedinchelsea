// @ts-check
// A pop-up's emails to the priority list, to people invited from the waitlist and to everyone who asked to hear about
// later pop-ups, before they go: each one drawn as it will be sent, Marina's own words in it, and a test copy to
// herself. The last of them is sent from here too. For app/routes/_shell/popups/$id/emails.tsx.

import { withFlash } from "../admin/shared/ui.js";
import { emailNotes, saveEmailNote } from "../db/email-notes.js";
import { listProducts } from "../db/menu.js";
import { newsCounts, startNews } from "../db/news.js";
import { getPopup } from "../db/popups.js";
import { priorityTold } from "../db/priority.js";
import { getSettings } from "../db/settings.js";
import { releaseToSend, waitlistCounts, waitlistForPopup } from "../db/waitlist.js";
import { dateTime } from "../domain/dates.js";
import { earlyFrom, earlyUntil, ID, LAST_CALL_MS, leftForOthers } from "../domain/popup.js";
import { heldForList, KEEP, listsTurn, listTurnEnds, toOpen, turnEnds } from "../domain/rounds.js";
import { FROM_MARINA } from "../emails/layout.js";
import { nextPopup } from "../emails/news.js";
import { chooseFirst, lastTurn, yourTurnNow } from "../emails/priority.js";
import { releaseOffer } from "../emails/release.js";
import { invitation, lastCall, release, slicesOpened, turnEnding } from "../emails/waitlist.js";
import { field } from "../http.js";
import { sendKind } from "../notify.js";
import { sendWithResend } from "../resend.js";
import { errorName, logEvent } from "../security/log.js";
import { liveState } from "./live.js";
import { worthTelling } from "./news.js";
import { oneEach } from "./notify.js";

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
  hears: false,
  invited: false,
  placeId: null,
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
    name: "Pop-up announcement",
    when: "Sent when you select Send below. New subscribers also receive it until pre-orders close.",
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
  const [from, until] = [earlyFrom(p), earlyUntil(p)];
  if (!from) return [];
  const [waitlist, live, menu, everyone] = await Promise.all([
    waitlistForPopup(c.env.DB, p.id),
    liveState(c.env.DB, p, c.now),
    listProducts(c.env.DB, { includeHidden: true }),
    releaseToSend(c.env.DB, p.id, c.now),
  ]);
  // As automatic invitations would say it if they started now, until they have.
  const keep = p.rounds?.keep ?? KEEP;
  const listUntil = p.rounds?.listUntil ?? listTurnEnds(c.now);
  const left = leftForOthers(live) + (p.rounds?.openedAt ? 0 : toOpen(live, keep));
  const turn = turnEnds(c.now, p);
  const held = oneEach(live, await priorityTold(c.env.DB, p.id, c.now));
  const site = c.env.SITE_URL;
  const list = /** @type {const} */ ("list");
  const invited = /** @type {const} */ ("waitlist");
  const lastCallFrom = dateTime(new Date(Date.parse(until) - LAST_CALL_MS).toISOString());
  return [
    {
      kind: "priority_open",
      audience: list,
      name: "Invitation",
      when: "Sent from the Priority list page or an individual entry. Enables pre-orders immediately.",
      mail: yourTurnNow(SAMPLE, p, heldForList(live), site, notes.list),
    },
    ...(waitlist && (live.kept || listsTurn(p))
      ? [
          {
            kind: /** @type {const} */ ("priority_turn"),
            audience: list,
            name: "Turn ending",
            when: "Sent when you start automatic invitations, to invited customers who haven't pre-ordered.",
            mail: chooseFirst(SAMPLE, p, { held, until: listUntil }, site),
          },
          {
            kind: /** @type {const} */ ("priority_ending"),
            audience: list,
            name: "Turn reminder",
            when: "Sent 12 hours after that email, to those who still haven't pre-ordered.",
            mail: chooseFirst(SAMPLE, p, { held, until: listUntil, again: true }, site),
          },
        ]
      : []),
    {
      kind: "priority_last",
      audience: list,
      name: "Final reminder",
      when: `Sent automatically from ${lastCallFrom} to invited customers who haven't pre-ordered.`,
      mail: lastTurn(SAMPLE, p, live.inv.poolLeft, site),
    },
    ...(waitlist
      ? [
          {
            kind: /** @type {const} */ ("waitlist_invite"),
            audience: invited,
            name: "Invitation",
            when:
              c.now.getTime() < Date.parse(from)
                ? `Sent from the Waitlist page. Invite now sends it immediately and enables pre-orders. Other invitations are sent on ${dateTime(from)}.`
                : "Sent when you invite entries from the Waitlist page.",
            mail: invitation(
              SAMPLE,
              p,
              await waitlistCounts(c.env.DB, waitlist.id, { openOnly: c.now.getTime() < Date.parse(from) }),
              site,
              c.now,
              notes.waitlist,
              p.rounds && turn,
            ),
          },
          {
            kind: /** @type {const} */ ("waitlist_release"),
            audience: invited,
            name: "Open to everyone",
            when: "Sent once to everyone on the waitlist without a pass, if you choose to email everyone at once on the Waitlist page.",
            mail: release(
              SAMPLE,
              p,
              { ...releaseOffer(live, menu), people: everyone.told + everyone.people.length },
              site,
            ),
          },
          {
            kind: /** @type {const} */ ("waitlist_again"),
            audience: invited,
            name: "Slices opened up",
            when: "Sent by automatic invitations when the priority list's turn ends, to people invited before then who haven't pre-ordered.",
            mail: slicesOpened(SAMPLE, p, turn, site),
          },
          {
            kind: /** @type {const} */ ("waitlist_turn"),
            audience: invited,
            name: "Turn ending",
            when: "Sent by automatic invitations from 12 hours after the invitation, to customers who haven't pre-ordered.",
            mail: turnEnding(SAMPLE, p, turn, site),
          },
          {
            kind: /** @type {const} */ ("waitlist_nudge"),
            audience: invited,
            name: "Final reminder",
            when: `Sent automatically from ${lastCallFrom} to invited customers who haven't pre-ordered.`,
            mail: lastCall(SAMPLE, p, left, site),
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
  if (p.status === "draft") return blocked("Publish the pop-up before sending this email.");
  if (live.phase === "sold_out") return blocked("Sending is disabled because the pop-up is sold out.");
  if (!worthTelling(live.phase)) return blocked("Sending is disabled because pre-orders are closed.");
  if (!receiptDetails.trim())
    return blocked("Business details are required in these emails. Add your registered name and address.", true);
  if (!counts.started && !counts.waiting) return blocked("No subscribers to email.");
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
    return { error: "Reload the page and try again." };
  // A box for each on one page, so each has its own name.
  const box = `note_${audience}`;
  const typed = form.get(box);
  const note = typeof typed === "string" ? typed.replace(/\r\n?/g, "\n").trim() : "";
  if (note.length > NOTE_MAX) return { error: `Message must be ${NOTE_MAX} characters or fewer.`, field: box };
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
  if (!email) return { error: "This email is no longer available for this pop-up. Reload the page." };
  try {
    const mail = { ...email.mail, to: c.admin, subject: `Test: ${email.mail.subject}` };
    // The way the real one goes, so a test shows that way works.
    if (email.stopUrl)
      await sendWithResend(c.env, { ...mail, from: c.env.NEWS_FROM, fromName: FROM_MARINA, stopUrl: email.stopUrl });
    else await sendKind(c.env, email.kind, mail);
  } catch (error) {
    logEvent("email_failed", { ref: `test:${kind}`, error: errorName(error) });
    return { error: "Test email failed to send. Try again in a few minutes." };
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
