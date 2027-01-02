// @ts-check
// Pop-ups, their flavours, the stock passes hold, and the door's tally of slices sold without a pass.

import { isIcon } from "../domain/popup.js";
import { holding, jsonList, nullable, num, onList, record, released, rowsOf, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").PopupFields} PopupFields */
/** @typedef {import("../domain/popup.js").PopupStatus} PopupStatus */
/** @typedef {import("../domain/popup.js").Usage} Usage */
/** @typedef {import("../domain/order.js").Status} Status */

/** Slices of flavour `f.slug` on holding passes of pop-up `f.popup_id`. */
export const HELD_OF_FLAVOUR = `COALESCE((SELECT SUM(oi.qty) FROM order_items oi JOIN orders o ON o.id = oi.order_id
  WHERE o.popup_id = f.popup_id AND oi.slug = f.slug AND ${holding("o")}), 0)`;
/** Those of them from the slices opened to the whole waitlist at once. */
const RELEASED_OF_FLAVOUR = `COALESCE((SELECT SUM(oi.qty) FROM order_items oi JOIN orders o ON o.id = oi.order_id
  WHERE o.popup_id = f.popup_id AND oi.slug = f.slug AND ${released("o")} AND ${holding("o")}), 0)`;
export const TALLY_OF_FLAVOUR = `(SELECT COUNT(*) FROM popup_tally t WHERE t.popup_id = f.popup_id AND t.slug = f.slug)`;

/** @param {unknown} v @param {import("../domain/popup.js").Icon} fallback */
const iconOr = (v, fallback) => {
  const icon = text(v);
  return isIcon(icon) ? icon : fallback;
};

/** What the ledger says of a pop-up's automatic invitations. @param {string} alias @param {string} kind @param {string} value */
const ROUNDS = (alias, kind, value) =>
  `(SELECT ${value} FROM notifications n WHERE n.kind = '${kind}' AND n.ref = ${alias}.id ORDER BY n.sent_at LIMIT 1)`;

/**
 * A pop-up's row, and who Marina has let in ahead of early access: the priority list, by starting its emails
 * (startPriorityEmails in db/priority.js), and anyone she invited from the waitlist to order now (inviteEntries in
 * db/waitlist.js). Then its automatic invitations (startRounds and openToWaitlist, below).
 * @param {string} alias  The popups table, as the query names it.
 */
const POPUP = (alias) => `${alias}.*, EXISTS (SELECT 1 FROM notifications n
  WHERE n.kind = 'priority_start' AND n.ref = ${alias}.id) AS list_open,
  EXISTS (SELECT 1 FROM priority_list i WHERE i.popup_id = ${alias}.id AND i.opened_at IS NOT NULL) AS invites_open,
  ${ROUNDS(alias, "rounds_start", "n.recipient")} AS rounds_start,
  ${ROUNDS(alias, "rounds_open", "n.recipient")} AS rounds_freed,
  ${ROUNDS(alias, "rounds_open", "n.sent_at")} AS rounds_opened_at`;

/** As startRounds and setRelease wrote it, "<slices to keep>~<when the list's turn ends>[~<of every cake, to all>]". @param {Record<string, unknown>} r @returns {Popup["rounds"]} */
function roundsOf(r) {
  if (!r.rounds_start) return null;
  const [keep, listUntil, each] = text(r.rounds_start).split("~");
  return {
    keep: Number(keep),
    listUntil,
    openedAt: nullable(r.rounds_opened_at),
    freed: Number(text(r.rounds_freed) || 0),
    each: Number(each) || null,
  };
}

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
    listReserve: num(r.list_reserve),
    invitedOnly: r.invite_only === 1,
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
    listOpen: r.list_open === 1,
    invitesOpen: r.invites_open === 1,
    rounds: roundsOf(r),
  };
}

