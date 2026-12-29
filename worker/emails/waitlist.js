// @ts-check
// The words of every waitlist email, as pure functions. worker/waitlist/notify.js decides when they go out.
// Each one says only what is true when it is sent: real dates, real counts, and no promise of slices, because
// invitations can outnumber them and the first to pay get them. Names are used in full, as in every email: the first
// word of a Malaysian Chinese name is the surname.

import { mapsUrl } from "../../site/js/maps.js";
import { rm } from "../domain/money.js";
import { cutoffAt, earlyFrom, opensAt, sliceWord } from "../domain/popup.js";
import { moment, ownWords, renderEmail } from "./layout.js";
import { NEXT_POPUP, whenText } from "./popups.js";

/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../db/waitlist.js").Outgoing} Outgoing */
/** @typedef {import("./layout.js").Block} Block */
/** @typedef {import("./layout.js").Rendered} Rendered */
/** @typedef {import("./layout.js").Fact} Fact */

/** The waitlist page's own room and cake, so an email from it looks like where they joined. */
export const ART = /** @type {const} */ ({ room: "blush", cake: "red-velvet-rose" });

/** @param {string} siteUrl @param {Pick<Outgoing, "id" | "accessKey">} e */
export const confirmUrl = (siteUrl, e) => `${siteUrl}/waitlist/confirm?w=${e.id}&k=${e.accessKey}`;
/** @param {string} siteUrl @param {Pick<Outgoing, "code">} e */
export const shareUrl = (siteUrl, e) => `${siteUrl}/waitlist?ref=${e.code}`;
/** WhatsApp, opened with an invitation to join by this link. @param {Pick<Waitlist, "title">} w @param {string} link */
export const shareOnWhatsApp = (w, link) =>
  `https://wa.me/?text=${encodeURIComponent(`I just joined the Baked in Chelsea ${w.title} waitlist. Join with my link: ${link}`)}`;
/** The invitation's own link: it fills in their details on the pop-up page and is what lets them order early. @param {string} siteUrl @param {Pick<Outgoing, "id" | "accessKey">} e @param {string} popupId */
export const inviteUrl = (siteUrl, e, popupId) => `${siteUrl}/popups/${popupId}?w=${e.id}&k=${e.accessKey}`;

/** The questions again, for the owner of this email: its two values let them change the answers. @param {string} siteUrl @param {Pick<Outgoing, "id" | "accessKey">} e */
export const answersUrl = (siteUrl, e) => `${siteUrl}/waitlist?w=${e.id}&k=${e.accessKey}`;

/**
 * Someone joined again with an email that is already on the list, without showing it is theirs, so nothing changed. No
 * name: whoever typed the first one may not be who reads this.
 * @param {Outgoing} e @param {Waitlist} w @param {string} siteUrl @returns {Rendered}
 */
export function changeAnswers(e, w, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `You're already on the ${w.title} waitlist`,
    preheader: "Change your answers with the link inside.",
    art: ART,
    heading: "You're already on the waitlist.",
    lede: "Someone joined again with this email. We kept the first answers, in case it wasn't you. If it was, you can change them here.",
    blocks: [
      { kind: "button", label: "Change my answers", href: answersUrl(siteUrl, e) },
      { kind: "text", text: `You can change them until the waitlist closes, ${moment(w.closesAt)}.` },
      { kind: "text", text: "Happy with what you told us, or wasn't it you? There's nothing you need to do." },
    ],
  });
}

