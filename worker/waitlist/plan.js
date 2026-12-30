// @ts-check
// Who to invite next and how many: the ranking, what stands in the way, and how many people would cover the slices
// left. The admin's waitlist, Today and Marina's morning digest all read this, so they never suggest different numbers.

import { entriesOf } from "../db/waitlist.js";
import { earlyFrom, leftForOthers, opensAt } from "../domain/popup.js";
import { byRank, expectedSlices, inviteSuggestion, scoreOf } from "../domain/waitlist.js";

/** @typedef {import("../db/waitlist.js").Entry} Entry */
/** @typedef {import("../domain/popup.js").Live} Live */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../database.js").Database} Database */

/** How long an invitation holds a place in the plan. They can still use it after that, while slices last. */
export const ANSWER_MS = 24 * 60 * 60_000;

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
      });
      return { ...e, score: score.total, parts: score.parts, rank: 0 };
    })
    .sort(byRank)
    .map((e, i) => ({ ...e, rank: i + 1 }));
}
/** @typedef {ReturnType<typeof rank>[number]} Ranked */

/**
 * Whether invitations to this pop-up would mean anything now, and why not. An invitation is early access, so the
 * pop-up must be published, have an early window, and not have opened to everyone or sold out.
 * @param {Live | null} live @param {Date} now @returns {string | null}
 */
export function inviteProblem(live, now) {
  if (!live) return "Choose the pop-up these invitations are for, in the waitlist's settings.";
  const p = live.popup;
  if (p.status !== "published") return `Publish ${p.title} first, so its page is there when the invitations arrive.`;
  const from = earlyFrom(p);
  const until = opensAt(p);
  if (!from || !until)
    return `${p.title} has no early access, so an invitation couldn't get anyone in before everyone else. In the pop-up, set when pre-orders open and the early access hours.`;
  if (now.getTime() >= Date.parse(until)) return `Pre-orders for ${p.title} are already open to everyone.`;
  if (live.phase === "sold_out") return `${p.title} is sold out.`;
  if (live.kept && !leftForOthers(live))
    return `The only slices left are the ${live.kept} kept for the priority list. To invite more people, add slices or keep fewer for the list, in the pop-up.`;
  if (["closed", "live", "done", "cancelled"].includes(live.phase)) return `${p.title} isn't taking pre-orders.`;
  return null;
}

/**
 * When invitations made now would be emailed, or null for straight away. They wait for early access to open, so the
 * link in the email always works and the priority list has its turn first.
 * @param {Live} live
 */
export const emailsFrom = (live) => (live.phase === "upcoming" ? earlyFrom(live.popup) : null);

/**
 * How many to invite. An invitation emailed over a day ago and not used no longer counts as spoken for, so a second
 * wave can fill what the first leaves.
 * @param {Ranked[]} ranked @param {Live | null} live @param {Date} now
 */
export function invitePlan(ranked, live, now) {
  const perPersonMax = live?.popup.perPersonMax ?? 0;
  const slicesOf = (/** @type {Entry[]} */ people) =>
    people.reduce((n, e) => n + expectedSlices(e.slices, perPersonMax), 0);
  const answering = ranked.filter(
    (e) => e.inviteId && !passState(e) && !(e.inviteSentAt && now.getTime() - Date.parse(e.inviteSentAt) >= ANSWER_MS),
  );
  // An invitation can't take a slice kept for the priority list.
  const poolLeft = live ? leftForOthers(live) : 0;
  const unclaimed = Math.max(0, poolLeft - slicesOf(answering));
  const next = ranked.filter(nextUp);
  return {
    problem: inviteProblem(live, now),
    emailsFrom: live && emailsFrom(live),
    poolLeft,
    unclaimed,
    next,
    suggestion: inviteSuggestion(
      next.map((e) => e.slices),
      unclaimed,
      perPersonMax,
    ),
    /** Inviting everyone left wouldn't take every slice, so there is nothing to choose between. */
    spare: slicesOf(next) < unclaimed,
  };
}

/**
 * Who to invite now: once the waitlist has closed or early access is open, while slices are left that nobody has
 * spoken for. Null when there is nobody to invite, or it's too soon. The signups are read only when it could matter.
 * @param {Database} db @param {Waitlist} w  The waitlist that invites to this pop-up. @param {Live} live @param {Date} now
 * @returns {Promise<{ slices: number, people: number, until: string } | null>}
 */
export async function invitesToMake(db, w, live, now) {
  const until = opensAt(live.popup);
  const tooSoon = live.phase !== "early" && now.getTime() < Date.parse(w.closesAt);
  if (!until || tooSoon || inviteProblem(live, now)) return null;
  const plan = invitePlan(rank(await entriesOf(db, w, now)), live, now);
  return plan.suggestion ? { slices: plan.unclaimed, people: plan.suggestion, until } : null;
}
