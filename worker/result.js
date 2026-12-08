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
 * Who is acting, when, and where work goes that may finish after the reply, such as a customer's email.
 * @typedef {{ actor: string, now: Date, later: (work: Promise<unknown>) => void }} Act
 */
