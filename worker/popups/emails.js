// @ts-check
// A pop-up's emails to the priority list and to people invited from the waitlist, before they go: each one drawn as it
// will be sent, Marina's own words in it, and a test copy to herself. For app/routes/_shell/popups/$id/emails.tsx.

import { withFlash } from "../admin/ui.js";
import { emailNotes, saveEmailNote } from "../db/email-notes.js";
import { getPopup } from "../db/popups.js";
import { waitlistCounts, waitlistForPopup } from "../db/waitlist.js";
import { dateTime } from "../domain/dates.js";
import { earlyFrom, ID, opensAt } from "../domain/popup.js";
import { yourTurnNow, yourTurnSoon } from "../emails/priority.js";
import { invitation, lastCall } from "../emails/waitlist.js";
import { field } from "../http.js";
import { sendEmail } from "../notify.js";
import { errorName, logEvent } from "../security/log.js";
import { NUDGE_BEFORE_MS } from "../waitlist/notify.js";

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
 * The emails, in the order they go, by the ledger kind each is sent under. None without early access: these emails are
 * about nothing else.
 * @param {AdminCtx} c @param {Popup} p
 * @returns {Promise<{ kind: string, audience: Audience, name: string, when: string, mail: Rendered }[]>}
 */
async function emailsOf(c, p) {
  const [from, until] = [earlyFrom(p), opensAt(p)];
  if (!from || !until) return [];
  const [notes, waitlist] = await Promise.all([emailNotes(c.env.DB, p.id), waitlistForPopup(c.env.DB, p.id)]);
  const site = c.env.SITE_URL;
  const list = /** @type {const} */ ("list");
  const invited = /** @type {const} */ ("waitlist");
  return [
    {
      kind: "priority_soon",
      audience: list,
      name: "Your turn is coming",
      when: `When you press Email on the Priority list page, if that's before ${dateTime(from)}.`,
      mail: yourTurnSoon(SAMPLE, p, site, notes.list),
    },
    {
      kind: "priority_open",
      audience: list,
      name: "It's your turn",
      when: `By itself from ${dateTime(from)}, to everyone who hasn't pre-ordered, once you have pressed Email.`,
      mail: yourTurnNow(SAMPLE, p, site, notes.list),
    },
    ...(waitlist
      ? [
          {
            kind: "waitlist_invite",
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
            kind: "waitlist_nudge",
            audience: invited,
            name: "Last call",
            when: `By itself from ${dateTime(new Date(Date.parse(until) - NUDGE_BEFORE_MS).toISOString())}, to anyone invited who hasn't pre-ordered.`,
            mail: lastCall(SAMPLE, p, site),
          },
        ]
      : []),
  ];
}

/** @param {AdminCtx} c @param {string} id */
export async function loadPopupEmails(c, id) {
  const popup = ID.test(id) ? await getPopup(c.env.DB, id) : null;
  if (!popup) return null;
  const [emails, notes] = await Promise.all([emailsOf(c, popup), emailNotes(c.env.DB, id)]);
  return {
    popup: { id, title: popup.title },
    notes,
    noteMax: NOTE_MAX,
    /** Where a test goes. */
    you: c.admin,
    emails: emails.map(({ mail, ...e }) => ({ ...e, subject: mail.subject, html: mail.html })),
  };
}

/** @param {string} id */
const pageOf = (id) => `/admin/popups/${id}/emails`;

/** Keep her words for one audience. Emails still to go carry them; those sent don't change. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function saveNote(c, form) {
  const id = field(form, "id", 40);
  const audience = field(form, "audience", 10);
  if (!ID.test(id) || !(await getPopup(c.env.DB, id))) return { to: "/admin/popups" };
  if (audience !== "list" && audience !== "waitlist") return { error: "Refresh the page and try again." };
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
    await sendEmail(c.env, { to: c.admin, ...email.mail, subject: `Test: ${email.mail.subject}` });
  } catch (error) {
    logEvent("email_failed", { ref: `test:${kind}`, error: errorName(error) });
    return { error: "The test couldn't be sent. Nobody else was emailed. Try again in a few minutes." };
  }
  return { to: withFlash(pageOf(id), "email_test_sent") };
}