/**
 * @param {Database} db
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
    where.push("instant(ends_at) > instant(?)");
    binds.push(endedAfter);
  }
  if (onAfterStartOf) {
    where.push("id <> ? AND instant(ends_at) > (SELECT instant(s.starts_at) FROM popups s WHERE s.id = ?)");
    binds.push(onAfterStartOf, onAfterStartOf);
  }
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, flavours] = await db.batch([
    db
      .prepare(`SELECT ${POPUP("popups")} FROM popups ${filter} ORDER BY instant(starts_at) NULLS FIRST`)
      .bind(...binds),
    db
      .prepare(`SELECT * FROM popup_flavours WHERE popup_id IN (SELECT id FROM popups ${filter}) ORDER BY sort, name`)
      .bind(...binds),
  ]);
  const flavourRows = /** @type {Record<string, unknown>[]} */ (flavours.results);
  return /** @type {Record<string, unknown>[]} */ (rows.results).map((r) => toPopup(r, flavourRows));
}

/** A pop-up that is a draft, or published and not over yet. `?1` must be bound to now. @param {string} alias */
const CURRENT = (alias) =>
  `(${alias}.status = 'draft' OR (${alias}.status = 'published' AND instant(${alias}.ends_at) > instant(?1)))`;

/**
 * The admin's list in one batch: current pop-ups with what they hold, so their phase can be worked out, and the most
 * recent past or cancelled ones, which need nothing more because their phase follows from status and the clock.
 * @param {Database} db @param {Date} now @param {number} pastLimit
 * @returns {Promise<{ current: { popup: Popup, usage: Usage }[], past: Popup[], pastTotal: number }>}
 */
