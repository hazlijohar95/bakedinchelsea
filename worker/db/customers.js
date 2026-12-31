// @ts-check
// The people behind orders, passes, requests, waitlist signups, the priority list and accounts. There is no table of
// customers: each record carries its own contact details, and one person is every record with the same `email_key`,
// which reads an address the way emailKey does (person_key in postgres/0008_accounts_in_admin.sql). A phone doesn't
// join two people, since families share one; it only joins a priority-list entry written down without an email. Records
// the retention job has blanked belong to nobody.

import { CONFIRMED, isStanding, PAID_AFTER_CANCEL, standingOf } from "../domain/order.js";
import { emailKey } from "../domain/popup.js";
import { nullable, num, rowsOf, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../domain/order.js").Status} Status */

/** Money Marina has and keeps: a booking paid for, or a cake nobody came for. */
export const KEPT = `(o.status IN (${CONFIRMED.map((s) => `'${s}'`).join(", ")}) OR o.closed_reason = 'no_show')`;

/**
 * Every record that names someone, one row each, by their key: the email's, or the phone for an entry without one.
 * `sure` is 2 for what they saved in their account, 1 for what was paid for, confirmed by email or written down by
 * Marina, and 0 for the rest, which anyone can make. `id` is null only for details Marina put right for someone who
 * has never signed in: their other records say who they are.
 */
const SEEN = `
  SELECT o.email_key AS k, o.id, o.created_at AS at, o.name, o.email, o.phone,
    CASE WHEN o.kind <> 'popup' AND ${KEPT} THEN 1 ELSE 0 END AS cakes,
    CASE WHEN o.kind = 'popup' AND ${KEPT} THEN 1 ELSE 0 END AS passes,
    CASE WHEN ${KEPT} THEN o.total_sen ELSE 0 END AS spent, 0 AS requests, 0 AS waitlist, 0 AS priority,
    CASE WHEN ${KEPT} THEN 1 ELSE 0 END AS sure, NULL::text AS here
  FROM orders o WHERE o.email_key IS NOT NULL
  UNION ALL
  SELECT r.email_key, r.id, r.created_at, r.name, r.email, r.phone, 0, 0, 0, 1, 0, 0, 0, NULL
  FROM custom_requests r WHERE r.email_key IS NOT NULL
  UNION ALL
  SELECT e.email_key, e.id, e.created_at, e.name, e.email, e.phone, 0, 0, 0, 0, 1, 0,
    CASE WHEN e.confirmed_at IS NOT NULL THEN 1 ELSE 0 END, NULL FROM waitlist_entries e
  UNION ALL
  SELECT email_key, a.id, COALESCE(a.created_at, d.updated_at), COALESCE(d.name, ''), COALESCE(a.email, d.email),
    COALESCE(d.phone, ''), 0, 0, 0, 0, 0, 0, 2, a.seen_at
  FROM accounts a FULL JOIN account_profiles d USING (email_key)
  UNION ALL
  SELECT CASE WHEN p.email <> '' THEN p.email_key ELSE COALESCE(b.k, p.phone) END,
    p.id, p.created_at, p.name, p.email, p.phone, 0, 0, 0, 0, 0, 1, 1, NULL
  FROM priority_list p LEFT JOIN owners b ON b.phone = p.phone WHERE p.waitlist_entry_id IS NULL`;

/**
 * The one person behind each phone on the priority list, by a signup they confirmed or an order that was paid for:
 * anyone can type a phone on the rest. A phone two people have used that way is neither's, and the entry stands alone.
 * Read in one pass over the orders: looked up entry by entry, it would read them all again for each.
 */
const OWNERS = `owners AS MATERIALIZED (
  SELECT phone, MIN(k) AS k FROM (
    SELECT o.phone, o.email_key AS k FROM orders o WHERE o.email_key IS NOT NULL AND ${KEPT}
    UNION SELECT e.phone, e.email_key FROM waitlist_entries e WHERE e.confirmed_at IS NOT NULL) AS known
  WHERE phone IN (SELECT phone FROM priority_list WHERE email = '')
  GROUP BY phone HAVING COUNT(DISTINCT k) = 1)`;

/**
 * One person in the list. `id` is their latest record's, which is also their page's address, so no email or phone
 * ends up in a link.
 * @typedef {object} Customer
 * @property {string} id
 * @property {string} name
 * @property {string} email
 * @property {string} phone
 * @property {string} lastAt
 * @property {number} cakes  Cake orders paid for.
 * @property {number} passes  Pop-up passes paid for.
 * @property {number} spentSen
 * @property {number} requests
 * @property {boolean} waitlist
 * @property {boolean} priority
 * @property {string | null} here  Their last visit to their account, or null when they have never signed in.
 * @property {boolean} accountOnly  Nothing but an account: they signed in, and have ordered or asked for nothing.
 */

/** A person's details as their latest record has them, where SEEN is grouped by person. @param {string} column */
const latest = (column) => `(array_agg(${column} ORDER BY at DESC) FILTER (WHERE id IS NOT NULL))[1] AS ${column}`;
/** The same, from a sure record where there is one. @param {string} column */
const surest = (column) => `(array_agg(${column} ORDER BY (${column} <> '') DESC, sure DESC, at DESC))[1] AS ${column}`;

/** @typedef {"all" | "regulars" | "waitlist" | "accounts"} CustomerFilter */

/** @type {Record<CustomerFilter, string>} */
const HAVING = {
  all: "true",
  regulars: "SUM(cakes) + SUM(passes) >= 2",
  waitlist: "SUM(waitlist) > 0",
  accounts: "MAX(here) IS NOT NULL",
};

/**
 * People, the most recently heard from first, or for `accounts` the last to visit theirs. A search matches any name,
 * email or phone they have used, and a Malaysian number typed as 012… finds the +6012… it is stored as. `strpos`
 * rather than LIKE, so a search for "50%" means those characters.
 * @param {Database} db @param {{ filter: CustomerFilter, query: string, limit: number, offset: number }} p
 * @returns {Promise<{ customers: Customer[], total: number }>}
 */
export async function listCustomers(db, { filter, query, limit, offset }) {
  const words = query.trim().toLowerCase();
  const digits = words.replace(/[\s()+-]/g, "");
  const phone = /^\d{4,}$/.test(digits) ? digits.replace(/^0/, "") : "";
  const people = `WITH ${OWNERS}, seen AS (${SEEN}),
    people AS (
      SELECT k, ${latest("id")}, MAX(at) FILTER (WHERE id IS NOT NULL) AS last_at, ${surest("name")}, ${surest("email")}, ${surest("phone")}, SUM(cakes) AS cakes, SUM(passes) AS passes,
        SUM(spent) AS spent, SUM(requests) AS requests, SUM(waitlist) AS waitlist, SUM(priority) AS priority,
        MAX(here) AS here, bool_and(sure = 2) AS account_only
      FROM seen
      WHERE ?1 = '' OR k IN (SELECT k FROM seen WHERE strpos(lower(name), ?1) > 0 OR strpos(lower(email), ?1) > 0
        OR (?2 <> '' AND strpos(phone, ?2) > 0))
      GROUP BY k HAVING COUNT(id) > 0 AND ${HAVING[filter]})`;
  const [page, count] = await db.batch([
    db
      .prepare(
        `${people} SELECT * FROM people ORDER BY ${filter === "accounts" ? "here" : "last_at"} DESC, k LIMIT ?3 OFFSET ?4`,
      )
      .bind(words, phone, limit, offset),
    db.prepare(`${people} SELECT COUNT(*) AS n FROM people`).bind(words, phone),
  ]);
  return {
    customers: rowsOf(page).map((r) => ({
      id: text(r.id),
      name: text(r.name),
      email: text(r.email),
      phone: text(r.phone),
      lastAt: text(r.last_at),
      cakes: num(r.cakes),
      passes: num(r.passes),
      spentSen: num(r.spent),
      requests: num(r.requests),
      waitlist: num(r.waitlist) > 0,
      priority: num(r.priority) > 0,
      here: nullable(r.here),
      accountOnly: r.account_only === 1,
    })),
    total: num(rowsOf(count)[0]?.n),
  };
}

/**
 * Whose record this is: the name and contact details on the order, pass, request, signup, priority-list entry or
 * account with this id. Null when there is none, or its details have been removed.
 * @param {Database} db @param {string} id
 * @returns {Promise<{ name: string, email: string, phone: string } | null>}
 */
export async function contactOf(db, id) {
  const row = await db
    .prepare(
      `SELECT name, email, phone FROM orders WHERE id = ?1
       UNION ALL SELECT name, email, phone FROM custom_requests WHERE id = ?1
       UNION ALL SELECT name, email, phone FROM waitlist_entries WHERE id = ?1
       UNION ALL SELECT name, email, phone FROM priority_list WHERE id = ?1 AND waitlist_entry_id IS NULL
       UNION ALL SELECT COALESCE(d.name, ''), a.email, COALESCE(d.phone, '')
         FROM accounts a LEFT JOIN account_profiles d USING (email_key) WHERE a.id = ?1 LIMIT 1`,
    )
    .bind(id)
    .first();
  if (!row || (!row.email && !row.phone)) return null;
  return { name: text(row.name), email: text(row.email), phone: text(row.phone) };
}

/**
 * @typedef {{ id: string, kind: "menu" | "custom" | "popup", standing: Standing, at: string, day: string,
 *   what: string, totalSen: number, kept: boolean, refundOwed: boolean, popupTitle: string | null, note: string,
 *   name: string, email: string, phone: string }} CustomerOrder
 * @typedef {{ id: string, status: string, at: string, wantedDate: string, design: string,
 *   name: string, email: string, phone: string }} CustomerRequest
 * @typedef {{ id: string, at: string, waitlist: string, confirmed: boolean, invited: boolean, declined: boolean,
 *   pick: number, note: string, name: string, email: string, phone: string }} CustomerSignup
 * @typedef {{ id: string, at: string, position: number, note: string,
 *   name: string, email: string, phone: string }} CustomerPriority
 * @typedef {{ orders: CustomerOrder[], requests: CustomerRequest[], signups: CustomerSignup[],
 *   priority: CustomerPriority[], saved: { at: string, name: string, email: string, phone: string } | null,
 *   updates: boolean, samePhone: { id: string, name: string }[] }} CustomerRecords
 *   `saved`: the details they keep in their account. `updates`: they agreed to hear about future pop-ups.
 */

/**
 * Everything one person has done, newest first, and other people who gave the same phone.
 * @param {Database} db @param {{ email: string, phone: string }} who @returns {Promise<CustomerRecords>}
 */
export async function recordsOf(db, who) {
  const email = await emailOf(db, who);
  const key = email ? emailKey(email) : "";
  const [orders, requests, signups, profiles] = await db.batch([
    db
      .prepare(
        `SELECT o.*, p.title AS popup_title, ${KEPT} AS kept,
           (o.paid_at IS NOT NULL OR EXISTS (SELECT 1 FROM order_events v WHERE v.order_id = o.id AND v.actor = ?2)) AS got_money,
           (SELECT string_agg(i.qty || ' × ' || i.name, ', ' ORDER BY i.line) FROM order_items i WHERE i.order_id = o.id) AS what
         FROM orders o LEFT JOIN popups p ON p.id = o.popup_id WHERE o.email_key = ?1 ORDER BY o.created_at DESC`,
      )
      .bind(key, PAID_AFTER_CANCEL),
    db.prepare(`SELECT r.* FROM custom_requests r WHERE r.email_key = ?1 ORDER BY r.created_at DESC`).bind(key),
    db
      .prepare(
        `SELECT e.*, w.title AS waitlist_title, i.id IS NOT NULL AS invited
         FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id
         LEFT JOIN priority_list i ON i.waitlist_entry_id = e.id AND i.popup_id = w.popup_id
         WHERE e.email_key = ?1 ORDER BY e.created_at DESC`,
      )
      .bind(key),
    db.prepare("SELECT * FROM account_profiles WHERE email_key = ?").bind(key),
  ]);
  const phones = JSON.stringify([
    ...new Set(
      [who, ...rowsOf(orders), ...rowsOf(requests), ...rowsOf(signups)].map((r) => text(r.phone)).filter(Boolean),
    ),
  ]);
  const [priority, samePhone] = await db.batch([
    db
      .prepare(
        `WITH ${OWNERS} SELECT p.* FROM priority_list p LEFT JOIN owners b ON b.phone = p.phone
         WHERE p.waitlist_entry_id IS NULL AND ((?1 <> '' AND p.email_key = ?1)
           OR (p.email = '' AND COALESCE(b.k, '') = ?1 AND p.phone IN (SELECT jsonb_array_elements_text(?2::jsonb))))
         ORDER BY p.created_at DESC`,
      )
      .bind(key, phones),
    db
      .prepare(
        `WITH ${OWNERS}, seen AS (${SEEN}) SELECT ${latest("id")}, ${latest("name")} FROM seen
         WHERE phone IN (SELECT jsonb_array_elements_text(?2::jsonb)) AND ?1 <> '' AND k <> ?1
           AND k NOT IN (SELECT jsonb_array_elements_text(?2::jsonb))
         GROUP BY k HAVING COUNT(id) > 0 ORDER BY MAX(at) DESC LIMIT 10`,
      )
      .bind(key, phones),
  ]);
  const contact = (/** @type {Record<string, unknown>} */ r) => ({
    name: text(r.name),
    email: text(r.email),
    phone: text(r.phone),
  });
  const profile = rowsOf(profiles)[0];
  return {
    saved: profile ? { ...contact(profile), at: text(profile.updated_at) } : null,
    updates:
      rowsOf(profiles).some((r) => r.updates === 1) ||
      rowsOf(signups).some((r) => r.updates === 1 && r.confirmed_at !== null),
    orders: rowsOf(orders).map((r) => {
      const closedReason = r.closed_reason === "no_show" ? "no_show" : null;
      const standing = standingOf({ status: /** @type {Status} */ (text(r.status)), closedReason });
      return {
        ...contact(r),
        id: text(r.id),
        kind: r.kind === "custom" || r.kind === "popup" ? r.kind : "menu",
        standing: isStanding(standing) ? standing : "cancelled",
        at: text(r.created_at),
        day: text(r.pickup_date),
        what: text(r.what),
        totalSen: num(r.total_sen),
        kept: r.kept === 1,
        refundOwed: standing === "cancelled" && r.got_money === 1 && !r.refunded_at,
        popupTitle: nullable(r.popup_title),
        note: text(r.admin_note),
      };
    }),
    requests: rowsOf(requests).map((r) => ({
      ...contact(r),
      id: text(r.id),
      status: text(r.status),
      at: text(r.created_at),
      wantedDate: text(r.wanted_date),
      design: text(r.design),
    })),
    signups: rowsOf(signups).map((r) => ({
      ...contact(r),
      id: text(r.id),
      at: text(r.created_at),
      waitlist: text(r.waitlist_title),
      confirmed: r.confirmed_at !== null,
      invited: r.invited === 1,
      declined: r.declined_at !== null,
      pick: num(r.pick),
      note: text(r.note),
    })),
    priority: rowsOf(priority).map((r) => ({
      ...contact(r),
      id: text(r.id),
      at: text(r.created_at),
      position: num(r.position),
      note: text(r.note),
    })),
    samePhone: rowsOf(samePhone).map((r) => ({ id: text(r.id), name: text(r.name) })),
  };
}

/**
 * The email a person is kept under. Someone known only by phone is whoever proved it theirs, as in the list.
 * @param {Database} db @param {{ email: string, phone: string }} who
 */
export const emailOf = async (db, who) => who.email || emailOfPhone(db, who.phone);

/** The email behind a phone, as OWNERS finds it: "" if none, or more than one. @param {Database} db @param {string} phone */
async function emailOfPhone(db, phone) {
  if (!phone) return "";
  const email = await db
    .prepare(
      `WITH ${OWNERS} SELECT known.email FROM (
         SELECT e.email, e.email_key, e.created_at FROM waitlist_entries e WHERE e.phone = ?1 AND e.confirmed_at IS NOT NULL
         UNION ALL SELECT o.email, o.email_key, o.created_at FROM orders o WHERE o.phone = ?1 AND ${KEPT}
       ) AS known JOIN owners b ON b.phone = ?1 AND b.k = known.email_key ORDER BY known.created_at DESC LIMIT 1`,
    )
    .bind(phone)
    .first("email");
  return text(email);
}
