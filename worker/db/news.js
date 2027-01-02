// @ts-check
// Who asked to be emailed about later pop-ups, and what they have been told about one.

import { stopUpdates } from "./accounts.js";
import { claim, sendable } from "./ledger.js";
import { holding, num, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {"popup_news" | "popup_news_off"} NewsKind */
/** @typedef {{ id: string, name: string, email: string }} Reader  `id` is the secret in the link that stops the emails. */

/**
 * Everyone who agreed, once each: in their account, or on a waitlist signup they confirmed. Anyone can type someone
 * else's address into a form, so a signup nobody confirmed doesn't count. Whoever asked at /account/news may have given no
 * name there, so one from their signup comes first.
 */
const AGREED = `SELECT DISTINCT ON (a.email_key) a.email_key, a.email, a.name FROM (
    SELECT 0 AS after, email_key, email, name, updated_at FROM account_profiles WHERE updates = 1
    UNION ALL SELECT 1, email_key, email, name, updated_at FROM waitlist_entries
      WHERE updates = 1 AND confirmed_at IS NOT NULL
  ) AS a WHERE a.email <> '' ORDER BY a.email_key, a.name = '', a.after, a.updated_at DESC`;

/**
 * Those of them who won't hear about this pop-up another way: they have no pass, didn't join its waitlist, weren't
 * invited, and have no unused place on the priority list while it has early access. `?1` now, `?2` the pop-up, `?3`
 * whether it has early access.
 */
const READERS = `SELECT r.* FROM (${AGREED}) AS r
  WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.popup_id = ?2 AND o.email_key = r.email_key AND ${holding("o")})
    AND NOT EXISTS (SELECT 1 FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id
      WHERE w.popup_id = ?2 AND e.email_key = r.email_key)
    AND NOT EXISTS (SELECT 1 FROM priority_list i WHERE i.email_key = r.email_key
      AND (i.popup_id = ?2 OR (?3::int = 1 AND i.popup_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = i.id AND o.popup_id <> ?2 AND ${holding("o")}))))`;

/** An email's ref: the reader and the pop-up it is about. @param {string} readerId @param {string} popupId */
export const newsRef = (readerId, popupId) => `${readerId}~${popupId}`;

/** Whether a reader was sent this. `l` is their link. @param {NewsKind} kind */
const TOLD = (kind) =>
  `EXISTS (SELECT 1 FROM notifications n WHERE n.kind = '${kind}' AND n.ref = l.id || '~' || ?2::text)`;

/** Marina has said to email everyone about this pop-up, so the cron may. @param {Database} db @param {string} popupId @param {Date} now */
export const startNews = (db, popupId, now) => claim(db, { kind: "news_start", ref: popupId, recipient: "list" }, now);

/**
 * The next people to tell about a pop-up, once Marina has started its emails.
 * @param {Database} db @param {{ id: string, early: boolean }} popup @param {Date} now @param {number} limit
 * @returns {Promise<Reader[]>}
 */
export async function newsToSend(db, popup, now, limit) {
  const who = [now.toISOString(), popup.id, popup.early ? 1 : 0];
  const started = "EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'news_start' AND n.ref = ?2)";
  const [, due] = await db.batch([
    db
      .prepare(
        `INSERT INTO news_links (email_key, id) SELECT r.email_key, gen_random_uuid()::text FROM (${READERS}) AS r
         WHERE ${started} ON CONFLICT DO NOTHING`,
      )
      .bind(...who),
    db
      .prepare(
        `SELECT l.id, r.name, r.email FROM (${READERS}) AS r JOIN news_links l ON l.email_key = r.email_key
         WHERE ${started} AND NOT ${TOLD("popup_news")} AND ${sendable("popup_news", "l.id || '~' || ?2::text")}
         ORDER BY r.email_key LIMIT ?4::int`,
      )
      .bind(...who, limit),
  ]);
  return due.results.map(toReader);
}

/**
 * Those told about a pop-up that is off now, so nobody travels to it. Whoever paid hears with their refund instead, and
 * whoever has stopped the emails since isn't written to again.
 * @param {Database} db @param {string} popupId @param {Date} now @param {number} limit @returns {Promise<Reader[]>}
 */
export async function newsOffToSend(db, popupId, now, limit) {
  const { results } = await db
    .prepare(
      `SELECT l.id, r.name, r.email FROM (${AGREED}) AS r JOIN news_links l ON l.email_key = r.email_key
       WHERE ${TOLD("popup_news")} AND NOT ${TOLD("popup_news_off")}
         AND ${sendable("popup_news_off", "l.id || '~' || ?2::text")}
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.popup_id = ?2 AND o.email_key = r.email_key AND o.paid_at IS NOT NULL)
       ORDER BY r.email_key LIMIT ?3::int`,
    )
    .bind(now.toISOString(), popupId, limit)
    .all();
  return results.map(toReader);
}

/** @param {Record<string, unknown>} r @returns {Reader} */
const toReader = (r) => ({ id: text(r.id), name: text(r.name), email: text(r.email) });

/**
 * How a pop-up's news stands: whether Marina has started it, how many have it, how many are still to get it, and how
 * many of those it failed for.
 * @param {Database} db @param {{ id: string, early: boolean }} popup @param {Date} now
 */
export async function newsCounts(db, popup, now) {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM notifications WHERE kind = 'news_start' AND ref = ?2) AS started,
         (SELECT COUNT(*) FROM notifications WHERE kind = 'popup_news' AND split_part(ref, '~', 2) = ?2) AS sent,
         COUNT(*) AS waiting,
         COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM notifications f WHERE f.kind = 'waitlist_failed'
           AND f.ref = l.id || '~' || ?2::text AND starts_with(f.recipient, 'popup_news~'))) AS failed
       FROM (${READERS}) AS r LEFT JOIN news_links l ON l.email_key = r.email_key
       WHERE l.id IS NULL OR NOT ${TOLD("popup_news")}`,
    )
    .bind(now.toISOString(), popup.id, popup.early ? 1 : 0)
    .first();
  return {
    started: num(row?.started) > 0,
    sent: num(row?.sent),
    waiting: num(row?.waiting),
    failed: num(row?.failed),
  };
}

/** Whether a link's owner still gets these emails. @param {Database} db @param {string} id */
export async function getsNews(db, id) {
  const row = await db
    .prepare(`SELECT 1 AS found FROM (${AGREED}) AS r JOIN news_links l ON l.email_key = r.email_key WHERE l.id = ?`)
    .bind(id)
    .first();
  return row !== null;
}

/** Stop them, from the link in one. @param {Database} db @param {string} id */
export async function stopNews(db, id) {
  const row = await db.prepare("SELECT email_key FROM news_links WHERE id = ?").bind(id).first();
  if (row) await stopUpdates(db, text(row.email_key));
}
