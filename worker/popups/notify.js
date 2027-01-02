// @ts-check
// When pop-up messages go out. Every send goes through the once-only ledger in worker/notify.js, so the payment
// callback, the return redirect and the cron can all call these without anyone hearing twice.

import { emailNotes } from "../db/email-notes.js";
import { moveOrder } from "../db/orders.js";
import { getPass, passesOf } from "../db/passes.js";
import { getPopup, listPopups } from "../db/popups.js";
import { priorityRef, priorityTold, priorityToTell, tellPriorityAgain } from "../db/priority.js";
import { getSettings } from "../db/settings.js";
import { CONFIRMED, PAID_AFTER_CANCEL } from "../domain/order.js";
import { earlyUntil, emailKey, eventDate, lastHours } from "../domain/popup.js";
import { daytime, heldForList, keepAfter, listsTurn, toOpen } from "../domain/rounds.js";
import * as words from "../emails/popups.js";
import { chooseFirst, lastTurn, turnOff, yourTurnNow } from "../emails/priority.js";
import { getsReminder } from "../emails/schedule.js";
import {
  alert,
  allowance,
  email,
  notifyPaidAfterCancel,
  passEmail,
  remind,
  SHARES,
  settle,
  waitlistEmail,
} from "../notify.js";
import { liveState } from "./live.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").Live} Live */
/** @typedef {import("../db/passes.js").Pass} Pass */
/** @typedef {Omit<import("../db/orders.js").Order, "events">} Order */

/**
 * A pass was paid. Sends the pass, warns Marina if a late payment oversold a flavour, tells her when passes that share
 * just an email or a phone go over the per-person limit together, and tells her once when the pop-up sells out.
 * @param {Env} env @param {Order} order @param {boolean} late  Paid after its hold lapsed.
 */
export async function passPaid(env, order, late) {
  const found = await getPass(env.DB, order.id);
  const popup = found && (await getPopup(env.DB, found.popupId));
  if (!found || !popup) return;
  const { pass } = found;
  const now = new Date();
  const endsAt = Date.parse(popup.endsAt);
  if (popup.status === "cancelled" || (pass.paidAt ? Date.parse(pass.paidAt) : now.getTime()) >= endsAt) {
    // An expired checkout paid too late to collect: refund it rather than confirm a pass nobody can use.
    await moveOrder(env.DB, pass.id, ["paid"], "cancelled", PAID_AFTER_CANCEL, now);
    await notifyPaidAfterCancel(env, order, await getSettings(env.DB));
    await sendCancellations(env, popup, now);
    return;
  }
  // Paid in time, but told only now, by the cron: a pass is no use once the pop-up is over.
  if (now.getTime() >= endsAt) return;
  const live = await liveState(env.DB, popup, now);
  // Only what is on this pass: a flavour an earlier payment oversold isn't this one's doing.
  const short = popup.flavours
    .filter((f) => pass.lines.some((l) => l.slug === f.slug))
    .map((f) => {
      const use = live.usage.flavours.get(f.slug) ?? { held: 0, tally: 0, released: 0 };
      return { name: f.name, by: use.held + use.tally - f.stock };
    })
    .filter((s) => s.by > 0);
  const mail = words.passConfirmed(popup, pass, env.SITE_URL);
  const confirmation = passEmail(env, "confirmation", "pass", pass.id, pass, mail);
  const passes = await passesOf(env.DB, popup.id, now);
  const waiting = passes.some((p) => p.status === "pending_payment");
  const alike = passes.filter(
    (p) =>
      p.id !== pass.id &&
      CONFIRMED.includes(p.status) &&
      (emailKey(p.email) === emailKey(pass.email)) !== (p.phone === pass.phone),
  );
  const together = alike.reduce((n, p) => n + p.slices, pass.slices);
  await settle(pass.id, [
    confirmation,
    ...(late || short.length
      ? [alert(env, "popup_late", pass.id, words.latePassTelegram(popup, pass, { late, short }, env.SITE_URL))]
      : []),
    ...(alike.length && together > popup.perPersonMax
      ? [alert(env, "popup_alike", pass.id, words.alikePassTelegram(popup, pass, alike, env.SITE_URL))]
      : []),
    ...(live.listPhase === "sold_out" && !waiting
      ? [alert(env, "popup_soldout", popup.id, words.soldOutTelegram(live, env.SITE_URL))]
      : []),
  ]);
}

