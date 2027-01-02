// @ts-check
// Automatic invitations: whose turn it is to choose a slice, and until when. The priority list goes first, until a time
// it is told. Then all but a few of the slices kept for it open to the waitlist, and people there are invited until
// those left are spoken for. A turn is never a promise of a slice: the first to pay gets it. No I/O:
// worker/waitlist/plan.js says who to invite from these, and worker/waitlist/rounds.js does it.

import { hourInMalaysia } from "./dates.js";
import { asMyt, earlyUntil, MYT_MS } from "./popup.js";

/** @typedef {import("./popup.js").Popup} Popup */
/** @typedef {import("./popup.js").Live} Live */

/**
 * A pop-up's automatic invitations, once Marina has started them.
 * @typedef {object} Rounds
 * @property {number} keep  Slices that stay kept for the priority list after its turn.
 * @property {string} listUntil  When the list's turn ends.
 * @property {string | null} openedAt  When the rest opened to the waitlist, or null while it is the list's turn.
 * @property {number} freed  How many opened then.
 * @property {number | null} each  Instead of inviting people in order, how many slices of every cake open to the whole
 *   waitlist at once, first come, first served. What is left over stays for the people invited.
 */

const HOUR_MS = 60 * 60_000;

/** How many slices she keeps for the list unless she says otherwise. */
export const KEEP = 10;
/** How many of every cake open to the whole waitlist at once unless she says otherwise. */
export const EACH = 5;
/**
 * How long someone's turn lasts from their email. Until then the plan allows for them buying; after it their link still
 * works, while slices last. Of the 105 who paid for the first pop-up by invitation, 101 had within a day.
 */
export const TURN_MS = 24 * HOUR_MS;
/** When in a turn its reminder goes: halfway, or in the morning if that is at night. */
export const REMIND_AFTER_MS = 12 * HOUR_MS;
/** And when it is too late to go: a turn ends on the hour, so it can be this short. */
export const REMIND_UNTIL_MS = TURN_MS - HOUR_MS;
/** Nobody is invited with less time than this to choose and pay. */
const LAST_INVITE_MS = 3 * HOUR_MS;
/** The list's turn and then the waitlist's. */
const SHORTEST_MS = 2 * TURN_MS;

/** When these emails may go, in Malaysia: into the evening, when people are home to choose. */
const DAY = { from: 9, until: 23 };
/** @param {Date} now */
export const daytime = (now) => hourInMalaysia(now) >= DAY.from && hourInMalaysia(now) < DAY.until;

/** The next moment these emails may go: now, or 9am. @param {Date} now */
export function nextDaytime(now) {
  if (daytime(now)) return now;
  const local = new Date(now.getTime() + MYT_MS);
  const nine = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), DAY.from);
  return new Date((local.getTime() < nine ? nine : nine + 24 * HOUR_MS) - MYT_MS);
}

/**
 * The same hour the next day, as the emails say it. So a turn that begins when emails may go ends when they may, and
 * the next people hear at once instead of the morning after. @param {Date} from
 */
const turnAfter = (from) => Math.floor((from.getTime() + TURN_MS) / HOUR_MS) * HOUR_MS;

/** When the list's turn ends if it starts now: a day after its emails can go. @param {Date} now */
export const listTurnEnds = (now) => asMyt(new Date(turnAfter(nextDaytime(now))).toISOString());

/** When a turn that starts at `from` ends: with early access, if nobody new would be invited after it. @param {Date} from @param {Popup} p */
export function turnEnds(from, p) {
  const until = Date.parse(earlyUntil(p));
  const ends = turnAfter(from);
  return new Date(until - ends < LAST_INVITE_MS ? until : ends).toISOString();
}

/** Whether there is time for the list's turn and a day after it. @param {Popup} p @param {Date} now */
export const timeForRounds = (p, now) => Date.parse(earlyUntil(p)) - nextDaytime(now).getTime() >= SHORTEST_MS;

/** Whether it is still the priority list's turn. @param {Popup} p */
export const listsTurn = (p) => Boolean(p.rounds && !p.rounds.openedAt);

/** Whether the waitlist may be invited now: the list has had its turn, it is daytime, and there is time to choose. @param {Popup} p @param {Date} now */
export const inviting = (p, now) =>
  Boolean(p.rounds?.openedAt) && daytime(now) && Date.parse(earlyUntil(p)) - now.getTime() >= LAST_INVITE_MS;

/** How many slices open to the waitlist when the list's turn ends. @param {Pick<Live, "kept">} live @param {number} keep */
export const toOpen = (live, keep) => Math.max(0, live.kept - keep);

/** Whether some of every cake are open to the whole waitlist now. @param {Pick<Popup, "rounds">} p */
export const releasing = (p) => Boolean(p.rounds?.each && p.rounds.openedAt);

/** What the whole waitlist could still take of a flavour, when `each` of every one are open to it. @param {{ preorderable: number, released: number }} f @param {number} each */
export const releasedLeft = (f, each) => Math.max(0, Math.min(f.preorderable, each - f.released));

/**
 * What that takes from a pop-up's stock. @typedef {{ inv: { poolLeft: number, flavours: { preorderable: number, released: number }[] } }} Stock
 */
/** The same of every flavour together. @param {Stock} live @param {number} each */
export const releaseSize = ({ inv }, each) =>
  Math.min(
    inv.poolLeft,
    inv.flavours.reduce((n, f) => n + releasedLeft(f, each), 0),
  );

/**
 * How many slices stay kept for the list once its turn ends: what she chose, or fewer when that would leave less than
 * the whole waitlist is offered. @param {Stock} live @param {Pick<Rounds, "keep" | "each">} rounds
 */
export const keepAfter = (live, { keep, each }) =>
  each ? Math.min(keep, live.inv.poolLeft - releaseSize(live, each)) : keep;

/** The slices only the priority list can take, and until when; null when there are none. @param {Live} live */
export const heldForList = ({ popup, kept }) =>
  kept
    ? { slices: kept, until: popup.rounds && !popup.rounds.openedAt ? popup.rounds.listUntil : earlyUntil(popup) }
    : null;
