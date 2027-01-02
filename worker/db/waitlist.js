// @ts-check
// The waitlist. Signups are one table; an invitation is a priority_list row naming the signup, so the
// pop-up's guarded checkout is what decides who gets slices. See docs/waitlist.md.

import { CONFIRMED, newAccessKey, randomCode } from "../domain/order.js";
import { emailKey, mailbox } from "../domain/popup.js";
import { hearsNews } from "./accounts.js";
import { sendable } from "./ledger.js";
import { holding, record, releasedTo } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../domain/waitlist.js").Signup} Signup */
/** @typedef {import("../domain/waitlist.js").Been} Been */
/** @typedef {import("../domain/order.js").Status} Status */

/** @param {unknown} v */
const text = (v) => (typeof v === "string" ? v : "");
/** @param {unknown} v */
const nullable = (v) => (typeof v === "string" ? v : null);
/** @param {unknown} v */
const num = (v) => (typeof v === "number" ? v : 0);

/** @param {unknown} v @returns {string[]} */
function names(v) {
  try {
    const parsed = JSON.parse(text(v));
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** @param {Record<string, unknown>} r @returns {Waitlist} */
const toWaitlist = (r) => ({
  id: text(r.id),
  title: text(r.title),
  opensAt: text(r.opens_at),
  closesAt: text(r.closes_at),
  limit: typeof r.entry_limit === "number" ? r.entry_limit : null,
  popupId: nullable(r.popup_id),
  flavours: names(r.flavours),
  createdAt: text(r.created_at),
  updatedAt: text(r.updated_at),
});

/** Every waitlist, newest first. @param {Database} db */
export async function listWaitlists(db) {
  const { results } = await db.prepare("SELECT * FROM waitlists ORDER BY instant(opens_at) DESC").all();
  return results.map(toWaitlist);
}

/** The waitlist a signup is on, or null. @param {Database} db @param {string} id */
export async function waitlistOfEntry(db, id) {
  const row = await db.prepare("SELECT waitlist_id FROM waitlist_entries WHERE id = ?").bind(id).first();
  return typeof row?.waitlist_id === "string" ? row.waitlist_id : null;
}

/** @param {Database} db @param {string} id */
export async function getWaitlist(db, id) {
  const row = await db.prepare("SELECT * FROM waitlists WHERE id = ?").bind(id).first();
  return row ? toWaitlist(row) : null;
}

/** The waitlist open last by `?1`, or failing that the next to open. @param {"*" | "id"} columns */
const CURRENT = (columns) => `SELECT ${columns} FROM waitlists
  ORDER BY instant(opens_at) <= instant(?1) DESC, abs(EXTRACT(EPOCH FROM instant(opens_at) - instant(?1))) LIMIT 1`;

/**
 * The waitlist the public page shows: the latest one that has opened, or failing that the next to open. A waitlist
 * made for the drop after keeps the current one on the page until it opens itself.
 * @param {Database} db @param {Date} now
 */
export async function currentWaitlist(db, now) {
  const row = await db.prepare(CURRENT("*")).bind(now.toISOString()).first();
  return row ? toWaitlist(row) : null;
}

/**
 * The waitlist a pop-up's page speaks of: its own, while /waitlist shows it, and once it has closed, even when a later
 * one has taken that page. Never one still to close that /waitlist doesn't show, since nobody could join it there.
 * @param {Database} db @param {string} popupId @param {Date} now
 */
export async function waitlistOfPopup(db, popupId, now) {
  const row = await db
    .prepare(
      `SELECT * FROM waitlists w
       WHERE w.popup_id = ?2 AND (instant(w.closes_at) <= instant(?1) OR w.id = (${CURRENT("id")}))
       ORDER BY instant(w.opens_at) DESC LIMIT 1`,
    )
    .bind(now.toISOString(), popupId)
    .first();
  return row ? toWaitlist(row) : null;
}

/**
 * The waitlists that invite to a published pop-up still to end, latest first, with how many joined, how many of those
 * in the last day, and how many are invited. Found through the pop-up, so Today needs no trip to learn which one.
 * @param {Database} db @param {Date} now
 * @returns {Promise<(Waitlist & { total: number, lastDay: number, invited: number })[]>}
 */
export async function waitlistsForComingPopups(db, now) {
  const { results } = await db
    .prepare(
      `SELECT w.*,
         (SELECT COUNT(*) FROM waitlist_entries e WHERE e.waitlist_id = w.id) AS total,
         (SELECT COUNT(*) FROM waitlist_entries e WHERE e.waitlist_id = w.id AND instant(e.created_at) > instant(?2)) AS last_day,
         (SELECT COUNT(*) FROM priority_list i JOIN waitlist_entries e ON e.id = i.waitlist_entry_id
          WHERE e.waitlist_id = w.id AND i.popup_id = w.popup_id) AS invited
       FROM waitlists w JOIN popups p ON p.id = w.popup_id
       WHERE p.status = 'published' AND instant(p.ends_at) > instant(?1)
       ORDER BY instant(w.opens_at) DESC`,
    )
    .bind(now.toISOString(), new Date(now.getTime() - 24 * 60 * 60_000).toISOString())
    .all();
  return results.map((r) => ({
    ...toWaitlist(r),
    total: num(r.total),
    lastDay: num(r.last_day),
    invited: num(r.invited),
  }));
}

/** @typedef {{ title: string, opensAt: string, closesAt: string, limit: number | null, popupId: string | null, flavours: string[] }} WaitlistFields */

/**
 * The waitlist whose invitations are for this pop-up, with when it's open, how many are on it and how many are invited.
 * @param {Database} db @param {string} popupId
 */
export async function waitlistForPopup(db, popupId) {
  const row = await db
    .prepare(
      `SELECT w.id, w.title, w.opens_at, w.closes_at, (SELECT COUNT(*) FROM waitlist_entries e WHERE e.waitlist_id = w.id) AS total,
         (SELECT COUNT(*) FROM priority_list i JOIN waitlist_entries e ON e.id = i.waitlist_entry_id
          WHERE e.waitlist_id = w.id AND i.popup_id = ?1) AS invited
       FROM waitlists w WHERE w.popup_id = ?1 ORDER BY instant(w.opens_at) DESC LIMIT 1`,
    )
    .bind(popupId)
    .first();
  return row
    ? {
        id: text(row.id),
        title: text(row.title),
        opensAt: text(row.opens_at),
        closesAt: text(row.closes_at),
        total: num(row.total),
        invited: num(row.invited),
      }
    : null;
}

/** A new waitlist. Returns false if the id is taken. @param {Database} db @param {string} id @param {WaitlistFields} f @param {Date} now */
export async function insertWaitlist(db, id, f, now) {
  const at = now.toISOString();
  const { meta } = await db
    .prepare(
      `INSERT INTO waitlists (id, title, opens_at, closes_at, popup_id, flavours, created_at, updated_at, entry_limit)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8 WHERE NOT EXISTS (SELECT 1 FROM waitlists WHERE id = ?1)`,
    )
    .bind(id, f.title, f.opensAt, f.closesAt, f.popupId, JSON.stringify(f.flavours), at, f.limit)
    .run();
  return meta.changes === 1;
}

/** @param {Database} db @param {string} id @param {WaitlistFields} f @param {Date} now */
export async function updateWaitlist(db, id, f, now) {
  const { meta } = await db
    .prepare(
      "UPDATE waitlists SET title = ?2, opens_at = ?3, closes_at = ?4, popup_id = ?5, flavours = ?6, updated_at = ?7, entry_limit = ?8 WHERE id = ?1",
    )
    .bind(id, f.title, f.opensAt, f.closesAt, f.popupId, JSON.stringify(f.flavours), now.toISOString(), f.limit)
    .run();
  return meta.changes === 1;
}

/** Closes waitlist `?1` at `?2`, which is now, if it's open. Everything that asks whether it's open reads that time. */
const CLOSE = `UPDATE waitlists SET closes_at = ?2, updated_at = ?2
  WHERE id = ?1 AND instant(opens_at) <= instant(?2) AND instant(?2) < instant(closes_at)`;
/** People on waitlist `w`. */
const JOINED = "(SELECT COUNT(*) FROM waitlist_entries c WHERE c.waitlist_id = w.id)";

/** Close a waitlist now. Returns whether this did it. @param {Database} db @param {string} id @param {Date} now */
export async function closeWaitlistNow(db, id, now) {
  const { meta } = await db.prepare(CLOSE).bind(id, now.toISOString()).run();
  return meta.changes === 1;
}

/** Signups so far, for the page's count. @param {Database} db @param {string} waitlistId */
export async function countEntries(db, waitlistId) {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM waitlist_entries WHERE waitlist_id = ?")
    .bind(waitlistId)
    .first();
  return num(row?.n);
}

/**
 * The cakes on the menu, for the flavour question: their names when Marina hasn't set her own list, and their slugs,
 * which say how each is drawn.
 * @param {Database} db
 */
export async function menuCakes(db) {
  const { results } = await db.prepare("SELECT slug, name FROM products WHERE active = 1 ORDER BY sort, name").all();
  return results.map((r) => ({ slug: text(r.slug), name: text(r.name) }));
}

/**
 * @typedef {object} Joined  The signup as it stands after a join, whether it was new or already there.
 * @property {string} id
 * @property {string} code
 * @property {string} accessKey
 * @property {string} name
 * @property {string} email
 * @property {string} phone
 * @property {boolean} created  False when this email had already joined.
 * @property {boolean} confirmed
 * @property {boolean} filled  This one filled the waitlist, which closed it.
 */

/** Postgres's code for a second row with a value that must be the only one. */
const UNIQUE_VIOLATION = "23505";

/**
 * Add a signup, only while the waitlist is open: the window is checked inside the statement, so nothing lands after
 * the close. The one that reaches the waitlist's limit closes it in the same transaction. Joining again with the same
 * email changes the answers only with proof: `link`, the signup's id and secret from an email we sent there, which also
 * confirms the address. Until the address is confirmed the same phone will do, so a slip can be put right at once.
 * Anyone else's attempt changes nothing. A share code from the same person, by email or phone, doesn't count as a
 * referral. Returns null when the waitlist isn't open.
 * @param {Database} db @param {string} waitlistId @param {Signup} s @param {string | null} clientKey @param {Date} now
 * @param {{ id: string, key: string }} [link]
 * @returns {Promise<Joined | null>}
 */
export async function joinWaitlist(db, waitlistId, s, clientKey, now, link = { id: "", key: "" }) {
  const at = now.toISOString();
  const id = crypto.randomUUID();
  const insert = (/** @type {string} */ code) =>
    db
      .prepare(
        `INSERT INTO waitlist_entries (id, waitlist_id, code, access_key, name, email, email_key, phone, been, flavours,
           slices, why, source, updates, referred_by, landing, client_key, created_at, updated_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
           (SELECT r.id FROM waitlist_entries r WHERE r.waitlist_id = ?2 AND r.code = ?15 AND r.email_key <> ?7 AND r.phone <> ?8),
           ?16, ?17, ?18, ?18
         FROM waitlists w
         WHERE w.id = ?2 AND instant(w.opens_at) <= instant(?18) AND instant(?18) < instant(w.closes_at)
           AND (w.entry_limit IS NULL OR ${JOINED} < w.entry_limit
             OR EXISTS (SELECT 1 FROM waitlist_entries c WHERE c.waitlist_id = w.id AND c.email_key = ?7))
         ON CONFLICT (waitlist_id, email_key) DO UPDATE SET name = excluded.name,
           been = CASE WHEN excluded.been = '' THEN waitlist_entries.been ELSE excluded.been END,
           flavours = excluded.flavours, slices = excluded.slices, why = excluded.why, source = excluded.source,
           updates = excluded.updates, updated_at = excluded.updated_at, phone = excluded.phone,
           confirmed_at = CASE WHEN waitlist_entries.id = ?19 AND waitlist_entries.access_key = ?20
             THEN COALESCE(waitlist_entries.confirmed_at, ?18) END
         WHERE (waitlist_entries.id = ?19 AND waitlist_entries.access_key = ?20)
           OR (waitlist_entries.phone = excluded.phone AND waitlist_entries.confirmed_at IS NULL)`,
      )
      .bind(
        id,
        waitlistId,
        code,
        newAccessKey(),
        s.name,
        s.email,
        s.emailKey,
        s.phone,
        s.been,
        JSON.stringify(s.flavours),
        s.slices,
        s.why,
        s.source,
        s.updates ? 1 : 0,
        s.ref,
        s.landing,
        clientKey,
        at,
        link.id,
        link.key,
      );
  const closeIfFull = db
    .prepare(`${CLOSE} AND entry_limit <= (SELECT COUNT(*) FROM waitlist_entries c WHERE c.waitlist_id = ?1)`)
    .bind(waitlistId, at);
  const run = () => db.batch([insert(randomCode(6)), closeIfFull]);
  const [, closed] = await run().catch((error) => {
    // A share code is 6 of 31 characters, so a clash is about one in a billion; one retry with a new code covers it.
    if (record(error).code !== UNIQUE_VIOLATION) throw error;
    return run();
  });
  const row = await db
    .prepare(
      `SELECT e.id, e.code, e.access_key, e.name, e.email, e.phone, e.confirmed_at FROM waitlist_entries e
       JOIN waitlists w ON w.id = e.waitlist_id
       WHERE e.waitlist_id = ?1 AND e.email_key = ?2
         AND (e.id = ?3 OR (instant(w.opens_at) <= instant(?4) AND instant(?4) < instant(w.closes_at)))`,
    )
    .bind(waitlistId, s.emailKey, id, at)
    .first();
  if (!row) return null;
  return {
    id: text(row.id),
    code: text(row.code),
    accessKey: text(row.access_key),
    name: text(row.name),
    email: text(row.email),
    phone: text(row.phone),
    created: row.id === id,
    confirmed: row.confirmed_at !== null,
    filled: closed?.meta.changes === 1,
  };
}

/**
 * What someone answered, for the form that changes it, or null. It takes the proof that changing them does
 * (joinWaitlist): the signup's id and secret, from an email we sent or their account.
 * @param {Database} db @param {string} waitlistId @param {{ id: string, key: string }} link
 */
export async function answersOf(db, waitlistId, link) {
  const row = await db
    .prepare(
      `SELECT name, email, phone, flavours, slices, why, source, updates FROM waitlist_entries
       WHERE waitlist_id = ?1 AND id = ?2 AND access_key = ?3`,
    )
    .bind(waitlistId, link.id, link.key)
    .first();
  if (!row) return null;
  return {
    name: text(row.name),
    email: text(row.email),
    phone: text(row.phone),
    flavours: names(row.flavours),
    slices: num(row.slices),
    why: text(row.why),
    source: text(row.source),
    updates: num(row.updates) === 1,
  };
}

/** A signup by id, with what its links need. @param {Database} db @param {string} id */
export async function entryKeys(db, id) {
  const row = await db
    .prepare(
      `SELECT e.id, e.waitlist_id, e.code, e.access_key, e.name, e.email, e.phone, e.confirmed_at,
         e.pick, w.popup_id, i.popup_id AS invite_popup_id, i.opened_at AS invite_opened_at
       FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id
       LEFT JOIN priority_list i ON i.waitlist_entry_id = e.id WHERE e.id = ?`,
    )
    .bind(id)
    .first();
  if (!row) return null;
  return {
    id: text(row.id),
    waitlistId: text(row.waitlist_id),
    code: text(row.code),
    accessKey: text(row.access_key),
    name: text(row.name),
    email: text(row.email),
    phone: text(row.phone),
    confirmed: row.confirmed_at !== null,
    /** The pop-up their waitlist is for, unless Marina has set them aside. */
    popupId: num(row.pick) === -1 ? null : nullable(row.popup_id),
    invitePopupId: nullable(row.invite_popup_id),
    /** They may order already, without waiting for early access. */
    inviteOpen: row.invite_opened_at !== null,
  };
}

/**
 * Their paid pass for a pop-up, if they have one, so opening the invitation again after paying leads to the pass rather
 * than to a second pre-order. The invitation's link proves only the email it was sent to, and this opens the pass, so
 * only a pass bought with that email counts: never one that merely has the same phone. A priority-list link also finds
 * the pass that used its place (`placeId`), whatever email it was bought with: the list's can be misread or missing.
 * @param {Database} db @param {{ email: string, placeId: string | null }} who @param {string} popupId
 * @returns {Promise<{ id: string, accessKey: string } | null>}
 */
export async function paidPassOf(db, who, popupId) {
  const row = await db
    .prepare(
      `SELECT o.id, o.access_key FROM orders o
       WHERE o.kind = 'popup' AND o.popup_id = ?1 AND o.status IN (${CONFIRMED.map((s) => `'${s}'`).join(", ")})
         AND ((?2 <> '' AND o.email_key = ?2) OR o.priority_id = ?3)
       ORDER BY o.created_at LIMIT 1`,
    )
    .bind(popupId, who.email && emailKey(who.email), who.placeId)
    .first();
  return row ? { id: text(row.id), accessKey: text(row.access_key) } : null;
}

/** Mark a signup's email confirmed, once. @param {Database} db @param {string} id @param {Date} now */
export async function confirmEntry(db, id, now) {
  await db
    .prepare("UPDATE waitlist_entries SET confirmed_at = ?2 WHERE id = ?1 AND confirmed_at IS NULL")
    .bind(id, now.toISOString())
    .run();
}

// ---- The admin's view ----

/**
 * A signup as the admin ranks it: its answers, what the data knows about it, and how far its invitation has got.
 * @typedef {object} Entry
 * @property {string} id
 * @property {string} code
 * @property {string} name
 * @property {string} email
 * @property {string} phone
 * @property {Been | ""} been  "" when they joined after the form stopped asking.
 * @property {string[]} flavours
 * @property {number} slices
 * @property {string} why
 * @property {string} source
 * @property {boolean} updates
 * @property {string | null} referredBy
 * @property {string} landing
 * @property {string | null} clientKey
 * @property {string | null} confirmedAt
 * @property {-1 | 0 | 1} pick
 * @property {string} note
 * @property {string | null} declinedAt
 * @property {string} createdAt
 * @property {boolean} priority  On the hand-written priority list, by the email they confirmed.
 * @property {number} stamps
 * @property {boolean} customer
 * @property {boolean} missed  On an earlier waitlist, and not invited from it.
 * @property {string[]} hints  What their phone or unconfirmed email suggests. Unproven, so it never adds to the score.
 * @property {number} referrals  Confirmed signups who joined by their link.
 * @property {string | null} invitedAt
 * @property {string | null} inviteId  The priority_list row that is their invitation.
 * @property {string | null} invitePopupId  The pop-up their invitation is for.
 * @property {string | null} openedAt  When Marina let them order without waiting for early access, or null.
 * @property {{ id: string, status: Status } | null} pass  Their holding pass for the waitlist's pop-up, if any.
 * @property {string | null} inviteSentAt  When its email went.
 * @property {boolean} inviteFailed  Its email has failed at least once.
 * @property {boolean} declineSent
 */

/** @param {Record<string, unknown>} r @returns {Entry} */
function toEntry(r) {
  const pick = num(r.pick);
  return {
    id: text(r.id),
    code: text(r.code),
    name: text(r.name),
    email: text(r.email),
    phone: text(r.phone),
    been: /** @type {Been | ""} */ (text(r.been)),
    flavours: names(r.flavours),
    slices: num(r.slices),
    why: text(r.why),
    source: text(r.source),
    updates: num(r.updates) === 1,
    referredBy: nullable(r.referred_by),
    landing: text(r.landing),
    clientKey: nullable(r.client_key),
    confirmedAt: nullable(r.confirmed_at),
    pick: pick === 1 ? 1 : pick === -1 ? -1 : 0,
    note: text(r.note),
    declinedAt: nullable(r.declined_at),
    createdAt: text(r.created_at),
    priority: num(r.on_priority) > 0,
    hints: [
      num(r.maybe_priority) && !num(r.on_priority) ? "May be on the priority list" : "",
      num(r.maybe_customer) && !num(r.customer) ? "May have ordered a cake" : "",
      num(r.maybe_pass) && !r.pass_id ? "May have pre-ordered" : "",
    ].filter(Boolean),
    stamps: num(r.stamps),
    customer: num(r.customer) > 0,
    missed: num(r.missed) > 0,
    referrals: num(r.referrals),
    invitedAt: nullable(r.invited_at),
    inviteId: nullable(r.invite_id),
    invitePopupId: nullable(r.invite_popup_id),
    openedAt: nullable(r.opened_at),
    pass: r.pass_id ? { id: text(r.pass_id), status: /** @type {Status} */ (text(r.pass_status)) } : null,
    inviteSentAt: nullable(r.invite_sent_at),
    inviteFailed: num(r.invite_failed) > 0,
    declineSent: num(r.decline_sent) > 0,
  };
}

/**
 * A pass (`o`) that is a signup's own (`e`): it was bought by the link sent to them when slices opened to everyone, or
 * it carries both their email and phone. Either alone could be typed by someone else, who would then stop their
 * invitation or reminder.
 */
const SAME_PERSON = `(${releasedTo("o", "e.id")} OR (o.email_key = e.email_key AND o.phone = e.phone))`;
/** The same, or a pass that used their invitation (`i`). */
const OWN_PASS = `((i.id IS NOT NULL AND o.priority_id = i.id) OR ${SAME_PERSON})`;
/** A hand-written place on the priority list (`p`) with their email. */
const LISTED = `p.waitlist_entry_id IS NULL AND p.email_key <> '' AND p.email_key = e.email_key`;

/**
 * Cakes paid for, by what a signup is matched on. Not tied to `e`, so Postgres reads the orders once and looks each
 * signup up in that; asked signup by signup, it read every order again for each, seconds for a few thousand.
 * @param {string} column
 */
const CAKE_BUYERS = (column) => `(SELECT ${column} FROM orders o WHERE o.kind <> 'popup' AND o.paid_at IS NOT NULL)`;

/**
 * Whoever missed out on a waitlist before `?3`: on it, not invited from it, with no pass for its pop-up, and not someone
 * Marina set aside. Not tied to `e`, for the same reason.
 */
const MISSED_OUT = `(SELECT b.email_key FROM waitlist_entries b
  JOIN waitlists w ON w.id = b.waitlist_id JOIN waitlists this ON this.id = ?3
  WHERE instant(w.opens_at) < instant(this.opens_at) AND b.pick <> -1
    AND NOT EXISTS (SELECT 1 FROM priority_list i WHERE i.waitlist_entry_id = b.id)
    AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.kind = 'popup' AND o.popup_id = w.popup_id AND ${holding("o")}
      AND o.email_key = b.email_key))`;

/**
 * Signups with everything ranking needs. `?1` now, `?2` the pop-up whose passes count as bought (may be null), `?3` the
 * waitlist.
 * What adds to the score needs the email it is known by to be confirmed: a typed phone or email could be anyone's. The
 * `maybe_` columns are the looser matches, for Marina to judge. An invitation to a pop-up the waitlist
 * no longer invites to (cancelled, so she chose another) doesn't count: they can be invited again.
 */
const ENTRY_SELECT = `SELECT e.*,
    (e.confirmed_at IS NOT NULL AND EXISTS (SELECT 1 FROM priority_list p WHERE ${LISTED})) AS on_priority,
    EXISTS (SELECT 1 FROM priority_list p WHERE (${LISTED})
      OR (p.waitlist_entry_id IS NULL AND p.phone <> '' AND p.phone = e.phone)) AS maybe_priority,
    (SELECT COUNT(DISTINCT o.popup_id) FROM orders o WHERE e.confirmed_at IS NOT NULL
      AND o.kind = 'popup' AND o.status = 'collected' AND o.email_key = e.email_key) AS stamps,
    (e.confirmed_at IS NOT NULL AND e.email IN ${CAKE_BUYERS("lower(o.email)")}) AS customer,
    (e.confirmed_at IS NOT NULL AND e.email_key IN ${MISSED_OUT}) AS missed,
    (e.email IN ${CAKE_BUYERS("lower(o.email)")} OR e.phone IN ${CAKE_BUYERS("o.phone")}) AS maybe_customer,
    EXISTS (SELECT 1 FROM orders o WHERE o.kind = 'popup' AND o.popup_id = ?2 AND ${holding("o")}
      AND (o.email_key = e.email_key OR o.phone = e.phone)) AS maybe_pass,
    (SELECT COUNT(*) FROM waitlist_entries r WHERE r.referred_by = e.id AND r.confirmed_at IS NOT NULL) AS referrals,
    i.id AS invite_id, i.created_at AS invited_at, i.popup_id AS invite_popup_id, i.opened_at,
    po.id AS pass_id, po.status AS pass_status,
    (SELECT MAX(n.sent_at) FROM notifications n WHERE n.kind = 'waitlist_invite' AND n.ref = e.id) AS invite_sent_at,
    EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_failed' AND n.ref = e.id
      AND starts_with(n.recipient, 'waitlist_invite~')) AS invite_failed,
    EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_regret' AND n.ref = e.id) AS decline_sent
  FROM waitlist_entries e
  LEFT JOIN priority_list i ON i.waitlist_entry_id = e.id AND i.popup_id = ?2
  LEFT JOIN orders po ON po.id = (
    SELECT o.id FROM orders o
    WHERE o.kind = 'popup' AND o.popup_id = ?2 AND ${holding("o")} AND ${OWN_PASS}
    ORDER BY o.status = 'pending_payment', o.created_at LIMIT 1)`;

/**
 * Every signup of a waitlist, unranked. Ranking happens in worker/domain/waitlist.js so the list, the invitations and
 * the export agree; a few thousand rows is one quick read.
 * @param {Database} db @param {Waitlist} w @param {Date} now
 */
export async function entriesOf(db, w, now) {
  const { results } = await db
    .prepare(`${ENTRY_SELECT} WHERE e.waitlist_id = ?3`)
    .bind(now.toISOString(), w.popupId, w.id)
    .all();
  return results.map(toEntry);
}

/**
 * Shortlist, set aside or clear a signup. Returns false when it's gone, or when it would set aside someone holding an
 * invitation to the waitlist's pop-up: they could still buy, from the bottom of her list.
 * @param {Database} db @param {string} waitlistId @param {string} id @param {-1 | 0 | 1} pick @param {Date} now
 */
export async function setPick(db, waitlistId, id, pick, now) {
  const { meta } = await db
    .prepare(
      `UPDATE waitlist_entries SET pick = ?3, updated_at = ?4 WHERE waitlist_id = ?1 AND id = ?2
         AND (?3 <> -1 OR NOT EXISTS (SELECT 1 FROM priority_list i JOIN waitlists w ON w.popup_id = i.popup_id
           WHERE i.waitlist_entry_id = ?2 AND w.id = ?1))`,
    )
    .bind(waitlistId, id, pick, now.toISOString())
    .run();
  return meta.changes === 1;
}

/** @param {Database} db @param {string} waitlistId @param {string} id @param {string} note @param {Date} now */
export async function setNote(db, waitlistId, id, note, now) {
  const { meta } = await db
    .prepare("UPDATE waitlist_entries SET note = ?3, updated_at = ?4 WHERE waitlist_id = ?1 AND id = ?2")
    .bind(waitlistId, id, note, now.toISOString())
    .run();
  return meta.changes === 1;
}

/** The emails about an invitation. Forgotten with it, so a new invitation is a new email. */
const INVITE_KINDS = "('waitlist_invite', 'waitlist_again', 'waitlist_turn', 'waitlist_nudge', 'waitlist_off')";

/**
 * Invite signups to a pop-up: each gets a priority-list place that counts only at that pop-up. A signup already
 * invited to it is left as it is, so a double tap invites nobody twice; an invitation to an earlier pop-up is
 * replaced, and a "not this time" that hasn't gone yet is dropped, or it would go once the waitlist moves to its next
 * pop-up. The link in their email is what uses it, so their phone, which nobody has checked, isn't copied. At most five
 * statements however many people.
 * `open`: they may order now, without waiting for early access. That includes anyone here already invited.
 * @param {Database} db @param {string} waitlistId @param {string[]} ids @param {string} popupId @param {Date} now
 * @param {{ open?: boolean }} [how]
 */
export async function inviteEntries(db, waitlistId, ids, popupId, now, { open = false } = {}) {
  if (!ids.length) return;
  const rows = JSON.stringify([...new Set(ids)].map((entry) => ({ entry, id: crypto.randomUUID() })));
  const chosen = `SELECT e.id FROM jsonb_array_elements(?1::jsonb) AS j (invite) JOIN waitlist_entries e ON e.id = j.invite ->> 'entry' WHERE e.waitlist_id = ?2`;
  await db.batch([
    db
      .prepare(`DELETE FROM priority_list WHERE waitlist_entry_id IN (${chosen}) AND popup_id IS DISTINCT FROM ?3`)
      .bind(rows, waitlistId, popupId),
    db
      .prepare(
        `DELETE FROM notifications WHERE kind IN ${INVITE_KINDS} AND ref IN (${chosen})
           AND NOT EXISTS (SELECT 1 FROM priority_list p WHERE p.waitlist_entry_id = notifications.ref)`,
      )
      .bind(rows, waitlistId),
    db
      .prepare(
        `INSERT INTO priority_list (id, position, name, phone, email, email_key, note, created_at, popup_id, waitlist_entry_id)
         SELECT j.invite ->> 'id', 0, e.name, '', e.email, e.email_key, '', ?3, ?4, e.id
         FROM jsonb_array_elements(?1::jsonb) AS j (invite) JOIN waitlist_entries e ON e.id = j.invite ->> 'entry'
         WHERE e.waitlist_id = ?2 AND NOT EXISTS (SELECT 1 FROM priority_list p WHERE p.waitlist_entry_id = e.id)`,
      )
      .bind(rows, waitlistId, now.toISOString(), popupId),
    ...(open
      ? [
          db
            .prepare(
              `UPDATE priority_list SET opened_at = ?3 WHERE opened_at IS NULL AND waitlist_entry_id IN (${chosen})`,
            )
            .bind(rows, waitlistId, now.toISOString()),
        ]
      : []),
    db
      .prepare(
        `UPDATE waitlist_entries SET declined_at = NULL WHERE declined_at IS NOT NULL AND id IN (${chosen})
           AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_regret' AND n.ref = waitlist_entries.id)`,
      )
      .bind(rows, waitlistId),
  ]);
}

/**
 * Take an invitation back, unless a pass is using it (paid, or still being paid). Once that pass is cancelled the
 * invitation would work again, so it can be taken back again. Returns whether they hold no
 * invitation now, so taking one back twice is fine. An email already sent stays sent.
 * @param {Database} db @param {string} entryId @param {Date} now
 */
export async function revokeInvite(db, entryId, now) {
  const [, , left] = await db.batch([
    db
      .prepare(
        `DELETE FROM priority_list WHERE waitlist_entry_id = ?2
           AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = priority_list.id AND ${holding("o")})`,
      )
      .bind(now.toISOString(), entryId),
    db
      .prepare(
        `DELETE FROM notifications WHERE kind IN ${INVITE_KINDS} AND ref = ?1
           AND NOT EXISTS (SELECT 1 FROM priority_list p WHERE p.waitlist_entry_id = ?1)`,
      )
      .bind(entryId),
    db.prepare("SELECT 1 AS held FROM priority_list WHERE waitlist_entry_id = ?1").bind(entryId),
  ]);
  return !left?.results.length;
}

/**
 * How many people hold an invitation to a pop-up that they haven't used. @param {Database} db
 * @param {string} waitlistId @param {string} popupId @param {Date} now
 */
export async function openInvitations(db, waitlistId, popupId, now) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM priority_list i JOIN waitlist_entries e ON e.id = i.waitlist_entry_id
       WHERE e.waitlist_id = ?2 AND i.popup_id = ?3
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = i.id AND ${holding("o")})`,
    )
    .bind(now.toISOString(), waitlistId, popupId)
    .first();
  return num(row?.n);
}

/**
 * Someone still to hear "not this time", with `e` the signup and `w` its waitlist: not invited to the waitlist's
 * pop-up, holding no pass for it, and not on the priority list, whose place is still good. `?1` is now.
 */
const LEFT_OUT = `NOT EXISTS (SELECT 1 FROM priority_list i WHERE i.waitlist_entry_id = e.id AND i.popup_id = w.popup_id)
  AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.kind = 'popup' AND o.popup_id = w.popup_id AND ${holding("o")}
    AND ${SAME_PERSON})
  AND NOT (e.confirmed_at IS NOT NULL AND EXISTS (SELECT 1 FROM priority_list p WHERE ${LISTED}))`;

/**
 * Mark everyone left out, and not told yet, to hear "not this time". The cron sends the emails.
 * @param {Database} db @param {string} waitlistId @param {Date} now
 */
export async function declineUninvited(db, waitlistId, now) {
  const { meta } = await db
    .prepare(
      `UPDATE waitlist_entries SET declined_at = ?1 WHERE id IN (
         SELECT e.id FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id
         WHERE e.waitlist_id = ?2 AND e.declined_at IS NULL AND ${LEFT_OUT})`,
    )
    .bind(now.toISOString(), waitlistId)
    .run();
  return meta.changes;
}

// ---- What the cron sends ----

/**
 * @typedef {object} Outgoing
 * @property {string} id
 * @property {string} waitlistId
 * @property {string} accessKey
 * @property {string} code
 * @property {string} name
 * @property {string} email  The mailbox itself, without a "+tag": their links open what is kept under it.
 * @property {string | null} popupId
 */

/** @param {Record<string, unknown>} r @returns {Outgoing} */
const toOutgoing = (r) => ({
  id: text(r.id),
  waitlistId: text(r.waitlist_id),
  accessKey: text(r.access_key),
  code: text(r.code),
  name: text(r.name),
  email: mailbox(text(r.email)),
  popupId: nullable(r.popup_id),
});

/**
 * Invitations to a pop-up whose email hasn't gone, oldest first. The caller decides whether they can be used yet.
 * `openOnly`: early access hasn't opened, so only those who may order already.
 * @param {Database} db @param {string} popupId @param {Date} now @param {number} limit @param {{ openOnly: boolean }} who
 */
export async function invitesToSend(db, popupId, now, limit, { openOnly }) {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.waitlist_id, e.access_key, e.code, e.name, e.email, i.popup_id
       FROM priority_list i JOIN waitlist_entries e ON e.id = i.waitlist_entry_id
       WHERE i.popup_id = ?2 AND e.email <> '' ${openOnly ? "AND i.opened_at IS NOT NULL" : ""}
         AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_invite' AND n.ref = e.id)
         AND ${sendable("waitlist_invite", "e.id")}
       ORDER BY i.created_at, e.id LIMIT ?3`,
    )
    .bind(now.toISOString(), popupId, limit)
    .all();
  return results.map(toOutgoing);
}

