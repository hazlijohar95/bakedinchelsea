// @ts-check
// Every pop-up query. These live here rather than in worker/db.js only because db.js belongs to another branch.
// A pass is an orders row with kind 'popup', so payment, expiry and retention stay in db.js and orders.js.

import { CONFIRMED } from "../domain/order.js";
import { emailKey, isIcon } from "../domain/popup.js";
import { PAID_AFTER_CANCEL } from "../orders/commands.js";

/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").PopupFields} PopupFields */
/** @typedef {import("../domain/popup.js").PopupStatus} PopupStatus */
/** @typedef {import("../domain/popup.js").Usage} Usage */
/** @typedef {import("../domain/order.js").Status} Status */

/** @param {unknown} v */
const text = (v) => (typeof v === "string" ? v : "");
/** @param {unknown} v */
const nullable = (v) => (typeof v === "string" ? v : null);
/** @param {unknown} v */
const num = (v) => (typeof v === "number" ? v : 0);
/** D1 batch results come back untyped. @param {{ results: unknown[] }} r */
const rowsOf = (r) => /** @type {Record<string, unknown>[]} */ (r.results);

/** @param {unknown} v @returns {unknown[]} */
function jsonList(v) {
  try {
    const parsed = JSON.parse(text(v));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** @param {unknown} v @param {import("../domain/popup.js").Icon} fallback */
const iconOr = (v, fallback) => {
  const icon = text(v);
  return isIcon(icon) ? icon : fallback;
};

/** @param {unknown} v */
const record = (v) => (v !== null && typeof v === "object" ? /** @type {Record<string, unknown>} */ (v) : {});

/**
 * A pass that holds stock: paid or collected, or unpaid within its hold. `?1` must be bound to now.
 * @param {string} alias
 */
export const holding = (alias) =>
  `(${alias}.status IN (${CONFIRMED.map((s) => `'${s}'`).join(", ")}) OR (${alias}.status = 'pending_payment' AND ${alias}.hold_until > ?1))`;

/** Slices of flavour `f.slug` on holding passes of pop-up `f.popup_id`. */
const HELD_OF_FLAVOUR = `COALESCE((SELECT SUM(oi.qty) FROM order_items oi JOIN orders o ON o.id = oi.order_id
  WHERE o.popup_id = f.popup_id AND oi.slug = f.slug AND ${holding("o")}), 0)`;
const TALLY_OF_FLAVOUR = `(SELECT COUNT(*) FROM popup_tally t WHERE t.popup_id = f.popup_id AND t.slug = f.slug)`;

/** @param {Record<string, unknown>} r @param {Record<string, unknown>[]} flavours @returns {Popup} */
function toPopup(r, flavours) {
  const status = r.status === "published" || r.status === "cancelled" ? r.status : "draft";
  const windowMinutes = r.window_minutes === 15 || r.window_minutes === 20 ? r.window_minutes : 0;
  return {
    id: text(r.id),
    status,
    title: text(r.title),
    venue: text(r.venue),
    area: text(r.area),
    mapsQuery: text(r.maps_query),
    startsAt: text(r.starts_at),
    endsAt: text(r.ends_at),
    notes: jsonList(r.notes)
      .map(record)
      .map((n) => ({ icon: iconOr(n.icon, "slice"), text: text(n.text) }))
      .filter((n) => n.text),
    partners: jsonList(r.partners)
      .map(record)
      .map((p) => ({
        icon: iconOr(p.icon, "coffee"),
        label: text(p.label),
        handle: text(p.handle),
        url: text(p.url),
      }))
      .filter((p) => p.handle && p.url.startsWith("https://")),
    cover: text(r.cover),
    priceSen: num(r.price_sen),
    perPersonMax: num(r.per_person_max),
    walkinReserve: num(r.walkin_reserve),
    opensAt: nullable(r.opens_at),
    cutoffAt: nullable(r.cutoff_at),
    earlyHours: num(r.early_hours),
    windowMinutes,
    windowCapacity: num(r.window_capacity),
    flavours: flavours
      .filter((f) => f.popup_id === r.id)
      .map((f) => ({ slug: text(f.slug), name: text(f.name), stock: num(f.stock) })),
    publishedAt: nullable(r.published_at),
    cancelledAt: nullable(r.cancelled_at),
    changedAt: nullable(r.changed_at),
    revision: num(r.revision),
    createdAt: text(r.created_at),
    updatedAt: text(r.updated_at),
  };
}

/**
 * @param {D1Database} db
 * @param {{ statuses?: PopupStatus[], endedAfter?: string, onAfterStartOf?: string }} [filter]  endedAfter: ISO;
 *   older pop-ups are left out. onAfterStartOf: a pop-up id; only others still on when it starts are listed, so a
 *   page can ask for its pop-up's possible clashes in the same trip as the pop-up itself.
 * @returns {Promise<Popup[]>}
 */
export async function listPopups(db, { statuses, endedAfter, onAfterStartOf } = {}) {
  /** @type {string[]} */
  const where = [];
  /** @type {string[]} */
  const binds = [];
  if (statuses?.length) {
    where.push(`status IN (${statuses.map(() => "?").join(", ")})`);
    binds.push(...statuses);
  }
  if (endedAfter) {
    where.push("julianday(ends_at) > julianday(?)");
    binds.push(endedAfter);
  }
  if (onAfterStartOf) {
    where.push("id <> ? AND julianday(ends_at) > (SELECT julianday(s.starts_at) FROM popups s WHERE s.id = ?)");
    binds.push(onAfterStartOf, onAfterStartOf);
  }
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, flavours] = await db.batch([
    db.prepare(`SELECT * FROM popups ${filter} ORDER BY julianday(starts_at)`).bind(...binds),
    db
      .prepare(`SELECT * FROM popup_flavours WHERE popup_id IN (SELECT id FROM popups ${filter}) ORDER BY sort, name`)
      .bind(...binds),
  ]);
  const flavourRows = /** @type {Record<string, unknown>[]} */ (flavours.results);
  return /** @type {Record<string, unknown>[]} */ (rows.results).map((r) => toPopup(r, flavourRows));
}

/** A pop-up that is a draft, or published and not over yet. `?1` must be bound to now. @param {string} alias */
const CURRENT = (alias) =>
  `(${alias}.status = 'draft' OR (${alias}.status = 'published' AND julianday(${alias}.ends_at) > julianday(?1)))`;

/**
 * The admin's list in one batch: current pop-ups with what they hold, so their phase can be worked out, and the most
 * recent past or cancelled ones, which need nothing more because their phase follows from status and the clock.
 * @param {D1Database} db @param {Date} now @param {number} pastLimit
 * @returns {Promise<{ current: { popup: Popup, usage: Usage }[], past: Popup[], pastTotal: number }>}
 */
export async function popupsForList(db, now, pastLimit) {
  const [current, past, pastTotal, flavours, perFlavour, totals] = await db.batch([
    db.prepare(`SELECT * FROM popups p WHERE ${CURRENT("p")} ORDER BY julianday(p.starts_at)`).bind(now.toISOString()),
    db
      .prepare(`SELECT * FROM popups p WHERE NOT ${CURRENT("p")} ORDER BY julianday(p.starts_at) DESC LIMIT ?2`)
      .bind(now.toISOString(), pastLimit),
    db.prepare(`SELECT COUNT(*) AS n FROM popups p WHERE NOT ${CURRENT("p")}`).bind(now.toISOString()),
    db
      .prepare(
        `SELECT f.* FROM popup_flavours f JOIN popups p ON p.id = f.popup_id WHERE ${CURRENT("p")} ORDER BY f.sort, f.name`,
      )
      .bind(now.toISOString()),
    db
      .prepare(
        `SELECT f.popup_id, f.slug, ${HELD_OF_FLAVOUR} AS held, ${TALLY_OF_FLAVOUR} AS tally
         FROM popup_flavours f JOIN popups p ON p.id = f.popup_id WHERE ${CURRENT("p")}`,
      )
      .bind(now.toISOString()),
    db
      .prepare(
        `SELECT o.popup_id, COALESCE(SUM(o.cakes), 0) AS held, COUNT(*) AS passes FROM orders o
         JOIN popups p ON p.id = o.popup_id WHERE ${CURRENT("p")} AND ${holding("o")} GROUP BY o.popup_id`,
      )
      .bind(now.toISOString()),
  ]);
  const flavourRows = rowsOf(flavours);
  const used = rowsOf(perFlavour);
  const held = new Map(rowsOf(totals).map((r) => [text(r.popup_id), r]));
  return {
    current: rowsOf(current).map((r) => {
      const popup = toPopup(r, flavourRows);
      const total = held.get(popup.id) ?? {};
      return {
        popup,
        usage: {
          flavours: new Map(
            used
              .filter((u) => u.popup_id === popup.id)
              .map((u) => [text(u.slug), { held: num(u.held), tally: num(u.tally) }]),
          ),
          held: num(total.held),
          passes: num(total.passes),
          windows: new Map(),
        },
      };
    }),
    past: rowsOf(past).map((r) => toPopup(r, [])),
    pastTotal: num(rowsOf(pastTotal)[0]?.n),
  };
}

/**
 * Paid and collected passes of each published pop-up that isn't over yet, by pop-up id.
 * @param {D1Database} db @param {Date} now @returns {Promise<Map<string, { passes: number, collected: number }>>}
 */
export async function passCounts(db, now) {
  const { results } = await db
    .prepare(
      `SELECT o.popup_id, COUNT(*) AS passes, COALESCE(SUM(o.status = 'collected'), 0) AS collected
       FROM orders o JOIN popups p ON p.id = o.popup_id
       WHERE p.status = 'published' AND julianday(p.ends_at) > julianday(?) AND o.status IN ('paid', 'collected')
       GROUP BY o.popup_id`,
    )
    .bind(now.toISOString())
    .all();
  return new Map(results.map((r) => [text(r.popup_id), { passes: num(r.passes), collected: num(r.collected) }]));
}

/** @param {D1Database} db @param {string} id @returns {Promise<Popup | null>} */
export async function getPopup(db, id) {
  const [rows, flavours] = await db.batch([
    db.prepare("SELECT * FROM popups WHERE id = ?").bind(id),
    db.prepare("SELECT * FROM popup_flavours WHERE popup_id = ? ORDER BY sort, name").bind(id),
  ]);
  const row = /** @type {Record<string, unknown> | undefined} */ (rows.results[0]);
  return row ? toPopup(row, /** @type {Record<string, unknown>[]} */ (flavours.results)) : null;
}

/**
 * Replace a pop-up's flavours, but only if its row carries `token`: the statement before in the same batch sets it
 * only when its own checks pass, so a refused save leaves the flavours alone. A timestamp wouldn't do, because two
 * saves in the same millisecond share one.
 * @param {D1Database} db @param {string} id @param {PopupFields} f @param {string} token
 */
const flavourStatements = (db, id, f, token) => [
  db
    .prepare("DELETE FROM popup_flavours WHERE popup_id = ? AND (SELECT save_token FROM popups WHERE id = ?) = ?")
    .bind(id, id, token),
  ...f.flavours.map((fl, i) =>
    db
      .prepare(
        `INSERT INTO popup_flavours (popup_id, slug, name, stock, sort)
         SELECT ?, ?, ?, ?, ? WHERE (SELECT save_token FROM popups WHERE id = ?) = ?`,
      )
      .bind(id, fl.slug, fl.name, fl.stock, i, id, token),
  ),
];

/** @param {PopupFields} f */
const fieldValues = (f) => [
  f.title,
  f.venue,
  f.area,
  f.mapsQuery,
  f.startsAt,
  f.endsAt,
  JSON.stringify(f.notes),
  JSON.stringify(f.partners),
  f.cover,
  f.priceSen,
  f.perPersonMax,
  f.walkinReserve,
  f.opensAt,
  f.cutoffAt,
  f.earlyHours,
  f.windowMinutes,
  f.windowCapacity,
];

const FIELD_COLUMNS = `title, venue, area, maps_query, starts_at, ends_at, notes, partners, cover, price_sen,
  per_person_max, walkin_reserve, opens_at, cutoff_at, early_hours, window_minutes, window_capacity`;

/** A new draft. Returns false if the id is taken. @param {D1Database} db @param {string} id @param {PopupFields} f @param {Date} now */
export async function insertPopup(db, id, f, now) {
  const at = now.toISOString();
  const token = crypto.randomUUID();
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO popups (id, status, ${FIELD_COLUMNS}, created_at, updated_at, save_token)
         SELECT ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM popups WHERE id = ?)`,
      )
      .bind(id, ...fieldValues(f), at, at, token, id),
    ...flavourStatements(db, id, f, token),
  ]);
  return inserted.meta.changes === 1;
}

/**
 * Save Marina's edit. `notify` bumps the revision, which sends pass holders a change notice. The checks of
 * `editProblem()` are repeated inside the statement against live counts, so a pass bought while she was editing can't
 * be edited away, renamed, or left in a collection window that no longer exists or is over capacity. Returns false if
 * the edit no longer fits.
 * @param {D1Database} db @param {string} id @param {PopupFields} f @param {{ notify: boolean }} options @param {Date} now
 */
export async function updatePopup(db, id, f, { notify }, now) {
  const at = now.toISOString();
  const lines = JSON.stringify(f.flavours.map((fl) => ({ slug: fl.slug, name: fl.name, stock: fl.stock })));
  const stock = f.flavours.reduce((n, fl) => n + fl.stock, 0);
  const token = crypto.randomUUID();
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE popups SET (${FIELD_COLUMNS}) = (?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18),
           updated_at = ?19, save_token = ?24,
           changed_at = CASE WHEN ?20 THEN ?19 ELSE changed_at END,
           revision = revision + ?20
         WHERE id = ?21
           AND ?22 - ?13 >= (SELECT COALESCE(SUM(o.cakes), 0) FROM orders o WHERE o.popup_id = ?21 AND ${holding("o")})
           AND NOT EXISTS (
             SELECT 1 FROM popup_flavours f
             WHERE f.popup_id = ?21 AND (${HELD_OF_FLAVOUR} + ${TALLY_OF_FLAVOUR}) > 0 AND (
               (${HELD_OF_FLAVOUR} + ${TALLY_OF_FLAVOUR}) > COALESCE(
                 (SELECT json_extract(j.value, '$.stock') FROM json_each(?23) j WHERE json_extract(j.value, '$.slug') = f.slug), 0)
               OR f.name <> COALESCE(
                 (SELECT json_extract(j.value, '$.name') FROM json_each(?23) j WHERE json_extract(j.value, '$.slug') = f.slug), '')
             )
           )
           AND (window_minutes = ?17 OR NOT EXISTS (SELECT 1 FROM orders o WHERE o.popup_id = ?21 AND ${holding("o")}))
           AND NOT EXISTS (
             SELECT 1 FROM orders o
             WHERE o.popup_id = ?21 AND o.pickup_slot <> 'any' AND ${holding("o")} AND (
               CAST(o.pickup_slot AS INTEGER) >= CAST(round((julianday(?7) - julianday(?6)) * 1440) AS INTEGER)
               OR (SELECT COUNT(*) FROM orders o2
                   WHERE o2.popup_id = ?21 AND o2.pickup_slot = o.pickup_slot AND ${holding("o2")}) > ?18
             )
           )`,
      )
      .bind(at, ...fieldValues(f), at, notify ? 1 : 0, id, stock, lines, token),
    ...flavourStatements(db, id, f, token),
  ]);
  return updated.meta.changes === 1;
}