export async function popupsForList(db, now, pastLimit) {
  const [current, past, pastTotal, flavours, perFlavour, totals] = await db.batch([
    db
      .prepare(`SELECT ${POPUP("p")} FROM popups p WHERE ${CURRENT("p")} ORDER BY instant(p.starts_at) NULLS FIRST`)
      .bind(now.toISOString()),
    db
      .prepare(
        `SELECT ${POPUP("p")} FROM popups p WHERE NOT ${CURRENT("p")} ORDER BY instant(p.starts_at) DESC NULLS LAST LIMIT ?2`,
      )
      .bind(now.toISOString(), pastLimit),
    db.prepare(`SELECT COUNT(*) AS n FROM popups p WHERE NOT ${CURRENT("p")}`).bind(now.toISOString()),
    db
      .prepare(
        `SELECT f.* FROM popup_flavours f JOIN popups p ON p.id = f.popup_id WHERE ${CURRENT("p")} ORDER BY f.sort, f.name`,
      )
      .bind(now.toISOString()),
    db
      .prepare(
        `SELECT f.popup_id, f.slug, ${HELD_OF_FLAVOUR} AS held, ${TALLY_OF_FLAVOUR} AS tally, ${RELEASED_OF_FLAVOUR} AS released
         FROM popup_flavours f JOIN popups p ON p.id = f.popup_id WHERE ${CURRENT("p")}`,
      )
      .bind(now.toISOString()),
    db
      .prepare(
        `SELECT o.popup_id, COALESCE(SUM(o.cakes), 0) AS held, COALESCE(SUM(o.cakes) FILTER (WHERE ${onList("o")}), 0) AS list_held, COUNT(*) AS passes FROM orders o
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
          flavours: perSlug(used.filter((u) => u.popup_id === popup.id)),
          held: num(total.held),
          listHeld: num(total.list_held),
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
 * @param {Database} db @param {Date} now @returns {Promise<Map<string, { passes: number, collected: number }>>}
 */
export async function passCounts(db, now) {
  const { results } = await db
    .prepare(
      `SELECT o.popup_id, COUNT(*) AS passes, COUNT(*) FILTER (WHERE o.status = 'collected') AS collected
       FROM orders o JOIN popups p ON p.id = o.popup_id
       WHERE p.status = 'published' AND instant(p.ends_at) > instant(?) AND o.status IN ('paid', 'collected')
       GROUP BY o.popup_id`,
    )
    .bind(now.toISOString())
    .all();
  return new Map(results.map((r) => [text(r.popup_id), { passes: num(r.passes), collected: num(r.collected) }]));
}

/** @param {Database} db @param {string} id @returns {Promise<Popup | null>} */
export async function getPopup(db, id) {
  const [rows, flavours] = await db.batch([
    db.prepare(`SELECT ${POPUP("popups")} FROM popups WHERE id = ?`).bind(id),
    db.prepare("SELECT * FROM popup_flavours WHERE popup_id = ? ORDER BY sort, name").bind(id),
  ]);
  const row = /** @type {Record<string, unknown> | undefined} */ (rows.results[0]);
  return row ? toPopup(row, /** @type {Record<string, unknown>[]} */ (flavours.results)) : null;
}

/**
 * Replace a pop-up's flavours, but only if its row carries `token`: the statement before in the same batch sets it
 * only when its own checks pass, so a refused save leaves the flavours alone. A timestamp wouldn't do, because two
 * saves in the same millisecond share one.
 * @param {Database} db @param {string} id @param {PopupFields} f @param {string} token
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
  f.listReserve,
  f.opensAt,
  f.cutoffAt,
  f.earlyHours,
  f.windowMinutes,
  f.windowCapacity,
  f.invitedOnly ? 1 : 0,
];

const FIELD_COLUMNS = `title, venue, area, maps_query, starts_at, ends_at, notes, partners, cover, price_sen,
  per_person_max, walkin_reserve, list_reserve, opens_at, cutoff_at, early_hours, window_minutes, window_capacity, invite_only`;

/** A new draft. Returns false if the id is taken. @param {Database} db @param {string} id @param {PopupFields} f @param {Date} now */
export async function insertPopup(db, id, f, now) {
  const at = now.toISOString();
  const token = crypto.randomUUID();
  const [inserted] = await db.batch([
    db
      .prepare(
        `INSERT INTO popups (id, status, ${FIELD_COLUMNS}, created_at, updated_at, save_token)
         SELECT ?, 'draft', ${fieldValues(f)
           .map(() => "?")
           .join(", ")}, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM popups WHERE id = ?)`,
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
 * the edit no longer fits. With `base`, the `updatedAt` she was editing, it also returns false when the pop-up has been
 * saved since, so an old tab can't put back what another replaced. `editor` is kept with the save, for `savedBy`.
 * @param {Database} db @param {string} id @param {PopupFields} f @param {{ notify: boolean, base?: string, editor?: string }} options @param {Date} now
 */
export async function updatePopup(db, id, f, { notify, base = "", editor = "" }, now) {
  const at = now.toISOString();
  const lines = JSON.stringify(f.flavours.map((fl) => ({ slug: fl.slug, name: fl.name, stock: fl.stock })));
  const stock = f.flavours.reduce((n, fl) => n + fl.stock, 0);
  const token = `${editor}.${crypto.randomUUID()}`;
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE popups SET (${FIELD_COLUMNS}) = (?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13::int, ?14::int, ?15, ?16, ?17, ?18::int, ?19::int, ?20::int),
           updated_at = ?21, save_token = ?26,
           changed_at = CASE WHEN ?22::int = 1 THEN ?21 ELSE changed_at END,
           revision = revision + ?22::int
         WHERE id = ?23 AND (?27 = '' OR updated_at = ?27)
           AND ?24::int - ?13::int >= (SELECT COALESCE(SUM(o.cakes), 0) FROM orders o WHERE o.popup_id = ?23 AND ${holding("o")})
           AND NOT EXISTS (
             SELECT 1 FROM popup_flavours f
             WHERE f.popup_id = ?23 AND (${HELD_OF_FLAVOUR} + ${TALLY_OF_FLAVOUR}) > 0 AND (
               (${HELD_OF_FLAVOUR} + ${TALLY_OF_FLAVOUR}) > COALESCE(
                 (SELECT (j.flavour ->> 'stock')::int FROM jsonb_array_elements(?25::jsonb) AS j (flavour) WHERE j.flavour ->> 'slug' = f.slug LIMIT 1), 0)
               OR f.name <> COALESCE(
                 (SELECT j.flavour ->> 'name' FROM jsonb_array_elements(?25::jsonb) AS j (flavour) WHERE j.flavour ->> 'slug' = f.slug LIMIT 1), '')
             )
           )
           AND (window_minutes = ?18 OR NOT EXISTS (SELECT 1 FROM orders o WHERE o.popup_id = ?23 AND ${holding("o")}))
           AND NOT EXISTS (
             SELECT 1 FROM orders o
             WHERE o.popup_id = ?23 AND o.pickup_slot <> 'any' AND ${holding("o")} AND (
               CASE WHEN o.pickup_slot = 'any' THEN 0 ELSE o.pickup_slot::int END >= round(EXTRACT(EPOCH FROM instant(?7) - instant(?6)) / 60)
               OR (SELECT COUNT(*) FROM orders o2
                   WHERE o2.popup_id = ?23 AND o2.pickup_slot = o.pickup_slot AND ${holding("o2")}) > ?19
             )
           )`,
      )
      .bind(at, ...fieldValues(f), at, notify ? 1 : 0, id, stock, lines, token, base),
    ...flavourStatements(db, id, f, token),
  ]);
  return updated.meta.changes === 1;
}

