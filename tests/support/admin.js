// The admin's loaders and actions without HTTP or React: a seeded database, a signed-in admin, and the emails and
// order moves the actions cause. Each section's loaders and actions take `h.ctx()` and, for actions, `form({...})`.

import { localD1 } from "../../tools/d1-local.mjs";
import * as orders from "../../worker/orders/commands.js";

export const ORIGIN = "http://localhost:8787";
export const ADMIN = "marina@example.com";

/** @typedef {import("../../worker/admin/app.js").AdminCtx} AdminCtx */
/** @typedef {import("../../worker/admin/app.js").Deps} Deps */
/** @typedef {import("../../worker/admin/app.js").ActionResult} ActionResult */

/** A submitted form, as an action receives it. Arrays become repeated fields. @param {Record<string, string | string[]>} fields */
export function form(fields) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) for (const one of [value].flat()) data.append(name, one);
  return data;
}

/**
 * The `to` of an action that succeeded, as a URL to read `?m=` and the rest from. Fails the test on a form error.
 * @param {ActionResult} result
 */
export function landed(result) {
  if (!("to" in result)) throw new Error(`Expected a redirect, got the form error ${JSON.stringify(result)}`);
  return new URL(result.to, ORIGIN);
}

/**
 * @param {{ orders?: Partial<Deps["orders"]>, env?: Record<string, unknown> }} [over]  Order commands to fake, such
 *   as `move` or `quote`, and extra env values.
 */
export function adminHarness(over = {}) {
  const db = localD1();
  // Only what the admin reads; tests aren't type-checked against the full Env.
  const env = { DB: db, ADMIN_EMAILS: `${ADMIN}, other@example.com`, SITE_URL: ORIGIN, DEV: "1", ...over.env };
  /** @type {{ to: string, subject: string, text: string, html?: string }[]} */
  const mails = [];
  /** @type {Promise<unknown>[]} */
  const pending = [];
  /** @type {Deps} */
  const deps = {
    sendEmail: async (_env, mail) => void mails.push(mail),
    orders: { ...orders, ...over.orders },
  };
  /** A signed-in admin at `now`. @param {Date} [now] @returns {AdminCtx} */
  const ctx = (now = new Date()) => {
    /** @param {Promise<unknown>} work */
    const waitUntil = (work) => void pending.push(work);
    return { env, admin: ADMIN, deps, now, waitUntil, act: { actor: ADMIN, now, later: waitUntil } };
  };
  /** Wait for the emails and other work actions leave running after they answer. */
  const settled = () => Promise.all(pending.splice(0));
  return { db, env, deps, mails, ctx, settled };
}
