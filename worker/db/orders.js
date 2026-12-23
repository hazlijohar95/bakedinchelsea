// @ts-check
// Orders, their items and their history. A pop-up pass is an order with kind 'popup'; its own queries are in
// passes.js.

import { isSizeId } from "../domain/catalog.js";
import { CONFIRMED, isStanding, isStatus, PAID_AFTER_CANCEL } from "../domain/order.js";
import { HOLDING, nullable, num, text } from "./rows.js";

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
 * @property {string | null} refundedAt  When Marina recorded the refund in CHIP.
 * @property {number} cakes
 * @property {number} totalSen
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
 * @typedef {Standing | "refunded" | "changed"} EventKind
 */

/** A collection time's place in the day, as Settings lists the times. Times no longer listed sort last. */
const SLOT_POSITION = `COALESCE((SELECT CAST(t.key AS INTEGER)
  FROM settings, json_each(CASE WHEN json_valid(settings.value) THEN settings.value ELSE '{}' END, '$.slots') AS t
  WHERE settings.key = 'shop' AND json_extract(t.value, '$.id') = orders.pickup_slot), 999)`;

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
 * @property {number} totalSen
 * @property {string} holdUntil
 * @property {string | null} requestId
 * @property {string | null} clientKey  Hash of the visitor's network while the checkout is unpaid.
 * @property {OrderLine[]} lines
 */

/**
 * Insert the order only if its day still has room, in one transaction, so two checkouts can't take the last slot.
 * Returns false when the day filled up.
 * @param {D1Database} db
 * @param {NewOrder} o
 * @param {number} capacity  The day's capacity from settings and overrides.
 * @param {Date} now
 * @param {string} actor
 */
export async function insertOrderIfRoom(db, o, capacity, now, actor) {
  const at = now.toISOString();
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot,
           pickup_slot_label, cakes, total_sen, hold_until, request_id, client_key, created_at, updated_at)
         SELECT ?, ?, ?, 'pending_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE ? - (SELECT COALESCE(SUM(cakes), 0) FROM orders WHERE pickup_date = ? AND kind <> 'popup' AND ${HOLDING}) >= ?`,
      )
      .bind(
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
        at,
        at,
        capacity,
        o.pickupDate,
        at,
        o.cakes,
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
        "INSERT INTO order_events (order_id, at, status, actor) SELECT ?, ?, 'pending_payment', ? WHERE EXISTS (SELECT 1 FROM orders WHERE id = ?)",
      )
      .bind(o.id, at, actor, o.id),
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
    cakes: num(r.cakes),
    totalSen: num(r.total_sen),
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
const isEventKind = (s) => isStanding(s) || s === "refunded" || s === "changed";