/**
 * Move a pop-up between Marina's states, compare-and-set. Publishing stamps published_at once; unpublishing is only
 * allowed while no pass holds stock or took money.
 * @param {D1Database} db @param {string} id @param {PopupStatus[]} from @param {PopupStatus} to @param {Date} now
 */
export async function setPopupStatus(db, id, from, to, now) {
  const at = now.toISOString();
  const noPasses =
    to === "draft"
      ? `AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.popup_id = ?3 AND (${holding("o")} OR o.paid_at IS NOT NULL))`
      : "";
  const { meta } = await db
    .prepare(
      `UPDATE popups SET status = ?2, updated_at = ?1,
         published_at = CASE WHEN ?2 = 'published' THEN COALESCE(published_at, ?1) ELSE published_at END,
         cancelled_at = CASE WHEN ?2 = 'cancelled' THEN ?1 ELSE cancelled_at END
       WHERE id = ?3 AND status IN (${from.map((_, i) => `?${i + 4}`).join(", ")}) ${noPasses}`,
    )
    .bind(at, to, id, ...from)
    .run();
  return meta.changes === 1;
}

/** A draft nobody ever checked out from. @param {D1Database} db @param {string} id */
export async function deleteDraft(db, id) {
  const { meta } = await db
    .prepare(
      "DELETE FROM popups WHERE id = ? AND status = 'draft' AND NOT EXISTS (SELECT 1 FROM orders WHERE popup_id = ?)",
    )
    .bind(id, id)
    .run();
  // D1 counts the flavour rows the delete takes with it, so a draft with flavours reports more than one change.
  return meta.changes > 0;
}

