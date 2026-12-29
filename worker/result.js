// @ts-check
// What a command answers. The HTML admin turns a failure into a flash or a form error; the JSON API into a status code.

/**
 * `not_found`: no such thing. `conflict`: it exists but is no longer where the caller saw it, or the move isn't allowed.
 * `invalid`: the input is wrong, and `field` names the input. `upstream`: CHIP or email failed; trying again may work.
 * @typedef {"not_found" | "conflict" | "invalid" | "upstream"} FailureCode
 * @typedef {{ ok: false, code: FailureCode, error: string, field?: string }} Failure
 */

/**
 * @template {object} [T={}]
 * @typedef {({ ok: true } & T) | Failure} Result
 */

/** @param {FailureCode} code @param {string} error @param {string} [field] @returns {Failure} */
export const fail = (code, error, field) => (field ? { ok: false, code, error, field } : { ok: false, code, error });

/**
 * Who is acting, when, and where work goes that may finish after the reply, such as a customer's email. `hold` is for
 * an email she can still stop: its work starts once EMAIL_HOLD_MS has passed, and must look at the order again first.
 * @typedef {{ actor: string, now: Date, later: (work: Promise<unknown>) => void, hold: (work: () => Promise<unknown>) => void }} Act
 */

/**
 * How long an undo can still stop the email a move sends. Cloudflare ends a request's leftover work 30 seconds after
 * the reply, so this has to stay well under that.
 */
export const EMAIL_HOLD_MS = 20_000;

/** @param {number} ms @returns {Promise<void>} */
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param {string} actor @param {Date} now @param {(work: Promise<unknown>) => void} waitUntil
 * @param {(ms: number) => Promise<void>} pause  `wait`, or a test's own that doesn't.
 * @returns {Act}
 */
export const actOf = (actor, now, waitUntil, pause) => ({
  actor,
  now,
  later: waitUntil,
  hold: (work) => waitUntil(pause(EMAIL_HOLD_MS).then(work)),
});