/** @param {Outgoing} e @param {Waitlist} w @param {string} siteUrl @returns {Rendered} */
export function joined(e, w, siteUrl) {
  const share = shareUrl(siteUrl, e);
  return renderEmail({
    siteUrl,
    subject: `Confirm your email for the ${w.title} waitlist`,
    preheader: "You're on the list. One tap, so we know an invitation will reach you.",
    art: ART,
    heading: `You're on the waitlist, ${e.name}.`,
    lede: "One last step: confirm this is your email, so we know an invitation will reach you. It counts in your favour when we choose, too.",
    blocks: [
      { kind: "button", label: "Confirm my email", href: confirmUrl(siteUrl, e) },
      { kind: "section", text: "What happens next" },
      {
        kind: "list",
        items: [
          `The waitlist closes ${moment(w.closesAt)}. It isn't first come, first served: we read every answer.`,
          "If you're invited, we'll email you a link to order.",
          "Use it to choose and pay before pre-orders open to everyone.",
        ],
      },
      { kind: "section", text: "Bring a friend" },
      {
        kind: "text",
        text: "Want a better chance? Each friend who joins with your link and confirms their email moves you up our list, for up to three friends.",
      },
      { kind: "link", label: "Share my link on WhatsApp", href: shareOnWhatsApp(w, share) },
      { kind: "link", label: share.replace(/^https?:\/\//, ""), href: share },
    ],
  });
}

/** @param {Popup} p @returns {Fact[]} */
export const popupFacts = (p) => [
  { label: "When", value: whenText(p) },
  { label: "Where", value: `${p.venue}, ${p.area}`, href: mapsUrl(p) },
  { label: "Price", value: `${rm(p.priceSen)} a slice` },
  {
    label: "Limit",
    value: p.perPersonMax === 1 ? "One slice per person" : `Up to ${p.perPersonMax} slices per person`,
  },
];

/**
 * When their early access runs, as a sentence, or null when the pop-up has no early window.
 * @param {Popup} p @param {Date} now
 */
export function earlyWindowText(p, now) {
  const from = earlyFrom(p);
  const until = opensAt(p);
  if (!from || !until) return null;
  return now.getTime() >= Date.parse(from)
    ? `Your early access is open now, until ${moment(until)}.`
    : `Your early access opens ${moment(from)} and runs until ${moment(until)}.`;
}

/**
 * @param {Outgoing} e @param {Popup} p @param {{ total: number, invited: number }} counts
 * @param {string} siteUrl @param {Date} now @param {string} [note]  Marina's own words.
 * @returns {Rendered}
 */
export function invitation(e, p, counts, siteUrl, now, note = "") {
  const until = opensAt(p);
  // The email can go late: a big wave leaves in batches, and she may move the opening. Then it promises no head start.
  const early = !until || now.getTime() < Date.parse(until);
  const window = early
    ? earlyWindowText(p, now)
    : `Pre-orders are open to everyone now, so choose your ${sliceWord(p.perPersonMax)} soon.`;
  return renderEmail({
    siteUrl,
    subject: `You're invited to ${p.title}`,
    preheader: !early
      ? `Pre-orders are open now. Choose your ${sliceWord(p.perPersonMax)}.`
      : until
        ? `Choose your ${sliceWord(p.perPersonMax)} before pre-orders open to everyone on ${moment(until)}.`
        : `Choose your ${sliceWord(p.perPersonMax)} before pre-orders open to everyone.`,
    art: ART,
    heading: `You're invited, ${e.name}.`,
    lede: `We read your answers, and we'd love to see you at ${p.title}.${early ? ` You get to choose your ${sliceWord(p.perPersonMax)} before pre-orders open to everyone.` : ""}`,
    blocks: [
      ...ownWords(note),
      ...(window ? [{ kind: /** @type {const} */ ("note"), text: window }] : []),
      { kind: "facts", rows: popupFacts(p) },
      { kind: "button", label: `Choose my ${sliceWord(p.perPersonMax)}`, href: inviteUrl(siteUrl, e, p.id) },
      { kind: "section", text: "Good to know" },
      {
        kind: "list",
        items: [
          `Choose your ${sliceWord(p.perPersonMax)} and pay online to reserve ${p.perPersonMax === 1 ? "it" : "them"}. Slices go in the order people pay, so don't leave it too long.`,
          "Your invitation is for one pre-order. Order from the button above, and keep the link to yourself: whoever opens it can use it.",
          "Once you've paid, your pass comes by email. Show it at the table and collect, with no queue to pay.",
          ...(counts.total > counts.invited && counts.invited > 0
            ? [`So far we've invited ${counts.invited} of the ${counts.total} people on the waitlist.`]
            : []),
        ],
      },
    ],
  });
}

/**
 * A reminder in the last hours of early access, to invitees who haven't pre-ordered.
 * @param {Outgoing} e @param {Popup} p @param {string} siteUrl @returns {Rendered}
 */
export function lastCall(e, p, siteUrl) {
  const until = opensAt(p) ?? p.startsAt;
  return renderEmail({
    siteUrl,
    subject: `Your early access to ${p.title} ends ${moment(until)}`,
    preheader: "After that, any slices left go on sale to everyone.",
    art: ART,
    heading: `Still want a slice, ${e.name}?`,
    lede: `Your early access ends ${moment(until)}. After that, any slices left go on sale to everyone.`,
    blocks: [
      { kind: "button", label: `Choose my ${sliceWord(p.perPersonMax)}`, href: inviteUrl(siteUrl, e, p.id) },
      { kind: "facts", rows: popupFacts(p) },
      { kind: "text", text: "Can't make it this time? No need to reply." },
    ],
  });
}

/**
 * The pop-up someone was invited to is cancelled, and they hadn't pre-ordered. Pass holders hear from
 * popupCancelled in popups.js instead, with their refund.
 * @param {Popup} p @param {string} siteUrl @returns {Rendered}
 */
export function invitationOff(p, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `${p.title} on ${whenText(p)} is cancelled`,
    preheader: "You haven't paid for anything, so there's nothing you need to do.",
    heading: `We're sorry, ${p.title} is cancelled.`,
    lede: "Your invitation was for this pop-up, so it no longer works. You haven't paid for anything, so there's nothing you need to do.",
    blocks: [{ kind: "text", text: NEXT_POPUP }],
  });
}

