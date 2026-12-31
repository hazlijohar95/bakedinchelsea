// @ts-check
// Admin sign-in links and sessions. Only hashes of the secrets are stored; admin/auth.js makes the secrets and sets
// how long each lasts.

/** @typedef {import("../database.js").Database} Database */

/**
 * Store a sign-in token unless the address was sent one too recently: since `gapFrom`, or, once it has had `busyAfter`
 * of them since `dayFrom`, since `busyGapFrom`, or, after `floodAfter`, since `floodGapFrom`. Returns whether it was
 * stored. Each one is recorded in the sent ledger,
 * which outlives the token, so the count holds after `purgeExpired`.
 * @param {Database} db
 * @param {{ tokenHash: string, email: string, at: string, expiresAt: string, gapFrom: string, busyAfter: number, busyGapFrom: string,
 *   floodAfter: number, floodGapFrom: string, dayFrom: string }} t
 */
export async function insertLoginToken(db, t) {
  const [stored] = await db.batch([
    db
      .prepare(
        `INSERT INTO login_tokens (token_hash, email, expires_at)
         SELECT ?1, ?2, ?3 FROM (
           SELECT COALESCE(MAX(sent_at), '') AS last, COUNT(*) AS sent FROM notifications
           WHERE kind = 'signin' AND recipient = ?2 AND sent_at > ?4) AS day
         WHERE day.last <= ?5 AND (day.sent < ?6::int OR day.last <= ?7)
           AND (day.sent < ?8::int OR day.last <= ?9)`,
      )
      .bind(
        t.tokenHash,
        t.email,
        t.expiresAt,
        t.dayFrom,
        t.gapFrom,
        t.busyAfter,
        t.busyGapFrom,
        t.floodAfter,
        t.floodGapFrom,
      ),
    db
      .prepare(
        `INSERT INTO notifications (kind, ref, recipient, sent_at)
         SELECT 'signin', ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM login_tokens WHERE token_hash = ?1)`,
      )
      .bind(t.tokenHash, t.email, t.at),
  ]);
  return stored.meta.changes === 1;
}

/**
 * Mark an unused, unexpired token used and return its email. One statement, so a double tap can't redeem it twice.
 * @param {Database} db @param {string} tokenHash @param {string} at
 * @returns {Promise<string | null>}
 */
export async function useLoginToken(db, tokenHash, at) {
  const email = await db
    .prepare(
      "UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING email",
    )
    .bind(at, tokenHash, at)
    .first("email");
  return typeof email === "string" ? email : null;
}

/** @param {Database} db @param {string} idHash @param {string} email @param {string} expiresAt */
export async function insertSession(db, idHash, email, expiresAt) {
  await db
    .prepare("INSERT INTO sessions (id_hash, email, expires_at) VALUES (?, ?, ?)")
    .bind(idHash, email, expiresAt)
    .run();
}

/**
 * A session still live at `at`.
 * @param {Database} db @param {string} idHash @param {string} at
 * @returns {Promise<{ email: string, expiresAt: string } | null>}
 */
export async function findSession(db, idHash, at) {
  const row = await db
    .prepare("SELECT email, expires_at FROM sessions WHERE id_hash = ? AND expires_at > ?")
    .bind(idHash, at)
    .first();
  if (!row || typeof row.email !== "string" || typeof row.expires_at !== "string") return null;
  return { email: row.email, expiresAt: row.expires_at };
}

/** Returns whether the session was still there. @param {Database} db @param {string} idHash @param {string} expiresAt */
export async function extendSession(db, idHash, expiresAt) {
  const { meta } = await db
    .prepare("UPDATE sessions SET expires_at = ? WHERE id_hash = ?")
    .bind(expiresAt, idHash)
    .run();
  return meta.changes === 1;
}

/** @param {Database} db @param {string} idHash */
export async function deleteSession(db, idHash) {
  await db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(idHash).run();
}

/** @param {Database} db @param {string} email */
export async function deleteSessionsOf(db, email) {
  await db.prepare("DELETE FROM sessions WHERE email = ?").bind(email).run();
}

/** @param {Database} db @param {string} at @param {string} dayFrom  Sign-in records older than this no longer count. */
export async function purgeExpired(db, at, dayFrom) {
  await db.batch([
    db.prepare("DELETE FROM login_tokens WHERE expires_at <= ?").bind(at),
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(at),
    db.prepare("DELETE FROM notifications WHERE kind = 'signin' AND sent_at <= ?").bind(dayFrom),
  ]);
}
