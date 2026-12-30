// @ts-check
// When waitlist emails go out. Every send goes through the once-only ledger, so the join, Marina's invite button and
// the cron can all call these without anyone hearing twice. Invitations and "not this time" go in batches from the
// 10-minute cron, so inviting a thousand people never sends a thousand emails from one request.

import { emailNotes } from "../db/email-notes.js";
import { getPopup, listPopups } from "../db/popups.js";
import {
  cancelledInvites,
  confirmationsToRetry,
  declinesToSend,
  getWaitlist,
  invitesToSend,
  nudgesToSend,
  waitlistCounts,
} from "../db/waitlist.js";
import { leftForOthers, opensAt, selling } from "../domain/popup.js";
import * as words from "../emails/waitlist.js";
import { allowance, FORM_LIMITS, settle, waitlistEmail } from "../notify.js";
import { liveState } from "../popups/live.js";
import { sendPriorityEmails } from "../popups/notify.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").Live} Live */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../db/waitlist.js").Outgoing} Outgoing */

/** The reminder goes in the last hours of early access, to invitees told at least a few hours before. */
export const NUDGE_BEFORE_MS = 12 * 60 * 60_000;
export const NUDGE_MIN_AGE_MS = 3 * 60 * 60_000;

/**
 * The first email to someone who has just joined, with the code for the page they are on. It goes to `to`, the address
 * the code proves (issueCode). Returns whether it went; if not, the cron sends one with a link instead.
 * @param {Env} env @param {Outgoing} e @param {Waitlist} w @param {{ to: string, code: string }} issued
 */
export const sendJoined = (env, e, w, { to, code }) =>
  waitlistEmail(
    env,
    "waitlist_joined",
    { ...e, email: to },
    words.joined(e, w, env.SITE_URL, code),
    FORM_LIMITS.joined,
  );

/** Lookups shared across one run, so a batch of 40 reads each pop-up and waitlist once. @param {Env} env @param {Date} now */
function cache(env, now) {
  /** @type {Map<string, Promise<Popup | null>>} */
  const popups = new Map();
  /** @type {Map<string, Promise<Waitlist | null>>} */
  const waitlists = new Map();
  /** @type {Map<string, Promise<Popup[]>>} */
  const current = new Map();
  /** @type {Map<string, Promise<Live>>} */
  const lives = new Map();
  /** @type {Map<string, Promise<string>>} */
  const notes = new Map();
  /** @type {Map<string, Promise<{ total: number, invited: number }>>} */
  const counts = new Map();
  /** @template T @param {Map<string, Promise<T>>} m @param {string} k @param {() => Promise<T>} load */
  const get = (m, k, load) => {
    const hit = m.get(k);
    if (hit) return hit;
    const p = load();
    m.set(k, p);
    return p;
  };
  return {
    popup: (/** @type {string} */ id) => get(popups, id, () => getPopup(env.DB, id)),
    /** Published pop-ups that aren't over. */
    current: () =>
      get(current, "", () => listPopups(env.DB, { statuses: ["published"], endedAfter: now.toISOString() })),
    live: (/** @type {Popup} */ p) => get(lives, p.id, () => liveState(env.DB, p, now)),
    note: (/** @type {string} */ id) => get(notes, id, async () => (await emailNotes(env.DB, id)).waitlist),
    waitlist: (/** @type {string} */ id) => get(waitlists, id, () => getWaitlist(env.DB, id)),
    counts: (/** @type {string} */ id) => get(counts, id, () => waitlistCounts(env.DB, id)),
  };
}

/**
 * Whether an invitee could choose a slice now: early access is open, or pre-orders are, and something is left besides
 * the slices kept for the priority list, which an invitation can't take.
 * @param {Live} live
 */
const canChoose = (live) => selling(live.phase) && leftForOthers(live) > 0;

/**
 * Send waiting invitations, up to `limit`. Called by the cron and straight after Marina invites, so a small wave goes
 * at once. An invitation waits until its link can be used: for early access to open, or for an unpaid checkout to let
 * its slices go. Returns how many it tried.
 * @param {Env} env @param {Date} now @param {number} [limit]
 */
export async function sendInvitations(env, now, limit, c = cache(env, now)) {
  const most = limit ?? (await allowance(env, now));
  let tried = 0;
  for (const p of await c.current()) {
    if (tried >= most) break;
    if (!canChoose(await c.live(p))) continue;
    const due = await invitesToSend(env.DB, p.id, now, most - tried);
    tried += due.length;
    await settle(
      "waitlist_invite",
      due.map(async (e) => {
        const [counts, note] = await Promise.all([c.counts(e.waitlistId), c.note(p.id)]);
        await waitlistEmail(env, "waitlist_invite", e, words.invitation(e, p, counts, env.SITE_URL, now, note));
      }),
    );
  }
  return tried;
}

/**
 * The cron's emails to the priority list and the waitlist. They share an allowance, and the priority list comes first.
 * Safe to repeat: every email goes through the ledger.
 * @param {Env} env @param {Date} now
 */
export async function runWaitlistSchedules(env, now) {
  let budget = await allowance(env, now);
  if (!budget) return;
  budget -= await sendPriorityEmails(env, now, budget);
  if (budget <= 0) return;
  const c = cache(env, now);

  const retries = await confirmationsToRetry(env.DB, now, Math.min(10, budget));
  budget -= retries.length;
  await settle(
    "waitlist_joined",
    retries.map(async (e) => {
      const w = await c.waitlist(e.waitlistId);
      if (w) await waitlistEmail(env, "waitlist_joined", e, words.joined(e, w, env.SITE_URL, null), FORM_LIMITS.joined);
    }),
  );

  // Before anything that sells: nobody should travel to a pop-up that's off.
  const off = budget > 0 ? await cancelledInvites(env.DB, now, budget) : [];
  budget -= off.length;
  await settle(
    "waitlist_off",
    off.map(async (e) => {
      const p = await c.popup(e.popupId ?? "");
      if (p) await waitlistEmail(env, "waitlist_off", e, words.invitationOff(p, env.SITE_URL));
    }),
  );

  if (budget > 0) budget -= await sendInvitations(env, now, budget, c);

  // Early access in its last hours.
  for (const p of await c.current()) {
    if (budget <= 0) break;
    const live = await c.live(p);
    if (live.phase !== "early" || !canChoose(live)) continue;
    if (Date.parse(opensAt(p) ?? p.startsAt) - now.getTime() > NUDGE_BEFORE_MS) continue;
    const due = await nudgesToSend(env.DB, p.id, now, NUDGE_MIN_AGE_MS, budget);
    budget -= due.length;
    await settle(
      p.id,
      due.map((e) => waitlistEmail(env, "waitlist_nudge", e, words.lastCall(e, p, env.SITE_URL))),
    );
  }

  if (budget > 0) {
    const due = await declinesToSend(env.DB, now, budget);
    await settle(
      "waitlist_regret",
      due.map(async (e) => {
        const [w, p] = await Promise.all([c.waitlist(e.waitlistId), e.popupId ? c.popup(e.popupId) : null]);
        if (w) await waitlistEmail(env, "waitlist_regret", e, words.notThisTime(e, w, p, env.SITE_URL, now));
      }),
    );
  }
}
