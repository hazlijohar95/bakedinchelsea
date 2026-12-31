// @ts-check
// Loyalty points: the ledger, and what is made of it. Orders write their own rows through a trigger
// (postgres/0006_points.sql); only Marina's adjustments and points running out are written here.

import { KEPT } from "./customers.js";
import { CONFIRMED_SQL, nullable, num, rowsOf, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */

/** A balance lasts until the latest `expires_at` of its rows; `?1` is now. @param {string} rows  An alias. */
const balance = (rows) =>
  `(CASE WHEN MAX(${rows}.expires_at) > ?1 THEN COALESCE(SUM(${rows}.points), 0) ELSE 0 END)::int`;

/**
 * What a person can spend in a new checkout: their balance, and what the unpaid checkouts it replaces hold. `?1` is now.
 * @param {{ emailKey: string, replaces: string }} p  Placeholders; `replaces` holds order ids as JSON.
 */
export const pointsToSpend = (p) => `(SELECT ${balance("l")} FROM points_ledger l WHERE l.email_key = ${p.emailKey}
  AND NOT EXISTS (SELECT 1 FROM orders r WHERE r.id = l.order_id AND r.status = 'pending_payment'
    AND r.id IN (SELECT jsonb_array_elements_text(${p.replaces}::jsonb))))`;

/**
 * One change to a balance. What an order earned or spent is a single line, however often it was settled, and one that
 * came to nothing, such as a checkout nobody paid for, isn't there at all.
 * @typedef {{ kind: "earned" | "spent" | "adjusted" | "expired", points: number, at: string, orderId: string | null,
 *   reason: string, actor: string }} PointsEntry
 * @typedef {object} PointsAccount
 * @property {number} balance  Never below 0, even when points already spent were later taken back.
 * @property {number} coming  From orders paid for and not yet collected.
 * @property {string | null} lastsUntil  Null when there is nothing to lose, or it lasts for ever.
 * @property {PointsEntry[]} history  Newest first.
 */

const FOR_EVER = "9999";

/** @param {Database} db @param {string} emailKey @param {Date} now @returns {Promise<PointsAccount>} */
export async function pointsOf(db, emailKey, now) {
  const [sums, coming, entries] = await db.batch([
    db
      .prepare(
        `SELECT ${balance("l")} AS balance, MAX(l.expires_at) AS lasts_until FROM points_ledger l WHERE l.email_key = ?2`,
      )
      .bind(now.toISOString(), emailKey),
    db
      .prepare(
        `SELECT COALESCE(SUM(points_earn), 0)::int AS n FROM orders
         WHERE email_key = ? AND status IN (${CONFIRMED_SQL}) AND status <> 'collected'`,
      )
      .bind(emailKey),
    db
      .prepare(
        `SELECT kind, SUM(points)::int AS points, MAX(at) AS at, order_id, MAX(reason) AS reason, MAX(actor) AS actor
         FROM points_ledger WHERE email_key = ?
         GROUP BY kind, order_id, CASE WHEN order_id IS NULL THEN id END HAVING SUM(points) <> 0
         ORDER BY MAX(at) DESC, MAX(id) DESC LIMIT 100`,
      )
      .bind(emailKey),
  ]);
  const has = Math.max(0, num(rowsOf(sums)[0]?.balance));
  const until = nullable(rowsOf(sums)[0]?.lasts_until);
  return {
    balance: has,
    coming: num(rowsOf(coming)[0]?.n),
    lastsUntil: has > 0 && until && !until.startsWith(FOR_EVER) ? until : null,
    history: rowsOf(entries).map((r) => ({
      kind: r.kind === "earned" || r.kind === "spent" || r.kind === "expired" ? r.kind : "adjusted",
      points: num(r.points),
      at: text(r.at),
      orderId: nullable(r.order_id),
      reason: text(r.reason),
      actor: text(r.actor),
    })),
  };
}

/** How far below none someone's points are, after a late payment took some they had already used. @param {Database} db @param {string} emailKey */
export async function pointsShort(db, emailKey) {
  const row = await db
    .prepare("SELECT GREATEST(0, -COALESCE(SUM(points), 0))::int AS n FROM points_ledger WHERE email_key = ?")
    .bind(emailKey)
    .first();
  return num(row?.n);
}

/**
 * What a person can put towards their next checkout, counting what their own unpaid cake checkouts hold: going back
 * from the payment page to change something mustn't look like losing them.
 * @param {Database} db @param {string} emailKey @param {Date} now
 */
export async function pointsForCheckout(db, emailKey, now) {
  const row = await db
    .prepare(
      `SELECT ${balance("l")} AS n FROM points_ledger l WHERE l.email_key = ?2 AND NOT EXISTS (
         SELECT 1 FROM orders r WHERE r.id = l.order_id AND r.status = 'pending_payment' AND r.kind = 'menu')`,
    )
    .bind(now.toISOString(), emailKey)
    .first();
  return Math.max(0, num(row?.n));
}

/**
 * Marina gives points or takes them away, with why. Nobody can be left with fewer than none. Sent twice, it counts
 * once: `ref` is the form's own id. Returns false when there aren't that many to take.
 * @param {Database} db
 * @param {{ emailKey: string, points: number, reason: string, actor: string, ref: string }} change @param {Date} now
 */
export async function adjustPoints(db, { emailKey, points, reason, actor, ref }, now) {
  const [, done] = await db.batch([
    db
      .prepare(
        `INSERT INTO points_ledger (email_key, kind, points, reason, actor, ref, at, expires_at)
         SELECT ?2, 'adjusted', ?3::int, ?4, ?5, ?6, ?1, points_last_until(?1)
         WHERE ?3::int > 0 OR (SELECT ${balance("l")} FROM points_ledger l WHERE l.email_key = ?2) + ?3::int >= 0
         ON CONFLICT (ref) DO NOTHING`,
      )
      .bind(now.toISOString(), emailKey, points, reason, actor, ref),
    db.prepare("SELECT 1 AS found FROM points_ledger WHERE ref = ?").bind(ref),
  ]);
  return rowsOf(done).length === 1;
}

/** Cron: take away balances nobody has used or added to in time. @param {Database} db @param {Date} now */
export async function expirePoints(db, now) {
  const { meta } = await db
    .prepare(
      `INSERT INTO points_ledger (email_key, kind, points, actor, at, expires_at)
       SELECT email_key, 'expired', -SUM(points)::int, 'system', ?1, ?1 FROM points_ledger
       GROUP BY email_key HAVING SUM(points) > 0 AND MAX(expires_at) <= ?1`,
    )
    .bind(now.toISOString())
    .run();
  return meta.changes;
}

// ---- What Marina sees ----

/** Every order whose money she keeps, with the person's place in their own history. */
const BOUGHT = `bought AS (
  SELECT o.email_key AS k, o.id, o.name, o.total_sen, o.pickup_date, o.created_at,
    ROW_NUMBER() OVER (PARTITION BY o.email_key ORDER BY o.created_at, o.id) AS nth
  FROM orders o WHERE o.email_key IS NOT NULL AND ${KEPT})`;

/**
 * @typedef {object} Loyalty
 * @property {number} owed  Points people hold now.
 * @property {number} holders
 * @property {number} earned  Since `since`, less any taken back.
 * @property {number} spent
 * @property {number} salesSen  Since `since`.
 * @property {number} returningSen  The part of it from people who had bought before.
 * @property {number} customers  Everyone who has ever bought.
 * @property {number} repeat  Those who bought more than once.
 * @property {{ id: string, name: string, orders: number, spentSen: number, last: string, points: number }[]} quiet
 *   People whose last cake or slice was before `quietBefore`, the biggest spenders first. `id`: their latest order.
 */

/**
 * @param {Database} db @param {{ since: string, quietBefore: string }} from  A moment, and a date.
 * @param {Date} now @returns {Promise<Loyalty>}
 */
export async function loyalty(db, { since, quietBefore }, now) {
  const at = now.toISOString();
  const [held, moved, sales, people, quiet] = await db.batch([
    db
      .prepare(
        `SELECT COALESCE(SUM(p.n), 0)::int AS owed, COUNT(*)::int AS holders FROM (
           SELECT ${balance("l")} AS n FROM points_ledger l GROUP BY l.email_key) AS p WHERE p.n > 0`,
      )
      .bind(at),
    db
      .prepare(
        `SELECT COALESCE(SUM(points) FILTER (WHERE kind = 'earned'), 0)::int AS earned,
           COALESCE(-SUM(points) FILTER (WHERE kind = 'spent'), 0)::int AS spent FROM points_ledger WHERE at >= ?`,
      )
      .bind(since),
    db
      .prepare(
        `WITH ${BOUGHT} SELECT COALESCE(SUM(total_sen), 0)::bigint AS sales,
           COALESCE(SUM(total_sen) FILTER (WHERE nth > 1), 0)::bigint AS returning_sales FROM bought WHERE created_at >= ?`,
      )
      .bind(since),
    db.prepare(
      `WITH ${BOUGHT} SELECT COUNT(DISTINCT k)::int AS customers, COUNT(DISTINCT k) FILTER (WHERE nth = 2)::int AS repeat FROM bought`,
    ),
    db
      .prepare(
        `WITH ${BOUGHT} SELECT (array_agg(id ORDER BY nth DESC))[1] AS id, (array_agg(name ORDER BY nth DESC))[1] AS name,
           COUNT(*)::int AS orders, SUM(total_sen)::bigint AS spent, MAX(pickup_date) AS last,
           GREATEST(0, (SELECT ${balance("l")} FROM points_ledger l WHERE l.email_key = bought.k)) AS points
         FROM bought GROUP BY k HAVING MAX(pickup_date) < ?2 ORDER BY SUM(total_sen) DESC, MAX(pickup_date) DESC LIMIT 20`,
      )
      .bind(at, quietBefore),
  ]);
  return {
    owed: num(rowsOf(held)[0]?.owed),
    holders: num(rowsOf(held)[0]?.holders),
    earned: num(rowsOf(moved)[0]?.earned),
    spent: num(rowsOf(moved)[0]?.spent),
    salesSen: num(rowsOf(sales)[0]?.sales),
    returningSen: num(rowsOf(sales)[0]?.returning_sales),
    customers: num(rowsOf(people)[0]?.customers),
    repeat: num(rowsOf(people)[0]?.repeat),
    quiet: rowsOf(quiet).map((r) => ({
      id: text(r.id),
      name: text(r.name),
      orders: num(r.orders),
      spentSen: num(r.spent),
      last: text(r.last),
      points: num(r.points),
    })),
  };
}
