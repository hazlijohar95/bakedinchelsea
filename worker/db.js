// @ts-check
// Every D1 query lives here. Rows are mapped to domain shapes on the way out, so nothing else sees snake_case or JSON columns.

import { isCollectionId, isSizeId } from "./domain/catalog.js";
import { CONFIRMED, isStanding, isStatus } from "./domain/order.js";
import { parseSettings } from "./domain/settings.js";

/** @typedef {import("./domain/catalog.js").Product} Product */
/** @typedef {import("./domain/order.js").OrderLine} OrderLine */
/** @typedef {import("./domain/order.js").Status} Status */
/** @typedef {import("./domain/order.js").Standing} Standing */
/** @typedef {import("./domain/order.js").OrderKind} OrderKind */
/** @typedef {import("./domain/settings.js").Settings} Settings */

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
 *
 * @typedef {object} CustomRequest
 * @property {string} id
 * @property {"new" | "quoted" | "declined"} status
 * @property {string} name
 * @property {string} email
 * @property {string} phone
 * @property {string} wantedDate
 * @property {string} servings
 * @property {string} flavour
 * @property {string} design
 * @property {string} budget
 * @property {string} createdAt
 * @property {string | null} orderId  Set once Marina has quoted it.
 *
 * A stored request with the latest order quoted from it, as the admin reads it back.
 * @typedef {CustomRequest & { quote: RequestQuote | null }} QuotedRequest
 *
 * @typedef {object} RequestQuote
 * @property {string} orderId
 * @property {Status} status
 * @property {string | null} paidAt
 * @property {string | null} holdUntil
 * @property {number} totalSen
 * @property {string} pickupDate
 * @property {string} pickupSlot
 * @property {string} description  The line the customer saw on the quote.
 */

/** A collection time's place in the day, as Settings lists the times. Times no longer listed sort last. */
const SLOT_POSITION = `COALESCE((SELECT CAST(t.key AS INTEGER)
  FROM settings, json_each(CASE WHEN json_valid(settings.value) THEN settings.value ELSE '{}' END, '$.slots') AS t
  WHERE settings.key = 'shop' AND json_extract(t.value, '$.id') = orders.pickup_slot), 999)`;

const HOLDING = `(status IN (${CONFIRMED.map((s) => `'${s}'`).join(", ")}) OR (status = 'pending_payment' AND hold_until > ?))`;

/** @param {unknown} v */
const text = (v) => (typeof v === "string" ? v : "");
/** @param {unknown} v */
const nullable = (v) => (typeof v === "string" ? v : null);
/** @param {unknown} v */
const num = (v) => (typeof v === "number" ? v : 0);

// ---- Settings ----

const SETTINGS_SQL = "SELECT value FROM settings WHERE key = 'shop'";

/** @param {unknown} value  The stored JSON. */
function toSettings(value) {
  try {
    return parseSettings(typeof value === "string" ? JSON.parse(value) : null);
  } catch {
    return parseSettings(null);
  }
}

/** @param {D1Database} db */
export async function getSettings(db) {
  return toSettings(await db.prepare(SETTINGS_SQL).first("value"));
}

