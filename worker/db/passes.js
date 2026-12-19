// @ts-check
// Pop-up passes: orders with kind 'popup'. Payment, expiry and retention treat them as orders, in orders.js.

import { PAID_AFTER_CANCEL } from "../domain/order.js";
import { emailKey } from "../domain/popup.js";
import { HELD_OF_FLAVOUR, TALLY_OF_FLAVOUR } from "./popups.js";
import { holding, nullable, num, rowsOf, text } from "./rows.js";

/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").PopupFields} PopupFields */
/** @typedef {import("../domain/popup.js").PopupStatus} PopupStatus */
/** @typedef {import("../domain/popup.js").Usage} Usage */
/** @typedef {import("../domain/order.js").Status} Status */

/**
 * @typedef {object} NewPass
 * @property {string} id
 * @property {string} accessKey
 * @property {string} popupId
 * @property {string} name
 * @property {string} email
 * @property {string} emailKey
 * @property {string} phone
 * @property {string} pickupDate  The Malaysia date the pop-up starts.
 * @property {string} windowId
 * @property {{ slug: string, name: string, qty: number }[]} lines
 * @property {number} slices
 * @property {number} unitPriceSen
 * @property {string} holdUntil
 * @property {string | null} clientKey
 * @property {string | null} [priorityId]  The priority-list entry whose early access this pass uses.
 */

/**
 * Insert an unpaid pass only if, in the same statement: the pop-up is published, every flavour on it has the slices
 * left (stock minus passes minus the tally), the pre-order pool has room after the walk-in reserve, the person (by
 * email or phone) stays within the limit across all their passes, the collection window has room, and the priority
 * entry it uses, if any, isn't held by another pass. D1 runs one statement at a time, so two buyers can never both
 * take the last slice, nor two checkouts the same early access. Returns false when any check fails.
 * @param {D1Database} db @param {NewPass} p @param {Date} now
 */