/**
 * Invitees to write to again, once each for every kind: slices have opened up since ("waitlist_again"), their turn is
 * ending ("waitlist_turn"), or early access is ("waitlist_nudge"). None has a pass for the pop-up yet. They last heard
 * at `heardBy` or before, and `since` leaves out those who heard before that; `heardAt` says when. The caller decides
 * whether it is time.
 * @param {Database} db @param {"waitlist_again" | "waitlist_turn" | "waitlist_nudge"} kind @param {string} popupId @param {Date} now
 * @param {{ heardBy: Date, since?: Date }} when @param {number} limit
 * @returns {Promise<(Outgoing & { heardAt: string })[]>}
 */
export async function remindersToSend(db, kind, popupId, now, { heardBy, since = new Date(0) }, limit) {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.waitlist_id, e.access_key, e.code, e.name, e.email, i.popup_id, heard.at AS heard_at
       FROM priority_list i JOIN waitlist_entries e ON e.id = i.waitlist_entry_id
       CROSS JOIN LATERAL (SELECT MAX(n.sent_at) AS at FROM notifications n
         WHERE n.kind IN ('waitlist_invite', 'waitlist_again', 'waitlist_turn') AND n.ref = e.id) heard
       WHERE i.popup_id = ?2 AND e.email <> '' AND instant(heard.at) BETWEEN instant(?5) AND instant(?3)
         AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.kind = '${kind}' AND n.ref = e.id)
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.kind = 'popup' AND o.popup_id = ?2
           AND (${holding("o")} OR o.paid_at IS NOT NULL) AND ${OWN_PASS})
         AND ${sendable(kind, "e.id")}
       ORDER BY i.created_at, e.id LIMIT ?4`,
    )
    .bind(now.toISOString(), popupId, heardBy.toISOString(), limit, since.toISOString())
    .all();
  return results.map((r) => ({ ...toOutgoing(r), heardAt: text(r.heard_at) }));
}

/**
 * Everyone to tell that some of every cake are open to the whole waitlist: who confirmed their email, isn't set aside
 * and has no pass for the pop-up. It includes those invited already (`invited`), and those on the priority list, whose
 * own place (`placeId`) is the better way in. In no order that favours anyone. `told`: how many have been told already.
 * @typedef {Outgoing & { hears: boolean, invited: boolean, placeId: string | null }} ReleaseReader
 * @param {Database} db @param {string} popupId @param {Date} now @returns {Promise<{ people: ReleaseReader[], told: number }>}
 */
export async function releaseToSend(db, popupId, now) {
  const [due, sent] = await db.batch([
    db
      .prepare(
        `SELECT e.id, e.waitlist_id, e.access_key, e.code, e.name, e.email, w.popup_id, ${hearsNews("e.email_key")} AS hears,
         i.id IS NOT NULL AS invited,
         (SELECT p.id FROM priority_list p WHERE ${LISTED} AND (p.popup_id IS NULL OR p.popup_id = ?2) ORDER BY p.position LIMIT 1) AS place_id
       FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id
       LEFT JOIN priority_list i ON i.waitlist_entry_id = e.id AND i.popup_id = ?2
       WHERE w.popup_id = ?2 AND e.confirmed_at IS NOT NULL AND e.email <> '' AND e.pick <> -1
         AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_release' AND n.ref = e.id)
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.kind = 'popup' AND o.popup_id = ?2
           AND (${holding("o")} OR o.paid_at IS NOT NULL) AND (${OWN_PASS} OR o.email_key = e.email_key))
         AND ${sendable("waitlist_release", "e.id")}
       ORDER BY e.id`,
      )
      .bind(now.toISOString(), popupId),
    db
      .prepare(`SELECT COUNT(*) AS n FROM notifications n JOIN waitlist_entries e ON e.id = n.ref
       JOIN waitlists w ON w.id = e.waitlist_id WHERE n.kind = 'waitlist_release' AND w.popup_id = ?`)
      .bind(popupId),
  ]);
  return {
    people: due.results.map((r) => ({
      ...toOutgoing(r),
      hears: r.hears === 1,
      invited: r.invited === 1,
      placeId: nullable(r.place_id),
    })),
    told: num(sent.results[0]?.n),
  };
}

/**
 * Invitees to tell their pop-up is cancelled: told they were invited, to a pop-up still ahead of them, and never paid.
 * Those who paid get the cancellation with their refund instead.
 * @param {Database} db @param {Date} now @param {number} limit
 */
export async function cancelledInvites(db, now, limit) {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.waitlist_id, e.access_key, e.code, e.name, e.email, i.popup_id
       FROM priority_list i JOIN waitlist_entries e ON e.id = i.waitlist_entry_id
       JOIN popups p ON p.id = i.popup_id
       WHERE p.status = 'cancelled' AND instant(p.ends_at) > instant(?1) AND e.email <> ''
         AND EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_invite' AND n.ref = e.id)
         AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_off' AND n.ref = e.id)
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.kind = 'popup' AND o.popup_id = p.id AND o.paid_at IS NOT NULL
           AND ${OWN_PASS})
         AND ${sendable("waitlist_off", "e.id")}
       ORDER BY i.created_at, e.id LIMIT ?2`,
    )
    .bind(now.toISOString(), limit)
    .all();
  return results.map(toOutgoing);
}

