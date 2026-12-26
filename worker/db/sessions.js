// @ts-check
// Admin sign-in links and sessions. Only hashes of the secrets are stored; admin/auth.js makes the secrets and sets
// how long each lasts.

/** @typedef {import("../database.js").Database} Database */

/**
 * Store a sign-in token unless the address already has one that expires after `unlessExpiringAfter`, that is, one
 * issued too recently. Returns whether it was stored.
 * @param {Database} db @param {{ tokenHash: string, email: string, expiresAt: string, unlessExpiringAfter: string }} t
 */
export async function insertLoginToken(db, { tokenHash, email, expiresAt, unlessExpiringAfter }) {
  const { meta } = await db
    .prepare(
      `INSERT INTO login_tokens (token_hash, email, expires_at)
       SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM login_tokens WHERE email = ? AND expires_at > ?)`,
    )
    .bind(tokenHash, email, expiresAt, email, unlessExpiringAfter)
    .run();
  return meta.changes === 1;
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

/** @param {Database} db @param {string} idHash @param {string} expiresAt */
export async function extendSession(db, idHash, expiresAt) {
  await db.prepare("UPDATE sessions SET expires_at = ? WHERE id_hash = ?").bind(expiresAt, idHash).run();
}

/** @param {Database} db @param {string} idHash */
export async function deleteSession(db, idHash) {
  await db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(idHash).run();
}

/** @param {Database} db @param {string} at */
export async function purgeExpired(db, at) {
  await db.batch([
    db.prepare("DELETE FROM login_tokens WHERE expires_at <= ?").bind(at),
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(at),
  ]);
}