export async function insertPassIfRoom(db, p, now) {
  const at = now.toISOString();
  const lines = JSON.stringify(p.lines.map((l) => ({ slug: l.slug, qty: l.qty })));
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes,
           total_sen, hold_until, request_id, client_key, created_at, updated_at, popup_id, email_key, priority_id)
         SELECT ?2, ?3, 'popup', 'pending_payment', ?4, ?5, ?6, '', ?7, ?8, ?9, ?10, ?11, NULL, ?12, ?1, ?1, ?13, ?14, ?16
         FROM popups p
         WHERE p.id = ?13 AND p.status = 'published'
           AND (?16 IS NULL OR NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = ?16 AND ${holding("o")}))
           AND (SELECT COALESCE(SUM(stock), 0) FROM popup_flavours WHERE popup_id = ?13) - p.walkin_reserve
             - (SELECT COALESCE(SUM(o.cakes), 0) FROM orders o WHERE o.popup_id = ?13 AND ${holding("o")}) >= ?9
           AND (SELECT COALESCE(SUM(o.cakes), 0) FROM orders o
             WHERE o.popup_id = ?13 AND ${holding("o")} AND (o.email_key = ?14 OR o.phone = ?6)) + ?9 <= p.per_person_max
           AND (?8 = 'any' OR (SELECT COUNT(*) FROM orders o
             WHERE o.popup_id = ?13 AND o.pickup_slot = ?8 AND ${holding("o")}) < p.window_capacity)
           AND (SELECT COUNT(*) FROM json_each(?15) j JOIN popup_flavours f
             ON f.popup_id = ?13 AND f.slug = json_extract(j.value, '$.slug')) = json_array_length(?15)
           AND NOT EXISTS (
             SELECT 1 FROM json_each(?15) j JOIN popup_flavours f
               ON f.popup_id = ?13 AND f.slug = json_extract(j.value, '$.slug')
             WHERE f.stock - ${HELD_OF_FLAVOUR} - ${TALLY_OF_FLAVOUR} < json_extract(j.value, '$.qty')
           )`,
      )
      .bind(
        at,
        p.id,
        p.accessKey,
        p.name,
        p.email,
        p.phone,
        p.pickupDate,
        p.windowId,
        p.slices,
        p.slices * p.unitPriceSen,
        p.holdUntil,
        p.clientKey,
        p.popupId,
        p.emailKey,
        lines,
        p.priorityId ?? null,
      ),
    ...p.lines.map((l, i) =>
      db
        .prepare(
          `INSERT INTO order_items (order_id, line, slug, name, size, size_label, qty, message, unit_price_sen)
           SELECT ?, ?, ?, ?, 'slice', 'Slice', ?, '', ? WHERE EXISTS (SELECT 1 FROM orders WHERE id = ?)`,
        )
        .bind(p.id, i, l.slug, l.name, l.qty, p.unitPriceSen, p.id),
    ),
    db
      .prepare(
        "INSERT INTO order_events (order_id, at, status, actor) SELECT ?, ?, 'pending_payment', 'customer' WHERE EXISTS (SELECT 1 FROM orders WHERE id = ?)",
      )
      .bind(p.id, at, p.id),
  ]);
  return inserted.meta.changes === 1;
}

/**
 * Unpaid pop-up checkouts still holding slices, from this email or this network, across every pop-up.
 * @param {D1Database} db @param {{ emailKey: string, clientKey: string | null }} who @param {Date} now
 */
export async function openCheckouts(db, { emailKey, clientKey }, now) {
  const { results } = await db
    .prepare(
      `SELECT id, popup_id, email_key, phone, payment_id FROM orders
       WHERE kind = 'popup' AND status = 'pending_payment' AND hold_until > ?1 AND (email_key = ?2 OR client_key = ?3)`,
    )
    .bind(now.toISOString(), emailKey, clientKey)
    .all();
  return results.map((r) => ({
    id: text(r.id),
    popupId: text(r.popup_id),
    emailKey: text(r.email_key),
    phone: text(r.phone),
    paymentId: nullable(r.payment_id),
  }));
}

/**
 * @typedef {object} Pass
 * @property {string} id
 * @property {string} accessKey
 * @property {Status} status
 * @property {string} name
 * @property {string} email
 * @property {string} phone
 * @property {string} windowId
 * @property {number} slices
 * @property {number} totalSen
 * @property {string | null} paymentId
 * @property {string | null} paymentUrl
 * @property {string | null} paidAt
 * @property {string | null} holdUntil
 * @property {string} createdAt
 * @property {{ slug: string, name: string, qty: number }[]} lines
 * @property {string | null} collectedAt  The first hand-over, from the order history.
 * @property {number} handovers  Hand-overs recorded. More than one means two devices handed it over offline.
 * @property {string[]} swappedIn  Flavours handed over in place of damaged slices, one slug per slice.
 * @property {boolean} paidAfterCancel
 * @property {string | null} refundedAt  When Marina recorded refunding it in CHIP.
 * @property {boolean} toldCancelled  Its holder was emailed that this pass alone is cancelled.
 */

/** @param {Record<string, unknown>} r @param {Record<string, unknown>[]} items @returns {Pass} */
function toPass(r, items) {
  return {
    id: text(r.id),
    accessKey: text(r.access_key),
    status: /** @type {Status} */ (text(r.status)),
    name: text(r.name),
    email: text(r.email),
    phone: text(r.phone),
    windowId: text(r.pickup_slot),
    slices: num(r.cakes),
    totalSen: num(r.total_sen),
    paymentId: nullable(r.payment_id),
    paymentUrl: nullable(r.payment_url),
    paidAt: nullable(r.paid_at),
    holdUntil: nullable(r.hold_until),
    createdAt: text(r.created_at),
    lines: items
      .filter((i) => i.order_id === r.id)
      .map((i) => ({ slug: text(i.slug), name: text(i.name), qty: num(i.qty) })),
    collectedAt: nullable(r.collected_at),
    handovers: num(r.handovers),
    swappedIn: typeof r.swapped_in === "string" && r.swapped_in ? r.swapped_in.split(",") : [],
    paidAfterCancel: num(r.paid_after_cancel) > 0,
    refundedAt: nullable(r.refunded_at),
    toldCancelled: num(r.told_cancelled) > 0,
  };
}

/** Hand-overs since the last undo: an undone hand-over neither dates the pass nor counts as a repeat. */
const SINCE_UNDO = `e.order_id = o.id AND e.status = 'collected' AND e.rowid > COALESCE(
  (SELECT MAX(u.rowid) FROM order_events u WHERE u.order_id = o.id AND u.actor LIKE '% (undo)'), 0)`;

const PASS_SELECT = `SELECT o.*,
  (SELECT MIN(e.at) FROM order_events e WHERE ${SINCE_UNDO}) AS collected_at,
  (SELECT COUNT(*) FROM order_events e WHERE ${SINCE_UNDO}) AS handovers,
  (SELECT group_concat(t.slug) FROM popup_tally t WHERE t.order_id = o.id AND t.kind = 'replacement') AS swapped_in,
  (SELECT COUNT(*) FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1) AS paid_after_cancel,
  EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'pass_cancelled' AND n.ref = o.id) AS told_cancelled
  FROM orders o`;

/**
 * Passes of a pop-up that matter to Marina: everything that holds stock or ever took money, oldest first.
 * @param {D1Database} db @param {string} popupId @param {Date} now
 */
export async function passesOf(db, popupId, now) {
  const [rows, items] = await db.batch([
    db
      .prepare(
        `${PASS_SELECT} WHERE o.popup_id = ?2 AND (o.status IN ('paid', 'collected', 'cancelled') OR (o.status = 'pending_payment' AND o.hold_until > ?3))
         AND (o.status <> 'cancelled' OR o.paid_at IS NOT NULL OR EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1))
         ORDER BY o.created_at`,
      )
      .bind(PAID_AFTER_CANCEL, popupId, now.toISOString()),
    db
      .prepare(
        "SELECT oi.* FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.popup_id = ? ORDER BY oi.line",
      )
      .bind(popupId),
  ]);
  const itemRows = /** @type {Record<string, unknown>[]} */ (items.results);
  return /** @type {Record<string, unknown>[]} */ (rows.results).map((r) => toPass(r, itemRows));
}

/**
 * Record that a cancelled pass of this pop-up is refunded, once, with who did it in its history. A refund sent through
 * CHIP marks it first, so a second click finds it taken and can't send the money twice.
 * @param {D1Database} db @param {string} popupId @param {string} orderId @param {string} actor @param {Date} now
 */
export async function setPassRefunded(db, popupId, orderId, actor, now) {
  const at = now.toISOString();
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE orders SET refunded_at = ?, updated_at = ?
         WHERE id = ? AND popup_id = ? AND status = 'cancelled' AND refunded_at IS NULL`,
      )
      .bind(at, at, orderId, popupId),
    db
      .prepare("INSERT INTO order_events (order_id, at, status, actor) SELECT ?, ?, 'refunded', ? WHERE changes() = 1")
      .bind(orderId, at, actor),
  ]);
  return updated.meta.changes === 1;
}

