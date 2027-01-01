// @ts-check
// Magic-link sign-in and the session cookie. Tokens and session ids are random secrets; db/sessions.js stores only
// their SHA-256 hashes.

import * as sessions from "../db/sessions.js";
import { adminEmails } from "../env.js";
import { html, parseCookies } from "../http.js";
import { newSecret, sha256Hex } from "../security/secrets.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../env.js").Env} Env */

export const TOKEN_TTL_MS = 15 * 60_000;
export const RESEND_GAP_MS = 60_000;
/**
 * After this many links to one address in a day, the next ones wait longer. Anyone can ask for one, and every email
 * counts towards the day's limit that order emails share. It never locks her out: the last link is always in her inbox,
 * and still works for most of the wait.
 */
export const BUSY_AFTER = 10;
export const BUSY_GAP_MS = 10 * 60_000;
/** And after this many, longer still, so one address never gets more than about 60 in a day. */
export const FLOOD_AFTER = 40;
export const FLOOD_GAP_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;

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
 * Store a new sign-in token for `email`, unless one was issued in the last minute, or in the last ten on a busy day, or
 * in the last hour once someone keeps on asking.
 * Returns the token to email, or null when throttled.
 * @param {Database} db @param {string} email @param {Date} now
 */
export async function issueLoginToken(db, email, now) {
  const token = newSecret();
  const stored = await sessions.insertLoginToken(db, {
    tokenHash: await sha256Hex(token),
    email,
    at: now.toISOString(),
    expiresAt: later(now, TOKEN_TTL_MS),
    gapFrom: later(now, -RESEND_GAP_MS),
    busyAfter: BUSY_AFTER,
    busyGapFrom: later(now, -BUSY_GAP_MS),
    floodAfter: FLOOD_AFTER,
    floodGapFrom: later(now, -FLOOD_GAP_MS),
    dayFrom: later(now, -DAY_MS),
  });
  return stored ? token : null;
}

/**
 * Mark the token used and return its email, once.
 * @param {Database} db @param {string} token @param {Date} now
 * @returns {Promise<string | null>}
 */
export async function redeemLoginToken(db, token, now) {
  return sessions.useLoginToken(db, await sha256Hex(token), now.toISOString());
}

/** Returns the session id for the cookie. @param {Database} db @param {string} email @param {Date} now */
export async function createSession(db, email, now) {
  const id = newSecret();
  await sessions.insertSession(db, await sha256Hex(id), email, later(now, SESSION_TTL_MS));
  return id;
}

/**
 * How long this isolate trusts a session it has read, before reading it again, for a request that only reads. Each one
 * needs her session, and asking costs a trip to the database; within this window it costs nothing. Signing out forgets
 * it here at once; another isolate that read it in the last minute may still show a page until then, but anything that
 * changes something asks the database every time.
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
 * @param {Database} db @param {string} id @param {Date} now @param {{ fresh?: boolean }} [how]  `fresh`: don't trust
 *   what this isolate remembers.
 * @returns {Promise<{ email: string, renew: boolean } | null>}
 */
export async function checkSession(db, id, now, { fresh = false } = {}) {
  const hash = await sha256Hex(id);
  if (signedOut.has(hash)) return null;
  const t = now.getTime();
  const seen = recent.get(hash);
  const age = seen ? t - seen.readAt : -1;
  if (!fresh && seen && age >= 0 && age < SESSION_RECHECK_MS && seen.expiresAt > t) {
    return { email: seen.email, renew: seen.expiresAt - t < SESSION_TTL_MS / 2 };
  }
  const row = await sessions.findSession(db, hash, now.toISOString());
  if (!row || signedOut.has(hash)) {
    recent.delete(hash);
    return null;
  }
  const expiresAt = Date.parse(row.expiresAt);
  remember(hash, row.email, expiresAt, now);
  return { email: row.email, renew: expiresAt - t < SESSION_TTL_MS / 2 };
}

