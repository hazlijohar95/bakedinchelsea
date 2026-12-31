// @ts-check
// Orders, their items and their history. A pop-up pass is an order with kind 'popup'; its own queries are in
// passes.js.

import { isSizeId } from "../domain/catalog.js";
import {
  CONFIRMED,
  isStanding,
  isStatus,
  OPEN_CHECKOUTS_PER_CLIENT,
  PAID_AFTER_CANCEL,
  unpaidCakesMax,
} from "../domain/order.js";
import { emailKey, LAPSED_COUNTS_MS } from "../domain/popup.js";
import { pointsToSpend } from "./points.js";
import { beganAt, holding, notReplaced, nullable, num, OPEN_CHECKOUT, OWN_CHECKOUT, text, withEvent } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/order.js").OrderLine} OrderLine */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../domain/order.js").OrderKind} OrderKind */

/**
 * @typedef {object} Order
 * @property {string} id
 * @property {string} accessKey
 * @property {OrderKind} kind
 * @property {Status} status
 * @property {string} name
 * @property {string} email
 * @property {string} phone
 * @property {string} note
 * @property {string} pickupDate
 * @property {string} pickupSlot
 * @property {string | null} pickupSlotLabel  The time as booked; null on orders from before it was kept.
 * @property {string} adminNote  Marina's private note.
 * @property {"no_show" | null} closedReason  Why a cancelled order closed, when not an ordinary cancel.
 * @property {string | null} refundedAt  When its refund was settled: made, or closed without one (a "kept" event).
 * @property {number | null} refundedSen  What went back: 0 when it was closed without a refund, null when none is
 *   settled yet, or she only marked it.
 * @property {number} cakes
 * @property {number} totalSen  What they pay, after any points.
 * @property {number} pointsSpent
 * @property {number} discountSen  What those points took off.
 * @property {number} pointsEarn  The points it earns once collected.
 * @property {string | null} holdUntil
 * @property {string | null} paymentId
 * @property {string | null} paymentUrl
 * @property {string | null} requestId
 * @property {string | null} paidAt
 * @property {string} createdAt
 * @property {string} updatedAt
 * @property {string | null} popupId  The pop-up a pass belongs to.
 * @property {OrderLine[]} items
 * @property {{ at: string, status: EventKind, actor: string }[]} events
 *
 * A history entry: the standing the order arrived at, or something Marina did that left its status alone.
 * "kept" closes a cancelled order without giving its money back.
 * @typedef {Standing | "refunded" | "kept" | "changed"} EventKind
 */

/** A collection time's place in the day, as Settings lists the times. Times no longer listed sort last. */
const SLOT_POSITION = `COALESCE((SELECT MIN(t.place)
  FROM settings, jsonb_path_query(CASE WHEN settings.value IS JSON THEN settings.value::jsonb END, '$.slots[*]')
    WITH ORDINALITY AS t (slot, place)
  WHERE settings.key = 'shop' AND t.slot ->> 'id' = orders.pickup_slot), 999)`;

/**
 * @typedef {object} NewOrder
 * @property {string} id
 * @property {string} accessKey
 * @property {OrderKind} kind
 * @property {string} name
 * @property {string} email
 * @property {string} phone
 * @property {string} note
 * @property {string} pickupDate
 * @property {string} pickupSlot
 * @property {string} pickupSlotLabel
 * @property {number} cakes
 * @property {number} totalSen  What they pay, after any points.
 * @property {number} [pointsSpent]
 * @property {number} [discountSen]  What those points took off.
 * @property {number} [pointsEarn]  The points it earns once collected.
 * @property {string} holdUntil
 * @property {string | null} requestId
 * @property {string | null} clientKey  Hash of the visitor's network while the checkout is unpaid.
 * @property {OrderLine[]} lines
 */

/**
 * Insert the order only if its day still has room, in one transaction, so two checkouts can't take the last slot. A
 * customer's checkout also has to fit what one network may hold unpaid. The checkouts it replaces don't count: they are
 * cancelled once it can be paid. Points it spends have to be there, counting those the replaced checkouts hold; the
 * insert itself takes them (postgres/0006_points.sql). Returns false when it doesn't fit.
 * @param {Database} db
 * @param {NewOrder} o
 * @param {number} capacity  The day's capacity from settings and overrides.
 * @param {Date} now
 * @param {string} actor
 * @param {string[]} [replaces]  Ids of the customer's own unpaid checkouts this one takes the place of.
 */
