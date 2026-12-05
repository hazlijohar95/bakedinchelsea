// @ts-check
// Magic-link sign-in. Tokens and session ids are random secrets; only their SHA-256 hashes are stored.

/** @typedef {import("../env.js").Env} Env */

export const TOKEN_TTL_MS = 15 * 60_000;
export const RESEND_GAP_MS = 60_000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;

/** 32 random bytes, base64url. */
export function newSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** @param {string} value */
export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** @param {string | null} header */
export function parseCookies(header) {
  /** @type {Map<string, string>} */
  const cookies = new Map();
  for (const part of (header ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    const name = part.slice(0, eq).trim();
    if (!cookies.has(name)) cookies.set(name, part.slice(eq + 1).trim());
  }
  return cookies;
}

/**
 * The session cookie's name and attributes. `__Host-` requires Secure, which http://localhost can't set, so DEV drops both.
 * @param {Pick<Env, "DEV">} env
 */
export function sessionCookie(env) {
  const dev = env.DEV === "1";
  const name = dev ? "bic_admin" : "__Host-bic_admin";
  const attrs = `Path=/; HttpOnly; SameSite=Lax${dev ? "" : "; Secure"}`;
  return {
    name,
    /** @param {Request} request */
    read: (request) => parseCookies(request.headers.get("cookie")).get(name) ?? null,
    /** @param {string} id */
    set: (id) => `${name}=${id}; ${attrs}; Max-Age=${SESSION_TTL_MS / 1000}`,
    clear: () => `${name}=; ${attrs}; Max-Age=0`,
  };
}

/** @param {Date} now @param {number} ms */
const later = (now, ms) => new Date(now.getTime() + ms).toISOString();

/**
 * Store a new sign-in token for `email`, unless one was issued in the last minute.
 * Returns the token to email, or null when throttled.
 * @param {D1Database} db @param {string} email @param {Date} now
 */
export async function issueLoginToken(db, email, now) {
  const token = newSecret();
  // login_tokens has no created_at: a token issued under a minute ago still has more than TTL minus a minute to live.
  const { meta } = await db
    .prepare(
      `INSERT INTO login_tokens (token_hash, email, expires_at)
       SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM login_tokens WHERE email = ? AND expires_at > ?)`,
    )
    .bind(await sha256Hex(token), email, later(now, TOKEN_TTL_MS), email, later(now, TOKEN_TTL_MS - RESEND_GAP_MS))
    .run();
  return meta.changes === 1 ? token : null;
}

/**
 * Mark the token used and return its email. One statement, so a double tap can't redeem it twice.
 * @param {D1Database} db @param {string} token @param {Date} now
 * @returns {Promise<string | null>}
 */
export async function redeemLoginToken(db, token, now) {
  const email = await db
    .prepare(
      "UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING email",
    )
    .bind(now.toISOString(), await sha256Hex(token), now.toISOString())
    .first("email");
  return typeof email === "string" ? email : null;
}

/** Returns the session id for the cookie. @param {D1Database} db @param {string} email @param {Date} now */
export async function createSession(db, email, now) {
  const id = newSecret();
  await db
    .prepare("INSERT INTO sessions (id_hash, email, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256Hex(id), email, later(now, SESSION_TTL_MS))
    .run();
  return id;
}

/** @param {D1Database} db @param {string} id @param {Date} now @returns {Promise<string | null>} */
export async function sessionEmail(db, id, now) {
  const email = await db
    .prepare("SELECT email FROM sessions WHERE id_hash = ? AND expires_at > ?")
    .bind(await sha256Hex(id), now.toISOString())
    .first("email");
  return typeof email === "string" ? email : null;
}

/** @param {D1Database} db @param {string} id */
export async function deleteSession(db, id) {
  await db
    .prepare("DELETE FROM sessions WHERE id_hash = ?")
    .bind(await sha256Hex(id))
    .run();
}

/** @param {D1Database} db @param {Date} now */
export async function purgeExpired(db, now) {
  const at = now.toISOString();
  await db.batch([
    db.prepare("DELETE FROM login_tokens WHERE expires_at <= ?").bind(at),
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(at),
  ]);
}
