// @ts-check
// Commands that change an order: payment arriving, and everything Marina does from the admin or its JSON API.

import { pointsFor } from "../../site/js/shop/points.js";
import { ChipError, cancelPurchase, createPurchase, isFake, isPaid, purchaseStatus, refundPurchase } from "../chip.js";
import { birthdayOf } from "../db/occasions.js";
import {
  addEvent,
  changeOrder,
  clearRefunded,
  closePaymentCheck,
  getOrder,
  insertOrderIfRoom,
  moveOrder,
  setAdminNote,
  setNoShow,
  setPayment,
  settleRefund,
} from "../db/orders.js";
import { claimRequest, discardUnsentOrder, getRequest, setRequestStatus } from "../db/requests.js";
import { getSettings } from "../db/settings.js";
import { MESSAGE_MAX } from "../domain/catalog.js";
import { isDate, todayInMalaysia } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import {
  acceptsPayment,
  canMove,
  EDITABLE,
  NOTE_MAX,
  newAccessKey,
  newOrderId,
  PAID_AFTER_CANCEL,
  refundOwed,
  standingOf,
} from "../domain/order.js";
import { emailKey } from "../domain/popup.js";
import { slotText } from "../domain/settings.js";
import { isWatchedEmail, WATCHED_EMAILS } from "../emails/messages.js";
import { normalisePhone } from "../http.js";
import {
  notifyChanged,
  notifyPaid,
  notifyPaidAfterCancel,
  notifyQuote,
  notifyRefunded,
  notifyReinstated,
  notifyStatus,
  resendEmail,
  statusTold,
} from "../notify.js";
import { passPaid } from "../popups/notify.js";
import { EMAIL_HOLD_MS, fail } from "../result.js";
import { errorName, logEvent } from "../security/log.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../result.js").Act} Act */
/** @template {object} [T={}] @typedef {import("../result.js").Result<T>} Result */

/**
 * Cancel an unpaid order and its CHIP purchase, so the purchase can't be paid afterwards.
 * @param {Env} env @param {{ id: string, paymentId: string | null }} order @param {string} actor @param {Date} now
 */
export async function cancelUnpaid(env, order, actor, now) {
  const cancelled = await moveOrder(env.DB, order.id, ["pending_payment"], "cancelled", actor, now);
  if (cancelled && order.paymentId && (await cancelPurchase(env, order.paymentId)))
    await closePaymentCheck(env.DB, order.id, now);
  return cancelled;
}

/**
 * Cancel the customer's earlier checkouts, now that the one replacing them can be paid. Until then they keep their
 * cakes or slices, so a new checkout that fails costs the customer nothing. Returns false when one of them was paid in
 * the meantime: that order stands, and the new checkout must not.
 * @param {Env} env @param {{ id: string, paymentId: string | null }[]} earlier @param {Date} now
 */
export async function replaceCheckouts(env, earlier, now) {
  for (const checkout of earlier) {
    if (await cancelUnpaid(env, checkout, "customer", now)) continue;
    if ((await getOrder(env.DB, checkout.id))?.paidAt) return false;
  }
  return true;
}

/**
 * Mark an order paid and tell everyone, once. Safe to call from the callback, the return redirect and a retry.
 * @param {Env} env @param {string} orderId @param {string} actor
 */
export async function confirmPayment(env, orderId, actor) {
  const before = await getOrder(env.DB, orderId);
  if (!before) return;
  // Paid before it was cancelled, as a pass Marina cancels on its own: a repeated callback or a revisited return page
  // is the same payment again, not new money.
  if (before.status === "cancelled" && before.paidAt) return;
  if (before.status === "cancelled") {
    // The money is real, so Marina must hear about it; the ledger keeps a repeated callback from alerting twice.
    const settings = await getSettings(env.DB);
    if (!before.events.some((e) => e.actor === PAID_AFTER_CANCEL)) {
      await addEvent(env.DB, orderId, "cancelled", PAID_AFTER_CANCEL, new Date());
    }
    await notifyPaidAfterCancel(env, before, settings);
    return;
  }
  if (!acceptsPayment(before.status)) return;
  const changed = await moveOrder(env.DB, orderId, ["pending_payment", "expired"], "paid", actor, new Date());
  if (!changed) return;
  logEvent("payment_confirmed", { orderId, late: before.status === "expired" });
  await tellOfPayment(env, orderId);
}

/**
 * Tell everyone an order or pass was paid. Each message goes once, so the cron calls this again for one whose Worker
 * stopped, or lost the database, between marking it paid and telling anyone.
 * @param {Env} env @param {string} orderId
 */
