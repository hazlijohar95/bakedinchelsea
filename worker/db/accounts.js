// @ts-check
// Customers' accounts: the codes that sign them in, the devices signed in, and what an account shows. Only hashes of
// the secrets are stored; account/session.js makes the secrets and sets how long each lasts. An account is every record
// with the same email key, as in customers.js, so signing up or buying is all it takes to have one. The `accounts` table
// only remembers who has signed in, and when.

import { CONFIRMED_SQL, jsonList, nullable, num, record, rowsOf, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/order.js").OrderKind} OrderKind */
/** @typedef {import("../domain/order.js").Status} Status */

// ---- Signing in ----

/** A code asked for from the network in this placeholder. A network we couldn't tell is one too. @param {string} p */
const SAME_NETWORK = (p) => `client_key IS NOT DISTINCT FROM ${p}::text`;

/**
 * Store a code, unless this network had one for the address too recently: since `gapFrom`, or, once it has had
 * `busyAfter` of them since `dayFrom`, since `busyGapFrom`. The gaps are each network's own, so a stranger who keeps
 * asking for codes to someone's address doesn't make its owner wait. All networks together get `each` a day, the last
 * of them kept for a network that hasn't asked yet: one that has stops at `eachAgain`. Returns whether it was stored.
 * @param {Database} db
 * @param {{ idHash: string, codeHash: string, email: string, emailKey: string, at: string, expiresAt: string,
 *   gapFrom: string, busyAfter: number, busyGapFrom: string, dayFrom: string, clientKey: string | null,
 *   signupId: string | null, each: number, eachAgain: number }} c  `signupId`: the waitlist signup it confirms.
 */
export async function insertCode(db, c) {
  const { meta } = await db
    .prepare(
      `INSERT INTO account_codes (id_hash, code_hash, email, email_key, sent_at, expires_at, client_key, signup_id)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?11, ?12 FROM (
         SELECT COUNT(*) AS everyone, COUNT(*) FILTER (WHERE ${SAME_NETWORK("?11")}) AS sent,
           COALESCE(MAX(sent_at) FILTER (WHERE ${SAME_NETWORK("?11")}), '') AS last FROM account_codes
         WHERE email_key = ?4 AND sent_at > ?7) AS day
       WHERE day.last <= ?8 AND (day.sent < ?9::int OR day.last <= ?10)
         AND day.everyone < CASE WHEN day.sent = 0 THEN ?13::int ELSE ?14::int END`,
    )
    .bind(
      c.idHash,
      c.codeHash,
      c.email,
      c.emailKey,
      c.at,
      c.expiresAt,
      c.dayFrom,
      c.gapFrom,
      c.busyAfter,
      c.busyGapFrom,
      c.clientKey,
      c.signupId,
      c.each,
      c.eachAgain,
    )
    .run();
  return meta.changes === 1;
}

/** A code whose email didn't go, so asking again needn't wait. @param {Database} db @param {string} idHash */
export async function deleteCode(db, idHash) {
  await db.prepare("DELETE FROM account_codes WHERE id_hash = ?").bind(idHash).run();
}

/**
 * Where a browser's code was sent, or null once it is used or forgotten. `live` until it runs out: `tryCode` below asks
 * the same.
 * @param {Database} db @param {string} idHash @param {string} at @param {number} maxTries
 */
export async function codeSentTo(db, idHash, at, maxTries) {
  const row = await db
    .prepare(
      `SELECT email, CASE WHEN tries < ?2::int AND expires_at > ?3 THEN 1 ELSE 0 END AS live FROM account_codes
       WHERE id_hash = ?1 AND used_at IS NULL`,
    )
    .bind(idHash, maxTries, at)
    .first();
  return row ? { email: text(row.email), live: num(row.live) === 1 } : null;
}

/**
 * The codes an address has had since `dayFrom`, as `insertCode` counts them: in all, and for one network.
 * @param {Database} db @param {string} emailKey @param {string | null} clientKey @param {string} dayFrom
 */
export async function codesSent(db, emailKey, clientKey, dayFrom) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS everyone, COUNT(*) FILTER (WHERE ${SAME_NETWORK("?2")}) AS sent,
         MAX(sent_at) FILTER (WHERE ${SAME_NETWORK("?2")}) AS last FROM account_codes WHERE email_key = ?1 AND sent_at > ?3`,
    )
    .bind(emailKey, clientKey, dayFrom)
    .first();
  return { everyone: num(row?.everyone), last: nullable(row?.last), sent: num(row?.sent) };
}

/** How many codes one network has had since `dayFrom`, to any address. @param {Database} db @param {string | null} clientKey @param {string} dayFrom */
export async function codesFrom(db, clientKey, dayFrom) {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM account_codes WHERE ${SAME_NETWORK("?1")} AND sent_at > ?2`)
    .bind(clientKey, dayFrom)
    .first();
  return num(row?.n);
}

