// @ts-check
// Pop-up passes: orders with kind 'popup'. Payment, expiry and retention treat them as orders, in orders.js.

import { PAID_AFTER_CANCEL } from "../domain/order.js";
import { LAPSED_COUNTS_MS, OPEN_PASSES_PER_CLIENT, STAMPS_FOR_REWARD } from "../domain/popup.js";
import { TALLY_OF_FLAVOUR, tallyStatement } from "./popups.js";
import {
  beganAt,
  holding,
  notReplaced,
  nullable,
  num,
  OPEN_CHECKOUT,
  OWN_CHECKOUT,
  onList,
  released,
  releasedTo,
  text,
  withEvent,
} from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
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
 * @property {number} [pointsEarn]  The points it earns once collected.
 * @property {string} holdUntil
 * @property {string | null} clientKey
 * @property {number} unpaidMax  Slices this network may hold unpaid at the pop-up (unpaidSlicesMax).
 * @property {string | null} [priorityId]  The priority-list entry whose early access this pass uses.
 * @property {{ entryId: string, each: number } | null} [release]  It is one of the slices opened to the whole waitlist at once,
 *   `each` of every flavour, by this signup's link.
 * @property {boolean} [onList]  That entry is a place on the list, not a waitlist invitation: the list's slices are open to it.
 * @property {boolean} [passport]  It uses a passport reward for early access.
 * @property {string[]} [replaces]  Ids of the buyer's own unpaid checkouts this one takes the place of.
 */

/**
 * The slices already on a person's passes for a pop-up, by email and phone together. Either alone is easily known: a
 * refusal over one of them would tell a stranger who has a pass, and would let them use up someone's limit. Marina
 * hears about passes that share just one (passPaid in popups/notify.js). Paid ones always count. Unpaid ones count only
 * from the buyer's own network: a checkout a stranger never pays for mustn't use up that person's limit.
 * @param {{ popup: string, emailKey: string, phone: string, clientKey: string, replaces: string }} p  Placeholders.
 */
const personPasses = (p) => `o.popup_id = ${p.popup} AND ${holding("o")} AND ${notReplaced("o", p.replaces)}
  AND o.email_key = ${p.emailKey} AND o.phone = ${p.phone}
  AND (o.status <> 'pending_payment' OR o.client_key IS NOT DISTINCT FROM ${p.clientKey}::text)`;

/** A pass that came by no link or place of its own: the general sale, or a passport. @param {string} alias */
const generalSale = (alias) => `${alias}.priority_id IS NULL AND NOT ${released(alias)}`;

/** @param {Date} now */
const lapsedSince = (now) => new Date(now.getTime() - LAPSED_COUNTS_MS).toISOString();

/**
 * Twice the slices a network holds on unpaid checkouts at a pop-up. One that has just lapsed counts once, so letting
 * checkouts run out and opening more doesn't keep slices from everyone else. `?1` is now.
 * @param {{ popup: string, clientKey: string, replaces: string, since: string }} p  Placeholders.
 */
const heldUnpaid = (
  p,
) => `(SELECT COALESCE(SUM(CASE WHEN o.status = 'pending_payment' AND o.hold_until > ?1 THEN 2 ELSE 1 END * o.cakes), 0)
  FROM orders o WHERE o.client_key = ${p.clientKey} AND o.kind = 'popup' AND o.popup_id = ${p.popup} AND ${generalSale("o")}
    AND o.status IN ('pending_payment', 'expired') AND o.paid_at IS NULL AND o.hold_until > ${p.since}
    AND ${notReplaced("o", p.replaces)})`;

/**
 * Whether a network may hold this many more slices unpaid at a pop-up (unpaidSlicesMax). The insert checks it again.
 * @param {Database} db @param {{ popupId: string, clientKey: string | null, replaces: string[], slices: number, max: number }} v
 * @param {Date} now
 */
export async function mayHoldUnpaid(db, { popupId, clientKey, replaces, slices, max }, now) {
  if (!clientKey) return true;
  const row = await db
    .prepare(`SELECT ${heldUnpaid({ popup: "?2", clientKey: "?3", replaces: "?4", since: "?5" })}::int AS held`)
    .bind(now.toISOString(), popupId, clientKey, JSON.stringify(replaces), lapsedSince(now))
    .first();
  return num(row?.held) + 2 * slices <= 2 * max;
}

/**
 * A passport belongs to an email and a phone together: neither proves who is typing it, and a pass bought with someone
 * else's email mustn't show or spend their stamps. A pass that came in early on the priority list used the list's early
 * access, not the passport's. An unpaid early checkout still holding its slices uses a reward too, or one reward could
 * open checkouts at two pop-ups and pay for both.
 * @param {{ emailKey: string, phone: string, replaces: string }} p  Placeholders.
 */