/**
 * About once a fortnight of use. Returns whether it is still there to renew: signed out on another device meanwhile, it
 * is forgotten here too.
 * @param {Database} db @param {string} id @param {Date} now
 */
export async function renewSession(db, id, now) {
  const hash = await sha256Hex(id);
  if (!(await sessions.extendSession(db, hash, later(now, SESSION_TTL_MS)))) {
    recent.delete(hash);
    return false;
  }
  const seen = recent.get(hash);
  if (seen && !signedOut.has(hash)) remember(hash, seen.email, now.getTime() + SESSION_TTL_MS, now);
  return true;
}

/** @param {string} hash */
function forget(hash) {
  if (signedOut.size >= RECENT_MAX) signedOut.delete(signedOut.values().next().value ?? "");
  signedOut.add(hash);
  recent.delete(hash);
}

/** @param {Database} db @param {string} id */
export async function deleteSession(db, id) {
  const hash = await sha256Hex(id);
  forget(hash);
  await sessions.deleteSession(db, hash);
}

/** Sign an address out on every device, this one included. @param {Database} db @param {string} email */
export async function deleteSessionsOf(db, email) {
  for (const [hash, session] of [...recent]) if (session.email === email) forget(hash);
  await sessions.deleteSessionsOf(db, email);
}

/**
 * Whether this isolate already knows the session is good, so work can start before the check ends. A cookie by itself
 * proves nothing: anyone can send one.
 * @param {string} id @param {Date} now
 */
export async function sessionKnown(id, now) {
  const seen = recent.get(await sha256Hex(id));
  const age = seen ? now.getTime() - seen.readAt : -1;
  return seen !== undefined && age >= 0 && age < SESSION_RECHECK_MS && seen.expiresAt > now.getTime();
}

/** @param {Database} db @param {Date} now */
export async function purgeExpired(db, now) {
  await sessions.purgeExpired(db, now.toISOString(), later(now, -DAY_MS));
}

/**
 * Who is signed in to the admin, from the session cookie. Only an address still on ADMIN_EMAILS counts. One taken off
 * it loses its sessions for good, so putting it back later doesn't bring an old device back in.
 * @param {Request} request @param {Env} env @param {Date} now
 * @returns {Promise<{ sessionId: string | null, admin: string | null, renew: boolean }>}
 */
export async function adminSession(request, env, now) {
  const sessionId = sessionCookie(env).read(request);
  const fresh = request.method !== "GET" && request.method !== "HEAD";
  const session = sessionId ? await checkSession(env.DB, sessionId, now, { fresh }) : null;
  const admin = session && adminEmails(env).includes(session.email) ? session.email : null;
  if (session && !admin) await deleteSessionsOf(env.DB, session.email);
  return { sessionId, admin, renew: Boolean(admin && session?.renew) };
}

/**
 * Renew a session that is due, alongside the response that carries its cookie, so the row and the browser never
 * disagree.
 * @param {Response} response @param {Env} env @param {{ sessionId: string | null, renew: boolean }} session @param {Date} now
 */
export async function withRenewal(response, env, { sessionId, renew }, now) {
  if (!sessionId || !renew) return response;
  if (!(await renewSession(env.DB, sessionId, now))) return response;
  const renewed = new Response(response.body, response);
  renewed.headers.append("set-cookie", sessionCookie(env).set(sessionId));
  return renewed;
}

/** The sign-in email. @param {string} link */
export const signinEmail = (link) => ({
  subject: "Sign in to Baked in Chelsea admin",
  text: `Sign in to the admin:\n\n${link}\n\nThis link can be used once and expires in 15 minutes. If you didn't request it, ignore this email.`,
  html: html`<p>Sign in to the admin:</p>
<p><a href="${link}" style="display:inline-block;background:#231b38;color:#fffaed;text-decoration:none;padding:14px 22px;border-radius:999px">Sign in</a></p>
<p style="color:#5e564d">This link can be used once and expires in 15 minutes. If you didn't request it, ignore this email.</p>`
    .value,
});
