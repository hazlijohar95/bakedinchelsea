// @ts-check
// The words of every waitlist email, as pure functions. worker/waitlist/notify.js decides when they go out.
// Each one says only what is true when it is sent: real dates, real counts, and no promise of slices, because
// invitations can outnumber them and the first to pay get them. Names are used in full, as in every email: the first
// word of a Malaysian Chinese name is the surname.

import { mapsUrl } from "../../site/js/maps.js";
import { rm } from "../domain/money.js";
import {
  cutoffAt,
  earlyUntil,
  inviteOnly,
  opensAt,
  slicesText,
  sliceWord,
  welcomesWalkins,
  whenText,
} from "../domain/popup.js";
import { theWaitlist } from "../domain/waitlist.js";
import { moment, ownWords, renderEmail } from "./layout.js";
import { NEXT_POPUP } from "./popups.js";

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

/** A place on the priority list's own link: it fills in their details on the pop-up's page and uses their place. @param {string} siteUrl @param {string} placeId @param {string} popupId */
export const placeUrl = (siteUrl, placeId, popupId) => `${siteUrl}/popups/${popupId}?p=${placeId}`;

/** Asking to hear about the next pop-up, without signing in: the email it is in reached them. @param {string} siteUrl @param {Pick<Outgoing, "id" | "accessKey">} e */
export const newsUrl = (siteUrl, e) => `${siteUrl}/account/news?w=${e.id}&k=${e.accessKey}`;

/** "12 slices are left". @param {number} n */
export const slicesLeft = (n) => `${slicesText(n)} ${n === 1 ? "is" : "are"} left`;

/** What happens once early access ends. @param {Popup} p */
export const afterEarly = (p) =>
  inviteOnly(p) ? "After that, pre-orders close." : "After that, any slices left go on sale to everyone.";

/** The questions again, for the owner of this email: its two values let them change the answers. @param {string} siteUrl @param {Pick<Outgoing, "id" | "accessKey">} e */
export const answersUrl = (siteUrl, e) => `${siteUrl}/waitlist?w=${e.id}&k=${e.accessKey}`;

/**
 * The first email, with the code that opens their account. `code` is null when it goes later, from the cron, and the
 * page they joined on has closed: then it has a link that confirms the address instead.
 * @param {Outgoing} e @param {Waitlist} w @param {string} siteUrl @param {string | null} code @returns {Rendered}
 */
