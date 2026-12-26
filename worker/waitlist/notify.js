// @ts-check
// When waitlist emails go out. Every send goes through the once-only ledger, so the join, Marina's invite button and
// the cron can all call these without anyone hearing twice. Invitations and "not this time" go in batches from the
// 10-minute cron, so inviting a thousand people never sends a thousand emails from one request.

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
import { earlyFrom, opensAt } from "../domain/popup.js";
import * as words from "../emails/waitlist.js";
import { email, settle } from "../notify.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../db/waitlist.js").Outgoing} Outgoing */

/**
 * Emails per run, across every kind. Each costs a ledger write and a send; at one run every 10 minutes this is 240 an
 * hour. Cloudflare's Email Sending limits for this account aren't recorded in the repo: see docs/waitlist.md.
 */
export const EMAIL_BATCH = 40;
/** The reminder goes in the last hours of early access, to invitees told at least a few hours before. */
export const NUDGE_BEFORE_MS = 12 * 60 * 60_000;
export const NUDGE_MIN_AGE_MS = 3 * 60 * 60_000;

/**
 * The join confirmation, with the confirm and share links. `waitlist_resent` is the one extra copy someone gets by
 * joining again with the same email and phone before confirming: each kind goes once.
 * @param {Env} env @param {Outgoing} e @param {Waitlist} w @param {"waitlist_joined" | "waitlist_resent"} [kind]
 */
export const sendJoined = (env, e, w, kind = "waitlist_joined") =>
  settle(e.id, [email(env, kind, e.id, e.email, words.joined(e, w, env.SITE_URL))]);

/** Lookups shared across one run, so a batch of 40 reads each pop-up and waitlist once. @param {Env} env */
function cache(env) {
  /** @type {Map<string, Promise<Popup | null>>} */
  const popups = new Map();
  /** @type {Map<string, Promise<Waitlist | null>>} */
  const waitlists = new Map();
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
    waitlist: (/** @type {string} */ id) => get(waitlists, id, () => getWaitlist(env.DB, id)),
    counts: (/** @type {string} */ id) => get(counts, id, () => waitlistCounts(env.DB, id)),
  };
}

/**
 * Send waiting invitations, up to `limit`. Called by the cron and straight after Marina invites, so a small wave
 * goes at once. Returns how many it tried.
 * @param {Env} env @param {Date} now @param {number} [limit]
 */
export async function sendInvitations(env, now, limit = EMAIL_BATCH) {
  const c = cache(env);
  const due = await invitesToSend(env.DB, now, limit);
  await settle(
    "waitlist_invite",
    due.map(async (e) => {
      const [p, counts] = await Promise.all([c.popup(e.popupId ?? ""), c.counts(e.waitlistId)]);
      if (!p) return;
      await email(env, "waitlist_invite", e.id, e.email, words.invitation(e, p, counts, env.SITE_URL, now));
    }),
  );
  return due.length;
}

/** The cron's waitlist step. Safe to repeat: every email goes through the ledger. @param {Env} env @param {Date} now */
export async function runWaitlistSchedules(env, now) {
  let budget = EMAIL_BATCH;
  const c = cache(env);

  const retries = await confirmationsToRetry(env.DB, now, Math.min(10, budget));
  budget -= retries.length;
  await settle(
    "waitlist_joined",
    retries.map(async (e) => {
      const w = await c.waitlist(e.waitlistId);
      if (w) await email(env, "waitlist_joined", e.id, e.email, words.joined(e, w, env.SITE_URL));
    }),
  );

  // Before anything that sells: nobody should travel to a pop-up that's off.
  const off = budget > 0 ? await cancelledInvites(env.DB, now, budget) : [];
  budget -= off.length;
  await settle(
    "waitlist_off",
    off.map(async (e) => {
      const p = await c.popup(e.popupId ?? "");
      if (p) await email(env, "waitlist_off", e.id, e.email, words.invitationOff(p, env.SITE_URL));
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
      const due = await nudgesToSend(env.DB, p.id, now, NUDGE_MIN_AGE_MS, budget);
      budget -= due.length;
      await settle(
        p.id,
        due.map((e) => email(env, "waitlist_nudge", e.id, e.email, words.lastCall(e, p, env.SITE_URL))),
      );
    }
  }

  if (budget > 0) {
    const due = await declinesToSend(env.DB, now, budget);
    await settle(
      "waitlist_regret",
      due.map(async (e) => {
        const [w, p] = await Promise.all([c.waitlist(e.waitlistId), e.popupId ? c.popup(e.popupId) : null]);
        if (w) await email(env, "waitlist_regret", e.id, e.email, words.notThisTime(e, w, p, env.SITE_URL, now));
      }),
    );
  }
}
