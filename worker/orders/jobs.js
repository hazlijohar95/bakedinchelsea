// @ts-check
// Cron jobs over orders: hold expiry, the payment check, the digest and reminders.

import { ChipError, isClosed, isFake, isPaid, purchaseStatus } from "../chip.js";
import {
  closePaymentCheck,
  expireLapsed,
  getOrder,
  listOrders,
  unconfirmedPayments,
  unsentMoveEmails,
  untoldPayments,
} from "../db/orders.js";
import { expirePoints } from "../db/points.js";
import { getSettings } from "../db/settings.js";
import { currentWaitlist, waitlistDigest } from "../db/waitlist.js";
import { buildDigest } from "../emails/digest.js";
import { dueNow, getsReminder, quoteReminderDue, UPCOMING } from "../emails/schedule.js";
import { notifyDigest, notifyOps, notifyQuoteReminder, notifyReminder } from "../notify.js";
import { livePopup } from "../popups/live.js";
import { errorFrames, errorName, logEvent } from "../security/log.js";
import { invitesToMake } from "../waitlist/plan.js";
import { confirmPayment, tellOfMove, tellOfPayment } from "./commands.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../http.js").Routes} Routes */

/** Cron: pending orders past their hold stop counting against the day. @param {Env} env */
export async function expireHolds(env) {
  for (const orderId of await expireLapsed(env.DB, new Date())) logEvent("hold_expired", { orderId });
}

/** Cron: points nobody used in time run out (docs/points.md). @param {Env} env @param {Date} now */
export async function runOutPoints(env, now) {
  const people = await expirePoints(env.DB, now);
  if (people) logEvent("points_expired", { people });
}

/** Between a minute and a day old: past the hold, and recent enough that the email still makes sense. */
const UNSENT = { fromMs: 24 * 60 * 60_000, toMs: 60_000 };

/**
 * Cron: the "ready" and thank-you emails that were still being held when their Worker stopped, for a deploy or a crash.
 * @param {Env} env @param {Date} now
 */
export async function sendHeldEmails(env, now) {
  const from = new Date(now.getTime() - UNSENT.fromMs);
  for (const id of await unsentMoveEmails(env.DB, { from, to: new Date(now.getTime() - UNSENT.toMs) })) {
    const status = (await getOrder(env.DB, id))?.status;
    if (status === "ready" || status === "collected") await tellOfMove(env, id, status);
  }
}

/**
 * Cron: the confirmation, and Marina's alerts, for a payment whose Worker stopped after marking the order paid. The
 * callback sees it paid and says nothing, and so does the payment check. One order's failure doesn't stop the others.
 * @param {Env} env @param {Date} now
 */
export async function sendMissedConfirmations(env, now) {
  const window = { from: new Date(now.getTime() - UNSENT.fromMs), to: new Date(now.getTime() - UNSENT.toMs) };
  for (const id of await untoldPayments(env.DB, window)) {
    try {
      await tellOfPayment(env, id);
    } catch (error) {
      logEvent("payment_notice_failed", { orderId: id, error: errorName(error), where: errorFrames(error) });
    }
  }
}

/** How far back the payment check looks, how many purchases one run asks CHIP about, and how many failures in a row mean CHIP is down. */
const RECONCILE = { lookbackMs: 24 * 60 * 60_000, batch: 25, downAfter: 3 };

/**
 * Cron: ask CHIP about recent orders we haven't seen paid. A callback lost to an outage or a bug would otherwise leave
 * a paying customer unconfirmed until someone noticed. confirmPayment is idempotent, so a callback that arrives at the
 * same moment is harmless, and a payment on a cancelled order still reaches Marina. Purchases CHIP has closed drop out,
 * so the batch only ever holds live ones. One order's failure doesn't stop the others.
 * @param {Env} env @param {Date} now
 */
export async function reconcilePayments(env, now) {
  if (isFake(env)) return;
  const since = new Date(now.getTime() - RECONCILE.lookbackMs).toISOString();
  const purchases = await unconfirmedPayments(env.DB, since, RECONCILE.batch);
  let failedInARow = 0;
  for (const { id, paymentId } of purchases) {
    let status;
    try {
      status = await purchaseStatus(env, paymentId);
      failedInARow = 0;
    } catch (error) {
      if (error instanceof ChipError && error.status === 404) {
        logEvent("payment_check_failed", { orderId: id, purchaseId: paymentId, status: 404 });
        continue;
      }
      failedInARow++;
      if (failedInARow < RECONCILE.downAfter && failedInARow < purchases.length) continue;
      logEvent("chip_unreachable", {
        error: errorName(error),
        status: error instanceof ChipError ? error.status : undefined,
      });
      await notifyOps(env, { kind: "chip_unreachable" }, now);
      return;
    }
    try {
      if (isPaid(status)) {
        logEvent("payment_reconciled", { orderId: id, purchaseId: paymentId });
        await confirmPayment(env, id, "payment check");
      } else if (isClosed(status)) {
        await closePaymentCheck(env.DB, id, now);
      }
    } catch (error) {
      logEvent("payment_check_failed", { orderId: id, error: errorName(error), where: errorFrames(error) });
    }
  }
}

/** Who to invite this morning, for the digest. @param {Env} env @param {Date} now */
async function invitesThisMorning(env, now) {
  const w = await currentWaitlist(env.DB, now);
  const live = w?.popupId ? await livePopup(env.DB, w.popupId, now) : null;
  return w && live ? invitesToMake(env.DB, w, live, now) : null;
}

/**
 * Cron: Marina's morning digest, customers' collection reminders and quote reminders, by Malaysia time. Safe to run as often as the cron
 * fires, overlapping or repeated: every send is recorded first.
 * @param {Env} env @param {Date} now
 */
export async function runSchedules(env, now) {
  const due = dueNow(now);
  const settings = await getSettings(env.DB);
  const unpaid = await listOrders(env.DB, { statuses: ["pending_payment"] });
  for (const order of unpaid.filter((o) => quoteReminderDue(o, now))) await notifyQuoteReminder(env, order, settings);
  if (due.digest) {
    const [today, tomorrow] = due.digest.dates;
    const [orders, waitlist] = await Promise.all([
      listOrders(env.DB, { from: today, to: tomorrow, statuses: UPCOMING }),
      waitlistDigest(env.DB, now),
    ]);
    // A day with no cakes still gets the digest while a waitlist has news, so its numbers reach Marina every morning.
    if (orders.length || waitlist)
      await notifyDigest(
        env,
        buildDigest(orders, settings, due.digest.dates),
        waitlist && { ...waitlist, next: await invitesThisMorning(env, now) },
      );
  }
  if (due.reminder) {
    const { pickupDate } = due.reminder;
    const orders = await listOrders(env.DB, { from: pickupDate, to: pickupDate, statuses: UPCOMING });
    for (const order of orders.filter(getsReminder)) await notifyReminder(env, order, settings);
  }
}