/** What passes and the tally hold right now. @param {D1Database} db @param {string} popupId @param {Date} now @returns {Promise<Usage>} */
export async function usageOf(db, popupId, now) {
  const at = now.toISOString();
  const [flavours, totals, windows] = await db.batch([
    db
      .prepare(
        `SELECT f.slug, ${HELD_OF_FLAVOUR} AS held, ${TALLY_OF_FLAVOUR} AS tally FROM popup_flavours f WHERE f.popup_id = ?2`,
      )
      .bind(at, popupId),
    db
      .prepare(
        `SELECT COALESCE(SUM(o.cakes), 0) AS held, COUNT(*) AS passes FROM orders o WHERE o.popup_id = ?2 AND ${holding("o")}`,
      )
      .bind(at, popupId),
    db
      .prepare(
        `SELECT o.pickup_slot AS slot, COUNT(*) AS passes FROM orders o WHERE o.popup_id = ?2 AND ${holding("o")} GROUP BY o.pickup_slot`,
      )
      .bind(at, popupId),
  ]);
  const total = /** @type {Record<string, unknown>} */ (totals.results[0] ?? {});
  return {
    flavours: new Map(rowsOf(flavours).map((r) => [text(r.slug), { held: num(r.held), tally: num(r.tally) }])),
    held: num(total.held),
    passes: num(total.passes),
    windows: new Map(rowsOf(windows).map((r) => [text(r.slot), num(r.passes)])),
  };
}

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
export async function markRefunded(db, popupId, orderId, actor, now) {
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
export async function unmarkRefunded(db, orderId, at) {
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
 * Record one slice leaving the table without a pass, only if a slice of that flavour is uncommitted. Never takes a
 * slice a pass holds. The id comes from the device, so a repeated sync is a no-op.
 * @param {D1Database} db
 * @param {{ id: string, popupId: string, slug: string, kind: "walkin" | "replacement", orderId: string | null, at: string, actor: string }} t
 * @param {Date} now
 * @returns {Promise<"recorded" | "duplicate" | "none_left">}
 */
export async function addTally(db, t, now) {
  const { meta } = await db
    .prepare(
      `INSERT INTO popup_tally (id, popup_id, slug, kind, order_id, at, actor)
       SELECT ?2, ?3, ?4, ?5, ?6, ?7, ?8 FROM popup_flavours f
       WHERE f.popup_id = ?3 AND f.slug = ?4 AND NOT EXISTS (SELECT 1 FROM popup_tally WHERE id = ?2)
         AND f.stock - ${HELD_OF_FLAVOUR} - ${TALLY_OF_FLAVOUR} >= 1`,
    )
    .bind(now.toISOString(), t.id, t.popupId, t.slug, t.kind, t.orderId, t.at, t.actor)
    .run();
  if (meta.changes === 1) return "recorded";
  const exists = await db.prepare("SELECT 1 AS x FROM popup_tally WHERE id = ?").bind(t.id).first("x");
  return exists ? "duplicate" : "none_left";
}

/** @param {D1Database} db @param {string} id @param {string} popupId */
export async function removeTally(db, id, popupId) {
  await db.prepare("DELETE FROM popup_tally WHERE id = ? AND popup_id = ?").bind(id, popupId).run();
}

/** Walk-in and replacement slices per flavour. @param {D1Database} db @param {string} popupId */
export async function tallyCounts(db, popupId) {
  const { results } = await db
    .prepare("SELECT slug, kind, COUNT(*) AS n FROM popup_tally WHERE popup_id = ? GROUP BY slug, kind")
    .bind(popupId)
    .all();
  return results.map((r) => ({ slug: text(r.slug), kind: text(r.kind), count: num(r.n) }));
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

// ---- The priority list ----

/**
 * Someone who signed up to be served first. `usedBy` is the pass holding their early access, if any.
 * @typedef {object} PriorityEntry
 * @property {string} id
 * @property {number} position  Serving order: the number on the sign-up sheet.
 * @property {string} name
 * @property {string} phone  Normalised, or "".
 * @property {string} email  Or "".
 * @property {string} note
 * @property {string} createdAt
 * @property {{ orderId: string, status: Status, popupId: string, popupTitle: string } | null} usedBy
 */

/** @typedef {{ name: string, phone: string, email: string, note: string }} PriorityFields */

/** @param {Record<string, unknown>} r @returns {PriorityEntry} */
const toEntry = (r) => ({
  id: text(r.id),
  position: num(r.position),
  name: text(r.name),
  phone: text(r.phone),
  email: text(r.email),
  note: text(r.note),
  createdAt: text(r.created_at),
  usedBy: r.order_id
    ? {
        orderId: text(r.order_id),
        status: /** @type {Status} */ (text(r.order_status)),
        popupId: text(r.popup_id),
        popupTitle: text(r.popup_title),
      }
    : null,
});

const ENTRY_SELECT = `SELECT e.id, e.position, e.name, e.phone, e.email, e.note, e.created_at,
    o.id AS order_id, o.status AS order_status, p.id AS popup_id, p.title AS popup_title
  FROM priority_list e
  LEFT JOIN orders o ON o.id = (SELECT o2.id FROM orders o2 WHERE o2.priority_id = e.id AND ${holding("o2")} LIMIT 1)
  LEFT JOIN popups p ON p.id = o.popup_id`;

/** The whole list in serving order. @param {D1Database} db @param {Date} now */
export async function listPriority(db, now) {
  const { results } = await db
    .prepare(`${ENTRY_SELECT} WHERE e.waitlist_entry_id IS NULL ORDER BY e.position, e.created_at`)
    .bind(now.toISOString())
    .all();
  return results.map(toEntry);
}

/** @param {D1Database} db @param {string} id @param {Date} now */
export async function getPriorityEntry(db, id, now) {
  const row = await db
    .prepare(`${ENTRY_SELECT} WHERE e.id = ?2 AND e.waitlist_entry_id IS NULL`)
    .bind(now.toISOString(), id)
    .first();
  return row ? toEntry(row) : null;
}

/**
 * The first entry that matches this phone or email, counts at this pop-up, and whose early access no pass holds.
 * Either is enough: the list was written by hand, so one of the two may have been copied wrong. An invitation from the
 * waitlist counts only at its own pop-up and is used before a hand-written place, which would otherwise carry on to
 * the pop-up after. `except` leaves out the checkouts a new one is about to replace.
 * @param {D1Database} db @param {{ emailKey: string, phone: string }} who @param {string} popupId @param {Date} now
 * @param {string[]} [except]
 * @returns {Promise<string | null>} The entry's id.
 */
export async function priorityFor(db, who, popupId, now, except = []) {
  const row = await db
    .prepare(
      `SELECT e.id FROM priority_list e
       WHERE ((e.phone <> '' AND e.phone = ?2) OR (e.email_key <> '' AND e.email_key = ?3))
         AND (e.popup_id IS NULL OR e.popup_id = ?5)
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = e.id AND ${holding("o")}
           AND o.id NOT IN (SELECT value FROM json_each(?4)))
       ORDER BY e.popup_id IS NULL, e.position LIMIT 1`,
    )
    .bind(now.toISOString(), who.phone, who.emailKey, JSON.stringify(except), popupId)
    .first();
  return row ? text(row.id) : null;
}

/** @param {PriorityFields} f */
const entryValues = (f) => [f.name, f.phone, f.email, f.email ? emailKey(f.email) : "", f.note];

/** Add someone to the end of the hand-written list; invitations from the waitlist don't take a number. @param {D1Database} db @param {PriorityFields} f @param {Date} now */
export async function insertPriorityEntry(db, f, now) {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO priority_list (id, position, name, phone, email, email_key, note, created_at)
       SELECT ?1, COALESCE(MAX(position), 0) + 1, ?2, ?3, ?4, ?5, ?6, ?7 FROM priority_list WHERE waitlist_entry_id IS NULL`,
    )
    .bind(id, ...entryValues(f), now.toISOString())
    .run();
  return id;
}

/** @param {D1Database} db @param {string} id @param {PriorityFields} f */
export async function updatePriorityEntry(db, id, f) {
  const { meta } = await db
    .prepare("UPDATE priority_list SET name = ?2, phone = ?3, email = ?4, email_key = ?5, note = ?6 WHERE id = ?1")
    .bind(id, ...entryValues(f))
    .run();
  return meta.changes === 1;
}

/** A pass that used the entry keeps its early access: it was bought fairly. @param {D1Database} db @param {string} id */
export async function deletePriorityEntry(db, id) {
  await db.prepare("DELETE FROM priority_list WHERE id = ?").bind(id).run();
}
