// @ts-check
// When waitlist emails go out. Every send goes through the once-only ledger, so the join, Marina's invite button and
// the cron can all call these without anyone hearing twice. Invitations and "not this time" go in batches from the
// 10-minute cron, so inviting a thousand people never sends a thousand emails from one request.

import { emailNotes } from "../db/email-notes.js";
import { listProducts } from "../db/menu.js";
import { getPopup, listPopups } from "../db/popups.js";
import {
  cancelledInvites,
  confirmationsToRetry,
  declinesToSend,
  getWaitlist,
  invitesToSend,
  releaseToSend,
  remindersToSend,
  waitlistCounts,
} from "../db/waitlist.js";
import { LAST_CALL_AGE_MS, lastHours, leftForOthers, selling } from "../domain/popup.js";
import { daytime, inviting, REMIND_AFTER_MS, REMIND_UNTIL_MS, releasing, turnEnds } from "../domain/rounds.js";
import { waitlistFullTelegram } from "../emails/messages.js";
import { releaseOffer } from "../emails/release.js";
import * as words from "../emails/waitlist.js";
import { alert, allowance, FORM_LIMITS, SHARES, settle, waitlistEmail, waitlistEmailAll } from "../notify.js";
import { liveState } from "../popups/live.js";
import { sendPriorityEmails } from "../popups/notify.js";
import { runRounds } from "./rounds.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").Live} Live */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../db/waitlist.js").Outgoing} Outgoing */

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

/** Tell Marina a waitlist reached its limit and closed itself: once, unless she raises the limit and it fills again. @param {Env} env @param {Waitlist} w */
export const sendFull = (env, w) =>
  settle(w.id, [alert(env, "waitlist_full", `${w.id}~${w.limit}`, waitlistFullTelegram(w, env.SITE_URL))]);

/** Lookups shared across one run, so a batch reads each pop-up and waitlist once. @param {Env} env @param {Date} now */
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
    counts: (/** @type {string} */ id, /** @type {{ openOnly: boolean }} */ who) =>
      get(counts, `${id}~${who.openOnly}`, () => waitlistCounts(env.DB, id, who)),
  };
}

/**
 * Whether an invitee could choose a slice in this phase: early access is open to them, or pre-orders are, and something
 * is left besides the slices kept for the priority list, which an invitation can't take.
 * @param {Live} live @param {Live["phase"]} phase
 */
const canChoose = (live, phase) => selling(phase) && leftForOthers(live) > 0;

/**
 * Send waiting invitations, up to `limit`. Called by the cron and straight after Marina invites, so a small wave goes
 * at once. An invitation waits until its link can be used: for early access to open, unless Marina invited them to order
 * now, or for an unpaid checkout to let its slices go. Returns how many it tried.
 * @param {Env} env @param {Date} now @param {number} [limit]
 */
export async function sendInvitations(env, now, limit, c = cache(env, now)) {
  const most = limit ?? (await allowance(env, SHARES.waitlist, now));
  let tried = 0;
  for (const p of await c.current()) {
    if (tried >= most) break;
    const live = await c.live(p);
    // The phase for someone let in already. Once early access is open it is everyone's, so it covers both.
    if (!canChoose(live, live.listPhase)) continue;
    const who = { openOnly: !selling(live.phase) };
    const due = await invitesToSend(env.DB, p.id, now, most - tried, who);
    tried += due.length;
    await settle(
      "waitlist_invite",
      due.map(async (e) => {
        const [counts, note] = await Promise.all([c.counts(e.waitlistId, who), c.note(p.id)]);
        const turn = p.rounds && !p.rounds.each ? turnEnds(now, p) : null;
        await waitlistEmail(env, "waitlist_invite", e, words.invitation(e, p, counts, env.SITE_URL, now, note, turn));
      }),
    );
  }
  return tried;
}

/**
 * With automatic invitations on, and by day: tell those invited while every slice was kept for the priority list that
 * some are open to them now, and remind the others before their turn ends. In the last hours of early access the last
 * call does that instead. Returns how many it tried.
 * @param {Env} env @param {Date} now @param {number} limit @param {"waitlist_again" | "waitlist_turn"} kind @param {ReturnType<typeof cache>} c
 */
