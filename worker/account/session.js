// @ts-check
// Signing a customer in: a six-digit code by email, then a cookie that keeps the device signed in. No passwords.
// A code rather than a link, because people join from Instagram's own browser, and a link in an email would open, and
// sign in, a different one.
//
// The browser that asks for a code keeps a secret (the `code` cookie), and the code works only beside it. So nobody can
// guess at, or use up the tries of, a code someone else asked for. These cookies and tables are apart from the admin's.

import * as accounts from "../db/accounts.js";
import { emailKey, mailbox } from "../domain/popup.js";
import { parseCookies } from "../http.js";
import { newSecret, sha256Hex } from "../security/secrets.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../env.js").Env} Env */

const MIN_MS = 60_000;
const DAY_MS = 24 * 60 * MIN_MS;

export const CODE_TTL_MS = 15 * MIN_MS;
/**
 * Wrong codes before it takes a new one. With CODES_PER_ADDRESS, someone asking for codes to another person's address
 * gets at most 60 guesses a day at one in a million, and that person gets an email for every five.
 */
export const CODE_TRIES = 5;
/** Between two codes to one address from one network, and, after BUSY_AFTER in a day, the longer wait between the rest. */
export const RESEND_GAP_MS = MIN_MS;
export const BUSY_AFTER = 5;
export const BUSY_GAP_MS = 30 * MIN_MS;
/**
 * Codes to one address in a day, whoever asks. The last few are kept for a network that hasn't asked yet, so a stranger
 * asking again and again can't leave the owner without one.
 */
export const CODES_PER_ADDRESS = 12;
export const CODES_PER_ADDRESS_AGAIN = 8;
/**
 * Codes one network may ask for in a day before it can use only the first half of everyone's. Many customers of a phone
 * company share a network, so past its share it is slowed, not stopped.
 */
export const CODES_PER_NETWORK = 30;
/** The last of the day's codes, kept for addresses that have something to sign in to. */
export const CODES_KEPT = 300;
/**
 * A device stays signed in this long after its last visit. A visit is written down once a day at most, so reading a
 * page rarely has to write.
 */
export const SESSION_TTL_MS = 180 * DAY_MS;
const RENEW_AFTER_MS = DAY_MS;

/** `__Host-` requires Secure, which http://localhost can't set, so DEV drops both. @param {Pick<Env, "DEV">} env @param {string} name @param {number} maxAgeMs */
function cookie(env, name, maxAgeMs) {
  const dev = env.DEV === "1";
  const full = dev ? name : `__Host-${name}`;
  const attrs = `Path=/; HttpOnly; SameSite=Lax${dev ? "" : "; Secure"}`;
  return {
    /** @param {Request} request */
    read: (request) => parseCookies(request.headers.get("cookie")).get(full) ?? "",
    /** @param {string} value */
    set: (value) => `${full}=${value}; ${attrs}; Max-Age=${maxAgeMs / 1000}`,
    clear: () => `${full}=; ${attrs}; Max-Age=0`,
  };
}
/** @param {Pick<Env, "DEV">} env */
export const codeCookie = (env) => cookie(env, "bic_code", CODE_TTL_MS);
/** @param {Pick<Env, "DEV">} env */
export const sessionCookie = (env) => cookie(env, "bic_account", SESSION_TTL_MS);

/** @param {Date} now @param {number} ms */
const later = (now, ms) => new Date(now.getTime() + ms).toISOString();

/** The browser's secret goes in too, so a copy of the database can't be used to work a code out. @param {string} secret @param {string} code */
const codeHash = (secret, code) => sha256Hex(`${secret}:${code}`);

/**
 * A new code for an address, unless it has had one too recently. It always goes to the plain mailbox: an account is
 * matched without any "+tag", so the code has to prove that address.
 * @param {Database} db @param {string} email @param {Date} now
 * @param {{ clientKey: string | null, signupId?: string | null }} from  The network that asked (clientKeyOf), and the
 *   waitlist signup just made in this browser, which the code confirms.
 * @returns {Promise<{ to: string, code: string, secret: string } | null>}  `secret` is for the browser's cookie.
 */
export async function issueCode(db, email, now, { clientKey, signupId = null }) {
  const to = mailbox(email);
  const secret = newSecret();
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  const stored = await accounts.insertCode(db, {
    idHash: await sha256Hex(secret),
    codeHash: await codeHash(secret, code),
    email: to,
    emailKey: emailKey(to),
    at: now.toISOString(),
    expiresAt: later(now, CODE_TTL_MS),
    gapFrom: later(now, -RESEND_GAP_MS),
    busyAfter: BUSY_AFTER,
    busyGapFrom: later(now, -BUSY_GAP_MS),
    dayFrom: later(now, -DAY_MS),
    clientKey,
    signupId,
    each: CODES_PER_ADDRESS,
    eachAgain: CODES_PER_ADDRESS_AGAIN,
  });
  return stored ? { to, code, secret } : null;
}