/**
 * Paid passes bought before the pop-up last changed. A payment in the same millisecond as the change was made on the
 * old details too, so it counts: one email too many beats a holder turning up at the old time.
 * @param {Popup} popup @param {Pass[]} passes
 */
const toldOldDetails = (popup, passes) =>
  passes.filter(
    (p) => p.status === "paid" && popup.changedAt && p.paidAt && Date.parse(p.paidAt) <= Date.parse(popup.changedAt),
  );

/**
 * Tell pass holders the time or place changed. Keyed by revision, so each change is its own notice and a repeat
 * run sends nothing new.
 * @param {Env} env @param {Popup} popup @param {Date} now
 */
export async function sendChangeNotices(env, popup, now) {
  if (popup.status !== "published" || !popup.changedAt) return;
  const passes = toldOldDetails(popup, await passesOf(env.DB, popup.id, now));
  await settle(
    popup.id,
    passes.map((p) =>
      passEmail(
        env,
        "changed",
        "popup_changed",
        `${p.id}~${popup.revision}`,
        p,
        words.popupChanged(popup, p, env.SITE_URL),
      ),
    ),
  );
}

/**
 * Tell everyone who paid that the pop-up is off and they're being refunded. A pass cancelled on its own before was
 * told then, and isn't told again.
 * @param {Env} env @param {Popup} popup @param {Date} now
 */
export async function sendCancellations(env, popup, now) {
  if (popup.status !== "cancelled") return;
  const passes = (await passesOf(env.DB, popup.id, now)).filter(
    (p) => p.status === "cancelled" && (p.paidAt || p.paidAfterCancel) && !p.toldCancelled,
  );
  await settle(
    popup.id,
    passes.map((p) =>
      passEmail(env, "cancelled", "popup_cancelled", p.id, p, words.popupCancelled(popup, p, env.SITE_URL)),
    ),
  );
}

/**
 * Tell holders whose paid pass Marina cancelled on its own that it's off and refunded. With `orderId`, just that pass;
 * without, every such pass, so the cron retries one whose email failed. A pass paid after it was cancelled is told
 * through Marina's refund instead, and isn't one of these.
 * @param {Env} env @param {Popup} popup @param {Date} now @param {string} [orderId]
 */
export async function sendPassCancelled(env, popup, now, orderId) {
  if (popup.status !== "published") return;
  const passes = (await passesOf(env.DB, popup.id, now)).filter(
    (p) => p.status === "cancelled" && p.paidAt && !p.paidAfterCancel && (!orderId || p.id === orderId),
  );
  await settle(
    popup.id,
    passes.map((p) =>
      passEmail(env, "cancelled", "pass_cancelled", p.id, p, words.passCancelled(popup, p, env.SITE_URL)),
    ),
  );
}

/** The day-before reminder to every paid pass, with its window. @param {Env} env @param {Popup} popup @param {Date} now */
export async function sendReminders(env, popup, now) {
  const passes = (await passesOf(env.DB, popup.id, now)).filter(
    (p) => p.status === "paid" && getsReminder({ pickupDate: eventDate(popup), paidAt: p.paidAt }),
  );
  await settle(
    popup.id,
    passes.map((p) => remind(env, "popup_reminder", p, eventDate(popup), words.passReminder(popup, p, env.SITE_URL))),
  );
}

/** The day after, a thank-you to everyone who collected, with their stamp. @param {Env} env @param {Popup} popup @param {Date} now */
export async function sendThanks(env, popup, now) {
  const passes = (await passesOf(env.DB, popup.id, now)).filter((p) => p.status === "collected");
  await settle(
    popup.id,
    passes.map((p) => email(env, "popup_thanks", p.id, p.email, words.passThanks(popup, p, env.SITE_URL))),
  );
}

/** Marina's prep list once pre-orders close. @param {Env} env @param {Popup} popup @param {Date} now */
export async function sendCutoffSummary(env, popup, now) {
  const live = await liveState(env.DB, popup, now);
  await settle(popup.id, [alert(env, "popup_cutoff", popup.id, words.cutoffTelegram(live, env.SITE_URL))]);
}

/** @typedef {"priority_open" | "priority_turn" | "priority_ending" | "priority_last" | "priority_off"} PriorityNews */