/** @param {D1Database} db @param {string} id @returns {Promise<Order | null>} */
export async function getOrder(db, id) {
  const [orders, items, events] = await db.batch([
    db.prepare("SELECT * FROM orders WHERE id = ?").bind(id),
    db.prepare("SELECT * FROM order_items WHERE order_id = ? ORDER BY line").bind(id),
    db.prepare("SELECT at, status, actor FROM order_events WHERE order_id = ? ORDER BY at").bind(id),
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

/** @param {D1Database} db @param {string} paymentId */
export async function orderIdForPayment(db, paymentId) {
  const id = await db.prepare("SELECT id FROM orders WHERE payment_id = ?").bind(paymentId).first("id");
  return typeof id === "string" ? id : null;
}

/** @param {D1Database} db @param {string} id @param {string} paymentId @param {string} paymentUrl */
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
 * @param {D1Database} db
 * @param {string} id
 * @param {Status[]} from
 * @param {Status} to
 * @param {string} actor
 * @param {Date} now
 */
export async function moveOrder(db, id, from, to, actor, now) {
  const at = now.toISOString();
  const placeholders = from.map(() => "?").join(", ");
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE orders SET status = ?, updated_at = ?, client_key = NULL,
           paid_at = CASE WHEN ? = 'paid' AND paid_at IS NULL THEN ? ELSE paid_at END
         WHERE id = ? AND status IN (${placeholders})`,
      )
      .bind(to, at, to, at, id, ...from),
    db
      .prepare("INSERT INTO order_events (order_id, at, status, actor) SELECT ?, ?, ?, ? WHERE changes() = 1")
      .bind(id, at, to, actor),
  ]);
  return updated.meta.changes === 1;
}

/** How each list sorts: by collection day, latest day first, or most recently changed first. */
const ORDER_BY = {
  asc: `pickup_date, ${SLOT_POSITION}, pickup_slot, created_at`,
  desc: `pickup_date DESC, ${SLOT_POSITION} DESC, pickup_slot DESC, created_at DESC`,
  changed: "updated_at DESC, id",
};

/**
 * @param {D1Database} db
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
 * @param {D1Database} db @param {string} sql  Selects whole order rows. @param {unknown[]} binds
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
 * @param {D1Database} db @param {string} today @param {string} paidSince  "New" means paid after this instant.
 */
export async function orderCounts(db, today, paidSince) {
  const confirmed = `status IN (${CONFIRMED.map((s) => `'${s}'`).join(", ")})`;
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(${confirmed}), 0) AS upcoming,
         COALESCE(SUM(${confirmed} AND paid_at > ?2), 0) AS new,
         COALESCE(SUM(status = 'pending_payment'), 0) AS waiting
       FROM orders WHERE kind <> 'popup' AND pickup_date >= ?1`,
    )
    .bind(today, paidSince)
    .first();
  return { upcoming: num(row?.upcoming), new: num(row?.new), waiting: num(row?.waiting) };
}

/** Escape LIKE's wildcards so a search for "50%" means those characters. @param {string} s */
const likeText = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Orders matching what Marina typed: an order number with or without "BIC-", part of a name or email, or phone digits.
 * A Malaysian number typed as 012… is matched against the +6012… it is stored as. Newest collection day first.
 * @param {D1Database} db @param {string} query @param {number} limit
 */
export async function searchOrders(db, query, limit) {
  const q = query.trim();
  const id = q.toUpperCase().match(/^(?:BIC-?)?([A-Z0-9]{6})$/);
  const digits = q.replace(/[\s()+-]/g, "");
  const phone = /^\d{4,}$/.test(digits) ? digits.replace(/^0/, "") : "";
  const like = `%${likeText(q.toLowerCase())}%`;
  return withItems(
    db,
    `SELECT * FROM orders WHERE kind <> 'popup' AND (
       id = ?1
       OR (?2 <> '' AND lower(name) LIKE ?2 ESCAPE '\\')
       OR (?2 <> '' AND lower(email) LIKE ?2 ESCAPE '\\')
       OR (?3 <> '' AND replace(replace(replace(phone, ' ', ''), '-', ''), '+', '') LIKE '%' || ?3 || '%')
     ) ORDER BY pickup_date DESC, created_at DESC LIMIT ?4`,
    [id ? `BIC-${id[1]}` : "", q.length >= 2 ? like : "", phone, limit],
  );
}

/** Pending orders whose hold has lapsed. Their CHIP purchase expires at the same moment (`due_strict`). @param {D1Database} db @param {Date} now */
export async function expiredHolds(db, now) {
  const { results } = await db
    .prepare("SELECT id FROM orders WHERE status = 'pending_payment' AND hold_until <= ?")
    .bind(now.toISOString())
    .all();
  return results.map((r) => text(r.id));
}

/**
 * Orders with a live CHIP purchase that we haven't seen paid, newest first: unpaid, lapsed, or cancelled since
 * `since`. The cron asks CHIP about each, so a lost callback can't leave a paid order unconfirmed. Orders already paid
 * (and perhaps cancelled since) and purchases CHIP has closed are left out.
 * @param {D1Database} db @param {string} since  ISO time; older holds are left alone. @param {number} limit
 * @returns {Promise<{ id: string, paymentId: string }[]>}
 */
export async function unconfirmedPayments(db, since, limit) {
  const { results } = await db
    .prepare(
      `SELECT id, payment_id FROM orders
       WHERE status IN ('pending_payment', 'expired', 'cancelled') AND payment_id IS NOT NULL AND hold_until > ?
         AND paid_at IS NULL AND payment_closed_at IS NULL
       ORDER BY hold_until DESC LIMIT ?`,
    )
    .bind(since, limit)
    .all();
  return results.map((r) => ({ id: text(r.id), paymentId: text(r.payment_id) }));
}

/** CHIP says this purchase can never be paid; stop checking it. @param {D1Database} db @param {string} id @param {Date} now */
export async function closePaymentCheck(db, id, now) {
  await db.prepare("UPDATE orders SET payment_closed_at = ? WHERE id = ?").bind(now.toISOString(), id).run();
}

/**
 * Unpaid checkouts still holding cakes, opened by this email or from this network.
 * @param {D1Database} db @param {{ email: string, clientKey: string | null }} who @param {Date} now
 * @returns {Promise<{ id: string, email: string, clientKey: string | null, paymentId: string | null }[]>}
 */
export async function liveHolds(db, { email, clientKey }, now) {
  const { results } = await db
    .prepare(
      `SELECT id, email, client_key, payment_id FROM orders
       WHERE status = 'pending_payment' AND hold_until > ? AND kind = 'menu' AND (email = ? OR client_key = ?)`,
    )
    .bind(now.toISOString(), email, clientKey)
    .all();
  return results.map((r) => ({
    id: text(r.id),
    email: text(r.email),
    clientKey: nullable(r.client_key),
    paymentId: nullable(r.payment_id),
  }));
}

/** An event that records something without changing status, such as a payment for a cancelled order. @param {D1Database} db @param {string} id @param {Status} status @param {string} actor @param {Date} now */
export async function addEvent(db, id, status, actor, now) {
  await db
    .prepare("INSERT INTO order_events (order_id, at, status, actor) VALUES (?, ?, ?, ?)")
    .bind(id, now.toISOString(), status, actor)
    .run();
}

/**
 * Close a ready order nobody came for, or reopen it as ready. A compare-and-set like moveOrder: the reason is part of
 * what is compared, so an ordinary cancel is never reopened. The event goes straight after the UPDATE because
 * `changes()` only sees the statement before it.
 * @param {D1Database} db @param {string} id @param {boolean} noShow @param {string} actor @param {Date} now
 */
export async function setNoShow(db, id, noShow, actor, now) {
  const at = now.toISOString();
  const [updated] = await db.batch([
    noShow
      ? db
          .prepare(
            "UPDATE orders SET status = 'cancelled', closed_reason = 'no_show', updated_at = ? WHERE id = ? AND status = 'ready'",
          )
          .bind(at, id)
      : db
          .prepare(
            "UPDATE orders SET status = 'ready', closed_reason = NULL, updated_at = ? WHERE id = ? AND status = 'cancelled' AND closed_reason = 'no_show'",
          )
          .bind(at, id),
    db
      .prepare("INSERT INTO order_events (order_id, at, status, actor) SELECT ?, ?, ?, ? WHERE changes() = 1")
      .bind(id, at, noShow ? "no_show" : "ready", actor),
  ]);
  return updated.meta.changes === 1;
}

/** Marina refunded a cancelled order in CHIP. Returns false if it was already marked. @param {D1Database} db @param {string} id @param {string} actor @param {Date} now */
export async function markOrderRefunded(db, id, actor, now) {
  const at = now.toISOString();
  const [updated] = await db.batch([
    db
      .prepare(
        "UPDATE orders SET refunded_at = ?, updated_at = ? WHERE id = ? AND status = 'cancelled' AND refunded_at IS NULL",
      )
      .bind(at, at, id),
    db
      .prepare("INSERT INTO order_events (order_id, at, status, actor) SELECT ?, ?, 'refunded', ? WHERE changes() = 1")
      .bind(id, at, actor),
  ]);
  return updated.meta.changes === 1;
}

/** @param {D1Database} db @param {string} id @param {string} note */
export async function setAdminNote(db, id, note) {
  await db.prepare("UPDATE orders SET admin_note = ? WHERE id = ?").bind(note, id).run();
}

/**
 * Move a booked order to another day or time, or change what its plaques say. Only while it is still to bake or
 * baking: once a cake is ready, the plaque is piped. Prices stay as paid. Returns false if the order moved on.
 * @param {D1Database} db @param {string} id
 * @param {{ pickupDate: string, pickupSlot: string, pickupSlotLabel: string, messages: string[] }} change
 *   `messages` by line, in order.
 * @param {string} actor @param {Date} now
 */
export async function changeOrder(db, id, change, actor, now) {
  const at = now.toISOString();
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE orders SET pickup_date = ?, pickup_slot = ?, pickup_slot_label = ?, updated_at = ?
         WHERE id = ? AND status IN ('paid', 'baking')`,
      )
      .bind(change.pickupDate, change.pickupSlot, change.pickupSlotLabel, at, id),
    db
      .prepare("INSERT INTO order_events (order_id, at, status, actor) SELECT ?, ?, 'changed', ? WHERE changes() = 1")
      .bind(id, at, actor),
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
 * Cancelled orders and passes whose money Marina still holds and hasn't marked refunded: paid, then cancelled since
 * `cancelledSince`, or a pass paid after it was cancelled since `paidLateSince`. The SQL twin of `refundOwed` in
 * domain/order.js. `bakeable`: paid late, with its day today or ahead.
 * @param {D1Database} db @param {{ paidLateSince: string, cancelledSince: string, today: string }} window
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
