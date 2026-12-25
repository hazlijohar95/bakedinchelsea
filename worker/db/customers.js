// @ts-check
// The people behind orders, passes, requests, waitlist signups and the priority list. There is no table of customers:
// each record carries its own contact details, and one person is every record with the same email address, read the way
// emailKey reads it. A phone doesn't join two people, since families share one; it only joins a priority-list entry
// written down without an email. Records the retention job has blanked belong to nobody.

import { CONFIRMED, isStanding, PAID_AFTER_CANCEL, standingOf } from "../domain/order.js";
import { emailKey } from "../domain/popup.js";
import { nullable, num, rowsOf, text } from "./rows.js";

/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../domain/order.js").Status} Status */

/** Money Marina has and keeps: a booking paid for, or a cake nobody came for. */
const KEPT = `(o.status IN (${CONFIRMED.map((s) => `'${s}'`).join(", ")}) OR o.closed_reason = 'no_show')`;

/** emailKey() in SQL, for the tables that store only the address. @param {string} email  A column. */
export function emailKeySql(email) {
  const at = `instr(lower(trim(${email})), '@')`;
  const local = `substr(lower(trim(${email})), 1, ${at} - 1)`;
  const base = `CASE WHEN instr(${local}, '+') > 0 THEN substr(${local}, 1, instr(${local}, '+') - 1) ELSE ${local} END`;
  const domain = `substr(lower(trim(${email})), ${at} + 1)`;
  return `CASE WHEN ${domain} IN ('gmail.com', 'googlemail.com') THEN replace(${base}, '.', '') || '@gmail.com' ELSE ${base} || '@' || ${domain} END`;
}

/** Every record that names someone, one row each, by their key: the email's, or the phone for an entry without one. */
const SEEN = `
  SELECT ${emailKeySql("o.email")} AS k, o.id, o.created_at AS at, o.name, o.email, o.phone,
    CASE WHEN o.kind <> 'popup' AND ${KEPT} THEN 1 ELSE 0 END AS cakes,
    CASE WHEN o.kind = 'popup' AND ${KEPT} THEN 1 ELSE 0 END AS passes,
    CASE WHEN ${KEPT} THEN o.total_sen ELSE 0 END AS spent, 0 AS requests, 0 AS waitlist, 0 AS priority
  FROM orders o WHERE o.email <> ''
  UNION ALL
  SELECT ${emailKeySql("r.email")}, r.id, r.created_at, r.name, r.email, r.phone, 0, 0, 0, 1, 0, 0
  FROM custom_requests r WHERE r.email <> ''
  UNION ALL
  SELECT e.email_key, e.id, e.created_at, e.name, e.email, e.phone, 0, 0, 0, 0, 1, 0 FROM waitlist_entries e
  UNION ALL
  SELECT CASE WHEN p.email <> '' THEN p.email_key ELSE COALESCE(
      (SELECT e.email_key FROM waitlist_entries e WHERE e.phone = p.phone ORDER BY e.created_at DESC LIMIT 1),
      b.k, p.phone) END,
    p.id, p.created_at, p.name, p.email, p.phone, 0, 0, 0, 0, 0, 1
  FROM priority_list p LEFT JOIN buyers b ON b.phone = p.phone WHERE p.waitlist_entry_id IS NULL`;

/**
 * Who last ordered with each phone on the priority list, read in one pass over the orders: looked up entry by entry,
 * it would read them all again for each. SQLite takes `email` from the row MAX() picks.
 */
const BUYERS = `buyers AS MATERIALIZED (
  SELECT phone, ${emailKeySql("email")} AS k FROM (
    SELECT o.phone, o.email, MAX(o.created_at) FROM orders o
    WHERE o.email <> '' AND o.phone IN (SELECT phone FROM priority_list WHERE email = '') GROUP BY o.phone))`;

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

/** @typedef {"all" | "regulars" | "waitlist"} CustomerFilter */

/** @type {Record<CustomerFilter, string>} */
const HAVING = {
  all: "1",
  regulars: "SUM(cakes) + SUM(passes) >= 2",
  waitlist: "SUM(waitlist) > 0",
};

/**
 * People, the most recently heard from first. A search matches any name, email or phone they have used, and a
 * Malaysian number typed as 012… finds the +6012… it is stored as. `instr` rather than LIKE, whose patterns D1 caps
 * at 50 bytes: shorter than some email addresses.
 * @param {D1Database} db @param {{ filter: CustomerFilter, query: string, limit: number, offset: number }} p
 * @returns {Promise<{ customers: Customer[], total: number }>}
 */
export async function listCustomers(db, { filter, query, limit, offset }) {
  const words = query.trim().toLowerCase();
  const digits = words.replace(/[\s()+-]/g, "");
  const phone = /^\d{4,}$/.test(digits) ? digits.replace(/^0/, "") : "";
  const people = `WITH ${BUYERS}, seen AS (${SEEN}),
    people AS (
      SELECT k, id, MAX(at) AS last_at, name, email, phone, SUM(cakes) AS cakes, SUM(passes) AS passes,
        SUM(spent) AS spent, SUM(requests) AS requests, SUM(waitlist) AS waitlist, SUM(priority) AS priority
      FROM seen
      WHERE ?1 = '' OR k IN (SELECT k FROM seen WHERE instr(lower(name), ?1) > 0 OR instr(lower(email), ?1) > 0
        OR (?2 <> '' AND instr(phone, ?2) > 0))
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
 * @param {D1Database} db @param {string} id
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
 *   priority: CustomerPriority[], samePhone: { id: string, name: string }[] }} CustomerRecords
 */

/**
 * Everything one person has done, newest first, and other people who gave the same phone.
 * @param {D1Database} db @param {{ email: string, phone: string }} who @returns {Promise<CustomerRecords>}
 */
export async function recordsOf(db, who) {
  // Someone known only by phone is whoever last used it, as in the list.
  const email = who.email || (await emailOfPhone(db, who.phone));
  const key = email ? emailKey(email) : "";
  const mine = (/** @type {string} */ column) => `(?1 <> '' AND ${column} <> '' AND ${emailKeySql(column)} = ?1)`;
  const [orders, requests, signups] = await db.batch([
    db
      .prepare(
        `SELECT o.*, p.title AS popup_title, ${KEPT} AS kept,
           (o.paid_at IS NOT NULL OR EXISTS (SELECT 1 FROM order_events v WHERE v.order_id = o.id AND v.actor = ?2)) AS got_money,
           (SELECT group_concat(i.qty || ' × ' || i.name, ', ') FROM order_items i WHERE i.order_id = o.id) AS what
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
           OR (email = '' AND phone IN (SELECT value FROM json_each(?2)))) ORDER BY created_at DESC`,
      )
      .bind(key, phones),
    db
      .prepare(
        `WITH ${BUYERS}, seen AS (${SEEN}) SELECT id, name, MAX(at) FROM seen
         WHERE phone IN (SELECT value FROM json_each(?2)) AND ?1 <> '' AND k <> ?1 AND k NOT IN (SELECT value FROM json_each(?2))
         GROUP BY k ORDER BY MAX(at) DESC LIMIT 10`,
      )
      .bind(key, phones),
  ]);
  const contact = (/** @type {Record<string, unknown>} */ r) => ({
    name: text(r.name),
    email: text(r.email),
    phone: text(r.phone),
  });
  return {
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

/** The email last used with a phone, "" if none. The waitlist comes first, as in the list. @param {D1Database} db @param {string} phone */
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
