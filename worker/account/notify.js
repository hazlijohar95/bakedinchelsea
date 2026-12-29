// @ts-check
// Sends the code that signs a customer in.

import { signInCode } from "../emails/account.js";
import { email, FORM_LIMITS } from "../notify.js";
import { errorName, logEvent } from "../security/log.js";
import { sha256Hex } from "../security/secrets.js";
import { dropCode } from "./session.js";

/** @typedef {import("../env.js").Env} Env */
/** @typedef {NonNullable<Awaited<ReturnType<typeof import("./session.js").issueCode>>>} Issued */

/**
 * Email a code by `send`, and forget it if it didn't go, so asking for another needn't wait. Returns whether it went.
 * @param {Env} env @param {Issued} issued @param {(issued: Issued) => Promise<boolean>} send
 */
export async function deliverCode(env, issued, send) {
  const sent = await send(issued).catch((error) => {
    logEvent("email_failed", { ref: "account_code", error: errorName(error) });
    return false;
  });
  if (!sent) await dropCode(env.DB, issued.secret);
  return sent;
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