/**
 * Take back a refund mark that CHIP then refused, so the pass is owed again. Only the mark made at `at`.
 * @param {D1Database} db @param {string} orderId @param {Date} at
 */
export async function clearPassRefunded(db, orderId, at) {
  const iso = at.toISOString();
  await db.batch([
    db.prepare("DELETE FROM order_events WHERE order_id = ? AND status = 'refunded' AND at = ?").bind(orderId, iso),
    db.prepare("UPDATE orders SET refunded_at = NULL WHERE id = ? AND refunded_at = ?").bind(orderId, iso),
  ]);
}

/** One pass with its pop-up id, or null if it isn't a pass. @param {D1Database} db @param {string} id */
export async function getPass(db, id) {
  const [rows, items] = await db.batch([
    db.prepare(`${PASS_SELECT} WHERE o.id = ?2 AND o.kind = 'popup'`).bind(PAID_AFTER_CANCEL, id),
    db.prepare("SELECT * FROM order_items WHERE order_id = ? ORDER BY line").bind(id),
  ]);
  const row = /** @type {Record<string, unknown> | undefined} */ (rows.results[0]);
  if (!row) return null;
  return {
    pass: toPass(row, /** @type {Record<string, unknown>[]} */ (items.results)),
    popupId: text(row.popup_id),
    emailKey: text(row.email_key),
  };
}

/**
 * @typedef {"collected" | "already_collected" | "not_paid" | "cancelled" | "unknown"} RedeemOutcome
 */

/**
 * Hand a pass over: compare-and-set from paid to collected, at the moment the device recorded. If another device got
 * there first, the second hand-over is recorded in the order's history as well, so Marina can see two people may
 * have been given the same slices.
 * @param {D1Database} db @param {{ orderId: string, popupId: string, at: string, actor: string }} r
 * @returns {Promise<{ outcome: RedeemOutcome, collectedAt: string | null }>}
 */