const passportCounts = (p) => ({
  stamps: `(SELECT COUNT(DISTINCT o.popup_id) FROM orders o
    WHERE o.kind = 'popup' AND o.status = 'collected' AND o.email_key = ${p.emailKey} AND o.phone = ${p.phone})`,
  used: `(SELECT COUNT(*) FROM orders o JOIN popups early ON early.id = o.popup_id
    WHERE o.email_key = ${p.emailKey} AND o.phone = ${p.phone} AND ${holding("o")} AND ${notReplaced("o", p.replaces)}
      AND ${generalSale("o")}
      AND (early.invite_only = 1 OR (early.opens_at IS NOT NULL AND instant(o.created_at) < instant(early.opens_at))))`,
});

/**
 * Insert an unpaid pass only if, in the same statement: the pop-up is published, every flavour on it has the slices
 * left (stock minus passes minus the tally), the pre-order pool has room after the walk-in reserve and, for anyone off
 * the priority list, after what is still kept for the list, the person stays within the limit across their passes, the
 * collection window has room, their network stays within its open checkouts and the slices it may hold on them (a place
 * on the list, an invitation or the link sent to everyone needs no such limit), and the early access it uses, if any, is
 * still there and unused. One of the slices opened to the whole waitlist has to be left of every flavour on it, too.
 * The checkouts it replaces don't
 * count: they are cancelled once it can be paid. Writes run one at a time (see worker/database.js), so two buyers can
 * never both take the last slice, nor two checkouts the same early access.
 * Returns false when any check fails.
 * @param {Database} db @param {NewPass} p @param {Date} now
 */
export async function insertPassIfRoom(db, p, now) {
  const at = now.toISOString();
  const lines = JSON.stringify(p.lines.map((l) => ({ slug: l.slug, qty: l.qty })));
  const ids = JSON.stringify(p.replaces ?? []);
  const others = `${holding("o")} AND ${notReplaced("o", "?17")}`;
  const passport = passportCounts({ emailKey: "?14", phone: "?6", replaces: "?17" });
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes,
           total_sen, hold_until, request_id, client_key, created_at, updated_at, popup_id, priority_id, points_earn)
         SELECT ?2, ?3, 'popup', 'pending_payment', ?4, ?5, ?6, '', ?7, ?8, ?9::int, ?10, ?11, NULL, ?12, ?1, ?1, ?13, ?16, ?21::int
         FROM popups p
         WHERE p.id = ?13 AND p.status = 'published'
           AND (?16::text IS NULL OR (
             EXISTS (SELECT 1 FROM priority_list l WHERE l.id = ?16 AND (l.popup_id IS NULL OR l.popup_id = ?13))
             AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = ?16 AND ${others})))
           AND (?24::text IS NULL OR (
             NOT EXISTS (SELECT 1 FROM orders o WHERE ${releasedTo("o", "?24::text")} AND o.popup_id = ?13 AND ${others})
             AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(?15::jsonb) AS j (line)
               WHERE (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                 WHERE o.popup_id = ?13 AND ${released("o")} AND oi.slug = j.line ->> 'slug' AND ${others})
                 + (j.line ->> 'qty')::int > ?25::int)))
           AND (?18::int = 0 OR ${passport.stamps} / ${STAMPS_FOR_REWARD} > ${passport.used})
           AND (?12::text IS NULL OR ?16::text IS NOT NULL OR ?24::text IS NOT NULL OR (SELECT COUNT(*) FROM orders o
             WHERE o.client_key = ?12 AND o.kind = 'popup' AND o.status = 'pending_payment' AND ${generalSale("o")}
               AND ${others}) < ?19::int)
           AND (?12::text IS NULL OR ?16::text IS NOT NULL OR ?24::text IS NOT NULL OR ${heldUnpaid({ popup: "?13", clientKey: "?12", replaces: "?17", since: "?23" })}
             + 2 * ?9 <= 2 * ?22::int)
           AND (SELECT COALESCE(SUM(stock), 0) FROM popup_flavours WHERE popup_id = ?13) - p.walkin_reserve
             - (SELECT COALESCE(SUM(o.cakes), 0) FROM orders o WHERE o.popup_id = ?13 AND ${others})
             - CASE WHEN ?20::int = 1 OR (p.invite_only = 0
                   AND (p.opens_at IS NULL OR p.early_hours <= 0 OR instant(?1) >= instant(p.opens_at))) THEN 0
                 ELSE GREATEST(0, p.list_reserve - (SELECT COALESCE(SUM(o.cakes), 0) FROM orders o
                   WHERE o.popup_id = ?13 AND ${onList("o")} AND ${others})) END >= ?9
           AND (SELECT COALESCE(SUM(o.cakes), 0) FROM orders o
             WHERE ${personPasses({ popup: "?13", emailKey: "?14", phone: "?6", clientKey: "?12", replaces: "?17" })}) + ?9 <= p.per_person_max
           AND (?8 = 'any' OR (SELECT COUNT(*) FROM orders o
             WHERE o.popup_id = ?13 AND o.pickup_slot = ?8 AND ${others}) < p.window_capacity)
           AND (SELECT COUNT(*) FROM jsonb_array_elements(?15::jsonb) AS j (line) JOIN popup_flavours f
             ON f.popup_id = ?13 AND f.slug = j.line ->> 'slug') = jsonb_array_length(?15::jsonb)
           AND NOT EXISTS (
             SELECT 1 FROM jsonb_array_elements(?15::jsonb) AS j (line) JOIN popup_flavours f
               ON f.popup_id = ?13 AND f.slug = j.line ->> 'slug'
             WHERE f.stock - ${TALLY_OF_FLAVOUR} - COALESCE((SELECT SUM(oi.qty) FROM order_items oi
               JOIN orders o ON o.id = oi.order_id
               WHERE o.popup_id = f.popup_id AND oi.slug = f.slug AND ${others}), 0) < (j.line ->> 'qty')::int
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
        ids,
        p.passport ? 1 : 0,
        OPEN_PASSES_PER_CLIENT,
        p.onList ? 1 : 0,
        p.pointsEarn ?? 0,
        p.unpaidMax,
        lapsedSince(now),
        p.release?.entryId ?? null,
        p.release?.each ?? 0,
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
        `INSERT INTO order_events (order_id, at, status, actor)
         SELECT ?1, ${beganAt("?3", "?2")}, 'pending_payment', 'customer' WHERE EXISTS (SELECT 1 FROM orders WHERE id = ?1)`,
      )
      .bind(p.id, at, ids),
    ...(p.release
      ? [
          db
            .prepare(
              `INSERT INTO notifications (kind, ref, recipient, sent_at)
               SELECT 'release_pass', ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM orders WHERE id = ?1)`,
            )
            .bind(p.id, p.release.entryId, at),
        ]
      : []),
  ]);
  return inserted.meta.changes === 1;
}