export function joined(e, w, siteUrl, code) {
  const share = shareUrl(siteUrl, e);
  return renderEmail({
    siteUrl,
    subject: code
      ? `${code} is your code for ${theWaitlist(w.title)}`
      : `Confirm your email for ${theWaitlist(w.title)}`,
    preheader: code
      ? "You're on the list. Enter this code to open your account."
      : "You're on the list. One tap, so we know an invitation will reach you.",
    art: ART,
    // No name: until the address is confirmed, a stranger could have written it.
    heading: "You're on the waitlist.",
    lede: code
      ? "One last step: enter this code on the page you joined from. It opens your account, and shows us an invitation will reach you."
      : "One last step: confirm this is your email, so we know an invitation will reach you. It counts in your favour when we choose, too.",
    blocks: [
      ...(code
        ? [
            { kind: /** @type {const} */ ("code"), code },
            {
              kind: /** @type {const} */ ("text"),
              text: `It works for 15 minutes. After that, sign in at ${siteUrl.replace(/^https?:\/\//, "")}/account with this email and we'll send you another.`,
            },
          ]
        : [{ kind: /** @type {const} */ ("button"), label: "Confirm my email", href: confirmUrl(siteUrl, e) }]),
      { kind: "section", text: "What happens next" },
      {
        kind: "list",
        items: [
          `The waitlist closes ${moment(w.closesAt)}${w.limit ? ", or sooner if it fills up" : ""}. It isn't first come, first served: we read every answer.`,
          "If you're invited, we'll email you a link to order, and it will be in your account.",
          "Use it to choose and pay early, while slices last.",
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

/** What happens to the slices nobody has taken by the end of a turn, with automatic invitations. @param {Popup} p @param {string} until */
const afterTurn = (p, until) =>
  Date.parse(until) < Date.parse(earlyUntil(p))
    ? `After ${moment(until)}, we'll offer any left to the next people waiting.`
    : `Your early access ends ${moment(until)}. ${afterEarly(p)}`;

/** What a turn means, without promising a slice. @param {Popup} p @param {string} until */
const turnText = (p, until) =>
  `It's your turn to choose a slice. We can't hold one for you, so whoever pays first gets it. ${afterTurn(p, until)}`;

/**
 * An invitation, sent only once its link can be used.
 * @param {Outgoing} e @param {Popup} p @param {{ total: number, invited: number }} counts
 * @param {string} siteUrl @param {Date} now @param {string} [note]  Marina's own words.
 * @param {string | null} [turn]  When their turn ends, with automatic invitations.
 * @returns {Rendered}
 */
export function invitation(e, p, counts, siteUrl, now, note = "", turn = null) {
  const until = earlyUntil(p);
  // The email can go late: a big wave leaves in batches, and she may move the opening. Then it promises no head start.
  const early = now.getTime() < Date.parse(until);
  const mine = early ? turn : null;
  const window = mine
    ? turnText(p, mine)
    : early
      ? `Your early access is open now, until ${moment(until)}.`
      : `Pre-orders are open to everyone now, so choose your ${sliceWord(p.perPersonMax)} soon.`;
  return renderEmail({
    siteUrl,
    subject: `You're invited to ${p.title}`,
    preheader: mine
      ? `Choose yours before ${moment(mine)}. Whoever pays first gets it.`
      : early
        ? `Choose your ${sliceWord(p.perPersonMax)} now, ${inviteOnly(p) ? `until ${moment(until)}` : `before pre-orders open to everyone on ${moment(until)}`}.`
        : `Pre-orders are open now. Choose your ${sliceWord(p.perPersonMax)}.`,
    art: ART,
    heading: `You're invited, ${e.name}.`,
    lede: `We read your answers, and we'd love to see you at ${p.title}.${inviteOnly(p) ? " Pre-orders are by invitation only." : early ? ` You get to choose your ${sliceWord(p.perPersonMax)} before pre-orders open to everyone.` : ""}`,
    blocks: [
      ...ownWords(note),
      { kind: "note", text: window },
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

/** "more than 1,600 people": how many were written to, without a count that is out of date when it is read. @param {number} n */
const aboutPeople = (n) =>
  n >= 200 ? `more than ${(Math.floor((n - 1) / 100) * 100).toLocaleString("en-GB")} people` : `${n} people`;

/**
 * Some slices of every cake, open to the whole waitlist at once. It says how many there are for how many people, so
 * nobody takes it for a promise. Someone invited already hears that their own invitation still works, because the
 * slices held back are for them (see Release in domain/rounds.js).
 * @param {Outgoing & { hears: boolean, invited: boolean, placeId: string | null }} e
 * @param {Popup} p
 * @param {{ cakes: import("./layout.js").Cake[], each: number | null, slices: number, people: number }} what
 *   `each`: how many of every cake, or null when some have fewer. `slices`: all of them.
 * @param {string} siteUrl @returns {Rendered}
 */
export function release(e, p, { cakes, each, slices, people }, siteUrl) {
  const href = e.placeId ? placeUrl(siteUrl, e.placeId, p.id) : inviteUrl(siteUrl, e, p.id);
  const open = each ? `${slicesText(each)} of every cake` : slicesText(slices);
  const label = p.perPersonMax === 1 ? "Get my slice" : "Get my slices";
  return renderEmail({
    siteUrl,
    subject: `${open[0].toUpperCase()}${open.slice(1)}. First come, first served.`,
    preheader: `${p.title} is open to the whole waitlist, right now. ${p.perPersonMax === 1 ? "One slice each" : `Up to ${p.perPersonMax} slices each`}, while they last.`,
    heading: `Ready, set, cake, ${e.name}.`,
    lede: `You've been so patient. So we're opening ${open} to everyone on the waitlist, all at the same moment.`,
    blocks: [
      { kind: "button", label, href },
      { kind: "cakes", cakes, href },
      {
        kind: "note",
        text: `${p.perPersonMax === 1 ? "One slice each" : `Up to ${p.perPersonMax} slices each`}, and whoever pays first gets it. Pick your favourite, and have a second choice ready.`,
      },
      ...(e.invited || e.placeId
        ? /** @type {Block[]} */ ([
            {
              kind: "text",
              text: "You already have a personal invitation, and it still works. This button uses it, so you can also choose from the slices we've set aside for the people we invited, while they last.",
            },
          ])
        : []),
      { kind: "facts", rows: popupFacts(p).slice(0, 3) },
      { kind: "button", label, href },
      { kind: "section", text: "Before you run" },
      {
        kind: "text",
        text: `This email went to ${aboutPeople(people)}, for ${slicesText(slices)}, so not everyone will get one. We'd rather tell you that now. If you miss out, we're sorry, and thank you for wanting a slice. It means a lot to us.`,
      },
      ...(e.hears
        ? /** @type {Block[]} */ ([{ kind: "text", text: "We'll email you when the next pop-up is announced." }])
        : /** @type {Block[]} */ ([{ kind: "link", label: "Email me about the next one", href: newsUrl(siteUrl, e) }])),
    ],
  });
}

/**
 * Slices have opened up, to someone invited while all those left were kept for the priority list.
 * @param {Outgoing} e @param {Popup} p @param {string} until  When their turn ends. @param {string} siteUrl @returns {Rendered}
 */
export function slicesOpened(e, p, until, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `More slices have opened up for ${p.title}`,
    preheader: `Choose yours before ${moment(until)}. Whoever pays first gets it.`,
    art: ART,
    heading: `You can choose now, ${e.name}.`,
    lede: `When we invited you, the last slices were being kept for our priority list, so you may have found nothing to choose. We've opened some of them to you.`,
    blocks: [
      { kind: "note", text: turnText(p, until) },
      { kind: "button", label: `Choose my ${sliceWord(p.perPersonMax)}`, href: inviteUrl(siteUrl, e, p.id) },
      { kind: "facts", rows: popupFacts(p) },
      {
        kind: "text",
        text: "It's the same link as in your invitation, for one pre-order. Can't make it this time? No need to reply. We'll offer the slice to someone else who's waiting.",
      },
    ],
  });
}

/**
 * A reminder before someone's turn ends: with automatic invitations, the next people are invited after it.
 * @param {Outgoing} e @param {Popup} p @param {string} until  When their turn ends. @param {string} siteUrl @returns {Rendered}
 */
export function turnEnding(e, p, until, siteUrl) {
  const after =
    Date.parse(until) < Date.parse(earlyUntil(p))
      ? `If you don't take one by ${moment(until)}, we'll offer it to someone else who's waiting.`
      : afterTurn(p, until);
  return renderEmail({
    siteUrl,
    subject: "There's still a slice if you want it",
    preheader: after,
    art: ART,
    heading: `Still want a slice, ${e.name}?`,
    lede: `You haven't pre-ordered for ${p.title} yet, and there are still slices left. ${after}`,
    blocks: [
      { kind: "button", label: `Choose my ${sliceWord(p.perPersonMax)}`, href: inviteUrl(siteUrl, e, p.id) },
      { kind: "facts", rows: popupFacts(p) },
      {
        kind: "text",
        text: "Whoever pays first gets it. Your link still works after that, while slices last. Can't make it this time? No need to reply.",
      },
    ],
  });
}

/**
 * A reminder in the last hours of early access, to invitees who haven't pre-ordered.
 * @param {Outgoing} e @param {Popup} p @param {number} left  Slices they could still choose. @param {string} siteUrl @returns {Rendered}
 */
export function lastCall(e, p, left, siteUrl) {
  const until = earlyUntil(p);
  return renderEmail({
    siteUrl,
    subject: `Your early access to ${p.title} ends ${moment(until)}`,
    preheader: afterEarly(p),
    art: ART,
    heading: `Still want a slice, ${e.name}?`,
    lede: `Your early access ends ${moment(until)}. ${slicesLeft(left)} right now. ${afterEarly(p)}`,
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
 * @param {Popup | null} p @param {boolean} soldOut @param {Date} now
 */
function stillAChance(p, soldOut, now) {
  const t = now.getTime();
  if (p?.status !== "published" || Date.parse(p.startsAt) <= t) return null;
  const until = opensAt(p);
  const walkIns = welcomesWalkins(p) ? "On the day, walk-ins can buy what's left at the table." : "";
  const also = walkIns && ` ${walkIns}`;
  if (soldOut || Date.parse(cutoffAt(p)) <= t) return walkIns && `Pre-orders have closed.${also}`;
  if (inviteOnly(p)) return walkIns && `Pre-orders are by invitation only.${also}`;
  return until && Date.parse(until) > t
    ? `If any slices are left after invitations, pre-orders open to everyone ${moment(until)}.${also}`
    : `Pre-orders are open to everyone now, while slices last.${also}`;
}

/**
 * "Not this time", to everyone Marina didn't invite. Mentions the general sale and the table only while there can be
 * something to buy, and offers to tell them about the next pop-up unless they have asked already.
 * @param {Outgoing & { hears: boolean }} e  `hears`: they get the emails about later pop-ups.
 * @param {Waitlist} w @param {Popup | null} p @param {boolean} soldOut @param {string} siteUrl @param {Date} now
 * @returns {Rendered}
 */
export function notThisTime(e, w, p, soldOut, siteUrl, now) {
  const chance = stillAChance(p, soldOut, now);
  return renderEmail({
    siteUrl,
    subject: `Not this time: ${theWaitlist(w.title)}`,
    preheader: chance ? "We couldn't invite everyone, but you may still get a slice." : "We couldn't invite everyone.",
    heading: `Not this time, ${e.name}.`,
    lede: `We couldn't invite everyone on ${theWaitlist(w.title)}. Thank you for wanting a slice. It means a lot to us.`,
    blocks: [
      ...(p && chance
        ? /** @type {Block[]} */ ([
            { kind: "section", text: "You may still get a slice" },
            { kind: "text", text: chance },
            { kind: "facts", rows: popupFacts(p).slice(0, 2) },
            { kind: "button", label: "See the pop-up", href: `${siteUrl}/popups/${p.id}` },
          ])
        : []),
      { kind: "section", text: "The next one" },
      ...(e.hears
        ? /** @type {Block[]} */ ([{ kind: "text", text: "We'll email you when the next pop-up is announced." }])
        : /** @type {Block[]} */ ([
            { kind: "text", text: "Want to know when the next pop-up is announced? Tap below and we'll email you." },
            { kind: chance ? "link" : "button", label: "Email me about the next one", href: newsUrl(siteUrl, e) },
          ])),
    ],
  });
}