/**
 * How someone who wasn't invited can still get a slice, or null once they can't.
 * @param {Popup | null} p @param {Date} now
 */
function stillAChance(p, now) {
  const t = now.getTime();
  if (p?.status !== "published" || Date.parse(p.startsAt) <= t) return null;
  const until = opensAt(p);
  const walkIns = "On the day, walk-ins can buy what's left at the table.";
  if (until && Date.parse(until) > t)
    return `If any slices are left after invitations, pre-orders open to everyone ${moment(until)}. ${walkIns}`;
  return Date.parse(cutoffAt(p)) > t
    ? `Pre-orders are open to everyone now, while slices last. ${walkIns}`
    : `Pre-orders have closed. ${walkIns}`;
}

/**
 * "Not this time", to everyone Marina didn't invite. Mentions the general sale only while it can still happen.
 * @param {Outgoing} e @param {Waitlist} w @param {Popup | null} p @param {string} siteUrl @param {Date} now
 * @returns {Rendered}
 */
export function notThisTime(e, w, p, siteUrl, now) {
  const chance = stillAChance(p, now);
  return renderEmail({
    siteUrl,
    subject: `Not this time: the ${w.title} waitlist`,
    preheader: chance ? "We couldn't invite everyone, but you may still get a slice." : "We couldn't invite everyone.",
    heading: `Not this time, ${e.name}.`,
    lede: `We couldn't invite everyone on the ${w.title} waitlist. Thank you for wanting a slice. It means a lot to us.`,
    blocks: [
      ...(p && chance
        ? /** @type {Block[]} */ ([
            { kind: "section", text: "You may still get a slice" },
            { kind: "text", text: chance },
            { kind: "facts", rows: popupFacts(p).slice(0, 2) },
            { kind: "button", label: "See the pop-up", href: `${siteUrl}/popups/${p.id}` },
          ])
        : []),
      { kind: "text", text: NEXT_POPUP },
    ],
  });
}
