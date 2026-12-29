// @ts-check
// Door mode's offline queue as plain functions: what one sync sends, what the server's answer to each tap means for
// Marina, and the sync line's words. No DOM and no storage, so it can be tested; app/components/door.tsx runs them.

import { timeOf } from "./door-view.js";

/** @typedef {import("./door-view.js").Item} Item */
/** @typedef {import("./door-view.js").Snapshot} Snapshot */
/** A tap waiting on this phone, as IndexedDB keeps it. @typedef {Item & { popupId: string, queuedAt: number }} Queued */
/** The server's answer to one tap (worker/popups/door.js). @typedef {{ uid: string, outcome: string, collectedAt?: string | null, detail?: string }} Result */
/**
 * What this phone remembers beyond the queue, so a reload keeps it: its own walk-ins (newest last, so "undo" takes
 * back this phone's last tap; `at` is missing from ones saved before it existed), the warnings not yet cleared, and the passes it handed over.
 * @typedef {{ walkins: { uid: string, slug: string, at?: string }[], issues: string[], handed: string[] }} Device
 */

/** Taps per sync. The server answers as many as fit its query budget and the rest go next time. */
export const BATCH = 25;

export const SIGNED_OUT = "Signed out. Open the admin in a new tab, sign in, then come back.";
export const REFUSED = "The shop couldn't take the taps just now. Trying again shortly.";
export const NO_STORAGE = "This browser can't save the guest list. Keep signal on, or use another phone.";
export const CAMERA_FAILED =
  "The camera didn't start. Allow camera access in the browser's settings, or type the code instead.";
const CANCELLED = "This pop-up is cancelled. Nothing more is recorded.";

/**
 * The next sync's taps, oldest first, and the form field that carries them. What only this phone needs (which
 * pop-up, when it was queued) stays behind.
 * @param {Queued[]} queue @returns {{ batch: Queued[], payload: string }}
 */
export function outgoing(queue) {
  const batch = queue.slice(0, BATCH);
  return { batch, payload: JSON.stringify({ items: batch.map(({ popupId: _p, queuedAt: _q, ...item }) => item) }) };
}

/**
 * What the server's answer to a tap means: the warnings to show, and whether the tap was a walk-in this phone should
 * stop offering to undo, because it was never counted.
 * @param {Result} r @param {Queued | undefined} item @returns {{ issues: string[], forgetWalkin: boolean }}
 */
export function notesFor(r, item) {
  /** @type {string[]} */
  const issues = [];
  if (!item) return { issues, forgetWalkin: false };
  if (item.type === "redeem") {
    if (r.outcome === "already_collected")
      issues.push(
        `${item.orderId} was already collected${r.collectedAt ? ` at ${timeOf(r.collectedAt)}` : ""}, before this hand-over at ${timeOf(item.at)}. The slices may have gone out twice.`,
      );
    else if (r.outcome === "not_paid")
      issues.push(`${item.orderId} wasn't paid when it was handed over at ${timeOf(item.at)}.`);
    else if (r.outcome === "cancelled")
      issues.push(`${item.orderId} is cancelled, but was handed over at ${timeOf(item.at)}.`);
    else if (r.outcome === "outside_hours")
      issues.push(`${item.orderId} was tapped outside the pop-up's hours, so it wasn't recorded.`);
    else if (r.outcome === "unknown") issues.push(`${item.orderId} isn't a pass for this pop-up.`);
    if (r.detail) issues.push(`${item.orderId}: ${r.detail}`);
    return { issues, forgetWalkin: false };
  }
  if (item.type === "walkin" && r.outcome !== "recorded") {
    if (r.outcome === "none_left")
      issues.push(`A walk-in slice at ${timeOf(item.at)} wasn't counted because none of that flavour was free.`);
    else if (r.outcome === "outside_hours")
      issues.push(`A walk-in slice at ${timeOf(item.at)} was tapped outside the pop-up's hours, so it wasn't counted.`);
    else if (r.outcome === "cancelled") issues.push(CANCELLED);
    return { issues, forgetWalkin: true };
  }
  if (r.outcome === "cancelled") issues.push(CANCELLED);
  return { issues, forgetWalkin: false };
}

/**
 * The sync line: how many taps wait on this phone, or when it last synced, or what went wrong. The line is a live
 * region, so a background check that hasn't changed anything leaves it as it was: null means leave it.
 * @param {{ loaded: boolean, problem: string | null, syncing: boolean, manual: boolean, waiting: number, at: number }} s
 * @returns {{ state: "problem" | "waiting" | "synced", text: string } | null}
 */
export function syncLine({ loaded, problem, syncing, manual, waiting, at }) {
  if (loaded && !problem && syncing && !waiting && !manual) return null;
  const taps = `${waiting} tap${waiting === 1 ? "" : "s"}`;
  const text = !loaded
    ? (problem ?? "Loading the guest list…")
    : problem
      ? `${problem}${waiting ? ` ${taps} saved on this phone.` : ""}`
      : syncing
        ? waiting
          ? `Sending ${taps}…`
          : "Checking…"
        : waiting
          ? `${taps} saved on this phone, waiting for signal.`
          : `All synced at ${timeOf(new Date(at).toISOString())}.`;
  return { state: problem ? "problem" : waiting ? "waiting" : "synced", text };
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === "object" && v !== null;

/**
 * The guest list inside a door/sync or door/check reply, or null when the reply isn't one, such as an error.
 * @param {unknown} data @returns {Snapshot | null}
 */
export function snapshotIn(data) {
  if (!isRecord(data) || typeof data.serverTime !== "string" || !isRecord(data.popup)) return null;
  if (!Array.isArray(data.inventory) || !Array.isArray(data.guests)) return null;
  // The server built it from the same shape (worker/popups/door.js), so the checks above are enough to trust it.
  const { serverTime, popup, inventory, guests } = /** @type {Snapshot} */ (data);
  return { serverTime, popup, inventory, guests };
}

/** The per-tap answers in a door/sync reply. @param {unknown} data @returns {Result[]} */
export function resultsIn(data) {
  if (!isRecord(data) || !Array.isArray(data.results)) return [];
  /** @type {unknown[]} */
  const results = data.results;
  return results.filter(
    /** @returns {r is Result} */ (r) => isRecord(r) && typeof r.uid === "string" && typeof r.outcome === "string",
  );
}

/** The outcome in a door/check reply. @param {unknown} data */
export const outcomeIn = (data) => (isRecord(data) && typeof data.outcome === "string" ? data.outcome : "unknown");