/** Forget a code whose email didn't go. @param {Database} db @param {string} secret */
export const dropCode = async (db, secret) => accounts.deleteCode(db, await sha256Hex(secret));

/**
 * Where this browser's code went, and whether it can still be used, or null when it has none waiting.
 * @param {Request} request @param {Env} env @param {Date} now
 */
export async function codeWaiting(request, env, now) {
  const secret = codeCookie(env).read(request);
  return secret ? accounts.codeSentTo(env.DB, await sha256Hex(secret), now.toISOString(), CODE_TRIES) : null;
}

/**
 * How long until a network can have another code for an address, in ms: Infinity once it has had the day's.
 * @param {Database} db @param {string} email @param {string | null} clientKey @param {Date} now
 */
export async function codeWait(db, email, clientKey, now) {
  const { everyone, last, sent } = await accounts.codesSent(db, emailKey(email), clientKey, later(now, -DAY_MS));
  if (everyone >= (sent ? CODES_PER_ADDRESS_AGAIN : CODES_PER_ADDRESS)) return Number.POSITIVE_INFINITY;
  const gap = sent < BUSY_AFTER ? RESEND_GAP_MS : BUSY_GAP_MS;
  return last ? Math.max(0, Date.parse(last) + gap - now.getTime()) : 0;
}

/**
 * Sign this browser in with the code typed into it. Returns the new session's cookie, or why not.
 * @param {Request} request @param {Env} env @param {string} typed @param {Date} now
 * @returns {Promise<{ cookie: string, email: string, emailKey: string } | "wrong" | "over">}
 */
export async function redeemCode(request, env, typed, now) {
  const secret = codeCookie(env).read(request);
  if (!secret) return "over";
  const code = typed.replace(/\D/g, "");
  // Not a code at all, such as an empty box: it costs no try.
  if (code.length !== 6) return "wrong";
  const at = now.toISOString();
  const who = await accounts.tryCode(env.DB, await sha256Hex(secret), await codeHash(secret, code), at, CODE_TRIES);
  if (typeof who === "string") return who;
  const id = newSecret();
  await accounts.insertSession(
    env.DB,
    { ...who, idHash: await sha256Hex(id), expiresAt: later(now, SESSION_TTL_MS) },
    at,
  );
  return { cookie: sessionCookie(env).set(id), email: who.email, emailKey: who.emailKey };
}

/**
 * Who is signed in on this browser, or null. `renewal` is the cookie to send again on the first visit in a day, so a
 * device in use stays signed in.
 * @param {Request} request @param {Env} env @param {Date} now
 * @returns {Promise<{ email: string, emailKey: string, renewal: string | null } | null>}
 */
export async function accountSession(request, env, now) {
  const id = sessionCookie(env).read(request);
  if (!id) return null;
  const idHash = await sha256Hex(id);
  const found = await accounts.findSession(env.DB, idHash, now.toISOString());
  if (!found) return null;
  const { email, emailKey: key, expiresAt } = found;
  if (Date.parse(expiresAt) - now.getTime() >= SESSION_TTL_MS - RENEW_AFTER_MS)
    return { email, emailKey: key, renewal: null };
  await accounts.extendSession(
    env.DB,
    { idHash, email, emailKey: key, expiresAt: later(now, SESSION_TTL_MS) },
    now.toISOString(),
  );
  return { email, emailKey: key, renewal: sessionCookie(env).set(id) };
}

/**
 * The details to fill a form in with, for whoever is signed in on this browser, or null.
 * @param {Request} request @param {Env} env @param {Date} now
 * @returns {Promise<{ name: string, email: string, phone: string } | null>}
 */
export async function memberDetails(request, env, now) {
  const session = await accountSession(request, env, now);
  if (!session) return null;
  const { name, phone } = await accounts.detailsOf(env.DB, session.emailKey);
  return { name, email: session.email, phone };
}

/** Sign this browser out. Returns the cookie that clears its own. @param {Request} request @param {Env} env */
export async function signOut(request, env) {
  const id = sessionCookie(env).read(request);
  if (id) await accounts.deleteSession(env.DB, await sha256Hex(id));
  return sessionCookie(env).clear();
}

/** Sign out every device this browser's account is signed in on. Returns the cookie that clears its own. @param {Request} request @param {Env} env @param {Date} now */
export async function signOutEverywhere(request, env, now) {
  const session = await accountSession(request, env, now);
  if (session) await accounts.deleteSessionsOf(env.DB, session.emailKey);
  return sessionCookie(env).clear();
}

/** Sign-ins that have run out, and codes from before yesterday. @param {Database} db @param {Date} now */
export const purgeSignIns = (db, now) => accounts.purgeSignIns(db, now.toISOString(), later(now, -DAY_MS));