async function sendTurns(env, now, limit, kind, c) {
  if (!daytime(now)) return 0;
  let tried = 0;
  for (const p of await c.current()) {
    const { rounds } = p;
    if (!rounds?.openedAt || rounds.each || lastHours(p, now) || tried >= limit) continue;
    const live = await c.live(p);
    if (!canChoose(live, live.listPhase)) continue;
    const ago = (/** @type {number} */ ms) => new Date(now.getTime() - ms);
    if (kind === "waitlist_again") {
      if (!rounds.freed) continue;
      // Whoever is invited as they open hears it in their invitation.
      const before = new Date(Date.parse(rounds.openedAt) - 1);
      const due = await remindersToSend(env.DB, kind, p.id, now, { heardBy: before }, limit - tried);
      tried += due.length;
      const until = turnEnds(now, p);
      await settle(
        p.id,
        due.map((e) => waitlistEmail(env, kind, e, words.slicesOpened(e, p, until, env.SITE_URL))),
      );
    } else {
      const when = { heardBy: ago(REMIND_AFTER_MS), since: ago(REMIND_UNTIL_MS) };
      const due = await remindersToSend(env.DB, kind, p.id, now, when, limit - tried);
      tried += due.length;
      await settle(
        p.id,
        due.map((e) => {
          const until = turnEnds(new Date(e.heardAt), p);
          return waitlistEmail(env, kind, e, words.turnEnding(e, p, until, env.SITE_URL));
        }),
      );
    }
  }
  return tried;
}

/**
 * Some of every cake are open to the whole waitlist: tell everyone on it who has no pass, all in one go and ahead of any
 * other email, because the first to pay gets them. Nobody is told once they have gone. Whoever confirms their email
 * after it hears on the next run.
 * @param {Env} env @param {Date} now
 */
export async function sendRelease(env, now) {
  for (const p of await listPopups(env.DB, { statuses: ["published"], endedAfter: now.toISOString() })) {
    if (!releasing(p) || !inviting(p, now)) continue;
    const [live, menu] = await Promise.all([liveState(env.DB, p, now), listProducts(env.DB, { includeHidden: true })]);
    const offer = releaseOffer(live, menu);
    if (!selling(live.listPhase) || !offer.slices) continue;
    const { people, told } = await releaseToSend(env.DB, p.id, now);
    const what = { ...offer, people: told + people.length };
    await waitlistEmailAll(env, "waitlist_release", people, (e) => words.release(e, p, what, env.SITE_URL));
  }
}

/**
 * The cron's moves and emails: automatic invitations first, then the emails to the priority list, then the waitlist's.
 * Each has its own allowance. Safe to repeat: every email goes through the ledger.
 * @param {Env} env @param {Date} now
 */
export async function runWaitlistSchedules(env, now) {
  await runRounds(env, now);
  await sendRelease(env, now);
  await sendPriorityEmails(env, now);
  let budget = await allowance(env, SHARES.waitlist, now);
  if (!budget) return;
  const c = cache(env, now);

  const retries = await confirmationsToRetry(env.DB, now, Math.min(50, budget));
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

  // Those who have waited longest for a slice they could take hear before anyone new.
  if (budget > 0) budget -= await sendTurns(env, now, budget, "waitlist_again", c);
  if (budget > 0) budget -= await sendInvitations(env, now, budget, c);
  if (budget > 0) budget -= await sendTurns(env, now, budget, "waitlist_turn", c);

  // Early access in its last hours.
  for (const p of await c.current()) {
    if (budget <= 0) break;
    const live = await c.live(p);
    if (live.phase !== "early" || !canChoose(live, live.phase)) continue;
    if (!lastHours(p, now)) continue;
    const heardBy = new Date(now.getTime() - LAST_CALL_AGE_MS);
    const due = await remindersToSend(env.DB, "waitlist_nudge", p.id, now, { heardBy }, budget);
    budget -= due.length;
    await settle(
      p.id,
      due.map((e) => waitlistEmail(env, "waitlist_nudge", e, words.lastCall(e, p, leftForOthers(live), env.SITE_URL))),
    );
  }

  if (budget > 0) {
    const due = await declinesToSend(env.DB, now, budget);
    await settle(
      "waitlist_regret",
      due.map(async (e) => {
        const [w, p] = await Promise.all([c.waitlist(e.waitlistId), e.popupId ? c.popup(e.popupId) : null]);
        const soldOut = p !== null && (await c.live(p)).phase === "sold_out";
        if (w) await waitlistEmail(env, "waitlist_regret", e, words.notThisTime(e, w, p, soldOut, env.SITE_URL, now));
      }),
    );
  }
}