export async function tellOfPayment(env, orderId) {
  const [order, settings] = await Promise.all([getOrder(env.DB, orderId), getSettings(env.DB)]);
  if (!order) return;
  const paid = order.events.findIndex((e) => e.status === "paid");
  const late = order.events[paid - 1]?.status === "expired";
  if (order.kind === "popup") await passPaid(env, order, late);
  else await notifyPaid(env, order, settings, late);
}

// ---- Marina's commands ----
// Each takes what to do and who is doing it, and answers a Result. Customer emails go to `act.later`, or to `act.hold`
// when an undo can still stop them.

/** The cake order a command acts on. Pop-up passes move on the pop-up's own pages. @param {Env} env @param {string} orderId */
async function cakeOrder(env, orderId) {
  const order = await getOrder(env.DB, orderId);
  return order && order.kind !== "popup" ? order : null;
}

const GONE = "This order can't be changed any more.";
const NO_ORDER = "Order not found.";

/** The standings one tap reaches and one tap undoes, whose email waits for that undo. @param {Standing} s @returns {s is "ready" | "collected"} */
const isHeld = (s) => s === "ready" || s === "collected";

/**
 * Send the email a move held back, unless the order has moved since. A later move to the same place holds its own.
 * @param {Env} env @param {string} orderId @param {"ready" | "collected"} to @param {string} [at]  When it moved.
 */
export async function tellOfMove(env, orderId, to, at) {
  const [order, settings] = await Promise.all([getOrder(env.DB, orderId), getSettings(env.DB)]);
  if (!order || standingOf(order) !== to) return;
  if (at !== undefined && order.events.filter((e) => e.status === to).at(-1)?.at !== at) return;
  await notifyStatus(env, order, settings);
}

/**
 * Move an order to another standing. `from` is the standing the caller last saw, so a tap on a stale page never
 * undoes someone else's move; leave it out only where there is no page, as in tests.
 * @param {Env} env @param {{ orderId: string, to: Standing, from?: Standing }} input @param {Act} act
 * @returns {Promise<Result<{ emailDue?: Date, told?: boolean }>>}  `emailDue`: when the customer's email goes, if this
 *   move sends one that an undo can still stop. `told`: whether they had already heard about the standing it left, if
 *   that sends one.
 */
export async function move(env, { orderId, to, from }, { actor, now, later, hold }) {
  const order = await cakeOrder(env, orderId);
  if (!order) return fail("not_found", NO_ORDER);
  const was = standingOf(order);
  if ((from !== undefined && from !== was) || !canMove(was, to))
    return fail("conflict", `This order is ${was.replace("_", " ")} and can't move to ${to.replace("_", " ")}.`);
  const changed =
    to === "no_show" || was === "no_show"
      ? await setNoShow(env.DB, orderId, to === "no_show", actor, now)
      : was === "pending_payment" && to === "cancelled"
        ? await cancelUnpaid(env, order, actor, now)
        : await moveOrder(env.DB, orderId, [order.status], to, actor, now);
  if (!changed) return fail("conflict", "This order changed while you were looking at it.");
  const [arrived, left] = await Promise.all([
    isHeld(to) ? statusTold(env, orderId, to) : true,
    isHeld(was) ? statusTold(env, orderId, was) : undefined,
  ]);
  if (isHeld(to)) {
    // Each email goes once, so a second time ready has nothing to wait for.
    if (!arrived) hold(() => tellOfMove(env, orderId, to, now.toISOString()));
  } else if (to !== "no_show") {
    // Nobody is told about a cake they didn't come for.
    const moved = { ...order, status: to, closedReason: null };
    later(getSettings(env.DB).then((settings) => notifyStatus(env, moved, settings)));
  }
  return {
    ok: true,
    ...(arrived ? {} : { emailDue: new Date(now.getTime() + EMAIL_HOLD_MS) }),
    ...(left === undefined ? {} : { told: left }),
  };
}

/**
 * The customer paid after Marina cancelled, and she has agreed to bake it after all: back to To bake, with the booking
 * confirmation they never got. Only while its day is still ahead. Capacity isn't checked; the admin warns her first.
 * @param {Env} env @param {{ orderId: string }} input @param {Act} act
 * @returns {Promise<Result>}
 */
