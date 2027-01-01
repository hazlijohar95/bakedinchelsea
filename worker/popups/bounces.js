// @ts-check
// Queue: finds the priority list's emails that never arrived. Sending one only hands it to Cloudflare, which tells us
// through a queue when it bounces (docs/operations.md, "Emails that bounce"). An email we had down as sent to that
// address then counts as failed: Marina sees it, and it is tried again like any other.
// Events: https://developers.cloudflare.com/email-service/reference/event-subscriptions/

import { bouncePriority } from "../db/priority.js";
import { errorName, logEvent } from "../security/log.js";

/** @typedef {import("../env.js").Env} Env */

/** What Cloudflare calls an email that won't arrive: bounced, never delivered, or to an address it no longer sends to. */
const LOST = /^cf\.email\.sending\.message\.(bounced|failed|rejected)$/;

/** @param {unknown} value @returns {Record<string, unknown>} */
const record = (value) => (value && typeof value === "object" ? /** @type {Record<string, unknown>} */ (value) : {});

/**
 * Who an event says an email didn't reach, and when. Empty for any other event.
 * @param {unknown} body @returns {{ email: string, at: string }[]}
 */
function lost(body) {
  const event = record(body);
  const email = record(event.payload).recipient;
  const at = record(event.metadata).eventTimestamp;
  if (typeof event.type !== "string" || !LOST.test(event.type)) return [];
  if (typeof email !== "string" || typeof at !== "string" || Number.isNaN(Date.parse(at))) return [];
  return [{ email: email.toLowerCase(), at }];
}

/**
 * Events can come twice or late; either is harmless. When it throws, the queue brings the same ones again later.
 * @param {Env} env @param {unknown[]} events @param {Date} now
 */
export async function recordBounces(env, events, now) {
  const bounced = events.flatMap(lost);
  if (!bounced.length) return;
  try {
    await bouncePriority(env.DB, bounced, now);
  } catch (error) {
    logEvent("bounces_unknown", { error: errorName(error) });
    throw error;
  }
}
