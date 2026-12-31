// @ts-check
// Sends the code that signs a customer in.

import { codesFrom } from "../db/accounts.js";
import { emailsSent } from "../db/ledger.js";
import { signInCode } from "../emails/account.js";
import { email, FORM_LIMITS } from "../notify.js";
import { errorName, logEvent } from "../security/log.js";
import { sha256Hex } from "../security/secrets.js";
import { CODES_KEPT, CODES_PER_NETWORK, dropCode } from "./session.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../env.js").Env} Env */
/** @typedef {NonNullable<Awaited<ReturnType<typeof import("./session.js").issueCode>>>} Issued */

/**
 * Whether the day's codes have room for one more from this network: "full" when they don't, or when it has had its
 * share and half of everyone's are gone, and "kept" when only those for addresses we know are left.
 * @param {Database} db @param {string | null} clientKey @param {Date} now
 * @returns {Promise<"open" | "kept" | "full">}
 */
export async function codeRoom(db, clientKey, now) {
  const { kinds, total } = FORM_LIMITS.account_code;
  const [sent, theirs] = await Promise.all([
    emailsSent(db, kinds, now),
    codesFrom(db, clientKey, new Date(now.getTime() - 24 * 60 * 60_000).toISOString()),
  ]);
  if (sent >= (theirs < CODES_PER_NETWORK ? total : total / 2)) return "full";
  return sent < total - CODES_KEPT ? "open" : "kept";
}

/**
 * Email a code by `send`, and forget it if it didn't go, so asking for another needn't wait.
 * "full" means the day's emails have run out, so trying again soon won't help.
 * @param {Env} env @param {Issued} issued @param {(issued: Issued) => Promise<boolean>} send
 * @returns {Promise<"sent" | "full" | "failed">}
 */
export async function deliverCode(env, issued, send) {
  /** @type {"sent" | "full" | "failed"} */
  let went = "failed";
  try {
    went = (await send(issued)) ? "sent" : "full";
    if (went === "full") logEvent("code_limit_reached");
  } catch (error) {
    logEvent("email_failed", { ref: "account_code", error: errorName(error) });
  }
  if (went !== "sent") await dropCode(env.DB, issued.secret);
  return went;
}

/** The code in an email of its own. @param {Env} env @param {{ kept?: boolean }} [options] */
export const codeEmail =
  (env, options) =>
  async (/** @type {Issued} */ { to, code, secret }) =>
    email(
      env,
      "account_code",
      await sha256Hex(secret),
      to,
      signInCode(code, env.SITE_URL, options),
      FORM_LIMITS.account_code,
    );