/**
 * End a published pop-up's pre-orders with these times (domain/popup.js's endedNow), if nobody has saved it since they
 * were worked out from `base`. The record of which editor saved last goes, so one still open can't put the old closing
 * time back.
 * @param {Database} db @param {string} id @param {Pick<PopupFields, "invitedOnly" | "opensAt" | "cutoffAt">} times
 * @param {string} base @param {Date} now
 */
export async function setPreordersEnded(db, id, times, base, now) {
  const { meta } = await db
    .prepare(
      `UPDATE popups SET invite_only = ?2, opens_at = ?3, cutoff_at = ?4, updated_at = ?5, save_token = NULL
       WHERE id = ?1 AND status = 'published' AND updated_at = ?6`,
    )
    .bind(id, times.invitedOnly ? 1 : 0, times.opensAt, times.cutoffAt, now.toISOString(), base)
    .run();
  return meta.changes === 1;
}

// ---- Automatic invitations ----
// Two records in the ledger, like the priority list's and the news's: that she started them, with what she chose, and
// that the list's turn ended. worker/domain/rounds.js has the rules.

/**
 * Start a pop-up's automatic invitations. Returns false if they are on already, so pressing twice can't move the time
 * the list has been told.
 * @param {Database} db @param {string} id @param {{ keep: number, listUntil: string }} how @param {Date} now
 */
export async function startRounds(db, id, { keep, listUntil }, now) {
  const { meta } = await db
    .prepare(
      `INSERT INTO notifications (kind, ref, recipient, sent_at) SELECT 'rounds_start', ?1, ?2, ?3
       WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE kind = 'rounds_start' AND ref = ?1) ON CONFLICT DO NOTHING`,
    )
    .bind(id, `${keep}~${listUntil}`, now.toISOString())
    .run();
  return meta.changes === 1;
}

/**
 * With automatic invitations on, open `each` slices of every cake to the whole waitlist at once instead of inviting
 * people in order, or null to go back to that. Once the list's turn is over it takes effect straight away, and can't go
 * back: everyone has the email. Returns whether it was changed.
 * @param {Database} db @param {string} id @param {number | null} each
 */
export async function setRelease(db, id, each) {
  const { meta } = await db
    .prepare(
      `UPDATE notifications SET recipient = split_part(recipient, '~', 1) || '~' || split_part(recipient, '~', 2) || ?2
       WHERE kind = 'rounds_start' AND ref = ?1
         AND (?2 <> '' OR NOT EXISTS (SELECT 1 FROM notifications o WHERE o.kind = 'rounds_open' AND o.ref = ?1))`,
    )
    .bind(id, each ? `~${each}` : "")
    .run();
  return meta.changes === 1;
}

