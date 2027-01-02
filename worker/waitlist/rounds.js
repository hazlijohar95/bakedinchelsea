// @ts-check
// Automatic invitations, as the cron moves them on: once Marina has started them for a pop-up, this ends the priority
// list's turn when the list was told it would, opens the slices it left, and invites people from the waitlist until
// those are spoken for. It decides and records, from worker/domain/rounds.js and plan.js. The emails go from notify.js
// here and in worker/popups/, like every other.

import { listPopups, openToWaitlist } from "../db/popups.js";
import { entriesOf, getWaitlist, inviteEntries, waitlistForPopup } from "../db/waitlist.js";
import { inviting, toOpen } from "../domain/rounds.js";
import { livePopup, liveState } from "../popups/live.js";
import { invitePlan, rank, roundsProblem } from "./plan.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/popup.js").Popup} Popup */

/**
 * Move every pop-up's automatic invitations on to where they should be now. Safe to repeat: the list's turn ends once,
 * and whoever was invited a moment ago counts as spoken for.
 * @param {Env} env @param {Date} now
 */
export async function runRounds(env, now) {
  const popups = await listPopups(env.DB, { statuses: ["published"], endedAfter: now.toISOString() });
  for (const popup of popups) if (popup.rounds) await moveOn(env, popup, popup.rounds, now);
}

/** @param {Env} env @param {Popup} popup @param {NonNullable<Popup["rounds"]>} rounds @param {Date} now */
async function moveOn(env, popup, { keep, listUntil, openedAt }, now) {
  let live = await liveState(env.DB, popup, now);
  // Sold out, it waits, in case an unpaid checkout lets its slices go.
  if (roundsProblem(live, now)) return;
  if (!openedAt) {
    if (now.getTime() < Date.parse(listUntil)) return;
    await openToWaitlist(env.DB, popup.id, { keep, freed: toOpen(live, keep) }, now);
    live = (await livePopup(env.DB, popup.id, now)) ?? live;
  }
  if (!inviting(live.popup, now)) return;
  const linked = await waitlistForPopup(env.DB, popup.id);
  const waitlist = linked && (await getWaitlist(env.DB, linked.id));
  if (!waitlist) return;
  const { invite } = invitePlan(rank(await entriesOf(env.DB, waitlist, now)), live, now);
  await inviteEntries(
    env.DB,
    waitlist.id,
    invite.map((e) => e.id),
    popup.id,
    now,
    { open: true },
  );
}
