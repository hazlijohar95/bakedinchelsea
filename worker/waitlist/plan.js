// @ts-check
// Who to invite next and how many: the ranking, what stands in the way, and how many people would cover the slices
// left. The admin's waitlist, automatic invitations, Today and Marina's morning digest all read this, so they never
// work from different numbers.

import { entriesOf } from "../db/waitlist.js";
import { earlyFrom, earlyUntil, inviteOnly, leftForOthers } from "../domain/popup.js";
import { inviting, TURN_MS, timeForRounds, turnEnds } from "../domain/rounds.js";
import { byRank, expectedSlices, inviteSuggestion, scoreOf } from "../domain/waitlist.js";

/** @typedef {import("../db/waitlist.js").Entry} Entry */
/** @typedef {import("../domain/popup.js").Live} Live */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../database.js").Database} Database */

/**
 * How many of those invited are expected to buy, before enough of them have had their turn to tell: 4 in 10, about what
 * the first pop-up by invitation saw. Never taken as fewer than 1 in 5, so at most five people have a turn for a slice.
 */
const EXPECTED = { bought: 4, of: 10, least: 0.2 };

/** @typedef {"bought" | "paying"} PassState */

/**
 * A pass that holds slices or has been paid counts as pre-ordered; one still being paid is "paying".
 * @param {Entry} e @returns {PassState | null}
 */
export const passState = (e) =>
  !e.pass ? null : e.pass.status === "pending_payment" ? "paying" : e.pass.status === "cancelled" ? null : "bought";

/** Whether Marina can invite this signup: not invited, not set aside, hasn't bought. @param {Entry} e */
export const invitable = (e) => !e.inviteId && e.pick !== -1 && !passState(e);
/**
 * Whether this signup's invitation still waits for early access to open, its email too. Marina can invite them to order
 * now instead. @param {Entry} e @param {Live | null} live
 */
export const scheduled = (e, live) => Boolean(e.inviteId && !e.openedAt && live && emailsFrom(live));
/**
 * Whether they come up when she invites the next few. Someone told "not this time" does only when she picks them
 * herself, and so does someone on the priority list: they already have a place, and an invitation would use up a slice
 * meant for someone who hasn't.
 * @param {Entry} e
 */
export const nextUp = (e) => invitable(e) && !e.declinedAt && !e.priority;

/**
 * Every signup ranked, with its score and place. One ranking feeds the list, the invite buttons and the export.
 * @param {Entry[]} entries
 */
export function rank(entries) {
  return entries
    .map((e) => {
      const score = scoreOf({
        priority: e.priority,
        stamps: e.stamps,
        customer: e.customer,
        confirmed: e.confirmedAt !== null,
        referrals: e.referrals,
        whyLength: e.why.length,
        missed: e.missed,
      });
      return { ...e, score: score.total, parts: score.parts, rank: 0 };
    })
    .sort(byRank)
    .map((e, i) => ({ ...e, rank: i + 1 }));
}
/** @typedef {ReturnType<typeof rank>[number]} Ranked */

/**
 * What stops anyone having early access to this pop-up now. It must be published, have an early window, and not have
 * opened to everyone or sold out. @param {Live | null} live @param {Date} now @returns {string | null}
 */
function accessProblem(live, now) {
  if (!live) return "No linked pop-up. Select one in the waitlist settings.";
  const p = live.popup;
  if (p.status !== "published") return `Publish ${p.title} before sending invitations.`;
  if (!earlyFrom(p))
    return p.invitedOnly
      ? `${p.title} has no slices for pre-order. Add some before sending invitations.`
      : `Early access isn't configured for ${p.title}. Set the pre-order opening time and early access hours.`;
  if (["closed", "live", "done", "cancelled"].includes(live.phase)) return `${p.title} isn't accepting pre-orders.`;
  if (now.getTime() >= Date.parse(earlyUntil(p))) return `Pre-orders for ${p.title} are already open to everyone.`;
  // For someone let in already, which is the first an invitation could be used.
  if (live.listPhase === "sold_out") return `${p.title} is sold out.`;
  return null;
}

/**
 * Whether invitations to this pop-up would mean anything now, and why not: an invitation is early access, and can't
 * take a slice kept for the priority list.
 * @param {Live | null} live @param {Date} now @returns {string | null}
 */
export function inviteProblem(live, now) {
  const problem = accessProblem(live, now);
  if (problem || !live?.kept || leftForOthers(live)) return problem;
  return `The remaining ${live.kept} slices are reserved for the priority list. Add stock or reduce the priority list reserve to send more invitations.`;
}

/**
 * Why automatic invitations can't start, or can't go on. Slices kept for the priority list don't stop them: opening
 * those is what they do. The list must have been told first, and have a day's notice.
 * @param {Live | null} live @param {Date} now @returns {string | null}
 */
export function roundsProblem(live, now) {
  const problem = accessProblem(live, now);
  if (problem || !live || live.popup.rounds || !live.kept) return problem;
  if (!live.popup.listOpen) return "Invite the priority list first. Its turn comes before the waitlist's.";
  if (!timeForRounds(live.popup, now))
    return "Less than two days until pre-orders close, so there isn't time for the priority list's turn. Reduce its reserve instead, and invite people yourself.";
  return null;
}