/**
 * Stop them. Invitations already made still work, and slices already opened stay open. The links sent to the whole
 * waitlist at once stop. @param {Database} db @param {string} id
 */
export async function stopRounds(db, id) {
  await db
    .prepare("DELETE FROM notifications WHERE kind IN ('rounds_start', 'rounds_open') AND ref = ?")
    .bind(id)
    .run();
}

/**
 * The priority list's turn is over: keep `keep` more slices for it than it has taken, and open the rest, `freed` of
 * them, to the waitlist. Once only, and together, so a run that stops halfway neither skips it nor does it twice. Never
 * keeps more than Marina does. An editor open since before can't put the old number back.
 * @param {Database} db @param {string} id @param {{ keep: number, freed: number }} how @param {Date} now
 */
export async function openToWaitlist(db, id, { keep, freed }, now) {
  await db
    .prepare(
      `WITH opened AS (
         INSERT INTO notifications (kind, ref, recipient, sent_at) SELECT 'rounds_open', ?2, ?3, ?1
         WHERE EXISTS (SELECT 1 FROM notifications WHERE kind = 'rounds_start' AND ref = ?2)
           AND NOT EXISTS (SELECT 1 FROM notifications WHERE kind = 'rounds_open' AND ref = ?2)
         ON CONFLICT DO NOTHING RETURNING ref)
       UPDATE popups SET updated_at = ?1, save_token = NULL, list_reserve = LEAST(list_reserve, ?4::int + (
         SELECT COALESCE(SUM(o.cakes), 0)::int FROM orders o WHERE o.popup_id = ?2 AND ${holding("o")} AND ${onList("o")}))
       WHERE id IN (SELECT ref FROM opened)`,
    )
    .bind(now.toISOString(), id, String(freed), keep)
    .run();
}

/**
 * Whether the pop-up's last save came from this open editor, so its next one follows on even when the answer to that
 * save was lost on the way.
 * @param {Database} db @param {string} id @param {string} editor
 */
export async function savedBy(db, id, editor) {
  if (!editor) return false;
  const row = await db
    .prepare("SELECT 1 AS yes FROM popups WHERE id = ?1 AND substr(save_token, 1, length(?2) + 1) = ?2 || '.'")
    .bind(id, editor)
    .first();
  return row !== null;
}

/**
 * Move a pop-up between Marina's states, compare-and-set. Publishing stamps published_at once; unpublishing is only
 * allowed while no pass holds stock or took money.
 * @param {Database} db @param {string} id @param {PopupStatus[]} from @param {PopupStatus} to @param {Date} now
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

/**
 * A draft nobody ever checked out from, the places kept for it, and the record of who was told about it: a
 * later pop-up can take the same id, and mustn't find them waiting.
 * @param {Database} db @param {string} id
 */
export async function deleteDraft(db, id) {
  const [popup] = await db.batch([
    db
      .prepare(
        "DELETE FROM popups WHERE id = ? AND status = 'draft' AND NOT EXISTS (SELECT 1 FROM orders WHERE popup_id = ?)",
      )
      .bind(id, id),
    db
      .prepare("DELETE FROM priority_list WHERE popup_id = ?1 AND NOT EXISTS (SELECT 1 FROM popups WHERE id = ?1)")
      .bind(id),
    db
      .prepare(
        `DELETE FROM notifications WHERE (kind LIKE 'priority_%' OR kind IN ('news_start', 'popup_news', 'popup_news_off', 'rounds_start', 'rounds_open')) AND ?1 IN (ref, split_part(ref, '~', 2))
           AND NOT EXISTS (SELECT 1 FROM popups WHERE id = ?1)`,
      )
      .bind(id),
  ]);
  return popup.meta.changes === 1;
}

