// @ts-check
// The words sent to the priority list, as pure functions: that they can pre-order, a last call, and that the pop-up is off.
// worker/popups/notify.js decides when they go out. The list was written by hand, so each carries a personal link that
// uses the place whatever details they type.

import { earlyFrom, opensAt, slicesText, sliceWord } from "../domain/popup.js";
import { moment, ownWords, renderEmail } from "./layout.js";
import { whenText } from "./popups.js";
import { ART, popupFacts } from "./waitlist.js";

/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("./layout.js").Rendered} Rendered */
/** @typedef {{ id: string, name: string }} Place */

/** Their own link: it fills in their details on the pop-up's page and uses their place. @param {string} siteUrl @param {string} placeId @param {string} popupId */
export const placeUrl = (siteUrl, placeId, popupId) => `${siteUrl}/popups/${popupId}?p=${placeId}`;

/** @param {Popup} p */
const rules = (p) => [
  `Choose your ${sliceWord(p.perPersonMax)} and pay online to reserve ${p.perPersonMax === 1 ? "it" : "them"}.`,
  p.listReserve > 0 && opensAt(p)
    ? `We're keeping ${slicesText(p.listReserve)} for the priority list until ${moment(opensAt(p) ?? p.startsAt)}. Flavours go in the order people pay.`
    : "Slices go in the order people pay, while they last.",
  "Your place is for one pre-order. Order from the button above, and keep the link to yourself: whoever opens it can use it.",
  "Once you've paid, your pass comes by email. Show it at the table and collect, with no queue to pay.",
];

/**
 * They can pre-order: as soon as Marina tells them, or once early access is open.
 * @param {Place} e @param {Popup} p @param {string} siteUrl @param {string} [note]  Marina's own words. @returns {Rendered}
 */
export function yourTurnNow(e, p, siteUrl, note = "") {
  const until = opensAt(p);
  return renderEmail({
    siteUrl,
    subject: `It's your turn: pre-order for ${p.title} now`,
    preheader: "You're on our priority list, so you can choose now.",
    art: ART,
    heading: `It's your turn, ${e.name}.`,
    lede: `You're on our priority list, so you can pre-order for ${p.title} now.${until ? ` Pre-orders open to everyone ${moment(until)}, if any slices are left.` : ""}`,
    blocks: [
      ...ownWords(note),
      { kind: "button", label: `Choose my ${sliceWord(p.perPersonMax)}`, href: placeUrl(siteUrl, e.id, p.id) },
      { kind: "facts", rows: popupFacts(p) },
      { kind: "section", text: "Good to know" },
      { kind: "list", items: rules(p) },
    ],
  });
}

/**
 * A reminder in the last hours before it opens to everyone, to those told who haven't pre-ordered.
 * @param {Place} e @param {Popup} p @param {string} siteUrl @returns {Rendered}
 */
export function lastTurn(e, p, siteUrl) {
  const until = opensAt(p) ?? p.startsAt;
  return renderEmail({
    siteUrl,
    subject: `Your early access to ${p.title} ends ${moment(until)}`,
    preheader: "After that, any slices left go on sale to everyone.",
    art: ART,
    heading: `Still want a slice, ${e.name}?`,
    lede: `You're on our priority list, and your turn to choose first ends ${moment(until)}. After that, any slices left go on sale to everyone.`,
    blocks: [
      { kind: "button", label: `Choose my ${sliceWord(p.perPersonMax)}`, href: placeUrl(siteUrl, e.id, p.id) },
      { kind: "facts", rows: popupFacts(p) },
      {
        kind: "text",
        text: "Can't make it this time? No need to reply. You keep your place on the list for the next pop-up.",
      },
    ],
  });
}

/** The pop-up is cancelled, and they hadn't pre-ordered. @param {Popup} p @param {string} siteUrl @returns {Rendered} */
export function turnOff(p, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `${p.title} on ${whenText(p)} is cancelled`,
    preheader: "You haven't paid for anything, so there's nothing you need to do.",
    heading: `We're sorry, ${p.title} is cancelled.`,
    lede: "You haven't paid for anything, so there's nothing you need to do. You keep your place on our priority list for the next pop-up.",
    blocks: [],
  });
}

/**
 * What Marina sends someone herself, by WhatsApp: most often someone who gave only a phone number.
 * `told`: she has let them pre-order already.
 * @param {Place} e @param {Popup} p @param {string} siteUrl @param {Date} now @param {boolean} told
 */
export function placeMessage(e, p, siteUrl, now, told) {
  const from = earlyFrom(p);
  const turn =
    !told && from && now.getTime() < Date.parse(from)
      ? `Your turn to pre-order starts ${moment(from)}`
      : "You can pre-order now";
  return `Hi ${e.name}, it's Baked in Chelsea. You're on our priority list for ${p.title}, ${whenText(p)}. ${turn}, with your own link: ${placeUrl(siteUrl, e.id, p.id)} Please keep it to yourself: it's for one pre-order, and whoever opens it can use it.`;
}