/**
 * Unpaid pop-up checkouts still holding slices, across every pop-up: this network's, and the one the buyer's browser
 * named with its secret. `own` are the buyer's, which a new checkout for the same pop-up replaces.
 * @param {Database} db
 * @param {{ clientKey: string | null, replaces: { id: string, key: string } }} who @param {Date} now
 */
export async function openCheckouts(db, { clientKey, replaces }, now) {
  const { results } = await db
    .prepare(
      `SELECT ${OWN_CHECKOUT}, popup_id, priority_id, ${released("orders")} AS released FROM orders WHERE ${OPEN_CHECKOUT} AND kind = 'popup'`,
    )
    .bind(now.toISOString(), clientKey, replaces.key, replaces.id)
    .all();
  return results.map((r) => ({
    id: text(r.id),
    own: r.own === 1,
    began: text(r.began),
    popupId: text(r.popup_id),
    paymentId: nullable(r.payment_id),
    /** It uses a place on the priority list, an invitation or the link sent to everyone. */
    placed: nullable(r.priority_id) !== null || num(r.released) > 0,
  }));
}

/**
 * The slices already on this person's passes for a pop-up, as the per-person limit counts them, and whether a checkout
 * not paid for yet holds some of them.
 * @param {Database} db @param {string} popupId
 * @param {{ emailKey: string, phone: string, clientKey: string | null }} who @param {string[]} replaces @param {Date} now
 */