export async function reinstate(env, { orderId }, { actor, now, later }) {
  const order = await cakeOrder(env, orderId);
  if (!order) return fail("not_found", NO_ORDER);
  const paidLate = order.events.some((e) => e.actor === PAID_AFTER_CANCEL);
  // A day that has passed can't be baked for: that money can only go back.
  if (!paidLate || !refundOwed(order, paidLate) || order.pickupDate < todayInMalaysia(now))
    return fail("conflict", "Only a cancelled order paid afterwards, for a day still ahead, can be baked after all.");
  if (!(await moveOrder(env.DB, orderId, ["cancelled"], "paid", actor, now)))
    return fail("conflict", "This order changed while you were looking at it.");
  later(
    Promise.all([getOrder(env.DB, orderId), getSettings(env.DB)]).then(([saved, settings]) =>
      saved ? notifyReinstated(env, saved, settings) : undefined,
    ),
  );
  return { ok: true };
}

/**
 * Change a booked order's day, time or plaque messages, usually because the customer asked. Capacity and closed days
 * are the admin's to warn about, not to refuse. `messages` are by line; a missing one keeps what the line says.
 * @param {Env} env @param {{ orderId: string, pickupDate: string, pickupSlot: string, messages: string[] }} input
 * @param {Act} act
 * @returns {Promise<Result<{ changed: boolean }>>}
 */
export async function changeBooking(env, { orderId, ...change }, { actor, now, later }) {
  const [order, settings] = await Promise.all([cakeOrder(env, orderId), getSettings(env.DB)]);
  if (!order) return fail("not_found", NO_ORDER);
  if (!EDITABLE.includes(order.status)) return fail("conflict", GONE);
  if (!isDate(change.pickupDate) || change.pickupDate < todayInMalaysia(now))
    return fail("invalid", "Choose a day from today on.", "pickupDate");
  const slot = settings.slots.find((s) => s.id === change.pickupSlot);
  const keepsSlot = change.pickupSlot === order.pickupSlot;
  if (!slot && !keepsSlot) return fail("invalid", "Choose a collection time.", "pickupSlot");
  const messages = order.items.map((item, i) => (change.messages[i] ?? item.message).trim().replace(/\s+/g, " "));
  const long = messages.findIndex((m) => m.length > MESSAGE_MAX);
  if (long >= 0) return fail("invalid", `Plaque messages fit ${MESSAGE_MAX} characters.`, `messages.${long}`);
  const pickupSlotLabel = keepsSlot ? slotText(settings, order) : (slot?.label ?? change.pickupSlot);
  const same =
    change.pickupDate === order.pickupDate && keepsSlot && messages.every((m, i) => m === order.items[i]?.message);
  if (same) return { ok: true, changed: false };
  const saved = await changeOrder(
    env.DB,
    orderId,
    { pickupDate: change.pickupDate, pickupSlot: change.pickupSlot, pickupSlotLabel, messages },
    actor,
    now,
  );
  if (!saved) return fail("conflict", GONE);
  later(
    getOrder(env.DB, orderId).then((updated) => (updated ? notifyChanged(env, updated, settings, now) : undefined)),
  );
  return { ok: true, changed: true };
}

/**
 * Marina's private note on an order. Pop-up passes take notes too.
 * @param {Env} env @param {{ orderId: string, note: string }} input @param {Act} _act
 * @returns {Promise<Result>}
 */
export async function setNote(env, { orderId, note }, _act) {
  if (!(await getOrder(env.DB, orderId))) return fail("not_found", NO_ORDER);
  const trimmed = note.trim();
  if (trimmed.length > NOTE_MAX) return fail("invalid", `Notes fit ${NOTE_MAX} characters.`, "note");
  await setAdminNote(env.DB, orderId, trimmed);
  return { ok: true };
}

/** Whether Marina still holds a cancelled order's money. @param {import("../db/orders.js").Order} order */
const owes = (order) =>
  refundOwed(
    order,
    order.events.some((e) => e.actor === PAID_AFTER_CANCEL),
  );

/**
 * Send a cancelled order's or pass's money back through CHIP, all of it or part. It is marked refunded first, so a
 * second tap can't send the money twice; if CHIP refuses or doesn't answer, the mark comes off and the refund stays
 * owed. CHIP would take a second part refund, so one it has already begun or made is never followed by another: its
 * status says so even when its answer to the first was lost. The amount is kept in the history, beside who sent it.
 * The caller checks that the money is owed, and tells the customer.
 * @param {Env} env @param {{ id: string, paymentId: string, amountSen: number }} owed
 * @param {Pick<Act, "actor" | "now">} act
 * @returns {Promise<Result<{ pending: boolean }>>}  `conflict` when it was already refunded.
 */
