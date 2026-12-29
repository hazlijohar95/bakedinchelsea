// @ts-check
// Calling order commands from tests, with the customer emails they queue awaited before the result comes back.

import { move, quote } from "../../worker/orders/commands.js";

/** @typedef {import("../../worker/env.js").Env} Env */
/** @typedef {import("../../worker/domain/order.js").Standing} Standing */

/** An Act whose queued work a test can wait for. @param {string} [actor] @param {Date} [now] */
export function testAct(actor = "marina@example.com", now = new Date()) {
  /** @type {Promise<unknown>[]} */
  const work = [];
  return {
    actor,
    now,
    later: (/** @type {Promise<unknown>} */ p) => void work.push(p),
    hold: (/** @type {() => Promise<unknown>} */ held) => void work.push(held()),
    settled: () => Promise.all(work),
  };
}

/** Move an order as Marina would, and wait for its email. @param {Env} env @param {string} orderId @param {Standing} to @param {string} [actor] */
export async function moveNow(env, orderId, to, actor) {
  const act = testAct(actor);
  const result = await move(env, { orderId, to }, act);
  await act.settled();
  return result.ok;
}

/**
 * @param {Env} env @param {string} requestId
 * @param {{ totalSen: number, pickupDate: string, pickupSlot: string, description: string }} q @param {string} [actor]
 */
export const quoteNow = (env, requestId, q, actor) => quote(env, { requestId, ...q }, testAct(actor));