export async function slicesHeldBy(db, popupId, { emailKey, phone, clientKey }, replaces, now) {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(o.cakes), 0) AS slices, COALESCE(bool_or(o.status = 'pending_payment'), false) AS unpaid
       FROM orders o
       WHERE ${personPasses({ popup: "?2", emailKey: "?3", phone: "?4", clientKey: "?5", replaces: "?6" })}`,
    )
    .bind(now.toISOString(), popupId, emailKey, phone, clientKey, JSON.stringify(replaces))
    .first();
  return { slices: num(row?.slices), unpaid: row?.unpaid === 1 };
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
 * @property {string | null} releasedTo  The signup whose link bought it, from the slices opened to the whole waitlist at once.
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
    releasedTo: nullable(r.released_to),
    toldCancelled: num(r.told_cancelled) > 0,
  };
}

/** Hand-overs since the last undo: an undone hand-over neither dates the pass nor counts as a repeat. */
const SINCE_UNDO = `e.order_id = o.id AND e.status = 'collected' AND e.seq > COALESCE(
  (SELECT MAX(u.seq) FROM order_events u WHERE u.order_id = o.id AND u.actor LIKE '% (undo)'), 0)`;

const PASS_SELECT = `SELECT o.*,
  (SELECT MIN(e.at) FROM order_events e WHERE ${SINCE_UNDO}) AS collected_at,
  (SELECT COUNT(*) FROM order_events e WHERE ${SINCE_UNDO}) AS handovers,
  (SELECT string_agg(t.slug, ',' ORDER BY t.at) FROM popup_tally t WHERE t.popup_id = o.popup_id AND t.order_id = o.id AND t.kind = 'replacement') AS swapped_in,
  (SELECT COUNT(*) FROM order_events e WHERE e.order_id = o.id AND e.actor = ?1) AS paid_after_cancel,
  EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'pass_cancelled' AND n.ref = o.id) AS told_cancelled,
  (SELECT n.recipient FROM notifications n WHERE n.kind = 'release_pass' AND n.ref = o.id) AS released_to
  FROM orders o`;

/**
 * Passes of a pop-up that matter to Marina: everything that holds stock or ever took money, oldest first.
 * @param {Database} db @param {string} popupId @param {Date} now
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
 * Record that Marina refunded a cancelled pass of this pop-up in CHIP's portal, once, with who did it in its history. A
 * pass gets everything back.
 * @param {Database} db @param {string} popupId @param {string} orderId @param {string} actor @param {Date} now
 */
export async function setPassRefunded(db, popupId, orderId, actor, now) {
  const at = now.toISOString();
  const { meta } = await db
    .prepare(
      withEvent(`UPDATE orders SET refunded_at = ?, refunded_sen = total_sen, updated_at = ?
       WHERE id = ? AND popup_id = ? AND status = 'cancelled' AND refunded_at IS NULL`),
    )
    .bind(at, at, orderId, popupId, at, "refunded", actor)
    .run();
  return meta.changes === 1;
}

/** One pass with its pop-up id, or null if it isn't a pass. @param {Database} db @param {string} id */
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
 * An UPDATE of one pass by a door tap, with its line in the pass's history and the tap's answer: one statement, so a
 * tap that changed the pass always has its answer kept, and sending it again gets that answer. `?1` when, `?2` the
 * pass, `?3` the pop-up, `?4` who, `?5` the tap's id.
 * @param {string} update @param {"paid" | "collected"} status @param {"collected" | "undone"} outcome
 */
const byTap = (update, status, outcome) => `WITH moved AS (${update} RETURNING id),
  tapped AS (INSERT INTO popup_door_taps (id, popup_id, order_id, outcome, collected_at)
    SELECT ?5, ?3, id, '${outcome}', ${outcome === "collected" ? "?1" : "NULL"} FROM moved)
  INSERT INTO order_events (order_id, at, status, actor) SELECT id, ?1, '${status}', ?4 FROM moved`;

/** @typedef {{ id: string, orderId: string, popupId: string, at: string, actor: string }} Tap  `id`: made on the device. */

/**
 * Hand a pass over: compare-and-set from paid to collected, at the moment the device recorded, with the slices swapped
 * for damaged ones. All of it is kept, or none. If another device got there first, the second hand-over is recorded in
 * the order's history as well, so Marina can see two people may have been given the same slices.
 * @param {Database} db @param {Tap & { swaps: string[] }} tap  `swaps`: the flavours handed over instead, one a slice.
 * @param {Date} now
 * @returns {Promise<{ outcome: string, collectedAt: string | null, noneLeft: string[] }>}  `noneLeft`: swaps with no
 *   free slice.
 */
export async function redeemPass(db, { id, orderId, popupId, at, actor, swaps }, now) {
  const [moved, ...swapped] = await db.batch([
    db
      .prepare(
        byTap(
          "UPDATE orders SET status = 'collected', updated_at = ?1 WHERE id = ?2 AND popup_id = ?3 AND status = 'paid'",
          "collected",
          "collected",
        ),
      )
      .bind(at, orderId, popupId, actor, id),
    ...swaps.map((slug, i) =>
      tallyStatement(db, { id: `${id}-r${i}`, popupId, slug, kind: "replacement", orderId, at, actor }, now, id),
    ),
  ]);
  if (moved.meta.changes === 1)
    return { outcome: "collected", collectedAt: at, noneLeft: swaps.filter((_, i) => !swapped[i].meta.changes) };
  const row = await db
    .prepare(
      `SELECT o.status, t.outcome AS answered, t.collected_at AS answered_at,
         (SELECT MAX(e.at) FROM order_events e WHERE e.order_id = o.id AND e.status = 'collected') AS collected_at
       FROM orders o LEFT JOIN popup_door_taps t ON t.id = ?3 WHERE o.id = ?1 AND o.popup_id = ?2`,
    )
    .bind(orderId, popupId, id)
    .first();
  // The same tap, sent twice at once: the other one answered it.
  if (row?.answered) return { outcome: text(row.answered), collectedAt: nullable(row.answered_at), noneLeft: [] };
  /** @type {RedeemOutcome} */
  const outcome = !row
    ? "unknown"
    : row.status === "collected"
      ? "already_collected"
      : row.status === "cancelled"
        ? "cancelled"
        : "not_paid";
  const collectedAt = outcome === "already_collected" ? nullable(row?.collected_at) : null;
  const answer = tapStatement(db, { id, popupId, orderId, outcome, collectedAt });
  await db.batch(
    outcome === "already_collected"
      ? [
          db
            .prepare("INSERT INTO order_events (order_id, at, status, actor) VALUES (?, ?, 'collected', ?)")
            .bind(orderId, at, `${actor} (second hand-over)`),
          answer,
        ]
      : [answer],
  );
  return { outcome, collectedAt, noneLeft: [] };
}

/**
 * The answer a door tap already got, if the device is sending it again.
 * @param {Database} db @param {string} id
 * @returns {Promise<{ outcome: string, collectedAt: string | null } | null>}
 */
export async function tapAnswer(db, id) {
  const row = await db.prepare("SELECT outcome, collected_at FROM popup_door_taps WHERE id = ?").bind(id).first();
  return row ? { outcome: text(row.outcome), collectedAt: nullable(row.collected_at) } : null;
}

/**
 * Keep the answer to a tap that changed nothing.
 * @param {Database} db
 * @param {{ id: string, popupId: string, orderId: string, outcome: string, collectedAt: string | null }} tap
 */
const tapStatement = (db, tap) =>
  db
    .prepare(
      "INSERT INTO popup_door_taps (id, popup_id, order_id, outcome, collected_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
    )
    .bind(tap.id, tap.popupId, tap.orderId, tap.outcome, tap.collectedAt);

/**
 * Undo a mistaken hand-over: collected back to paid. Its stamp goes with it, and so do any swapped slices recorded
 * with it, because those weren't handed over either.
 * @param {Database} db @param {Tap} tap @returns {Promise<"undone" | "not_collected">}
 */
export async function undoRedeem(db, { id, orderId, popupId, at, actor }) {
  const [, , , answer] = await db.batch([
    db
      .prepare(
        byTap(
          "UPDATE orders SET status = 'paid', updated_at = ?1 WHERE id = ?2 AND popup_id = ?3 AND status = 'collected'",
          "paid",
          "undone",
        ),
      )
      .bind(at, orderId, popupId, `${actor} (undo)`, id),
    db
      .prepare(
        `DELETE FROM popup_tally WHERE order_id = ? AND kind = 'replacement'
           AND EXISTS (SELECT 1 FROM popup_door_taps WHERE id = ? AND outcome = 'undone')
           AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'paid')`,
      )
      .bind(orderId, id, orderId),
    tapStatement(db, { id, popupId, orderId, outcome: "not_collected", collectedAt: null }),
    db.prepare("SELECT outcome FROM popup_door_taps WHERE id = ?").bind(id),
  ]);
  return answer.results[0]?.outcome === "undone" ? "undone" : "not_collected";
}

/**
 * The passport of an email and phone: pop-ups collected, and early-access passes already bought. `except` leaves out
 * the checkouts a new one is about to replace.
 * @param {Database} db @param {{ emailKey: string, phone: string }} who @param {Date} now @param {string[]} [except]
 */
export async function passportOf(db, { emailKey, phone }, now, except = []) {
  const counts = passportCounts({ emailKey: "?2", phone: "?3", replaces: "?4" });
  const row = await db
    .prepare(`SELECT ${counts.stamps} AS stamps, ${counts.used} AS used`)
    .bind(now.toISOString(), emailKey, phone, JSON.stringify(except))
    .first();
  return { stamps: num(row?.stamps), used: num(row?.used) };
}