/**
 * What the priority list should hear about a pop-up now, if anything: that they can pre-order and, in the last hours
 * before everyone can, a last call; or that the pop-up is off. Once automatic invitations start, also that the slices
 * kept for the list open to the waitlist soon, by day and while that is ahead. While it is sold out they wait, in case
 * an unpaid checkout lets its slices go.
 * @param {Live} live @param {Date} now @returns {PriorityNews[]}
 */
function priorityNews(live, now) {
  const { popup } = live;
  if (popup.status === "cancelled") return ["priority_off"];
  if (live.listPhase !== "early") return [];
  if (lastHours(popup, now)) return ["priority_open", "priority_last"];
  const { rounds } = popup;
  const ending =
    rounds && listsTurn(popup) && now.getTime() < Date.parse(rounds.listUntil) && toOpen(live, keepAfter(live, rounds));
  return ending && daytime(now) ? ["priority_open", "priority_turn", "priority_ending"] : ["priority_open"];
}

/**
 * Whether the slices kept for the list cover everyone on it still to order, told or not, as many as they may have. Then
 * one can be said to be held for each. @param {Live} live @param {Awaited<ReturnType<typeof priorityTold>>} list
 */
export const oneEach = (live, list) =>
  [...list.values()].filter((e) => !e.bought).length * live.popup.perPersonMax <= live.kept;

/**
 * Send people on the priority list this news of a pop-up. A failure is remembered, for the cron to try again.
 * @param {Env} env @param {Live} live @param {PriorityNews} news @param {Date} now
 * @param {Awaited<ReturnType<typeof priorityToTell>>} due
 */
async function tellPriority(env, live, news, now, due) {
  if (!due.length) return;
  const { popup } = live;
  const held = heldForList(live);
  const turn = { held: false, until: popup.rounds?.listUntil ?? earlyUntil(popup) };
  if (news === "priority_turn" || news === "priority_ending")
    turn.held = oneEach(live, await priorityTold(env.DB, popup.id, now));
  const note = (await emailNotes(env.DB, popup.id)).list;
  await settle(
    popup.id,
    due.map((e) => {
      const mail = {
        priority_open: () => yourTurnNow(e, popup, held, env.SITE_URL, note),
        priority_turn: () => chooseFirst(e, popup, turn, env.SITE_URL),
        priority_ending: () => chooseFirst(e, popup, { ...turn, again: true }, env.SITE_URL),
        priority_last: () => lastTurn(e, popup, live.inv.poolLeft, env.SITE_URL),
        priority_off: () => turnOff(popup, env.SITE_URL),
      }[news]();
      return waitlistEmail(env, news, { id: priorityRef(e.id, popup.id), email: e.email }, mail);
    }),
  );
}

/**
 * Emails to the priority list, a batch at a time, for each pop-up Marina has started them for. Called by the cron and
 * straight after she starts them.
 * @param {Env} env @param {Date} now
 */
export async function sendPriorityEmails(env, now) {
  const most = await allowance(env, SHARES.list, now);
  const popups = await listPopups(env.DB, { statuses: ["published", "cancelled"], endedAfter: now.toISOString() });
  let tried = 0;
  for (const popup of popups) {
    if (tried >= most) break;
    const live = await liveState(env.DB, popup, now);
    for (const news of priorityNews(live, now)) {
      const due = tried < most ? await priorityToTell(env.DB, news, popup.id, now, most - tried) : [];
      tried += due.length;
      await tellPriority(env, live, news, now, due);
    }
  }
}

/**
 * Tell one person on the list they can pre-order, now rather than at the cron's next run, if they are due to hear it.
 * `again`: Marina asked for it, so a failure doesn't hold it up and neither does the one sent then ("" for none). Nothing
 * is forgotten unless another can go: whoever was told must still hear if the pop-up is cancelled.
 * Returns whether it tried; `priorityTold` says whether it went.
 * @param {Env} env @param {Popup} popup @param {string} entryId @param {Date} now @param {string} [again]
 */
export async function sendPriorityEmail(env, popup, entryId, now, again) {
  const live = await liveState(env.DB, popup, now);
  if (!priorityNews(live, now).includes("priority_open")) return false;
  if (!(await allowance(env, SHARES.list, now))) return false;
  if (again !== undefined) await tellPriorityAgain(env.DB, entryId, popup.id, again);
  const due = await priorityToTell(env.DB, "priority_open", popup.id, now, 1, entryId);
  await tellPriority(env, live, "priority_open", now, due);
  return due.length > 0;
}
