// @ts-check
// The words sent to people who asked to hear about later pop-ups: that one is coming, and that it's off.
// worker/popups/news.js decides when they go out.

import { inviteOnly, offersPreorders, opensAt, sliceWord, whenText } from "../domain/popup.js";
import { FROM_MARINA, moment, ownWords, renderEmail } from "./layout.js";
import { ART, popupFacts } from "./waitlist.js";

/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("./layout.js").Rendered} Rendered */
/** @typedef {{ siteUrl: string, business: string }} Sender  `business` is the registered name and address, from Settings. */
/** @typedef {Rendered & { fromName: string, stopUrl: string }} News */

/** Stops these emails without signing in. @param {string} siteUrl @param {string} readerId */
export const stopNewsUrl = (siteUrl, readerId) => `${siteUrl}/account/news/stop/${readerId}`;

/** @param {Omit<import("./layout.js").Email, "siteUrl" | "fromName" | "list">} email @param {string} readerId @param {Sender} s @returns {News} */
function news(email, readerId, { siteUrl, business }) {
  const stopUrl = stopNewsUrl(siteUrl, readerId);
  const list = { why: "You asked us to email you about future pop-ups.", stopUrl, business };
  return { ...renderEmail({ ...email, siteUrl, fromName: FROM_MARINA, list }), fromName: FROM_MARINA, stopUrl };
}

/** How to get a slice, as it stands when this is sent. @param {Popup} p @param {Date} now */
function howToBuy(p, now) {
  if (!offersPreorders(p)) return "Slices are sold at the table on the day, while they last.";
  if (inviteOnly(p)) return "Pre-orders are by invitation only.";
  const opens = opensAt(p);
  return opens && now.getTime() < Date.parse(opens)
    ? `Pre-orders open to everyone ${moment(opens)}.`
    : `Pre-orders are open now, so you can choose your ${sliceWord(p.perPersonMax)} and pay online.`;
}

/**
 * The next pop-up is up.
 * @param {{ id: string, name: string }} reader @param {Popup} p @param {Sender} s @param {Date} now
 * @param {string} [note]  Marina's own words.
 */
export function nextPopup(reader, p, s, now, note = "") {
  return news(
    {
      subject: `${p.title}: ${whenText(p)}`,
      preheader: `${p.venue}, ${p.area}. ${howToBuy(p, now)}`,
      art: ART,
      heading: `We're doing another pop-up${reader.name && `, ${reader.name}`}.`,
      lede: "You asked to hear about the next one, so here it is.",
      blocks: [
        ...ownWords(note),
        { kind: "facts", rows: popupFacts(p) },
        { kind: "note", text: howToBuy(p, now) },
        { kind: "button", label: "See the pop-up", href: `${s.siteUrl}/popups/${p.id}` },
      ],
    },
    reader.id,
    s,
  );
}

/** It's off, to those told it was on. @param {{ id: string }} reader @param {Popup} p @param {Sender} s */
export const nextPopupOff = (reader, p, s) =>
  news(
    {
      subject: `${p.title} on ${whenText(p)} is cancelled`,
      preheader: "You haven't paid for anything, so there's nothing you need to do.",
      heading: `We're sorry, ${p.title} is cancelled.`,
      lede: "You haven't paid for anything, so there's nothing you need to do. We'll email you when there's another.",
      blocks: [],
    },
    reader.id,
    s,
  );
