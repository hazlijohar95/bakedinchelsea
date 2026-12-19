// @ts-check
// The words of every waitlist email, as pure functions. worker/waitlist/notify.js decides when they go out.
// Each one says only what is true when it is sent: real dates, real counts, and no promise of slices, because
// invitations can outnumber them and the first to pay get them.

import { rm } from "../domain/money.js";
import { earlyFrom, opensAt } from "../domain/popup.js";
import { renderEmail } from "./layout.js";
import { mapsUrl, whenText } from "./popups.js";

/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../waitlist/store.js").Outgoing} Outgoing */
/** @typedef {import("./layout.js").Rendered} Rendered */
/** @typedef {import("./layout.js").Fact} Fact */

const momentFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});
/** "Thursday 7 January, 11:59 pm". @param {string} iso */
export const moment = (iso) => momentFormat.format(new Date(iso)).replace(" at ", ", ");

/** The first word of a name, for a greeting. @param {string} name */
export const firstName = (name) => name.trim().split(/\s+/)[0] ?? "";

/** @param {string} siteUrl @param {Pick<Outgoing, "id" | "accessKey">} e */
export const confirmUrl = (siteUrl, e) => `${siteUrl}/waitlist/confirm?w=${e.id}&k=${e.accessKey}`;
/** @param {string} siteUrl @param {Pick<Outgoing, "code">} e */
export const shareUrl = (siteUrl, e) => `${siteUrl}/waitlist?ref=${e.code}`;
/** The invitation's own link: it fills in their details on the pop-up page. @param {string} siteUrl @param {Pick<Outgoing, "id" | "accessKey">} e @param {string} popupId */
export const inviteUrl = (siteUrl, e, popupId) => `${siteUrl}/popups/${popupId}?w=${e.id}&k=${e.accessKey}`;

/** @param {Outgoing} e @param {Waitlist} w @param {string} siteUrl @returns {Rendered} */
export function joined(e, w, siteUrl) {
  return renderEmail({
    siteUrl,
    subject: `You're on the ${w.title} waitlist`,
    preheader: "Confirm your email so your invitation reaches you, and bring a friend.",
    heading: `You're on the list, ${firstName(e.name)}.`,
    blocks: [
      {
        kind: "text",
        text: "Thank you for joining. One tap to confirm this is your email, so your invitation reaches you. A confirmed email counts in your favour when we choose.",
      },
      { kind: "button", label: "Confirm my email", href: confirmUrl(siteUrl, e) },
      { kind: "section", text: "What happens next" },
      {
        kind: "list",
        items: [
          `The waitlist closes ${moment(w.closesAt)}.`,
          "It isn't first come, first served. We read every answer.",
          "Invitations go out by email, with your own link to choose your slices and pay before pre-orders open to everyone.",
        ],
      },
      { kind: "section", text: "Bring a friend" },
      {
        kind: "text",
        text: "Share your link. When a friend joins with it and confirms their email, you move up our list. Up to three friends count.",
      },
      { kind: "text", text: shareUrl(siteUrl, e) },
    ],
  });
}

/** @param {Popup} p @returns {Fact[]} */
const popupFacts = (p) => [
  { label: "When", value: whenText(p) },
  { label: "Where", value: `${p.venue}, ${p.area}`, href: mapsUrl(p) },
  { label: "Price", value: `${rm(p.priceSen)} a slice` },
  { label: "Limit", value: `Up to ${p.perPersonMax} slice${p.perPersonMax === 1 ? "" : "s"} per person` },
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
 * @param {string} siteUrl @param {Date} now
 * @returns {Rendered}
 */
export function invitation(e, p, counts, siteUrl, now) {
  const until = opensAt(p);
  const window = earlyWindowText(p, now);
  return renderEmail({
    siteUrl,
    subject: `${firstName(e.name)}, you're invited to ${p.title}`,
    preheader: until
      ? `Choose your slices before pre-orders open to everyone on ${moment(until)}.`
      : "Choose your slices before pre-orders open to everyone.",
    heading: `You're invited, ${firstName(e.name)}.`,
    blocks: [
      {
        kind: "text",
        text: `We read every answer on the waitlist, and we'd love to see you at ${p.title}. Your invitation lets you pre-order your slices before anyone else.`,
      },
      ...(counts.total > counts.invited && counts.invited > 0
        ? [
            {
              kind: /** @type {const} */ ("text"),
              text: `So far we've invited ${counts.invited} of the ${counts.total} people on the waitlist.`,
            },
          ]
        : []),
      ...(window ? [{ kind: /** @type {const} */ ("note"), text: window }] : []),
      { kind: "facts", rows: popupFacts(p) },
      { kind: "button", label: "Choose my slices", href: inviteUrl(siteUrl, e, p.id) },
      {
        kind: "text",
        text: "Slices are cut by hand, so there are only so many, and they go in the order people pay. Your invitation is for one pre-order, with the email or phone number you joined with.",
      },
      ...(until
        ? [
            {
              kind: /** @type {const} */ ("text"),
              text: `From ${moment(until)}, any slices left go on sale to everyone.`,
            },
          ]
        : []),
      {
        kind: "text",
        text: "Pay, and your pass arrives by email. On the day, show it at the table and collect. No queue to pay.",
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
    preheader: "Your invitation is still waiting. After that, any slices left go on sale to everyone.",
    heading: `Still want a slice, ${firstName(e.name)}?`,
    blocks: [
      {
        kind: "text",
        text: `Your invitation to ${p.title} is still waiting. Early access ends ${moment(until)}. After that, any slices left go on sale to everyone.`,
      },
      { kind: "facts", rows: popupFacts(p) },
      { kind: "button", label: "Choose my slices", href: inviteUrl(siteUrl, e, p.id) },
      {
        kind: "text",
        text: "Can't make it this time? No need to reply. We'll post the next pop-up on Instagram first.",
      },
    ],
  });
}

/**
 * "Not this time", to everyone Marina didn't invite. Mentions the general sale only while it can still happen.
 * @param {Outgoing} e @param {Waitlist} w @param {Popup | null} p @param {string} siteUrl @param {Date} now
 * @returns {Rendered}
 */
export function notThisTime(e, w, p, siteUrl, now) {
  const until = p ? opensAt(p) : null;
  const generalSale =
    p && p.status === "published" && Date.parse(p.startsAt) > now.getTime()
      ? until && Date.parse(until) > now.getTime()
        ? `If any slices are left after invitations, pre-orders open to everyone ${moment(until)}, and on the day walk-ins can buy what's left at the table.`
        : "On the day, walk-ins can buy what's left at the table."
      : null;
  return renderEmail({
    siteUrl,
    subject: `Thank you for joining the ${w.title} waitlist`,
    preheader: "There were more of you than slices this time.",
    heading: `Not this time, ${firstName(e.name)}.`,
    blocks: [
      {
        kind: "text",
        text: "There were more of you than slices, so we couldn't invite everyone. Thank you for wanting a slice. It means a lot to us.",
      },
      ...(p && generalSale
        ? [
            { kind: /** @type {const} */ ("facts"), rows: popupFacts(p).slice(0, 2) },
            { kind: /** @type {const} */ ("text"), text: generalSale },
            { kind: /** @type {const} */ ("button"), label: "See the pop-up", href: `${siteUrl}/popups/${p.id}` },
          ]
        : []),
      { kind: "text", text: "We'll post the next pop-up on Instagram first." },
    ],
  });
}