/** Whether there is anything under an address to sign in to. @param {Database} db @param {string} emailKey */
export async function hasRecords(db, emailKey) {
  const row = await db
    .prepare(
      `SELECT (EXISTS (SELECT 1 FROM accounts WHERE email_key = ?1) OR EXISTS (SELECT 1 FROM orders WHERE email_key = ?1)
         OR EXISTS (SELECT 1 FROM waitlist_entries WHERE email_key = ?1)
         OR EXISTS (SELECT 1 FROM custom_requests WHERE email_key = ?1)
         OR EXISTS (SELECT 1 FROM priority_list WHERE email_key = ?1 AND waitlist_entry_id IS NULL)) AS found`,
    )
    .bind(emailKey)
    .first();
  return row?.found === 1;
}

/**
 * Try a code: one statement counts the try and, if it's right, uses the code up, so guesses sent together can't get
 * past `maxTries`. "over" means it has expired, been used or been tried too often, and only a new one will do.
 * @param {Database} db @param {string} idHash @param {string} codeHash @param {string} at @param {number} maxTries
 * @returns {Promise<{ email: string, emailKey: string, signupId: string | null } | "wrong" | "over">}
 */
export async function tryCode(db, idHash, codeHash, at, maxTries) {
  const row = await db
    .prepare(
      `UPDATE account_codes SET tries = tries + 1, used_at = CASE WHEN code_hash = ?2 THEN ?3 END
       WHERE id_hash = ?1 AND used_at IS NULL AND tries < ?4::int AND expires_at > ?3
       RETURNING email, email_key, signup_id, used_at, tries`,
    )
    .bind(idHash, codeHash, at, maxTries)
    .first();
  if (!row) return "over";
  if (row.used_at) return { email: text(row.email), emailKey: text(row.email_key), signupId: nullable(row.signup_id) };
  return num(row.tries) < maxTries ? "wrong" : "over";
}

/**
 * Remember that someone was here: `?1` their key, `?2` the mailbox, `?3` now.
 * @param {Database} db @param {{ email: string, emailKey: string }} who @param {string} at
 */
const seen = (db, who, at) =>
  db
    .prepare(
      `INSERT INTO accounts (email_key, email, created_at, seen_at) VALUES (?1, ?2, ?3, ?3)
       ON CONFLICT (email_key) DO UPDATE SET email = excluded.email, seen_at = excluded.seen_at`,
    )
    .bind(who.emailKey, who.email, at);

/**
 * Sign a device in. The code also confirms the waitlist signup made in the same browser, `signupId`. Any other signup
 * with the address may be a stranger's, with their own name and phone on it, so it waits for its owner to say it's
 * theirs in the account.
 * @param {Database} db
 * @param {{ idHash: string, email: string, emailKey: string, expiresAt: string, signupId: string | null }} s
 * @param {string} at
 */
export async function insertSession(db, s, at) {
  await db.batch([
    db
      .prepare("INSERT INTO account_sessions (id_hash, email, email_key, expires_at) VALUES (?, ?, ?, ?)")
      .bind(s.idHash, s.email, s.emailKey, s.expiresAt),
    db
      .prepare("UPDATE waitlist_entries SET confirmed_at = ? WHERE id = ? AND email_key = ? AND confirmed_at IS NULL")
      .bind(at, s.signupId, s.emailKey),
    seen(db, s, at),
  ]);
}

/**
 * The account's owner says a signup is theirs. Returns whether there is such a signup.
 * @param {Database} db @param {string} emailKey @param {string} id @param {string} at
 */
export async function confirmSignup(db, emailKey, id, at) {
  const { meta } = await db
    .prepare("UPDATE waitlist_entries SET confirmed_at = COALESCE(confirmed_at, ?) WHERE id = ? AND email_key = ?")
    .bind(at, id, emailKey)
    .run();
  return meta.changes === 1;
}

