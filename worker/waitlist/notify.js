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
import { earlyFrom, leftForOthers, opensAt } from "../domain/popup.js";
import * as words from "../emails/waitlist.js";
import { allowance, FORM_LIMITS, settle, waitlistEmail } from "../notify.js";
import { liveState } from "../popups/live.js";
import { sendPriorityEmails } from "../popups/notify.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../db/waitlist.js").Outgoing} Outgoing */

/** The reminder goes in the last hours of early access, to invitees told at least a few hours before. */
export const NUDGE_BEFORE_MS = 12 * 60 * 60_000;
export const NUDGE_MIN_AGE_MS = 3 * 60 * 60_000;

/**
 * The join confirmation, with the confirm and share links. `waitlist_resent` is the one extra copy someone gets by
 * joining again with the same email and phone before confirming: each kind goes once.
 * @param {Env} env @param {Outgoing} e @param {Waitlist} w @param {"waitlist_joined" | "waitlist_resent"} [kind]
 */
export const sendJoined = (env, e, w, kind = "waitlist_joined") =>
  settle(e.id, [waitlistEmail(env, kind, e, words.joined(e, w, env.SITE_URL), FORM_LIMITS.joined)]);

/**
 * To someone whose answers we didn't change when their email joined again, because nothing showed it was them. Once.
 * @param {Env} env @param {Outgoing} e @param {Waitlist} w
 */
export const sendAnswersLink = (env, e, w) =>
  settle(e.id, [
    waitlistEmail(env, "waitlist_answers", e, words.changeAnswers(e, w, env.SITE_URL), FORM_LIMITS.joined),
  ]);

/** Lookups shared across one run, so a batch of 40 reads each pop-up and waitlist once. @param {Env} env */
function cache(env) {
  /** @type {Map<string, Promise<Popup | null>>} */
  const popups = new Map();
  /** @type {Map<string, Promise<Waitlist | null>>} */
  const waitlists = new Map();
  /** @type {Map<string, Promise<boolean>>} */
  const nothingLeft = new Map();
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
    /** Sold out, or down to the slices kept for the priority list, which an invitation can't take. */
    nothingLeft: (/** @type {Popup} */ p, /** @type {Date} */ now) =>
      get(nothingLeft, p.id, async () => {
        const live = await liveState(env.DB, p, now);
        return live.phase === "sold_out" || (live.kept > 0 && !leftForOthers(live));
      }),
    note: (/** @type {string} */ id) => get(notes, id, async () => (await emailNotes(env.DB, id)).waitlist),
    waitlist: (/** @type {string} */ id) => get(waitlists, id, () => getWaitlist(env.DB, id)),
    counts: (/** @type {string} */ id) => get(counts, id, () => waitlistCounts(env.DB, id)),
  };
}

/**
 * Send waiting invitations, up to `limit`. Called by the cron and straight after Marina invites, so a small wave
 * goes at once. While nothing is left for them they wait, in case an unpaid checkout lets its slices go: nobody is asked
 * to choose from nothing. Returns how many it tried.
 * @param {Env} env @param {Date} now @param {number} [limit]
 */
export async function sendInvitations(env, now, limit) {
  const c = cache(env);
  const due = await invitesToSend(env.DB, now, limit ?? (await allowance(env, now)));
  await settle(
    "waitlist_invite",
    due.map(async (e) => {
      const popupId = e.popupId ?? "";
      const [p, counts, note] = await Promise.all([c.popup(popupId), c.counts(e.waitlistId), c.note(popupId)]);
      if (!p || (await c.nothingLeft(p, now))) return;
      await waitlistEmail(env, "waitlist_invite", e, words.invitation(e, p, counts, env.SITE_URL, now, note));
    }),
  );
  return due.length;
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
  const c = cache(env);

  const retries = await confirmationsToRetry(env.DB, now, Math.min(10, budget));
  budget -= retries.length;
  await settle(
    "waitlist_joined",
    retries.map(async (e) => {
      const w = await c.waitlist(e.waitlistId);
      if (w) await waitlistEmail(env, "waitlist_joined", e, words.joined(e, w, env.SITE_URL), FORM_LIMITS.joined);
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

  if (budget > 0) budget -= await sendInvitations(env, now, budget);

  if (budget > 0) {
    // Early access in its last hours: pop-ups whose early window is open and closes within NUDGE_BEFORE_MS.
    const popups = await listPopups(env.DB, { statuses: ["published"], endedAfter: now.toISOString() });
    for (const p of popups) {
      const from = earlyFrom(p);
      const until = opensAt(p);
      if (!from || !until || budget <= 0) continue;
      const t = now.getTime();
      if (t < Date.parse(from) || t >= Date.parse(until) || Date.parse(until) - t > NUDGE_BEFORE_MS) continue;
      if (await c.nothingLeft(p, now)) continue;
      const due = await nudgesToSend(env.DB, p.id, now, NUDGE_MIN_AGE_MS, budget);
      budget -= due.length;
      await settle(
        p.id,
        due.map((e) => waitlistEmail(env, "waitlist_nudge", e, words.lastCall(e, p, env.SITE_URL))),
      );
    }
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
