// @ts-check
// Reads a pop-up as it stands right now: its record and what is sold, put together by domain/live.js.

import { getPopup, usageOf } from "../db/popups.js";
import { liveOf } from "../domain/live.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").Live} Live */

/** @param {Database} db @param {Popup} popup @param {Date} now @returns {Promise<Live>} */
export async function liveState(db, popup, now) {
  return liveOf(popup, await usageOf(db, popup.id, now), now);
}

/**
 * A pop-up and what's left of it, by id. The record and its usage are read at the same time, not one after the other.
 * Null when there's no such pop-up.
 * @param {Database} db @param {string} id @param {Date} now @returns {Promise<Live | null>}
 */
export async function livePopup(db, id, now) {
  const [popup, usage] = await Promise.all([getPopup(db, id), usageOf(db, id, now)]);
  return popup ? liveOf(popup, usage, now) : null;
}