/**
 * "Not this time" emails Marina asked for that haven't gone. `hears`: they get the emails about later pop-ups already.
 * @param {Database} db @param {Date} now @param {number} limit @returns {Promise<(Outgoing & { hears: boolean })[]>}
 */
export async function declinesToSend(db, now, limit) {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.waitlist_id, e.access_key, e.code, e.name, e.email, w.popup_id, ${hearsNews("e.email_key")} AS hears
       FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id
       WHERE e.declined_at IS NOT NULL AND e.email <> '' AND ${LEFT_OUT}
         AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_regret' AND n.ref = e.id)
         AND ${sendable("waitlist_regret", "e.id")}
       ORDER BY e.declined_at, e.id LIMIT ?2`,
    )
    .bind(now.toISOString(), limit)
    .all();
  return results.map((r) => ({ ...toOutgoing(r), hears: r.hears === 1 }));
}

/**
 * How many people joined from one network in the last day. Null, a network we couldn't tell, counts as none.
 * @param {Database} db @param {string | null} clientKey @param {Date} now
 */
export async function joinsFrom(db, clientKey, now) {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM waitlist_entries WHERE client_key = ? AND instant(created_at) > instant(?)")
    .bind(clientKey, new Date(now.getTime() - 24 * 60 * 60_000).toISOString())
    .first();
  return num(row?.n);
}

/**
 * Confirmation emails that didn't go when the signup was made, from the last two days, so the cron sends them. Each
 * network's first signups come first, so hundreds from one place don't hold up everyone else's.
 * @param {Database} db @param {Date} now @param {number} limit
 */
export async function confirmationsToRetry(db, now, limit) {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.waitlist_id, e.access_key, e.code, e.name, e.email, NULL AS popup_id
       FROM waitlist_entries e
       WHERE e.confirmed_at IS NULL AND e.email <> '' AND instant(e.created_at) > instant(?1) - interval '2 days'
         AND instant(e.created_at) < instant(?1) - interval '5 minutes'
         AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_joined' AND n.ref = e.id)
         AND ${sendable("waitlist_joined", "e.id")}
       ORDER BY ROW_NUMBER() OVER (PARTITION BY COALESCE(e.client_key, e.id) ORDER BY e.created_at, e.id), e.created_at LIMIT ?2`,
    )
    .bind(now.toISOString(), limit)
    .all();
  return results.map(toOutgoing);
}