export async function refundPayment(env, { id, paymentId, amountSen }, { actor, now }) {
  const status = isFake(env) ? "paid" : await purchaseStatus(env, paymentId).catch(() => null);
  if (status === null)
    return fail("upstream", `CHIP didn't answer, so nothing was refunded for ${id}. Try again in a minute.`);
  if (status === "refunded" || status === "pending_refund")
    return fail(
      "upstream",
      `CHIP says payment ${paymentId} already has a refund, so nothing more was sent. Check the amount in the CHIP portal, then mark ${id} as refunded here.`,
    );
  if (!isPaid(status))
    return fail("upstream", `CHIP says payment ${paymentId} is “${status}”, so there is nothing to refund.`);
  if (!(await settleRefund(env.DB, id, `${actor}, ${rm(amountSen)} through CHIP`, now, { sen: amountSen })))
    return fail("conflict", "This order was already refunded.");
  try {
    const { pending } = await refundPurchase(env, paymentId, amountSen);
    return { ok: true, pending };
  } catch (error) {
    await clearRefunded(env.DB, id, now);
    const answer = error instanceof ChipError ? error.status : undefined;
    logEvent("chip_refund_failed", { orderId: id, status: answer, error: errorName(error) });
    return fail(
      "upstream",
      answer !== undefined && answer < 500
        ? `CHIP refused the refund for ${id} (status ${answer}). Check payment ${paymentId} in the CHIP portal: it may already be refunded, or allow only a full refund.`
        : `CHIP didn't answer, so the refund for ${id} may or may not have gone through. Check payment ${paymentId} in the CHIP portal before trying again.`,
    );
  }
}

/**
 * Refund a cancelled cake order, all of it or part, and tell the customer it's on its way.
 * @param {Env} env @param {{ orderId: string, amountSen: number }} input @param {Act} act
 * @returns {Promise<Result<{ pending: boolean }>>}
 */
export async function refund(env, { orderId, amountSen }, { actor, now, later }) {
  const order = await cakeOrder(env, orderId);
  if (!order) return fail("not_found", NO_ORDER);
  if (!owes(order)) return fail("conflict", "This order has no refund to make.");
  if (!order.paymentId) return fail("conflict", "This order has no CHIP payment to refund.");
  if (!Number.isSafeInteger(amountSen) || amountSen < 1 || amountSen > order.totalSen)
    return fail("invalid", `Enter an amount up to ${rm(order.totalSen)}, what they paid.`, "amountSen");
  const sent = await refundPayment(env, { id: orderId, paymentId: order.paymentId, amountSen }, { actor, now });
  if (sent.ok) later(getSettings(env.DB).then((settings) => notifyRefunded(env, order, settings)));
  return sent;
}

/**
 * Close a cancelled order without giving its money back, as the policy says for one cancelled on its day. Nobody is
 * emailed.
 * @param {Env} env @param {{ orderId: string }} input @param {Act} act
 * @returns {Promise<Result>}
 */
export async function keepPayment(env, { orderId }, { actor, now }) {
  const order = await cakeOrder(env, orderId);
  if (!order) return fail("not_found", NO_ORDER);
  if (!owes(order) || !(await settleRefund(env.DB, orderId, actor, now, { how: "kept" })))
    return fail("conflict", "This order has no refund to make.");
  return { ok: true };
}

/**
 * Marina refunded a cancelled order in CHIP and records it here, which tells the customer it's on its way. Pop-up passes are refunded from the pop-up.
 * @param {Env} env @param {{ orderId: string }} input @param {Act} act
 * @returns {Promise<Result>}
 */
export async function markRefunded(env, { orderId }, { actor, now, later }) {
  const order = await cakeOrder(env, orderId);
  if (!order) return fail("not_found", NO_ORDER);
  if (!(await settleRefund(env.DB, orderId, actor, now)))
    return fail("conflict", "Only a cancelled order not yet refunded can be marked refunded.");
  // Marking an order that was never paid is only tidying up: there's no refund to tell them about.
  if (owes(order)) later(getSettings(env.DB).then((settings) => notifyRefunded(env, order, settings)));
  return { ok: true };
}

/**
 * Send a failed email again. Only an email that failed can be sent again, and of two taps only one sends.
 * @param {Env} env @param {{ orderId: string, what: string }} input @param {Act} act
 * @returns {Promise<Result>}
 */