/** A session still live at `at`. @param {Database} db @param {string} idHash @param {string} at */
export async function findSession(db, idHash, at) {
  const row = await db
    .prepare("SELECT email, email_key, expires_at FROM account_sessions WHERE id_hash = ? AND expires_at > ?")
    .bind(idHash, at)
    .first();
  return row ? { email: text(row.email), emailKey: text(row.email_key), expiresAt: text(row.expires_at) } : null;
}

/**
 * A signed-in device came back: it stays signed in for longer.
 * @param {Database} db @param {{ idHash: string, email: string, emailKey: string, expiresAt: string }} s @param {string} at
 */
export async function extendSession(db, s, at) {
  await db.batch([
    db.prepare("UPDATE account_sessions SET expires_at = ? WHERE id_hash = ?").bind(s.expiresAt, s.idHash),
    seen(db, s, at),
  ]);
}

/** @param {Database} db @param {string} idHash */
export async function deleteSession(db, idHash) {
  await db.prepare("DELETE FROM account_sessions WHERE id_hash = ?").bind(idHash).run();
}

/** Sign out every device of an account. @param {Database} db @param {string} emailKey */
export async function deleteSessionsOf(db, emailKey) {
  await db.prepare("DELETE FROM account_sessions WHERE email_key = ?").bind(emailKey).run();
}

/** @param {Database} db @param {string} at @param {string} dayFrom  Codes sent before this no longer count towards the day's. */
export async function purgeSignIns(db, at, dayFrom) {
  await db.batch([
    db.prepare("DELETE FROM account_codes WHERE sent_at <= ?").bind(dayFrom),
    db.prepare("DELETE FROM account_sessions WHERE expires_at <= ?").bind(at),
    db.prepare("DELETE FROM notifications WHERE kind = 'account_code' AND sent_at <= ?").bind(dayFrom),
  ]);
}

// ---- Their details ----

/**
 * @typedef {{ name: string, phone: string, updates: boolean }} AccountDetails
 *   `updates`: they agreed, here or on a waitlist signup they confirmed, to hear about future pop-ups.
 */

/**
 * Whether someone agreed to hear about future pop-ups, in their account or on a signup they confirmed, in SQL.
 * @param {string} key  Their email key: a column or a placeholder.
 */
export const hearsNews = (
  key,
) => `(EXISTS (SELECT 1 FROM account_profiles a WHERE a.email_key = ${key} AND a.updates = 1)
  OR EXISTS (SELECT 1 FROM waitlist_entries s WHERE s.email_key = ${key} AND s.updates = 1 AND s.confirmed_at IS NOT NULL))`;

/**
 * What a customer saved, else what they gave last. An order they paid for or a signup they confirmed comes first:
 * anyone can type this email into a form. Blank where there is nothing.
 * @param {Database} db @param {string} emailKey @returns {Promise<AccountDetails>}
 */
export async function detailsOf(db, emailKey) {
  const row = await db
    .prepare(
      `SELECT d.name, d.phone, ${hearsNews("?1")} AS updates
       FROM (
         SELECT CASE WHEN name = '' THEN 3 ELSE 0 END AS after, name, phone, updated_at AS at
           FROM account_profiles WHERE email_key = ?1
         UNION ALL SELECT CASE WHEN o.paid_at IS NULL THEN 2 ELSE 1 END, o.name, o.phone, o.created_at
           FROM orders o WHERE o.email_key = ?1
         UNION ALL SELECT CASE WHEN confirmed_at IS NULL THEN 2 ELSE 1 END, name, phone, updated_at
           FROM waitlist_entries WHERE email_key = ?1
         UNION ALL SELECT 2, r.name, r.phone, r.created_at
           FROM custom_requests r WHERE r.email_key = ?1
       ) AS d ORDER BY d.after, d.at DESC LIMIT 1`,
    )
    .bind(emailKey)
    .first();
  return { name: text(row?.name), phone: text(row?.phone), updates: row?.updates === 1 };
}

/**
 * Save them, for the customer or for Marina putting them right. The choice about emails is the customer's alone, so
 * hers leave it as it is.
 * @param {Database} db
 * @param {{ email: string, emailKey: string, name: string, phone: string, by: string }} d  `by`: "customer", or her email.
 * @param {string} at
 */