/**
 * When invitations made now would be emailed, or null for straight away. They wait for early access to open, so the
 * link in the email always works and the priority list has its turn first, unless Marina invites them to order now.
 * @param {Live} live
 */
export const emailsFrom = (live) => (live.phase === "upcoming" ? earlyFrom(live.popup) : null);

/**
 * When someone invited began their turn, or null while their email hasn't gone. Slices opening up since doesn't begin
 * another: they are told, and may take one, but nearly everyone who buys does within a day of being invited, so the
 * plan doesn't wait for them twice. With automatic invitations a turn begins when they could first order, whether or
 * not an email has reached them: an address that fails mustn't hold up the next person.
 * @param {Entry} e @param {Live | null} live
 */
function turnFrom(e, live) {
  if (e.inviteSentAt) return Date.parse(e.inviteSentAt);
  if (!live?.popup.rounds) return null;
  return e.openedAt
    ? Date.parse(e.openedAt)
    : Math.max(...[e.invitedAt, earlyFrom(live.popup)].map((t) => (t ? Date.parse(t) : 0)));
}

/** The share of invited people who buy, going by those whose turn is over. @param {Entry[]} entries @param {Live} live @param {Date} now */
function buyingRate(entries, live, now) {
  const over = (/** @type {string} */ from) => now.getTime() >= Date.parse(turnEnds(new Date(from), live.popup));
  const had = entries.filter((e) => e.inviteSentAt && over(e.inviteSentAt));
  const bought = had.filter((e) => passState(e) === "bought").length;
  return Math.max(EXPECTED.least, (bought + EXPECTED.bought) / (had.length + EXPECTED.of));
}

/**
 * How many to invite. An invitation whose turn is over no longer counts as spoken for, so a second wave can fill what
 * the first leaves. Marina's own waves allow for everyone buying; automatic ones for how many do, so the slices go in
 * a day or two, not one wave a day.
 * @param {Ranked[]} ranked @param {Live | null} live @param {Date} now
 */
export function invitePlan(ranked, live, now) {
  const rounds = live?.popup.rounds ?? null;
  const rate = rounds && live ? buyingRate(ranked, live, now) : 1;
  const perPersonMax = live?.popup.perPersonMax ?? 0;
  const slicesOf = (/** @type {Entry[]} */ people) =>
    people.reduce((n, e) => n + expectedSlices(e.slices, perPersonMax), 0);
  /** Invited for when early access opens: automatic invitations let them in first. */
  const waiting = ranked.filter((e) => rounds && scheduled(e, live) && !passState(e));
  const answering = ranked.filter((e) => {
    if (!e.inviteId || passState(e) || (rounds && scheduled(e, live))) return false;
    const from = turnFrom(e, live);
    if (from === null) return true;
    return now.getTime() < (rounds && live ? Date.parse(turnEnds(new Date(from), live.popup)) : from + TURN_MS);
  });
  // An invitation can't take a slice kept for the priority list.
  const poolLeft = live ? leftForOthers(live) : 0;
  const expected = slicesOf(answering) * rate;
  const unclaimed = Math.max(0, Math.floor(poolLeft - expected));
  const next = ranked.filter(nextUp);
  const suggest = (/** @type {Ranked[]} */ people) =>
    inviteSuggestion(
      people.map((e) => e.slices),
      unclaimed / rate,
      perPersonMax,
    );
  const line = [...waiting, ...next];
  return {
    problem: inviteProblem(live, now),
    emailsFrom: live && emailsFrom(live),
    poolLeft,
    unclaimed,
    next,
    suggestion: suggest(next),
    /** Inviting everyone left wouldn't take every slice, so there is nothing to choose between. */
    spare: slicesOf(next) < unclaimed,
    /** Those whose turn it is now, and how many slices they are expected to take. */
    answering: answering.length,
    expected: Math.round(expected),
    /** Who automatic invitations invite now: nobody before they start, while it's the list's turn, at night, or with slices open to everyone. */
    invite:
      live && !rounds?.each && inviting(live.popup, now) && !inviteProblem(live, now)
        ? line.slice(0, suggest(line))
        : [],
  };
}

/**
 * Who Marina should invite now: once the waitlist has closed or early access is open, while slices are left that nobody
 * has spoken for. Null when there is nobody to invite, it's too soon, or automatic invitations do it for her. The
 * signups are read only when it could matter.
 * @param {Database} db @param {Waitlist} w  The waitlist that invites to this pop-up. @param {Live} live @param {Date} now
 * @returns {Promise<{ slices: number, people: number, until: string, inviteOnly: boolean } | null>}  `until`: the end of early access.
 */
export async function invitesToMake(db, w, live, now) {
  const tooSoon = live.phase !== "early" && now.getTime() < Date.parse(w.closesAt);
  if (tooSoon || live.popup.rounds || inviteProblem(live, now)) return null;
  const plan = invitePlan(rank(await entriesOf(db, w, now)), live, now);
  if (!plan.suggestion) return null;
  return {
    slices: plan.unclaimed,
    people: plan.suggestion,
    until: earlyUntil(live.popup),
    inviteOnly: inviteOnly(live.popup),
  };
}