export async function redeemPass(db, { orderId, popupId, at, actor }) {
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE orders SET status = 'collected', updated_at = ? WHERE id = ? AND popup_id = ? AND status = 'paid'`,
      )
      .bind(at, orderId, popupId),
    db
      .prepare("INSERT INTO order_events (order_id, at, status, actor) SELECT ?, ?, 'collected', ? WHERE changes() = 1")
      .bind(orderId, at, actor),
  ]);
  if (updated.meta.changes === 1) return { outcome: "collected", collectedAt: at };
  const row = await db
    .prepare(
      `SELECT status, (SELECT MAX(at) FROM order_events WHERE order_id = orders.id AND status = 'collected') AS collected_at
       FROM orders WHERE id = ? AND popup_id = ?`,
    )
    .bind(orderId, popupId)
    .first();
  if (!row) return { outcome: "unknown", collectedAt: null };
  if (row.status === "collected") {
    await db
      .prepare("INSERT INTO order_events (order_id, at, status, actor) VALUES (?, ?, 'collected', ?)")
      .bind(orderId, at, `${actor} (second hand-over)`)
      .run();
    return { outcome: "already_collected", collectedAt: nullable(row.collected_at) };
  }
  return { outcome: row.status === "cancelled" ? "cancelled" : "not_paid", collectedAt: null };
}

/**
 * The answer a door tap already got, if the device is sending it again.
 * @param {D1Database} db @param {string} id
 * @returns {Promise<{ outcome: string, collectedAt: string | null } | null>}
 */
export async function tapAnswer(db, id) {
  const row = await db.prepare("SELECT outcome, collected_at FROM popup_door_taps WHERE id = ?").bind(id).first();
  return row ? { outcome: text(row.outcome), collectedAt: nullable(row.collected_at) } : null;
}

/**
 * @param {D1Database} db
 * @param {{ id: string, popupId: string, orderId: string, outcome: string, collectedAt: string | null }} tap
 */
export async function recordTap(db, tap) {
  await db
    .prepare(
      "INSERT INTO popup_door_taps (id, popup_id, order_id, outcome, collected_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
    )
    .bind(tap.id, tap.popupId, tap.orderId, tap.outcome, tap.collectedAt)
    .run();
}

/**
 * Undo a mistaken hand-over: collected back to paid. Its stamp goes with it, and so do any swapped slices recorded
 * with it, because those weren't handed over either.
 * @param {D1Database} db @param {{ orderId: string, popupId: string, at: string, actor: string }} r
 */
export async function undoRedeem(db, { orderId, popupId, at, actor }) {
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE orders SET status = 'paid', updated_at = ? WHERE id = ? AND popup_id = ? AND status = 'collected'`,
      )
      .bind(at, orderId, popupId),
    db
      .prepare("INSERT INTO order_events (order_id, at, status, actor) SELECT ?, ?, 'paid', ? WHERE changes() = 1")
      .bind(orderId, at, `${actor} (undo)`),
    db
      .prepare(
        `DELETE FROM popup_tally WHERE order_id = ? AND kind = 'replacement'
           AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'paid' AND updated_at = ?)`,
      )
      .bind(orderId, orderId, at),
  ]);
  return updated.meta.changes === 1;
}

/**
 * The passport behind an email key: pop-ups collected, early-access passes already bought, and the phones that
 * collected its stamps (early access needs one of them). A pass that came in early on the priority list doesn't count:
 * it used the list's early access, not the passport's. An unpaid early checkout still holding its slices uses a
 * reward too, or one reward could open checkouts at two pop-ups and pay for both; `except` leaves out the checkouts a
 * new one is about to replace.
 * @param {D1Database} db @param {string} emailKey @param {Date} now @param {string[]} [except]  Order ids.
 */
export async function passportOf(db, emailKey, now, except = []) {
  const [stamps, used, phones] = await db.batch([
    db
      .prepare(
        "SELECT COUNT(DISTINCT popup_id) AS n FROM orders WHERE kind = 'popup' AND email_key = ? AND status = 'collected'",
      )
      .bind(emailKey),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM orders o JOIN popups p ON p.id = o.popup_id
         WHERE o.email_key = ?2 AND ${holding("o")} AND p.opens_at IS NOT NULL AND o.priority_id IS NULL
           AND julianday(o.created_at) < julianday(p.opens_at)
           AND o.id NOT IN (SELECT value FROM json_each(?3))`,
      )
      .bind(now.toISOString(), emailKey, JSON.stringify(except)),
    db
      .prepare(
        "SELECT DISTINCT phone FROM orders WHERE kind = 'popup' AND email_key = ? AND status = 'collected' AND phone <> ''",
      )
      .bind(emailKey),
  ]);
  return {
    stamps: num(rowsOf(stamps)[0]?.n),
    used: num(rowsOf(used)[0]?.n),
    phones: rowsOf(phones).map((r) => text(r.phone)),
  };
}
