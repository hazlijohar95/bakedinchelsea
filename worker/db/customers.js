// @ts-check
// The people behind orders, passes, requests, waitlist signups and the priority list. There is no table of customers:
// each record carries its own contact details, and one person is every record with the same email address, read the way
// emailKey reads it. A phone doesn't join two people, since families share one; it only joins a priority-list entry
// written down without an email. Records the retention job has blanked belong to nobody.

import { CONFIRMED, isStanding, PAID_AFTER_CANCEL, standingOf } from "../domain/order.js";
import { emailKey } from "../domain/popup.js";
import { nullable, num, rowsOf, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../domain/order.js").Status} Status */

/** Money Marina has and keeps: a booking paid for, or a cake nobody came for. */
export const KEPT = `(o.status IN (${CONFIRMED.map((s) => `'${s}'`).join(", ")}) OR o.closed_reason = 'no_show')`;

/** emailKey() in SQL, for the tables that store only the address. @param {string} email  A column. */
export function emailKeySql(email) {
  const part = (/** @type {number} */ n) => `split_part(lower(trim(${email})), '@', ${n})`;
  const base = `split_part(${part(1)}, '+', 1)`;
  return `CASE WHEN ${part(2)} IN ('gmail.com', 'googlemail.com') THEN replace(${base}, '.', '') || '@gmail.com' ELSE ${base} || '@' || ${part(2)} END`;
}

/**
 * Every record that names someone, one row each, by their key: the email's, or the phone for an entry without one.
 * `sure` ones were paid for, confirmed by email, or written down by Marina; anyone can make the others.
 */
const SEEN = `
  SELECT ${emailKeySql("o.email")} AS k, o.id, o.created_at AS at, o.name, o.email, o.phone,
    CASE WHEN o.kind <> 'popup' AND ${KEPT} THEN 1 ELSE 0 END AS cakes,
    CASE WHEN o.kind = 'popup' AND ${KEPT} THEN 1 ELSE 0 END AS passes,
    CASE WHEN ${KEPT} THEN o.total_sen ELSE 0 END AS spent, 0 AS requests, 0 AS waitlist, 0 AS priority,
    CASE WHEN ${KEPT} THEN 1 ELSE 0 END AS sure
  FROM orders o WHERE o.email <> ''
  UNION ALL
  SELECT ${emailKeySql("r.email")}, r.id, r.created_at, r.name, r.email, r.phone, 0, 0, 0, 1, 0, 0, 0
  FROM custom_requests r WHERE r.email <> ''
  UNION ALL
  SELECT e.email_key, e.id, e.created_at, e.name, e.email, e.phone, 0, 0, 0, 0, 1, 0,
    CASE WHEN e.confirmed_at IS NOT NULL THEN 1 ELSE 0 END FROM waitlist_entries e
  UNION ALL
  SELECT CASE WHEN p.email <> '' THEN p.email_key ELSE COALESCE(
      (SELECT e.email_key FROM waitlist_entries e WHERE e.phone = p.phone ORDER BY e.created_at DESC LIMIT 1),
      b.k, p.phone) END,
    p.id, p.created_at, p.name, p.email, p.phone, 0, 0, 0, 0, 0, 1, 1
  FROM priority_list p LEFT JOIN buyers b ON b.phone = p.phone WHERE p.waitlist_entry_id IS NULL`;

/**
 * Who last ordered with each phone on the priority list, read in one pass over the orders: looked up entry by entry,
 * it would read them all again for each.
 */
const BUYERS = `buyers AS MATERIALIZED (
  SELECT DISTINCT ON (o.phone) o.phone, ${emailKeySql("o.email")} AS k FROM orders o
  WHERE o.email <> '' AND o.phone IN (SELECT phone FROM priority_list WHERE email = '')
  ORDER BY o.phone, o.created_at DESC)`;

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
 */

/** A person's details as their latest record has them, where SEEN is grouped by person. @param {string} column */
const latest = (column) => `(array_agg(${column} ORDER BY at DESC))[1] AS ${column}`;
/** The same, from a sure record where there is one. @param {string} column */
const surest = (column) => `(array_agg(${column} ORDER BY (${column} <> '') DESC, sure DESC, at DESC))[1] AS ${column}`;

/** @typedef {"all" | "regulars" | "waitlist"} CustomerFilter */

/** @type {Record<CustomerFilter, string>} */
const HAVING = {
  all: "true",
  regulars: "SUM(cakes) + SUM(passes) >= 2",
  waitlist: "SUM(waitlist) > 0",
};

/**
 * People, the most recently heard from first. A search matches any name, email or phone they have used, and a
 * Malaysian number typed as 012… finds the +6012… it is stored as. `strpos` rather than LIKE,
 * so a search for "50%" means those characters.
 * @param {Database} db @param {{ filter: CustomerFilter, query: string, limit: number, offset: number }} p
 * @returns {Promise<{ customers: Customer[], total: number }>}
 */
export async function listCustomers(db, { filter, query, limit, offset }) {
  const words = query.trim().toLowerCase();
  const digits = words.replace(/[\s()+-]/g, "");
  const phone = /^\d{4,}$/.test(digits) ? digits.replace(/^0/, "") : "";
  const people = `WITH ${BUYERS}, seen AS (${SEEN}),
    people AS (
      SELECT k, ${latest("id")}, MAX(at) AS last_at, ${surest("name")}, ${surest("email")}, ${surest("phone")}, SUM(cakes) AS cakes, SUM(passes) AS passes,
        SUM(spent) AS spent, SUM(requests) AS requests, SUM(waitlist) AS waitlist, SUM(priority) AS priority
      FROM seen
      WHERE ?1 = '' OR k IN (SELECT k FROM seen WHERE strpos(lower(name), ?1) > 0 OR strpos(lower(email), ?1) > 0
        OR (?2 <> '' AND strpos(phone, ?2) > 0))
      GROUP BY k HAVING ${HAVING[filter]})`;
  const [page, count] = await db.batch([
    db
      .prepare(`${people} SELECT * FROM people ORDER BY last_at DESC, k LIMIT ?3 OFFSET ?4`)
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
    })),
    total: num(rowsOf(count)[0]?.n),
  };
}