const details = (db, d, at) =>
  db
    .prepare(
      `INSERT INTO account_profiles (email_key, email, name, phone, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (email_key) DO UPDATE SET email = excluded.email, name = excluded.name, phone = excluded.phone,
         updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    )
    .bind(d.emailKey, d.email, d.name, d.phone, at, d.by);

/**
 * Whether to email them about future pop-ups. It is one choice, so it is written to their saved details and to every
 * waitlist signup of theirs.
 * @param {Database} db @param {string} emailKey @param {boolean} on
 */
const emailChoice = (db, emailKey, on) =>
  ["account_profiles", "waitlist_entries"].map((table) =>
    db
      .prepare(`UPDATE ${table} SET updates = ?1::int WHERE email_key = ?2 AND updates <> ?1::int`)
      .bind(on ? 1 : 0, emailKey),
  );

/** What a customer saves in their account. @param {Database} db @param {AccountDetails & { email: string, emailKey: string }} d @param {string} at */
export async function saveDetails(db, d, at) {
  await db.batch([details(db, { ...d, by: "customer" }, at), ...emailChoice(db, d.emailKey, d.updates)]);
}

/**
 * Someone asks to hear about future pop-ups, by an email they have shown is theirs. Someone with nothing saved gets a
 * profile without a name or phone, which detailsOf passes over for any record that has them.
 * @param {Database} db @param {{ email: string, emailKey: string }} who @param {string} at
 */
export async function startUpdates(db, { email, emailKey }, at) {
  await db.batch([
    db
      .prepare(
        `INSERT INTO account_profiles (email_key, email, name, phone, updated_at, updated_by)
         VALUES (?, ?, '', '', ?, 'customer') ON CONFLICT (email_key) DO NOTHING`,
      )
      .bind(emailKey, email, at),
    ...emailChoice(db, emailKey, true),
  ]);
}

/** Marina puts someone's name or phone right. @param {Database} db @param {Parameters<typeof details>[1]} d @param {string} at */
export async function correctDetails(db, d, at) {
  await details(db, d, at).run();
}

/** Marina stops the emails about future pop-ups for someone who asked her to. @param {Database} db @param {string} emailKey */
export async function stopUpdates(db, emailKey) {
  await db.batch(emailChoice(db, emailKey, false));
}

// ---- What Marina sees ----

/**
 * @typedef {object} AccountUse  How someone uses their account.
 * @property {{ first: string, last: string } | null} seen  Their first and last visits, or null when they never signed in.
 * @property {number} devices  Signed in now.
 * @property {{ at: string, by: string } | null} saved  When their details were last saved, and who by.
 * @property {{ sentAt: string, usedAt: string | null, expiresAt: string, tries: number, clientKey: string | null } | null} code
 *   The last one, for a day.
 */

/** @param {Database} db @param {string} emailKey @param {string} at @returns {Promise<AccountUse>} */
export async function accountUse(db, emailKey, at) {
  const [accounts, devices, saved, codes] = await db.batch([
    db.prepare("SELECT created_at, seen_at FROM accounts WHERE email_key = ?").bind(emailKey),
    db.prepare("SELECT COUNT(*) AS n FROM account_sessions WHERE email_key = ? AND expires_at > ?").bind(emailKey, at),
    db.prepare("SELECT updated_at, updated_by FROM account_profiles WHERE email_key = ?").bind(emailKey),
    db
      .prepare(
        "SELECT sent_at, used_at, expires_at, tries, client_key FROM account_codes WHERE email_key = ? ORDER BY sent_at DESC LIMIT 1",
      )
      .bind(emailKey),
  ]);
  const account = rowsOf(accounts)[0];
  const profile = rowsOf(saved)[0];
  const code = rowsOf(codes)[0];
  return {
    seen: account ? { first: text(account.created_at), last: text(account.seen_at) } : null,
    devices: num(rowsOf(devices)[0]?.n),
    saved: profile ? { at: text(profile.updated_at), by: text(profile.updated_by) } : null,
    code: code
      ? {
          sentAt: text(code.sent_at),
          usedAt: nullable(code.used_at),
          expiresAt: text(code.expires_at),
          tries: num(code.tries),
          clientKey: nullable(code.client_key),
        }
      : null,
  };
}

/** How many people have ever signed in, and how many since `since`. @param {Database} db @param {string} since */
export async function accountCounts(db, since) {
  const row = await db
    .prepare("SELECT COUNT(*) AS ever, COUNT(*) FILTER (WHERE seen_at >= ?) AS lately FROM accounts")
    .bind(since)
    .first();
  return { ever: num(row?.ever), lately: num(row?.lately) };
}

// ---- What an account shows ----

/**
 * @typedef {object} AccountSignup
 * @property {string} id
 * @property {string} code
 * @property {string} accessKey
 * @property {string} name
 * @property {string} phone
 * @property {boolean} declined  The "not this time" email has gone. Until it does, Marina can still change her mind.
 * @property {boolean} confirmed  Its owner proved it is theirs. Otherwise anyone could have typed this email.
 * @property {string | null} invitedTo  The pop-up they're invited to.
 * @property {boolean} inviteOpen  They may order already, without waiting for early access.
 * @property {{ id: string, title: string, opensAt: string, closesAt: string, popupId: string | null,
 *   popupOver: boolean }} waitlist  `popupOver`: its pop-up was cancelled, or has been.
 *
 * @typedef {object} AccountOrder  A cake order or a pop-up pass, paid for or still held for them to pay.
 * @property {string} id
 * @property {string} accessKey
 * @property {OrderKind} kind
 * @property {Status} status
 * @property {boolean} noShow
 * @property {string} name
 * @property {string} phone
 * @property {string} pickupDate
 * @property {string} windowId  A pass's collection window, or a cake's collection time.
 * @property {string | null} slotLabel  A cake's collection time, as it was booked.
 * @property {number} count  Cakes, or slices.
 * @property {number} totalSen
 * @property {string | null} holdUntil
 * @property {string | null} paidAt
 * @property {boolean} refunded  Its money was sent back, all or some of it.
 * @property {number | null} refundedSen  How much, where it's known.
 * @property {string} what  "2 × Black Forest, 1 × The Vamp"
 * @property {{ slug: string, size: string, qty: number, message: string }[]} lines
 * @property {{ id: string, title: string, venue: string, startsAt: string, endsAt: string,
 *   windowMinutes: 0 | 15 | 20, status: import("../domain/popup.js").PopupStatus } | null} popup
 *
 * @typedef {object} AccountRequest  A custom cake request with no quote to pay and none paid: those show as orders.
 * @property {string} id
 * @property {"new" | "lapsed" | "declined"} stage  "lapsed": its quote wasn't paid in time.
 * @property {string} wantedDate
 * @property {string} createdAt
 *
 * @typedef {{ signups: AccountSignup[], orders: AccountOrder[], requests: AccountRequest[], placeId: string | null, toldOf: string[] }} AccountRecords
 *   `placeId`: their unused place on the hand-written priority list. `toldOf`: the pop-ups Marina has told it about on
 *   its own, which it may pre-order from already.
 */

/**
 * Everything an account shows, newest first. Only for a session: it holds the keys that open passes and invitations.
 * @param {Database} db @param {string} emailKey @param {Date} now @returns {Promise<AccountRecords>}
 */
export async function recordsOfAccount(db, emailKey, now) {
  const [signups, orders, requests, places] = await db.batch([
    db
      .prepare(
        `SELECT e.id, e.code, e.access_key, e.name, e.phone, e.confirmed_at, i.popup_id AS invited_to, i.opened_at,
           EXISTS (SELECT 1 FROM notifications n WHERE n.kind = 'waitlist_regret' AND n.ref = e.id) AS declined,
           w.id AS waitlist_id, w.title, w.opens_at, w.closes_at, w.popup_id, p.status AS popup_status, p.ends_at
         FROM waitlist_entries e JOIN waitlists w ON w.id = e.waitlist_id LEFT JOIN popups p ON p.id = w.popup_id
         LEFT JOIN priority_list i ON i.waitlist_entry_id = e.id
         WHERE e.email_key = ? ORDER BY instant(w.opens_at) DESC`,
      )
      .bind(emailKey),
    db
      .prepare(
        `SELECT o.*, p.title AS popup_title, p.venue, p.starts_at, p.ends_at, p.window_minutes, p.status AS popup_status,
           EXISTS (SELECT 1 FROM order_events v WHERE v.order_id = o.id AND v.status = 'refunded') AS refunded,
           (SELECT string_agg(i.qty || ' × ' || i.name, ', ' ORDER BY i.line) FROM order_items i WHERE i.order_id = o.id) AS what,
           (SELECT json_agg(json_build_object('slug', i.slug, 'size', i.size, 'qty', i.qty, 'message', i.message) ORDER BY i.line)::text
             FROM order_items i WHERE i.order_id = o.id) AS lines
         FROM orders o LEFT JOIN popups p ON p.id = o.popup_id
         WHERE o.email_key = ?1 AND (o.paid_at IS NOT NULL
           OR o.status IN (${CONFIRMED_SQL}) OR (o.status = 'pending_payment' AND o.hold_until > ?2))
         ORDER BY o.created_at DESC`,
      )
      .bind(emailKey, now.toISOString()),
    db
      .prepare(
        `SELECT r.id, r.status, r.wanted_date, r.created_at FROM custom_requests r
         WHERE r.email_key = ?1 AND NOT EXISTS (SELECT 1 FROM orders o
           WHERE o.request_id = r.id AND (o.paid_at IS NOT NULL OR o.status IN (${CONFIRMED_SQL})
             OR (o.status = 'pending_payment' AND o.hold_until > ?2)))
         ORDER BY r.created_at DESC`,
      )
      .bind(emailKey, now.toISOString()),
    db
      .prepare(
        `SELECT e.id, t.told_of FROM priority_list e
         LEFT JOIN LATERAL (SELECT json_agg(split_part(n.ref, '~', 2))::text AS told_of FROM notifications n
           WHERE n.kind = 'priority_start' AND split_part(n.ref, '~', 1) = e.id) t ON true
         WHERE e.waitlist_entry_id IS NULL AND e.email_key = ?1
           AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.priority_id = e.id
             AND (o.status IN (${CONFIRMED_SQL}) OR (o.status = 'pending_payment' AND o.hold_until > ?2)))
         ORDER BY t.told_of IS NULL, e.position LIMIT 1`,
      )
      .bind(emailKey, now.toISOString()),
  ]);
  return {
    signups: rowsOf(signups).map((r) => ({
      id: text(r.id),
      code: text(r.code),
      accessKey: text(r.access_key),
      name: text(r.name),
      phone: text(r.phone),
      declined: r.declined === 1,
      confirmed: r.confirmed_at !== null,
      invitedTo: nullable(r.invited_to),
      inviteOpen: r.opened_at !== null,
      waitlist: {
        id: text(r.waitlist_id),
        title: text(r.title),
        opensAt: text(r.opens_at),
        closesAt: text(r.closes_at),
        popupId: nullable(r.popup_id),
        popupOver: r.popup_status === "cancelled" || Date.parse(text(r.ends_at)) <= now.getTime(),
      },
    })),
    orders: rowsOf(orders).map((r) => ({
      id: text(r.id),
      accessKey: text(r.access_key),
      kind: r.kind === "custom" || r.kind === "popup" ? r.kind : "menu",
      status: /** @type {Status} */ (text(r.status)),
      noShow: r.closed_reason === "no_show",
      name: text(r.name),
      phone: text(r.phone),
      pickupDate: text(r.pickup_date),
      windowId: text(r.pickup_slot),
      slotLabel: nullable(r.pickup_slot_label),
      count: num(r.cakes),
      totalSen: num(r.total_sen),
      holdUntil: nullable(r.hold_until),
      paidAt: nullable(r.paid_at),
      refunded: r.refunded === 1,
      refundedSen: r.refunded_sen === null ? null : num(r.refunded_sen),
      what: text(r.what),
      lines: jsonList(r.lines).map((line) => {
        const l = record(line);
        return { slug: text(l.slug), size: text(l.size), qty: num(l.qty), message: text(l.message) };
      }),
      popup: r.popup_id
        ? {
            id: text(r.popup_id),
            title: text(r.popup_title),
            startsAt: text(r.starts_at),
            endsAt: text(r.ends_at),
            venue: text(r.venue),
            windowMinutes: r.window_minutes === 15 || r.window_minutes === 20 ? r.window_minutes : 0,
            status: r.popup_status === "published" || r.popup_status === "cancelled" ? r.popup_status : "draft",
          }
        : null,
    })),
    requests: rowsOf(requests).map((r) => ({
      id: text(r.id),
      stage: r.status === "declined" ? "declined" : r.status === "quoted" ? "lapsed" : "new",
      wantedDate: text(r.wanted_date),
      createdAt: text(r.created_at),
    })),
    placeId: nullable(rowsOf(places)[0]?.id),
    toldOf: jsonList(rowsOf(places)[0]?.told_of).map(text),
  };
}

/**
 * A person's signup on a waitlist, as the values that let its owner change it (joinWaitlist), or null.
 * @param {Database} db @param {string} emailKey @param {string} waitlistId
 */
export async function signupLink(db, emailKey, waitlistId) {
  const row = await db
    .prepare("SELECT id, access_key FROM waitlist_entries WHERE waitlist_id = ? AND email_key = ?")
    .bind(waitlistId, emailKey)
    .first();
  return row ? { id: text(row.id), key: text(row.access_key) } : null;
}