export async function resend(env, { orderId, what }, { now }) {
  const [order, settings] = await Promise.all([getOrder(env.DB, orderId), getSettings(env.DB)]);
  if (!order) return fail("not_found", NO_ORDER);
  if (!isWatchedEmail(what)) return fail("invalid", `what is any of ${WATCHED_EMAILS.join(", ")}.`, "what");
  const outcome = await resendEmail(env, order, settings, what, now);
  if (outcome === "not_failed") return fail("conflict", "That email hasn't failed, so there's nothing to send again.");
  if (outcome === "failed") return fail("upstream", "The email failed again. Try again in a minute.");
  return { ok: true };
}

/**
 * Turn a custom request into a payable order and email the customer a CHIP link. Capacity is not enforced: Marina
 * is choosing to take it on.
 * @param {Env} env
 * @param {{ requestId: string, totalSen: number, pickupDate: string, pickupSlot: string, description: string }} input
 * @param {Act} act
 * @returns {Promise<Result<{ orderId: string }>>}
 */
export async function quote(env, { requestId, ...quote }, { actor, now }) {
  const [request, settings] = await Promise.all([getRequest(env.DB, requestId), getSettings(env.DB)]);
  if (!request) return fail("not_found", "Request not found.");
  if (!request.email)
    return fail("conflict", "This request's contact details were removed under the retention policy.");
  if (!Number.isSafeInteger(quote.totalSen))
    return fail("invalid", "Enter the price as a whole number of sen.", "totalSen");
  if (quote.totalSen < 100) return fail("invalid", "Enter an amount of at least RM1.", "totalSen");
  if (!isDate(quote.pickupDate) || quote.pickupDate < todayInMalaysia(now))
    return fail("invalid", "Choose a collection date from today on.", "pickupDate");
  if (!settings.slots.some((s) => s.id === quote.pickupSlot))
    return fail("invalid", "Choose a collection time.", "pickupSlot");
  const description = quote.description.trim().slice(0, 200);
  if (!description) return fail("invalid", "Describe the cake in a line, as the customer will see it.", "description");
  const phone = normalisePhone(request.phone) ?? request.phone;
  const holdUntil = new Date(now.getTime() + settings.quoteDays * 24 * 60 * 60_000);
  const order = {
    id: newOrderId(),
    accessKey: newAccessKey(),
    kind: /** @type {const} */ ("custom"),
    name: request.name,
    email: request.email,
    phone,
    note: "",
    pickupDate: quote.pickupDate,
    pickupSlot: quote.pickupSlot,
    pickupSlotLabel: slotText(settings, { pickupSlot: quote.pickupSlot, pickupSlotLabel: null }),
    cakes: 1,
    totalSen: quote.totalSen,
    pointsEarn: pointsFor(
      {
        lines: [{ slug: "custom", qty: 1, unitPriceSen: quote.totalSen }],
        paidSen: quote.totalSen,
        date: quote.pickupDate,
        birthday: await birthdayOf(env.DB, emailKey(request.email)),
      },
      settings.points,
    ),
    holdUntil: holdUntil.toISOString(),
    requestId: request.id,
    lines: [
      {
        slug: "custom",
        name: description,
        size: /** @type {const} */ ("custom"),
        sizeLabel: "Custom",
        qty: 1,
        message: "",
        unitPriceSen: quote.totalSen,
      },
    ],
    clientKey: null,
  };
  // Order first, then the claim that checks no other live quote exists: two devices quoting at once can't both win.
  await insertOrderIfRoom(env.DB, order, Number.MAX_SAFE_INTEGER, now, actor);
  if (!(await claimRequest(env.DB, request.id, order.id, now))) {
    await discardUnsentOrder(env.DB, order.id);
    return fail("conflict", "This request has already been quoted or declined.");
  }
  try {
    const purchase = await createPurchase(env, {
      orderId: order.id,
      accessKey: order.accessKey,
      customer: { name: order.name, email: order.email, phone },
      products: [{ name: description, priceSen: quote.totalSen, qty: 1 }],
      due: holdUntil,
    });
    await setPayment(env.DB, order.id, purchase.id, purchase.checkoutUrl);
  } catch (error) {
    console.error(error);
    await moveOrder(env.DB, order.id, ["pending_payment"], "cancelled", "system", now);
    await setRequestStatus(env.DB, request.id, request.status);
    return fail("upstream", "CHIP didn't accept the payment link. Try again in a minute.");
  }
  const saved = await getOrder(env.DB, order.id);
  if (saved) await notifyQuote(env, saved, settings);
  return { ok: true, orderId: order.id };
}
