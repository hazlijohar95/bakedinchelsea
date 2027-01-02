// @ts-check
// The priority list: people Marina lets into a pop-up's pre-orders early.

import { emailKey, LAST_CALL_AGE_MS } from "../domain/popup.js";
import { REMIND_AFTER_MS, REMIND_UNTIL_MS } from "../domain/rounds.js";
import { claim, sendable } from "./ledger.js";
import { CONFIRMED_SQL, holding, num, released, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/order.js").Status} Status */

/**
 * Someone who signed up to be served first. `usedBy` is the pass holding their early access, if any.
 * @typedef {object} PriorityEntry
 * @property {string} id  Random, and the secret in their personal link (see `priorityPlace`): only the admin and their
 *   own emails may carry it.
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

/** The whole list in serving order. @param {Database} db @param {Date} now */
export async function listPriority(db, now) {
  const { results } = await db
    .prepare(`${ENTRY_SELECT} WHERE e.waitlist_entry_id IS NULL ORDER BY e.position, e.created_at`)
    .bind(now.toISOString())
    .all();
  return results.map(toEntry);
}

/** @param {Database} db @param {string} id @param {Date} now */
export async function getPriorityEntry(db, id, now) {
  const row = await db
    .prepare(`${ENTRY_SELECT} WHERE e.id = ?2 AND e.waitlist_entry_id IS NULL`)
    .bind(now.toISOString(), id)
    .first();
  return row ? toEntry(row) : null;
}

/**
 * Whether Marina has told an entry `e` about a pop-up, on its own or with the whole list, so it may pre-order without
 * waiting for early access. See startPriorityEmails. @param {string} popup  Its id, as the query binds it.
 */
const STARTED = (popup) => `EXISTS (SELECT 1 FROM notifications n
  WHERE n.kind = 'priority_start' AND n.ref IN (${popup}, e.id || '~' || ${popup}))`;

/**
 * The first entry that is this person's, counts at this pop-up, and whose early access no pass holds. A waitlist
 * invitation is theirs when they opened its link: `signupId` is the signup it proved. So is a hand-written place:
 * `placeId` is the one their link named, and one with the email they are signed in with, `accountKey`, is theirs too.
 * Details they only typed prove nothing: a friend, or anyone at the table, may know them. An invitation counts only at its own pop-up and is used before a hand-written place, which would
 * otherwise carry on to the pop-up after. `except` leaves out the checkouts a new one is about to replace.
 * `letInOnly`: early access hasn't opened, so only who Marina has let in already counts: a hand-written place she has
 * told, or an invitation to order now.
 * @param {Database} db
 * @param {{ accountKey: string | null, signupId: string | null, placeId: string | null, letInOnly: boolean }} who
 * @param {string} popupId @param {Date} now
 * @param {string[]} [except]
 * @returns {Promise<{ id: string, onList: boolean } | null>}  `onList`: a hand-written place, not an invitation.
 */
export async function priorityFor(db, who, popupId, now, except = []) {
  const row = await db
    .prepare(
      `SELECT e.id, e.waitlist_entry_id FROM priority_list e
       WHERE (e.waitlist_entry_id = ?5 OR (e.waitlist_entry_id IS NULL AND (e.id = ?6 OR (e.email_key <> '' AND e.email_key = ?2))))
         AND (e.popup_id IS NULL OR e.popup_id = ?4)
         AND (?7::int = 0 OR CASE WHEN e.waitlist_entry_id IS NULL THEN ${STARTED("?4")} ELSE e.opened_at IS NOT NULL END)
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = e.id AND ${holding("o")}
           AND o.id NOT IN (SELECT jsonb_array_elements_text(?3::jsonb)))
       ORDER BY e.popup_id IS NULL, e.id IS DISTINCT FROM ?6::text, e.position LIMIT 1`,
    )
    .bind(
      now.toISOString(),
      who.accountKey,
      JSON.stringify(except),
      popupId,
      who.signupId,
      who.placeId,
      who.letInOnly ? 1 : 0,
    )
    .first();
  return row ? { id: text(row.id), onList: row.waitlist_entry_id === null } : null;
}

/**
 * The hand-written place a personal link names, or null once it's gone or a pass for another pop-up has used it. The id
 * is random, so only someone sent the link knows it. `told`: Marina has told them, so they may pre-order already.
 * @param {Database} db @param {string} id @param {string} popupId @param {Date} now
 */
export async function priorityPlace(db, id, popupId, now) {
  const row = await db
    .prepare(
      `SELECT e.id, e.name, e.email, e.phone, ${STARTED("?3")} AS told FROM priority_list e WHERE e.id = ?2 AND e.waitlist_entry_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = e.id AND o.popup_id <> ?3 AND ${holding("o")})`,
    )
    .bind(now.toISOString(), id, popupId)
    .first();
  if (!row) return null;
  const [name, email, phone] = [text(row.name), text(row.email), text(row.phone)];
  return { id: text(row.id), name, email, phone, told: row.told === 1 };
}

/** @param {PriorityFields} f */
const entryValues = (f) => [f.name, f.phone, f.email, f.email ? emailKey(f.email) : "", f.note];

/**
 * Add someone to the end of the hand-written list; invitations from the waitlist don't take a number. The form sends
 * its own `id`, so sending it again after a lost answer adds nobody twice, and keeps anything corrected in between.
 * @param {Database} db @param {PriorityFields} f @param {Date} now @param {string} [id]
 */
export async function insertPriorityEntry(db, f, now, id = crypto.randomUUID()) {
  await db
    .prepare(
      `INSERT INTO priority_list (id, position, name, phone, email, email_key, note, created_at)
       SELECT ?1, COALESCE(MAX(position), 0) + 1, ?2, ?3, ?4, ?5, ?6, ?7 FROM priority_list WHERE waitlist_entry_id IS NULL
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, phone = excluded.phone, email = excluded.email,
         email_key = excluded.email_key, note = excluded.note WHERE priority_list.waitlist_entry_id IS NULL`,
    )
    .bind(id, ...entryValues(f), now.toISOString())
    .run();
  return id;
}

/**
 * Correct an entry. Its id is the secret in its personal link, so when the address or number that link went to changes,
 * the entry gets a new id and the old link stops working: whoever had it may not be the person on the list. The pass
 * that used the place, and the record of its emails, move with it, except the old address's failures, which would hold
 * up the new one's email. Returns the entry's id as it is now.
 * @param {Database} db @param {Pick<PriorityEntry, "id" | "email" | "phone">} was @param {PriorityFields} f
 */
export async function updatePriorityEntry(db, was, f) {
  const sameReader = was.email ? was.email === f.email : was.phone === f.phone;
  const id = sameReader ? was.id : crypto.randomUUID();
  await db.batch([
    db
      .prepare(
        "UPDATE priority_list SET id = ?7, name = ?2, phone = ?3, email = ?4, email_key = ?5, note = ?6 WHERE id = ?1",
      )
      .bind(was.id, ...entryValues(f), id),
    ...(sameReader
      ? []
      : [
          db.prepare("UPDATE orders SET priority_id = ? WHERE priority_id = ?").bind(id, was.id),
          db
            .prepare(`DELETE FROM notifications WHERE kind = 'waitlist_failed' AND split_part(ref, '~', 1) = ?`)
            .bind(was.id),
          db
            .prepare(
              `UPDATE notifications SET ref = ?2 || substr(ref, length(?1::text) + 1)
               WHERE ${LIST_EMAIL} AND split_part(ref, '~', 1) = ?1`,
            )
            .bind(was.id, id),
        ]),
  ]);
  return id;
}

/**
 * A pass that used the entry keeps its early access: it was bought fairly. Its emails in the ledger go too, since they
 * hold the address.
 * @param {Database} db @param {string} id
 */
export async function deletePriorityEntry(db, id) {
  await db.batch([
    db.prepare(`DELETE FROM notifications WHERE ${LIST_EMAIL} AND split_part(ref, '~', 1) = ?`).bind(id),
    db.prepare("DELETE FROM priority_list WHERE id = ?").bind(id),
  ]);
}

// ---- Emails to the list ----

/** A ledger row about one entry: an email to it, or one that failed. */
export const LIST_EMAIL = "(kind LIKE 'priority_%' OR (kind = 'waitlist_failed' AND recipient LIKE 'priority_%'))";

/** An email's ref: the entry and the pop-up it is about. @param {string} entryId @param {string} popupId */
export const priorityRef = (entryId, popupId) => `${entryId}~${popupId}`;

/**
 * Marina has said to email the list about this pop-up, or just one entry, so the cron may, and they may pre-order from
 * now on. The whole list's is `listOpen` in db/popups.js. Nothing goes to anyone before she does.
 * @param {Database} db @param {string} popupId @param {Date} now @param {string} [entryId]
 */
export const startPriorityEmails = (db, popupId, now, entryId) =>
  claim(db, { kind: "priority_start", ref: entryId ? priorityRef(entryId, popupId) : popupId, recipient: "list" }, now);

/**
 * Whether an entry `e` has nothing left to hear: its place is used, or a pass for the pop-up has its email already.
 * `?1` now, `?2` the pop-up.
 */
const BOUGHT = `EXISTS (SELECT 1 FROM orders o WHERE ${holding("o")} AND (o.priority_id = e.id
  OR (e.email <> '' AND o.kind = 'popup' AND o.popup_id = ?2 AND o.email_key = e.email_key)))`;

/** The record that this address was sent this email for this entry; a corrected address is sent its own. @param {string} kinds */
const SENT = (kinds) => `FROM notifications n WHERE n.kind IN (${kinds})
  AND n.ref = e.id || '~' || ?2 AND n.recipient = e.email`;

/** @param {string} kinds */
const TOLD = (kinds) => `EXISTS (SELECT 1 ${SENT(kinds)})`;
const TOLD_A_WHILE_AGO = `EXISTS (SELECT 1 ${SENT("'priority_open'")}
  AND instant(n.sent_at) <= instant(?1) - interval '${LAST_CALL_AGE_MS / 60_000} minutes')`;
/** Halfway through the day they were told they have. */
const TURN_HALF_OVER = `EXISTS (SELECT 1 ${SENT("'priority_turn'")}
  AND instant(n.sent_at) BETWEEN instant(?1) - interval '${REMIND_UNTIL_MS / 60_000} minutes'
    AND instant(?1) - interval '${REMIND_AFTER_MS / 60_000} minutes')`;

/**
 * The next people to email about a pop-up, in the list's order, once Marina has started its emails. Whoever has
 * pre-ordered, or used their place, isn't told again. "priority_off", the cancellation, goes only to those told before,
 * and "priority_last", the last call, to those told they can pre-order a few hours ago or more.
 * "priority_turn", that only they can choose until a time, goes to those same people, and "priority_ending" reminds them.
 * "priority_soon" said when their turn was, from before telling them opened it to them. The ledger may still have some.
 * @param {Database} db @param {"priority_open" | "priority_turn" | "priority_ending" | "priority_last" | "priority_off"} kind @param {string} popupId
 * @param {Date} now @param {number} limit @param {string} [only]  Just this entry, if it is due.
 */
export async function priorityToTell(db, kind, popupId, now, limit, only) {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.name, e.email FROM priority_list e
       WHERE e.waitlist_entry_id IS NULL AND e.email <> '' AND (?4::text IS NULL OR e.id = ?4)
         AND ${STARTED("?2")} AND NOT ${BOUGHT} AND NOT ${TOLD(`'${kind}'`)}
         ${kind === "priority_off" ? `AND ${TOLD("'priority_soon', 'priority_open'")}` : ""}
         ${kind === "priority_last" || kind === "priority_turn" ? `AND ${TOLD_A_WHILE_AGO}` : ""}
         ${kind === "priority_ending" ? `AND ${TURN_HALF_OVER}` : ""}
         AND ${sendable(kind, "e.id || '~' || ?2")}
       ORDER BY e.position, e.created_at LIMIT ?3`,
    )
    .bind(now.toISOString(), popupId, limit, only ?? null)
    .all();
  return results.map((r) => ({ id: text(r.id), name: text(r.name), email: text(r.email) }));
}

/**
 * Where an entry stands with the email saying it can pre-order, by the same rules as `priorityToTell`, so what the
 * admin says and what the cron does agree.
 * @typedef {object} PriorityTold
 * @property {boolean} letIn  Marina has told them, on their own or with the whole list, so they may pre-order.
 * @property {string | null} sentAt  When it last went to the address the entry has now.
 * @property {boolean} failed  It failed for that address, and the cron tries again.
 * @property {boolean} bought  They have pre-ordered, so there is nothing to tell them.
 */

/**
 * That for everyone on the hand-written list, or just one entry, by id.
 * @param {Database} db @param {string} popupId @param {Date} now @param {string} [only]
 * @returns {Promise<Map<string, PriorityTold>>}
 */
export async function priorityTold(db, popupId, now, only) {
  const { results } = await db
    .prepare(
      `SELECT e.id, ${STARTED("?2")} AS let_in, (SELECT MAX(n.sent_at) ${SENT("'priority_open'")}) AS sent_at,
         ${BOUGHT} AS bought, EXISTS (SELECT 1 FROM notifications f WHERE f.kind = 'waitlist_failed'
           AND f.ref = e.id || '~' || ?2 AND starts_with(f.recipient, 'priority_open~')) AS failed
       FROM priority_list e WHERE e.waitlist_entry_id IS NULL AND (?3::text IS NULL OR e.id = ?3)`,
    )
    .bind(now.toISOString(), popupId, only ?? null)
    .all();
  return new Map(
    results.map((r) => [
      text(r.id),
      {
        letIn: r.let_in === 1,
        sentAt: r.sent_at ? text(r.sent_at) : null,
        failed: r.failed === 1,
        bought: r.bought === 1,
      },
    ]),
  );
}

/**
 * Count "you can pre-order" as failed, not sent, where it bounced: the address is one no email reaches now, and it
 * was sent within three days before that, as slow mail servers can take a while to give up, or after. Only the address
 * the entry has now: a corrected one isn't marked for the old one's bounce.
 * @param {Database} db @param {{ email: string, at: string }[]} bounced  Lower-cased addresses, and since when.
 * @param {Date} now
 */
export async function bouncePriority(db, bounced, now) {
  await db
    .prepare(
      `WITH gone AS (
         DELETE FROM notifications n USING priority_list e, jsonb_to_recordset(?1::jsonb) AS b(email text, at text)
         WHERE n.kind = 'priority_open' AND split_part(n.ref, '~', 1) = e.id AND n.recipient = e.email
           AND e.email = b.email AND instant(n.sent_at) >= instant(b.at) - interval '3 days'
         RETURNING n.ref)
       INSERT INTO notifications (kind, ref, recipient, sent_at)
       SELECT DISTINCT 'waitlist_failed', ref, 'priority_open~' || ?2::text, ?2::text FROM gone ON CONFLICT DO NOTHING`,
    )
    .bind(JSON.stringify(bounced), now.toISOString())
    .run();
}

/**
 * Let one entry's email go again now: forget its failures, and the one sent at `sentAt`. Naming which one makes asking
 * twice safe: the second time it names one already forgotten.
 * @param {Database} db @param {string} id @param {string} popupId @param {string} sentAt  Or "", when none went.
 */
export async function tellPriorityAgain(db, id, popupId, sentAt) {
  await db
    .prepare(
      `DELETE FROM notifications WHERE ref = ?1
         AND ((kind = 'waitlist_failed' AND starts_with(recipient, 'priority_open~')) OR (kind = 'priority_open' AND sent_at = ?2))`,
    )
    .bind(priorityRef(id, popupId), sentAt)
    .run();
}

/**
 * How a pop-up's early access went for the priority list, and which way in each paid pass used: a place on the list, a
 * waitlist invitation or the slices opened to the whole waitlist, or neither (the general sale, or a passport). A place removed since still counts as the list's.
 * @param {Database} db @param {string} popupId
 */
export async function waysIn(db, popupId) {
  const [list, passes] = await db.batch([
    db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM priority_list e WHERE e.waitlist_entry_id IS NULL
             AND instant(e.created_at) <= instant((SELECT ends_at FROM popups WHERE id = ?1))) AS listed,
           (SELECT COUNT(DISTINCT split_part(ref, '~', 1)) FROM notifications
             WHERE kind IN ('priority_soon', 'priority_open') AND split_part(ref, '~', 2) = ?1) AS told`,
      )
      .bind(popupId),
    db
      .prepare(
        `SELECT CASE WHEN ${released("o")} THEN 'waitlist' WHEN o.priority_id IS NULL THEN 'open' WHEN i.waitlist_entry_id IS NULL THEN 'list' ELSE 'waitlist' END AS way,
           COUNT(*) AS paid, COUNT(*) FILTER (WHERE o.status = 'collected') AS collected
         FROM orders o LEFT JOIN priority_list i ON i.id = o.priority_id
         WHERE o.kind = 'popup' AND o.popup_id = ?1 AND o.status IN (${CONFIRMED_SQL}) GROUP BY 1`,
      )
      .bind(popupId),
  ]);
  const way = (/** @type {"list" | "waitlist" | "open"} */ name) => {
    const row = passes.results.find((r) => r.way === name);
    return { paid: num(row?.paid), collected: num(row?.collected) };
  };
  const [row] = list.results;
  return {
    listed: num(row?.listed),
    told: num(row?.told),
    list: way("list"),
    waitlist: way("waitlist"),
    open: way("open"),
  };
}

