// @ts-check
// Magic-link sign-in. Tokens and session ids are random secrets; only their SHA-256 hashes are stored.

import { adminEmails } from "../notify.js";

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

/**
 * Remembers, in this browser only, which address asked for a sign-in link in the last minute, so a second tap can say
 * a link is already on its way. It holds a hash of whatever address was typed, allowed or not, so the reply can't
 * tell anyone which addresses can sign in.
 * @param {Pick<Env, "DEV">} env
 */
export function linkSentCookie(env) {
  const dev = env.DEV === "1";
  const name = dev ? "bic_link_sent" : "__Secure-bic_link_sent";
  const attrs = `Path=/admin/login; HttpOnly; SameSite=Strict${dev ? "" : "; Secure"}`;
  return {
    /** @param {Request} request @param {string} address */
    sentTo: async (request, address) =>
      parseCookies(request.headers.get("cookie")).get(name) === (await sha256Hex(address)),
    /** @param {string} address */
    set: async (address) => `${name}=${await sha256Hex(address)}; ${attrs}; Max-Age=${RESEND_GAP_MS / 1000}`,
  };
}

const RETURN_TTL_S = 30 * 60;

/**
 * Remembers, in this browser, the admin page she was sent to sign in from, so the sign-in link brings her back to it
 * instead of to Today. Only an /admin address is ever kept or followed.
 * @param {Pick<Env, "DEV">} env
 */
export function returnCookie(env) {
  const dev = env.DEV === "1";
  const name = dev ? "bic_admin_return" : "__Host-bic_admin_return";
  const attrs = `Path=/; HttpOnly; SameSite=Lax${dev ? "" : "; Secure"}`;
  const safe = (/** @type {string | null | undefined} */ path) =>
    path && /^\/admin\/[\w\-/]*(?:\?[\w\-=&%.]*)?$/.test(path) ? path : null;
  return {
    /** @param {Request} request */
    read: (request) => safe(parseCookies(request.headers.get("cookie")).get(name)),
    /** @param {URL} url */
    set: (url) => {
      const path = safe(`${url.pathname}${url.search}`);
      return path ? `${name}=${path}; ${attrs}; Max-Age=${RETURN_TTL_S}` : null;
    },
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

/**
 * How long this isolate trusts a session it has read, before reading it again. Every admin request, each server
 * function call included, needs her session, and a read costs a trip to the database; within this window it costs
 * nothing. Signing out forgets it here at once; another isolate that read it in the last minute may still accept it
 * until then.
 */
export const SESSION_RECHECK_MS = 60_000;

/** Sessions this isolate has read lately, by id hash. @type {Map<string, { email: string, expiresAt: number, readAt: number }>} */
const recent = new Map();
/** Enough for every device she and Hazli sign in on; past it, the oldest is dropped. */
const RECENT_MAX = 50;

/**
 * Sessions signed out through this isolate, by id hash. A read already on its way when she signed out still finds
 * the row; this keeps it from being remembered, and later checks need not ask. An id is never issued twice.
 * @type {Set<string>}
 */
const signedOut = new Set();

/** Forget every session this isolate has read, as if it had just started. For tests that change sessions in SQL. */
export const forgetSessions = () => {
  recent.clear();
  signedOut.clear();
};

/** @param {string} hash @param {string} email @param {number} expiresAt @param {Date} now */
function remember(hash, email, expiresAt, now) {
  recent.delete(hash);
  if (recent.size >= RECENT_MAX) recent.delete(recent.keys().next().value ?? "");
  recent.set(hash, { email, expiresAt, readAt: now.getTime() });
}

/**
 * The signed-in email for a session id, or null. A session lasts SESSION_TTL_MS from its last renewal; `renew` says
 * less than half is left, so the caller should renewSession and send the cookie again in the same response.
 * @param {D1Database} db @param {string} id @param {Date} now
 * @returns {Promise<{ email: string, renew: boolean } | null>}
 */
export async function checkSession(db, id, now) {
  const hash = await sha256Hex(id);
  if (signedOut.has(hash)) return null;
  const t = now.getTime();
  const seen = recent.get(hash);
  const age = seen ? t - seen.readAt : -1;
  if (seen && age >= 0 && age < SESSION_RECHECK_MS && seen.expiresAt > t) {
    return { email: seen.email, renew: seen.expiresAt - t < SESSION_TTL_MS / 2 };
  }
  const row = await db
    .prepare("SELECT email, expires_at FROM sessions WHERE id_hash = ? AND expires_at > ?")
    .bind(hash, now.toISOString())
    .first();
  if (!row || typeof row.email !== "string" || typeof row.expires_at !== "string" || signedOut.has(hash)) {
    recent.delete(hash);
    return null;
  }
  const expiresAt = Date.parse(row.expires_at);
  remember(hash, row.email, expiresAt, now);
  return { email: row.email, renew: expiresAt - t < SESSION_TTL_MS / 2 };
}

/** About once a fortnight of use. @param {D1Database} db @param {string} id @param {Date} now */
export async function renewSession(db, id, now) {
  const hash = await sha256Hex(id);
  await db.prepare("UPDATE sessions SET expires_at = ? WHERE id_hash = ?").bind(later(now, SESSION_TTL_MS), hash).run();
  const seen = recent.get(hash);
  if (seen && !signedOut.has(hash)) remember(hash, seen.email, now.getTime() + SESSION_TTL_MS, now);
}

/** @param {D1Database} db @param {string} id */
export async function deleteSession(db, id) {
  const hash = await sha256Hex(id);
  if (signedOut.size >= RECENT_MAX) signedOut.delete(signedOut.values().next().value ?? "");
  signedOut.add(hash);
  recent.delete(hash);
  await db.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(hash).run();
}

/** @param {D1Database} db @param {Date} now */
export async function purgeExpired(db, now) {
  const at = now.toISOString();
  await db.batch([
    db.prepare("DELETE FROM login_tokens WHERE expires_at <= ?").bind(at),
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(at),
  ]);
}

/**
 * Who is signed in to the admin, from the session cookie. Only an address still on ADMIN_EMAILS counts.
 * @param {Request} request @param {Env} env @param {Date} now
 * @returns {Promise<{ sessionId: string | null, admin: string | null, renew: boolean }>}
 */
export async function adminSession(request, env, now) {
  const sessionId = sessionCookie(env).read(request);
  const session = sessionId ? await checkSession(env.DB, sessionId, now) : null;
  const admin = session && adminEmails(env).includes(session.email) ? session.email : null;
  return { sessionId, admin, renew: Boolean(session?.renew) };
}

/**
 * Renew a session that is due, alongside the response that carries its cookie, so the row and the browser never
 * disagree.
 * @param {Response} response @param {Env} env @param {{ sessionId: string | null, renew: boolean }} session @param {Date} now
 */
export async function withRenewal(response, env, { sessionId, renew }, now) {
  if (!sessionId || !renew) return response;
  await renewSession(env.DB, sessionId, now);
  const renewed = new Response(response.body, response);
  renewed.headers.append("set-cookie", sessionCookie(env).set(sessionId));
  return renewed;
}
