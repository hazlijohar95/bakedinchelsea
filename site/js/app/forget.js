// @ts-check
// "Forget this device", for a shared phone: everything this site keeps in the browser about who used it. The box goes
// too, since a plaque's message can carry a name.

import { read, write } from "../shop/box.js";
import { forgetOrders, loadOrders } from "./orders.js";

/** Kept until they're removed: contact details, the box, the checkout being paid, and the waitlist's thank-you. */
const LOCAL = ["bic.details", "bic.box", "bic.placed", "bic.paying", "bic.waitlist.joined"];
/** What was typed in this tab. */
const SESSION = ["bic.checkout", "bic.preorder", "bic.waitlist"];
/** The passes kept for a venue with no signal (js/shop/pass.js). */
const PASSES = "bic-pass-v1";

/** Whether this browser holds anything of someone's, besides passes. @param {Storage | undefined} local */
export const remembers = (local) =>
  loadOrders(local).length > 0 || ["bic.details", "bic.waitlist.joined"].some((key) => read(local, key) !== null);

/** Whether a pass is saved here. @param {CacheStorage | undefined} caches */
export async function savedPass(caches) {
  try {
    return (await caches?.has(PASSES)) ?? false;
  } catch {
    return false;
  }
}

/** @param {{ local?: Storage, session?: Storage, caches?: CacheStorage }} browser */
export async function forgetDevice({ local, session, caches }) {
  forgetOrders(local);
  for (const key of LOCAL) write(local, key, null);
  for (const key of SESSION) write(session, key, null);
  try {
    await caches?.delete(PASSES);
  } catch {}
}