/**
 * Someone told they can pre-order at a pop-up: by a place on the list, or a waitlist invitation. `emailedAt` is when
 * the email saying so last went to the address they have now.
 * @typedef {{ way: "list" | "waitlist", emailedAt: string }} Emailed
 */
/**
 * A paid pass: what it brought in, which way in it used, and when that way's email went. `open` is the general sale.
 * @typedef {{ way: "list" | "waitlist" | "open", paidAt: string, sen: number, slices: number, emailedAt: string | null }} Sale
 */

/**
 * Everyone emailed that they can pre-order at a pop-up, and every pass paid for since. The ways in are `waysIn`'s.
 * @param {Database} db @param {string} popupId @returns {Promise<{ emailed: Emailed[], sales: Sale[] }>}
 */
export async function emailsAndSales(db, popupId) {
  const [places, passes] = await db.batch([
    db
      .prepare(
        `SELECT e.id, e.waitlist_entry_id IS NOT NULL AS invited, MAX(n.sent_at) AS emailed_at FROM priority_list e
         LEFT JOIN notifications n ON n.kind = CASE WHEN e.waitlist_entry_id IS NULL THEN 'priority_open' ELSE 'waitlist_invite' END
           AND n.ref = COALESCE(e.waitlist_entry_id, e.id || '~' || ?1)
           AND (e.waitlist_entry_id IS NOT NULL OR n.recipient = e.email)
         WHERE e.waitlist_entry_id IS NULL OR e.popup_id = ?1 GROUP BY e.id`,
      )
      .bind(popupId),
    db
      .prepare(
        `SELECT COALESCE(o.paid_at, o.created_at) AS paid_at, o.total_sen, o.cakes, o.priority_id, ${released("o")} AS released FROM orders o
         WHERE o.kind = 'popup' AND o.popup_id = ?1 AND o.status IN (${CONFIRMED_SQL}) ORDER BY 1`,
      )
      .bind(popupId),
  ]);
  /** @type {Map<string, { way: "list" | "waitlist", emailedAt: string | null }>} */
  const byId = new Map(
    places.results.map((r) => [
      text(r.id),
      { way: r.invited === 1 ? "waitlist" : "list", emailedAt: r.emailed_at ? text(r.emailed_at) : null },
    ]),
  );
  return {
    emailed: [...byId.values()].flatMap(({ way, emailedAt }) => (emailedAt ? [{ way, emailedAt }] : [])),
    sales: passes.results.map((r) => ({
      paidAt: text(r.paid_at),
      sen: num(r.total_sen),
      slices: num(r.cakes),
      // A place removed since still counts as the list's.
      ...(r.priority_id
        ? (byId.get(text(r.priority_id)) ?? { way: /** @type {const} */ ("list"), emailedAt: null })
        : { way: /** @type {"waitlist" | "open"} */ (r.released ? "waitlist" : "open"), emailedAt: null }),
    })),
  };
}