export async function insertOrderIfRoom(db, o, capacity, now, actor, replaces = []) {
  const at = now.toISOString();
  const ids = JSON.stringify(replaces);
  const mine = `o.client_key = ?16 AND o.kind = 'menu' AND o.status = 'pending_payment' AND o.hold_until > ?1 AND ${notReplaced("o", "?18")}`;
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot,
           pickup_slot_label, cakes, total_sen, hold_until, request_id, client_key, created_at, updated_at,
           points_spent, discount_sen, points_earn)
         SELECT ?2, ?3, ?4, 'pending_payment', ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12::int, ?13, ?14, ?15, ?16, ?1, ?1,
           ?22::int, ?23::int, ?24::int
         WHERE ?17::bigint - (SELECT COALESCE(SUM(o.cakes), 0) FROM orders o
             WHERE o.pickup_date = ?9 AND o.kind <> 'popup' AND ${holding("o")} AND ${notReplaced("o", "?18")}) >= ?12
           AND (?16::text IS NULL OR (
             (SELECT COUNT(*) FROM orders o WHERE ${mine}) < ?19::int
             AND (SELECT COALESCE(SUM(o.cakes), 0) FROM orders o WHERE ${mine} AND o.pickup_date = ?9) + ?12 <= ?20::int))
           AND (?22::int = 0 OR ${pointsToSpend({ emailKey: "?21", replaces: "?18" })} >= ?22::int)`,
      )
      .bind(
        at,
        o.id,
        o.accessKey,
        o.kind,
        o.name,
        o.email,
        o.phone,
        o.note,
        o.pickupDate,
        o.pickupSlot,
        o.pickupSlotLabel,
        o.cakes,
        o.totalSen,
        o.holdUntil,
        o.requestId,
        o.clientKey,
        capacity,
        ids,
        OPEN_CHECKOUTS_PER_CLIENT,
        unpaidCakesMax(capacity),
        emailKey(o.email),
        o.pointsSpent ?? 0,
        o.discountSen ?? 0,
        o.pointsEarn ?? 0,
      ),
    ...o.lines.map((l, i) =>
      db
        .prepare(
          `INSERT INTO order_items (order_id, line, slug, name, size, size_label, qty, message, unit_price_sen)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM orders WHERE id = ?)`,
        )
        .bind(o.id, i, l.slug, l.name, l.size, l.sizeLabel, l.qty, l.message, l.unitPriceSen, o.id),
    ),
    db
      .prepare(
        `INSERT INTO order_events (order_id, at, status, actor)
         SELECT ?1, ${beganAt("?4", "?2")}, 'pending_payment', ?3 WHERE EXISTS (SELECT 1 FROM orders WHERE id = ?1)`,
      )
      .bind(o.id, at, actor, ids),
  ]);
  return inserted.meta.changes === 1;
}

/** @param {Record<string, unknown>} r @returns {Omit<Order, "items" | "events">} */
function toOrder(r) {
  const status = text(r.status);
  return {
    id: text(r.id),
    accessKey: text(r.access_key),
    kind: r.kind === "custom" || r.kind === "popup" ? r.kind : "menu",
    status: isStatus(status) ? status : "cancelled",
    name: text(r.name),
    email: text(r.email),
    phone: text(r.phone),
    note: text(r.note),
    pickupDate: text(r.pickup_date),
    pickupSlot: text(r.pickup_slot),
    pickupSlotLabel: nullable(r.pickup_slot_label),
    adminNote: text(r.admin_note),
    closedReason: r.closed_reason === "no_show" ? "no_show" : null,
    refundedAt: nullable(r.refunded_at),
    refundedSen: r.refunded_sen === null ? null : num(r.refunded_sen),
    cakes: num(r.cakes),
    totalSen: num(r.total_sen),
    pointsSpent: num(r.points_spent),
    discountSen: num(r.discount_sen),
    pointsEarn: num(r.points_earn),
    holdUntil: nullable(r.hold_until),
    paymentId: nullable(r.payment_id),
    paymentUrl: nullable(r.payment_url),
    requestId: nullable(r.request_id),
    paidAt: nullable(r.paid_at),
    popupId: nullable(r.popup_id),
    createdAt: text(r.created_at),
    updatedAt: text(r.updated_at),
  };
}

/** @param {Record<string, unknown>} r @returns {OrderLine} */
function toLine(r) {
  const size = text(r.size);
  return {
    slug: text(r.slug),
    name: text(r.name),
    size: isSizeId(size) || size === "6in" || size === "slice" ? size : "custom",
    sizeLabel: text(r.size_label),
    qty: num(r.qty),
    message: text(r.message),
    unitPriceSen: num(r.unit_price_sen),
  };
}

/** @param {string} s @returns {s is EventKind} */
const isEventKind = (s) => isStanding(s) || s === "refunded" || s === "kept" || s === "changed";

/** @param {Database} db @param {string} id @returns {Promise<Order | null>} */
export async function getOrder(db, id) {
  const [orders, items, events] = await db.batch([
    db.prepare("SELECT * FROM orders WHERE id = ?").bind(id),
    db.prepare("SELECT * FROM order_items WHERE order_id = ? ORDER BY line").bind(id),
    db.prepare("SELECT at, status, actor FROM order_events WHERE order_id = ? ORDER BY at, seq").bind(id),
  ]);
  const row = /** @type {Record<string, unknown> | undefined} */ (orders.results[0]);
  if (!row) return null;
  return {
    ...toOrder(row),
    items: /** @type {Record<string, unknown>[]} */ (items.results).map(toLine),
    events: /** @type {Record<string, unknown>[]} */ (events.results).map((e) => {
      const s = text(e.status);
      return { at: text(e.at), status: isEventKind(s) ? s : "cancelled", actor: text(e.actor) };
    }),
  };
}

/** @param {Database} db @param {string} paymentId */
export async function orderIdForPayment(db, paymentId) {
  const id = await db.prepare("SELECT id FROM orders WHERE payment_id = ?").bind(paymentId).first("id");
  return typeof id === "string" ? id : null;
}

/** @param {Database} db @param {string} id @param {string} paymentId @param {string} paymentUrl */
export async function setPayment(db, id, paymentId, paymentUrl) {
  await db
    .prepare("UPDATE orders SET payment_id = ?, payment_url = ?, updated_at = ? WHERE id = ?")
    .bind(paymentId, paymentUrl, new Date().toISOString(), id)
    .run();
}

/**
 * Move an order from one of `from` to `to`. The WHERE clause makes it a compare-and-set:
 * a repeated webhook or a double-clicked admin button changes nothing the second time.
 * Returns whether this call made the change.
 * @param {Database} db
 * @param {string} id
 * @param {Status[]} from
 * @param {Status} to
 * @param {string} actor
 * @param {Date} now
 */
export async function moveOrder(db, id, from, to, actor, now) {
  const at = now.toISOString();
  const placeholders = from.map(() => "?").join(", ");
  const { meta } = await db
    .prepare(
      withEvent(`UPDATE orders SET status = ?, updated_at = ?, client_key = NULL,
         paid_at = CASE WHEN ? = 'paid' AND paid_at IS NULL THEN ? ELSE paid_at END
       WHERE id = ? AND status IN (${placeholders})`),
    )
    .bind(to, at, to, at, id, ...from, at, to, actor)
    .run();
  return meta.changes === 1;
}

/** How each list sorts: by collection day, latest day first, or most recently changed first. */
const ORDER_BY = {
  asc: `pickup_date, ${SLOT_POSITION}, pickup_slot, created_at`,
  desc: `pickup_date DESC, ${SLOT_POSITION} DESC, pickup_slot DESC, created_at DESC`,
  changed: "updated_at DESC, id",
};

/**
 * @param {Database} db
 * @param {{ from?: string, to?: string, statuses?: Status[], paidSince?: string, limit?: number, offset?: number,
 *   order?: keyof typeof ORDER_BY }} filter
 *   Dates filter on collection day. "desc" lists the latest collection days first, for history views.
 */
export async function listOrders(db, { from, to, statuses, paidSince, limit = 200, offset = 0, order = "asc" } = {}) {
  // Pop-up passes are slices, not cakes: they have their own admin and messages.
  const where = ["kind <> 'popup'"];
  /** @type {(string | number)[]} */
  const binds = [];
  if (from) {
    where.push("pickup_date >= ?");
    binds.push(from);
  }
  if (to) {
    where.push("pickup_date <= ?");
    binds.push(to);
  }
  if (statuses?.length) {
    where.push(`status IN (${statuses.map(() => "?").join(", ")})`);
    binds.push(...statuses);
  }
  if (paidSince) {
    where.push("paid_at > ?");
    binds.push(paidSince);
  }
  const sql = `SELECT * FROM orders WHERE ${where.join(" AND ")} ORDER BY ${ORDER_BY[order]} LIMIT ? OFFSET ?`;
  return withItems(db, sql, [...binds, limit, offset]);
}

/**
 * The orders a query selects, each with its lines. Both are read in one batch, so the list costs one trip to the
 * database, and the lines come from the same moment as the orders.
 * @param {Database} db @param {string} sql  Selects whole order rows. @param {unknown[]} binds
 */
async function withItems(db, sql, binds) {
  const [orders, items] = await db.batch([
    db.prepare(sql).bind(...binds),
    db.prepare(`SELECT * FROM order_items WHERE order_id IN (SELECT id FROM (${sql})) ORDER BY line`).bind(...binds),
  ]);
  /** @type {Map<string, OrderLine[]>} */
  const byOrder = new Map();
  for (const r of /** @type {Record<string, unknown>[]} */ (items.results)) {
    const list = byOrder.get(text(r.order_id)) ?? [];
    list.push(toLine(r));
    byOrder.set(text(r.order_id), list);
  }
  return /** @type {Record<string, unknown>[]} */ (orders.results)
    .map(toOrder)
    .map((o) => ({ ...o, items: byOrder.get(o.id) ?? [] }));
}

/**
 * How many orders each live list on the Orders page holds, counted rather than listed so a busy month can't cap them.
 * @param {Database} db @param {string} today @param {string} paidSince  "New" means paid after this instant.
 */
export async function orderCounts(db, today, paidSince) {
  const confirmed = `status IN (${CONFIRMED.map((s) => `'${s}'`).join(", ")})`;
  const row = await db
    .prepare(
      `SELECT COUNT(*) FILTER (WHERE ${confirmed}) AS upcoming,
         COUNT(*) FILTER (WHERE ${confirmed} AND paid_at > ?2) AS new,
         COUNT(*) FILTER (WHERE status = 'pending_payment') AS waiting
       FROM orders WHERE kind <> 'popup' AND pickup_date >= ?1`,
    )
    .bind(today, paidSince)
    .first();
  return { upcoming: num(row?.upcoming), new: num(row?.new), waiting: num(row?.waiting) };
}

/**
 * Orders matching what Marina typed: an order number with or without "BIC-", part of a name or email, or phone digits.
 * A Malaysian number typed as 012… is matched against the +6012… it is stored as. Newest collection day first.
 * `strpos` rather than LIKE, so a search for "50%" means those characters.
 * @param {Database} db @param {string} query @param {number} limit
 */
export async function searchOrders(db, query, limit) {
  const q = query.trim();
  const id = q.toUpperCase().match(/^(?:BIC-?)?([A-Z0-9]{6})$/);
  const digits = q.replace(/[\s()+-]/g, "");
  const phone = /^\d{4,}$/.test(digits) ? digits.replace(/^0/, "") : "";
  return withItems(
    db,
    `SELECT * FROM orders WHERE kind <> 'popup' AND (
       id = ?1
       OR (?2 <> '' AND strpos(lower(name), ?2) > 0)
       OR (?2 <> '' AND strpos(lower(email), ?2) > 0)
       OR (?3 <> '' AND replace(replace(replace(phone, ' ', ''), '-', ''), '+', '') LIKE '%' || ?3 || '%')
     ) ORDER BY pickup_date DESC, created_at DESC LIMIT ?4`,
    [id ? `BIC-${id[1]}` : "", q.length >= 2 ? q.toLowerCase() : "", phone, limit],
  );
}

/**
 * Expire the pending orders whose hold has lapsed, all in one statement however many a busy sale leaves, and return
 * their ids. Their CHIP purchase expires at the same moment (`due_strict`). A pop-up checkout keeps its network for as
 * long as it counts towards what that network may hold (LAPSED_COUNTS_MS).
 * @param {Database} db @param {Date} now
 */
export async function expireLapsed(db, now) {
  const { results } = await db
    .prepare(
      `WITH moved AS (UPDATE orders SET status = 'expired', updated_at = ?1,
           client_key = CASE WHEN kind = 'popup' THEN client_key END
         WHERE status = 'pending_payment' AND hold_until <= ?1 RETURNING id)
       INSERT INTO order_events (order_id, at, status, actor) SELECT id, ?1, 'expired', 'system' FROM moved
       RETURNING order_id`,
    )
    .bind(now.toISOString())
    .all();
  await db
    .prepare(
      "UPDATE orders SET client_key = NULL WHERE client_key IS NOT NULL AND status = 'expired' AND hold_until <= ?",
    )
    .bind(new Date(now.getTime() - LAPSED_COUNTS_MS).toISOString())
    .run();
  return results.map((r) => text(r.order_id));
}

/**
 * Orders with a live CHIP purchase that we haven't seen paid: unpaid, lapsed, or cancelled since `since`. Newest first,
 * the cancelled ones last: replacing a checkout again and again leaves many, and they mustn't crowd out the rest. The
 * cron asks CHIP about each, so a lost callback can't leave a paid order unconfirmed. Orders already paid (and perhaps
 * cancelled since) and purchases CHIP has closed are left out.
 * @param {Database} db @param {string} since  ISO time; older holds are left alone. @param {number} limit
 * @returns {Promise<{ id: string, paymentId: string }[]>}
 */
export async function unconfirmedPayments(db, since, limit) {
  const { results } = await db
    .prepare(
      `SELECT id, payment_id FROM orders
       WHERE status IN ('pending_payment', 'expired', 'cancelled') AND payment_id IS NOT NULL AND hold_until > ?
         AND paid_at IS NULL AND payment_closed_at IS NULL
       ORDER BY status = 'cancelled', hold_until DESC LIMIT ?`,
    )
    .bind(since, limit)
    .all();
  return results.map((r) => ({ id: text(r.id), paymentId: text(r.payment_id) }));
}

/** CHIP says this purchase can never be paid; stop checking it. @param {Database} db @param {string} id @param {Date} now */
export async function closePaymentCheck(db, id, now) {
  await db.prepare("UPDATE orders SET payment_closed_at = ? WHERE id = ?").bind(now.toISOString(), id).run();
}

/**
 * Unpaid checkouts still holding cakes: this network's, and the one the customer's browser named with its secret.
 * `own` are the customer's, which a new checkout replaces.
 * @param {Database} db
 * @param {{ clientKey: string | null, replaces: { id: string, key: string } }} who @param {Date} now
 */
export async function liveHolds(db, { clientKey, replaces }, now) {
  const { results } = await db
    .prepare(`SELECT ${OWN_CHECKOUT}, pickup_date, cakes FROM orders WHERE ${OPEN_CHECKOUT} AND kind = 'menu'`)
    .bind(now.toISOString(), clientKey, replaces.key, replaces.id)
    .all();
  return results.map((r) => ({
    id: text(r.id),
    own: r.own === 1,
    began: text(r.began),
    pickupDate: text(r.pickup_date),
    cakes: num(r.cakes),
    paymentId: nullable(r.payment_id),
  }));
}

/** An event that records something without changing status, such as a payment for a cancelled order. @param {Database} db @param {string} id @param {Status} status @param {string} actor @param {Date} now */
export async function addEvent(db, id, status, actor, now) {
  await db
    .prepare("INSERT INTO order_events (order_id, at, status, actor) VALUES (?, ?, ?, ?)")
    .bind(id, now.toISOString(), status, actor)
    .run();
}

/**
 * Close a ready order nobody came for, or reopen it as ready. A compare-and-set like moveOrder: the reason is part of
 * what is compared, so an ordinary cancel is never reopened.
 * @param {Database} db @param {string} id @param {boolean} noShow @param {string} actor @param {Date} now
 */
export async function setNoShow(db, id, noShow, actor, now) {
  const at = now.toISOString();
  const update = noShow
    ? "UPDATE orders SET status = 'cancelled', closed_reason = 'no_show', updated_at = ? WHERE id = ? AND status = 'ready'"
    : "UPDATE orders SET status = 'ready', closed_reason = NULL, updated_at = ? WHERE id = ? AND status = 'cancelled' AND closed_reason = 'no_show'";
  const { meta } = await db
    .prepare(withEvent(update))
    .bind(at, id, at, noShow ? "no_show" : "ready", actor)
    .run();
  return meta.changes === 1;
}

/**
 * Settle a cancelled order's refund, once: "refunded", or "kept" when no money goes back. Returns false if it was
 * already settled. `sen` is what went back, where it's known.
 * @param {Database} db @param {string} id @param {string} actor @param {Date} now
 * @param {{ how?: "refunded" | "kept", sen?: number | null }} [refund]
 */
export async function settleRefund(db, id, actor, now, { how = "refunded", sen = null } = {}) {
  const at = now.toISOString();
  const { meta } = await db
    .prepare(
      withEvent(
        "UPDATE orders SET refunded_at = ?, refunded_sen = ?, updated_at = ? WHERE id = ? AND status = 'cancelled' AND refunded_at IS NULL",
      ),
    )
    .bind(at, how === "kept" ? 0 : sen, at, id, at, how, actor)
    .run();
  return meta.changes === 1;
}

/**
 * Take back a refund mark that CHIP then refused, so the order or pass is owed again. Only the mark made at `at`.
 * @param {Database} db @param {string} id @param {Date} at
 */
export async function clearRefunded(db, id, at) {
  const iso = at.toISOString();
  await db.batch([
    db.prepare("DELETE FROM order_events WHERE order_id = ? AND status = 'refunded' AND at = ?").bind(id, iso),
    db
      .prepare("UPDATE orders SET refunded_at = NULL, refunded_sen = NULL WHERE id = ? AND refunded_at = ?")
      .bind(id, iso),
  ]);
}

/** @param {Database} db @param {string} id @param {string} note */
export async function setAdminNote(db, id, note) {
  await db.prepare("UPDATE orders SET admin_note = ? WHERE id = ?").bind(note, id).run();
}

/**
 * Move a booked order to another day or time, or change what its plaques say. Only while it is still to bake or
 * baking: once a cake is ready, the plaque is piped. Prices stay as paid. Returns false if the order moved on.
 * @param {Database} db @param {string} id
 * @param {{ pickupDate: string, pickupSlot: string, pickupSlotLabel: string, messages: string[] }} change
 *   `messages` by line, in order.
 * @param {string} actor @param {Date} now
 */
export async function changeOrder(db, id, change, actor, now) {
  const at = now.toISOString();
  const [updated] = await db.batch([
    db
      .prepare(
        withEvent(`UPDATE orders SET pickup_date = ?, pickup_slot = ?, pickup_slot_label = ?, updated_at = ?
         WHERE id = ? AND status IN ('paid', 'baking')`),
      )
      .bind(change.pickupDate, change.pickupSlot, change.pickupSlotLabel, at, id, at, "changed", actor),
    ...change.messages.map((message, line) =>
      db
        .prepare(
          "UPDATE order_items SET message = ? WHERE order_id = ? AND line = ? AND EXISTS (SELECT 1 FROM order_events WHERE order_id = ? AND at = ? AND status = 'changed')",
        )
        .bind(message, id, line, id, at),
    ),
  ]);
  return updated.meta.changes === 1;
}

/**
 * A cancelled order whose money Marina still holds. `late`: it was paid after she cancelled, so while its day is ahead
 * (`bakeable`) she can bake it after all.
 * @typedef {{ id: string, name: string, totalSen: number, late: boolean, bakeable: boolean, popupId: string | null, popupTitle: string | null }} RefundOwed
 */

/**
 * No email about an order has gone or is going now, and none failed: a failed one is Marina's to send again, and the one
 * she sends is recorded under its own ref (`resendEmail` in notify.js).
 * @param {string} id  The SQL for the order's id. @param {string} kinds  For the ledger kinds the email goes under.
 * @param {string} what  For its name in the failed-email alert.
 */
const untold = (id, kinds, what) => `NOT EXISTS (SELECT 1 FROM notifications n
    WHERE n.kind IN (${kinds}) AND (n.ref = ${id} OR starts_with(n.ref, ${id} || '~resent-')))
  AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'ops' AND n.ref = 'email_failed:' || ${what} || ':' || ${id})`;

/**
 * Cake orders and passes paid in a window whose customer was never told, because the Worker stopped or lost the database
 * just after marking them paid.
 * @param {Database} db @param {{ from: Date, to: Date }} window @returns {Promise<string[]>}
 */
export async function untoldPayments(db, { from, to }) {
  const { results } = await db
    .prepare(
      `SELECT o.id FROM orders o
       WHERE o.status IN ('paid', 'baking') AND o.email <> '' AND o.paid_at >= ?1 AND o.paid_at <= ?2
         AND ${untold("o.id", "'confirmed', 'pass'", "'confirmation'")}
       ORDER BY o.paid_at LIMIT 100`,
    )
    .bind(from.toISOString(), to.toISOString())
    .all();
  return results.map((r) => String(r.id));
}

/**
 * Orders made ready or collected in a window whose email never went: it is held for a few seconds after the move, and
 * a Worker stopped in that time takes it along.
 * @param {Database} db @param {{ from: Date, to: Date }} window @returns {Promise<string[]>}
 */
export async function unsentMoveEmails(db, { from, to }) {
  const { results } = await db
    .prepare(
      `SELECT o.id FROM (
         SELECT id, CASE status WHEN 'ready' THEN 'ready' ELSE 'thank_you' END AS kind,
           (SELECT MAX(e.at) FROM order_events e WHERE e.order_id = orders.id AND e.status = orders.status) AS moved_at
         FROM orders WHERE kind <> 'popup' AND status IN ('ready', 'collected') AND email <> '' AND updated_at >= ?1) AS o
       WHERE o.moved_at >= ?1 AND o.moved_at <= ?2
         AND ${untold("o.id", "o.kind", "o.kind")}
       ORDER BY o.moved_at LIMIT 100`,
    )
    .bind(from.toISOString(), to.toISOString())
    .all();
  return results.map((r) => String(r.id));
}

/**
 * Cancelled orders and passes whose money Marina still holds and hasn't marked refunded: paid, then cancelled since
 * `cancelledSince`, or a pass paid after it was cancelled since `paidLateSince`. The SQL twin of `refundOwed` in
 * domain/order.js. `bakeable`: paid late, with its day today or ahead.
 * @param {Database} db @param {{ paidLateSince: string, cancelledSince: string, today: string }} window
 * @returns {Promise<RefundOwed[]>}
 */
export async function unrefunded(db, { paidLateSince, cancelledSince, today }) {
  const { results } = await db
    .prepare(
      `SELECT o.id, o.name, o.total_sen, o.popup_id, p.title AS popup_title, o.pickup_date >= ?3 AS ahead,
         EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1) AS late
       FROM orders o LEFT JOIN popups p ON p.id = o.popup_id
       WHERE o.status = 'cancelled' AND o.closed_reason IS NULL AND o.refunded_at IS NULL
         AND (o.paid_at IS NOT NULL OR EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1))
         AND (EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.status = 'cancelled' AND e.at >= ?4)
           OR (o.kind = 'popup' AND EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1 AND e.at >= ?2)))
       ORDER BY o.updated_at DESC LIMIT 100`,
    )
    .bind(PAID_AFTER_CANCEL, paidLateSince, today, cancelledSince)
    .all();
  return results.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    totalSen: Number(r.total_sen),
    late: Number(r.late) === 1,
    bakeable: Number(r.late) === 1 && Number(r.ahead) === 1,
    popupId: typeof r.popup_id === "string" ? r.popup_id : null,
    popupTitle: typeof r.popup_title === "string" ? r.popup_title : null,
  }));
}