/**
 * Whose record this is: the name and contact details on the order, pass, request, signup or priority-list entry with
 * this id. Null when there is none, or its details have been removed.
 * @param {Database} db @param {string} id
 * @returns {Promise<{ name: string, email: string, phone: string } | null>}
 */
export async function contactOf(db, id) {
  const row = await db
    .prepare(
      `SELECT name, email, phone FROM orders WHERE id = ?1
       UNION ALL SELECT name, email, phone FROM custom_requests WHERE id = ?1
       UNION ALL SELECT name, email, phone FROM waitlist_entries WHERE id = ?1
       UNION ALL SELECT name, email, phone FROM priority_list WHERE id = ?1 AND waitlist_entry_id IS NULL LIMIT 1`,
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
  // Someone known only by phone is whoever last used it, as in the list.
  const email = who.email || (await emailOfPhone(db, who.phone));
  const key = email ? emailKey(email) : "";
  const mine = (/** @type {string} */ column) => `(?1 <> '' AND ${column} <> '' AND ${emailKeySql(column)} = ?1)`;
  const [orders, requests, signups, profiles] = await db.batch([
    db
      .prepare(
        `SELECT o.*, p.title AS popup_title, ${KEPT} AS kept,
           (o.paid_at IS NOT NULL OR EXISTS (SELECT 1 FROM order_events v WHERE v.order_id = o.id AND v.actor = ?2)) AS got_money,
           (SELECT string_agg(i.qty || ' × ' || i.name, ', ' ORDER BY i.line) FROM order_items i WHERE i.order_id = o.id) AS what
         FROM orders o LEFT JOIN popups p ON p.id = o.popup_id WHERE ${mine("o.email")} ORDER BY o.created_at DESC`,
      )
      .bind(key, PAID_AFTER_CANCEL),
    db.prepare(`SELECT r.* FROM custom_requests r WHERE ${mine("r.email")} ORDER BY r.created_at DESC`).bind(key),
    db
      .prepare(
        `SELECT e.*, w.title AS waitlist_title, i.id IS NOT NULL AS invited
         FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id
         LEFT JOIN priority_list i ON i.waitlist_entry_id = e.id AND i.popup_id = w.popup_id
         WHERE ?1 <> '' AND e.email_key = ?1 ORDER BY e.created_at DESC`,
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
        `SELECT * FROM priority_list WHERE waitlist_entry_id IS NULL AND ((?1 <> '' AND email_key = ?1)
           OR (email = '' AND phone IN (SELECT jsonb_array_elements_text(?2::jsonb)))) ORDER BY created_at DESC`,
      )
      .bind(key, phones),
    db
      .prepare(
        `WITH ${BUYERS}, seen AS (${SEEN}) SELECT ${latest("id")}, ${latest("name")} FROM seen
         WHERE phone IN (SELECT jsonb_array_elements_text(?2::jsonb)) AND ?1 <> '' AND k <> ?1
           AND k NOT IN (SELECT jsonb_array_elements_text(?2::jsonb))
         GROUP BY k ORDER BY MAX(at) DESC LIMIT 10`,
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
    updates: [...rowsOf(profiles), ...rowsOf(signups)].some((r) => r.updates === 1),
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

/** The email last used with a phone, "" if none. The waitlist comes first, as in the list. @param {Database} db @param {string} phone */
async function emailOfPhone(db, phone) {
  if (!phone) return "";
  const email = await db
    .prepare(
      `SELECT email FROM (
         SELECT email, 0 AS after, created_at FROM waitlist_entries WHERE phone = ?1
         UNION ALL SELECT email, 1, created_at FROM orders WHERE phone = ?1 AND email <> ''
       ) ORDER BY after, created_at DESC LIMIT 1`,
    )
    .bind(phone)
    .first("email");
  return text(email);
}
