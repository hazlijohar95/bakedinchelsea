// A customer signed in to their account, for tests that start there.
import { emailKey } from "../../worker/domain/popup.js";
import { sha256Hex } from "../../worker/security/secrets.js";

/** Sign a browser in to an address's account. Returns the cookie it sends. @param {import("../../worker/database.js").Database} db @param {string} email */
export async function accountCookie(db, email) {
  const secret = crypto.randomUUID();
  await db
    .prepare("INSERT INTO account_sessions (id_hash, email, email_key, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(secret), email, emailKey(email), new Date(Date.now() + 179 * 24 * 60 * 60_000).toISOString())
    .run();
  return `__Host-bic_account=${secret}`;
}
