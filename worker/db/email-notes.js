// @ts-check
// Marina's own words in a pop-up's emails: one note to the priority list, one to people invited from the waitlist,
// and one to everyone who asked to hear about later pop-ups.

import { text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {"list" | "waitlist" | "news"} Audience */

/** A pop-up's notes, "" where there is none. @param {Database} db @param {string} popupId @returns {Promise<Record<Audience, string>>} */
export async function emailNotes(db, popupId) {
  const { results } = await db.prepare("SELECT audience, note FROM email_notes WHERE popup_id = ?").bind(popupId).all();
  const note = (/** @type {Audience} */ a) => text(results.find((r) => r.audience === a)?.note);
  return { list: note("list"), waitlist: note("waitlist"), news: note("news") };
}

/** Keep a note, or remove it when it's empty. @param {Database} db @param {string} popupId @param {Audience} audience @param {string} note */
export async function saveEmailNote(db, popupId, audience, note) {
  const saved = note
    ? db
        .prepare(
          `INSERT INTO email_notes (popup_id, audience, note) VALUES (?, ?, ?)
           ON CONFLICT (popup_id, audience) DO UPDATE SET note = excluded.note`,
        )
        .bind(popupId, audience, note)
    : db.prepare("DELETE FROM email_notes WHERE popup_id = ? AND audience = ?").bind(popupId, audience);
  await saved.run();
}