/** @param {D1Database} db @param {Settings} settings */
export async function saveSettings(db, settings) {
  await db
    .prepare(
      "INSERT INTO settings (key, value) VALUES ('shop', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    )
    .bind(JSON.stringify(settings))
    .run();
}

// ---- Menu ----

/** @param {Record<string, unknown>} row @param {Record<string, unknown>[]} prices @returns {Product | null} */
function toProduct(row, prices) {
  const collection = text(row.collection);
  if (!isCollectionId(collection)) return null;
  /** @type {Product["prices"]} */
  const bySize = {};
  for (const p of prices) {
    const size = text(p.size);
    if (p.slug === row.slug && isSizeId(size)) bySize[size] = num(p.price_sen);
  }
  /** @type {unknown} */
  let images = [];
  try {
    images = JSON.parse(text(row.images));
  } catch {}
  return {
    slug: text(row.slug),
    name: text(row.name),
    tagline: text(row.tagline),
    description: text(row.description),
    collection,
    images: Array.isArray(images) ? images.filter((i) => typeof i === "string") : [],
    inside: text(row.inside),
    allergens: text(row.allergens),
    active: row.active === 1,
    sort: num(row.sort),
    prices: bySize,
  };
}

/**
 * @param {D1Database} db
 * @param {{ includeHidden?: boolean }} [options]
 * @returns {Promise<Product[]>}
 */
export async function listProducts(db, { includeHidden = false } = {}) {
  const [products, prices] = await db.batch([
    db.prepare(`SELECT * FROM products ${includeHidden ? "" : "WHERE active = 1"} ORDER BY sort, name`),
    db.prepare("SELECT * FROM product_prices"),
  ]);
  const priceRows = /** @type {Record<string, unknown>[]} */ (prices.results);
  return /** @type {Record<string, unknown>[]} */ (products.results)
    .map((row) => toProduct(row, priceRows))
    .filter((p) => p !== null);
}

/** @param {D1Database} db @param {string} slug */
export async function getProduct(db, slug) {
  const [products, prices] = await db.batch([
    db.prepare("SELECT * FROM products WHERE slug = ?").bind(slug),
    db.prepare("SELECT * FROM product_prices WHERE slug = ?").bind(slug),
  ]);
  const row = /** @type {Record<string, unknown> | undefined} */ (products.results[0]);
  return row ? toProduct(row, /** @type {Record<string, unknown>[]} */ (prices.results)) : null;
}

/** Insert or replace a product and its prices in one transaction. @param {D1Database} db @param {Product} p */
export async function saveProduct(db, p) {
  await db.batch([
    db
      .prepare(
        `INSERT INTO products (slug, name, tagline, description, collection, images, inside, allergens, active, sort)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (slug) DO UPDATE SET name = excluded.name, tagline = excluded.tagline,
           description = excluded.description, collection = excluded.collection, images = excluded.images,
           inside = excluded.inside, allergens = excluded.allergens, active = excluded.active, sort = excluded.sort`,
      )
      .bind(
        p.slug,
        p.name,
        p.tagline,
        p.description,
        p.collection,
        JSON.stringify(p.images),
        p.inside,
        p.allergens,
        p.active ? 1 : 0,
        p.sort,
      ),
    db.prepare("DELETE FROM product_prices WHERE slug = ?").bind(p.slug),
    ...Object.entries(p.prices).map(([size, sen]) =>
      db.prepare("INSERT INTO product_prices (slug, size, price_sen) VALUES (?, ?, ?)").bind(p.slug, size, sen),
    ),
  ]);
}

/** Menu order as listed: the first slug comes first. @param {D1Database} db @param {string[]} slugs */
export async function setMenuOrder(db, slugs) {
  await db.batch(slugs.map((slug, i) => db.prepare("UPDATE products SET sort = ? WHERE slug = ?").bind(i + 1, slug)));
}

/**
 * Delete a hidden cake nobody has ordered. Order lines keep their own copy of the name, but a cake that has been sold
 * stays so its history reads the same. Returns whether it was deleted.
 * @param {D1Database} db @param {string} slug
 */
export async function deleteUnorderedProduct(db, slug) {
  const unsold =
    "EXISTS (SELECT 1 FROM products WHERE slug = ?1 AND active = 0 AND NOT EXISTS (SELECT 1 FROM order_items WHERE slug = ?1))";
  const [, deleted] = await db.batch([
    db.prepare(`DELETE FROM product_prices WHERE slug = ?1 AND ${unsold}`).bind(slug),
    db.prepare(`DELETE FROM products WHERE slug = ?1 AND ${unsold}`).bind(slug),
  ]);
  return deleted.meta.changes === 1;
}

/** @param {D1Database} db @param {string} slug */
export async function productOrdered(db, slug) {
  return (await db.prepare("SELECT 1 AS hit FROM order_items WHERE slug = ? LIMIT 1").bind(slug).first("hit")) !== null;
}

// ---- Calendar ----

/**
 * Days set apart from the weekly default. `capacity` null means the day only carries a note.
 * @param {D1Database} db @param {string} from @param {string} to
 */
export async function dayOverrides(db, from, to) {
  const { results } = await db.prepare(OVERRIDES_SQL).bind(from, to).all();
  return results.map(toOverride);
}

const OVERRIDES_SQL = "SELECT date, capacity, note FROM day_overrides WHERE date BETWEEN ? AND ? ORDER BY date";

/** @param {Record<string, unknown>} r */
const toOverride = (r) => ({
  date: text(r.date),
  capacity: r.capacity === null ? null : num(r.capacity),
  note: text(r.note),
});

/**
 * `capacity` null keeps the weekly default and only stores the note; with no note either, the day goes back to usual.
 * @param {D1Database} db @param {string} date @param {number | null} capacity @param {string} note
 */
export async function setDayOverride(db, date, capacity, note = "") {
  if (capacity === null && !note) {
    await db.prepare("DELETE FROM day_overrides WHERE date = ?").bind(date).run();
    return;
  }
  await db
    .prepare(
      "INSERT INTO day_overrides (date, capacity, note) VALUES (?, ?, ?) ON CONFLICT (date) DO UPDATE SET capacity = excluded.capacity, note = excluded.note",
    )
    .bind(date, capacity, note)
    .run();
}

/** Cakes holding each day. @param {D1Database} db @param {string} from @param {string} to @param {Date} now */
export async function bookedByDay(db, from, to, now) {
  const { results } = await db.prepare(BOOKED_SQL).bind(from, to, now.toISOString()).all();
  return toBooked(results);
}

const BOOKED_SQL = `SELECT pickup_date, SUM(cakes) AS cakes FROM orders WHERE pickup_date BETWEEN ? AND ? AND kind <> 'popup' AND ${HOLDING} GROUP BY pickup_date`;

/** @param {Record<string, unknown>[]} rows */
const toBooked = (rows) => new Map(rows.map((r) => [text(r.pickup_date), num(r.cakes)]));

/**
 * Settings, with the day overrides and the cakes booked on every day from `from` to `to`, in one round trip. `to`
 * may depend on the settings, so it's a function of them, applied to rows read up to the last date kept.
 * @param {D1Database} db @param {string} from @param {(settings: Settings) => string} toOf @param {Date} now
 */
export async function capacityState(db, from, toOf, now) {
  const [settings, overrides, booked] = await db.batch([
    db.prepare(SETTINGS_SQL),
    db.prepare(OVERRIDES_SQL).bind(from, LAST_DATE),
    db.prepare(BOOKED_SQL).bind(from, LAST_DATE, now.toISOString()),
  ]);
  const parsed = toSettings(/** @type {Record<string, unknown> | undefined} */ (settings.results[0])?.value);
  const to = toOf(parsed);
  const within = (/** @type {Record<string, unknown>} */ r, /** @type {string} */ key) => text(r[key]) <= to;
  return {
    settings: parsed,
    overrides: /** @type {Record<string, unknown>[]} */ (overrides.results)
      .filter((r) => within(r, "date"))
      .map(toOverride),
    booked: toBooked(/** @type {Record<string, unknown>[]} */ (booked.results).filter((r) => within(r, "pickup_date"))),
  };
}

/** Later than any ISO date, as an open upper bound. */
const LAST_DATE = "9999-12-31";

/**
 * Upcoming orders per collection time and the label each was booked with, so Settings can say who a change affects.
 * @param {D1Database} db @param {string} from @param {Date} now
 */
export async function slotBookings(db, from, now) {
  const { results } = await db
    .prepare(
      `SELECT pickup_slot, pickup_slot_label, COUNT(*) AS orders FROM orders
       WHERE pickup_date >= ? AND kind <> 'popup' AND ${HOLDING} GROUP BY pickup_slot, pickup_slot_label`,
    )
    .bind(from, now.toISOString())
    .all();
  return results.map((r) => ({
    slot: text(r.pickup_slot),
    label: nullable(r.pickup_slot_label),
    orders: num(r.orders),
  }));
}

// ---- Orders ----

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
    size: isSizeId(size) || size === "slice" ? size : "custom",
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
export async function markRefunded(db, id, actor, now) {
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

// ---- Custom requests ----

/** @param {Record<string, unknown>} r @returns {QuotedRequest} */
function toRequest(r) {
  const status = r.status === "quoted" || r.status === "declined" ? r.status : "new";
  return {
    id: text(r.id),
    status,
    name: text(r.name),
    email: text(r.email),
    phone: text(r.phone),
    wantedDate: text(r.wanted_date),
    servings: text(r.servings),
    flavour: text(r.flavour),
    design: text(r.design),
    budget: text(r.budget),
    createdAt: text(r.created_at),
    orderId: nullable(r.order_id),
    quote:
      typeof r.order_id === "string"
        ? {
            orderId: r.order_id,
            status: /** @type {Status} */ (text(r.order_status)),
            paidAt: nullable(r.order_paid_at),
            holdUntil: nullable(r.order_hold_until),
            totalSen: num(r.order_total_sen),
            pickupDate: text(r.order_pickup_date),
            pickupSlot: text(r.order_pickup_slot),
            description: text(r.order_description),
          }
        : null,
  };
}

/** @param {D1Database} db @param {Omit<CustomRequest, "status" | "orderId">} r */
export async function insertRequest(db, r) {
  await db
    .prepare(
      `INSERT INTO custom_requests (id, status, name, email, phone, wanted_date, servings, flavour, design, budget, created_at)
       VALUES (?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(r.id, r.name, r.email, r.phone, r.wantedDate, r.servings, r.flavour, r.design, r.budget, r.createdAt)
    .run();
}

/** Each request with its latest quote. The inner lookup is a search of orders_by_request, not a scan of orders. */
const REQUEST_SELECT = `SELECT r.*, q.id AS order_id, q.status AS order_status, q.paid_at AS order_paid_at,
    q.hold_until AS order_hold_until, q.total_sen AS order_total_sen, q.pickup_date AS order_pickup_date,
    q.pickup_slot AS order_pickup_slot,
    (SELECT i.name FROM order_items i WHERE i.order_id = q.id ORDER BY i.line LIMIT 1) AS order_description
  FROM custom_requests r
  LEFT JOIN orders q ON q.id = (SELECT o.id FROM orders o WHERE o.request_id = r.id ORDER BY o.created_at DESC LIMIT 1)`;

/** @param {D1Database} db */
export async function listRequests(db) {
  const { results } = await db.prepare(`${REQUEST_SELECT} ORDER BY r.created_at DESC LIMIT 200`).all();
  return results.map(toRequest);
}

/** The newest requests in one state. @param {D1Database} db @param {"new" | "quoted" | "declined"} status @param {number} limit */
export async function latestRequests(db, status, limit) {
  const { results } = await db
    .prepare(`${REQUEST_SELECT} WHERE r.status = ? ORDER BY r.created_at DESC LIMIT ?`)
    .bind(status, limit)
    .all();
  return results.map(toRequest);
}

/** Requests still waiting for a quote. @param {D1Database} db @returns {Promise<number>} */
export async function countNewRequests(db) {
  const n = await db.prepare("SELECT COUNT(*) AS n FROM custom_requests WHERE status = 'new'").first("n");
  return Number(n ?? 0);
}

/** @param {D1Database} db @param {string} id */
export async function getRequest(db, id) {
  const row = await db.prepare(`${REQUEST_SELECT} WHERE r.id = ?`).bind(id).first();
  return row ? toRequest(row) : null;
}

/**
 * Mark a request quoted. A new or declined request can be quoted, and so can one whose every quote lapsed unpaid.
 * Returns false while a quote is paid or still payable, so a double-submitted quote stops here. A quoted request
 * with no order yet is mid-quote, so it is refused too. The new quote's own order, already inserted, is left out
 * of both checks: any other live order means another quote won.
 * @param {D1Database} db @param {string} id @param {string} orderId @param {Date} [now]
 */
export async function claimRequest(db, id, orderId, now = new Date()) {
  const { meta } = await db
    .prepare(
      `UPDATE custom_requests SET status = 'quoted' WHERE id = ?1 AND (status IN ('new', 'declined') OR (
         EXISTS (SELECT 1 FROM orders o WHERE o.request_id = ?1 AND o.id <> ?3) AND NOT EXISTS (
           SELECT 1 FROM orders o WHERE o.request_id = ?1 AND o.id <> ?3
             AND (o.paid_at IS NOT NULL OR (o.status = 'pending_payment' AND o.hold_until > ?2)))))`,
    )
    .bind(id, now.toISOString(), orderId)
    .run();
  return meta.changes === 1;
}

/**
 * Remove a quote's order that lost the claim, before any payment link or email existed, so it never reads as the
 * request's latest quote. Only an unpaid order with no CHIP purchase can go.
 * @param {D1Database} db @param {string} id
 */
export async function discardUnsentOrder(db, id) {
  const unsent = "SELECT id FROM orders WHERE id = ?1 AND status = 'pending_payment' AND payment_id IS NULL";
  await db.batch([
    db.prepare(`DELETE FROM order_items WHERE order_id IN (${unsent})`).bind(id),
    db.prepare(`DELETE FROM order_events WHERE order_id IN (${unsent})`).bind(id),
    db.prepare(`DELETE FROM orders WHERE id IN (${unsent})`).bind(id),
  ]);
}

/** @param {D1Database} db @param {string} id @param {"new" | "quoted" | "declined"} status */
export async function setRequestStatus(db, id, status) {
  await db.prepare("UPDATE custom_requests SET status = ? WHERE id = ?").bind(status, id).run();
}