/** @param {Record<string, unknown>[]} rows @returns {Usage["flavours"]} */
const perSlug = (rows) =>
  new Map(rows.map((r) => [text(r.slug), { held: num(r.held), tally: num(r.tally), released: num(r.released) }]));

/** What passes and the tally hold right now. @param {Database} db @param {string} popupId @param {Date} now @returns {Promise<Usage>} */
export async function usageOf(db, popupId, now) {
  const at = now.toISOString();
  const [flavours, totals, windows] = await db.batch([
    db
      .prepare(
        `SELECT f.slug, ${HELD_OF_FLAVOUR} AS held, ${TALLY_OF_FLAVOUR} AS tally, ${RELEASED_OF_FLAVOUR} AS released
         FROM popup_flavours f WHERE f.popup_id = ?2`,
      )
      .bind(at, popupId),
    db
      .prepare(
        `SELECT COALESCE(SUM(o.cakes), 0) AS held, COALESCE(SUM(o.cakes) FILTER (WHERE ${onList("o")}), 0) AS list_held,
           COUNT(*) AS passes FROM orders o WHERE o.popup_id = ?2 AND ${holding("o")}`,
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
    flavours: perSlug(rowsOf(flavours)),
    held: num(total.held),
    listHeld: num(total.list_held),
    passes: num(total.passes),
    windows: new Map(rowsOf(windows).map((r) => [text(r.slot), num(r.passes)])),
  };
}

/**
 * @typedef {{ id: string, popupId: string, slug: string, kind: "walkin" | "replacement", orderId: string | null, at: string, actor: string }} TallyRow
 */

/**
 * The statement behind `addTally`. With `tap`, only if that door tap handed its pass over.
 * @param {Database} db @param {TallyRow} t @param {Date} now @param {string | null} [tap]
 */
export const tallyStatement = (db, t, now, tap = null) =>
  db
    .prepare(
      `INSERT INTO popup_tally (id, popup_id, slug, kind, order_id, at, actor)
       SELECT ?2, ?3, ?4, ?5, ?6, ?7, ?8 FROM popup_flavours f
       WHERE f.popup_id = ?3 AND f.slug = ?4 AND NOT EXISTS (SELECT 1 FROM popup_tally WHERE id = ?2)
         AND (?9::text IS NULL OR EXISTS (SELECT 1 FROM popup_door_taps d WHERE d.id = ?9 AND d.outcome = 'collected'))
         AND f.stock - ${HELD_OF_FLAVOUR} - ${TALLY_OF_FLAVOUR} >= 1`,
    )
    .bind(now.toISOString(), t.id, t.popupId, t.slug, t.kind, t.orderId, t.at, t.actor, tap);

/**
 * Record one slice leaving the table without a pass, only if a slice of that flavour is uncommitted. Never takes a
 * slice a pass holds. The id comes from the device, so a repeated sync is a no-op.
 * @param {Database} db @param {TallyRow} t @param {Date} now
 * @returns {Promise<"recorded" | "duplicate" | "none_left">}
 */
export async function addTally(db, t, now) {
  const { meta } = await tallyStatement(db, t, now).run();
  if (meta.changes === 1) return "recorded";
  const exists = await db.prepare("SELECT 1 AS x FROM popup_tally WHERE id = ?").bind(t.id).first("x");
  return exists ? "duplicate" : "none_left";
}

/** @param {Database} db @param {string} id @param {string} popupId */
export async function removeTally(db, id, popupId) {
  await db.prepare("DELETE FROM popup_tally WHERE id = ? AND popup_id = ?").bind(id, popupId).run();
}

/** Walk-in and replacement slices per flavour. @param {Database} db @param {string} popupId */
export async function tallyCounts(db, popupId) {
  const { results } = await db
    .prepare("SELECT slug, kind, COUNT(*) AS n FROM popup_tally WHERE popup_id = ? GROUP BY slug, kind")
    .bind(popupId)
    .all();
  return results.map((r) => ({ slug: text(r.slug), kind: text(r.kind), count: num(r.n) }));
}