/**
 * How many are on a waitlist and how many of them are invited, for the invitation's words. `openOnly`: early access
 * hasn't opened, so only those who may order already count. Nobody else has been told, and Marina can still revoke it.
 * @param {Database} db @param {string} waitlistId @param {{ openOnly: boolean }} who
 */
export async function waitlistCounts(db, waitlistId, { openOnly }) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS total,
         (SELECT COUNT(*) FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id
           JOIN priority_list i ON i.waitlist_entry_id = e.id AND i.popup_id = w.popup_id
           WHERE e.waitlist_id = ?1 ${openOnly ? "AND i.opened_at IS NOT NULL" : ""}) AS invited
       FROM waitlist_entries WHERE waitlist_id = ?1`,
    )
    .bind(waitlistId)
    .first();
  return { total: num(row?.total), invited: num(row?.invited) };
}

/**
 * The morning digest's line about the waitlist: the current one while it's open and for a week after it closes, once
 * someone has joined. Null otherwise, so the digest says nothing about it.
 * @typedef {{ title: string, open: boolean, total: number, lastDay: number, invited: number, bought: number }} WaitlistDigest
 * @param {Database} db @param {Date} now @returns {Promise<WaitlistDigest | null>}
 */
export async function waitlistDigest(db, now) {
  const w = await currentWaitlist(db, now);
  if (!w) return null;
  const t = now.getTime();
  if (t < Date.parse(w.opensAt) || t > Date.parse(w.closesAt) + 7 * 24 * 60 * 60_000) return null;
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS total,
         COUNT(*) FILTER (WHERE instant(e.created_at) > instant(?2)) AS last_day,
         COUNT(i.id) AS invited,
         COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM orders o WHERE o.kind = 'popup' AND o.popup_id = ?3
           AND o.status IN (${CONFIRMED.map((s) => `'${s}'`).join(", ")})
           AND ${OWN_PASS})) AS bought
       FROM waitlist_entries e LEFT JOIN priority_list i ON i.waitlist_entry_id = e.id AND i.popup_id = ?3
       WHERE e.waitlist_id = ?1`,
    )
    .bind(w.id, new Date(t - 24 * 60 * 60_000).toISOString(), w.popupId ?? "")
    .first();
  const total = num(row?.total);
  if (!total) return null;
  return {
    title: w.title,
    open: t < Date.parse(w.closesAt),
    total,
    lastDay: num(row?.last_day),
    invited: num(row?.invited),
    bought: num(row?.bought),
  };
}
