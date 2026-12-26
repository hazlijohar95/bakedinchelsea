// @ts-check
// Where door mode keeps its guest list, queue and device notes: IndexedDB, under the same names the old door page
// used, so taps a phone queued before the move still sync. Opened on first use, so importing this does nothing.

import { doorIsDone } from "./door-view.js";

/** @typedef {import("./door-view.js").Snapshot} Snapshot */
/** @typedef {import("./door-queue.js").Queued} Queued */
/** @typedef {import("./door-queue.js").Device} Device */
/** @typedef {"snapshots" | "queue" | "device"} StoreName */

/** @type {Promise<IDBDatabase> | null} */
let opening = null;

/** @returns {Promise<IDBDatabase>} */
function database() {
  opening ??= new Promise((resolve, reject) => {
    const open = indexedDB.open("bic-door", 2);
    open.onupgradeneeded = () => {
      const names = open.result.objectStoreNames;
      if (!names.contains("snapshots")) open.result.createObjectStore("snapshots");
      if (!names.contains("queue")) open.result.createObjectStore("queue", { keyPath: "uid" });
      if (!names.contains("device")) open.result.createObjectStore("device");
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return opening;
}

/**
 * @template T
 * @param {StoreName} name @param {IDBTransactionMode} mode @param {(s: IDBObjectStore) => IDBRequest<T>} fn
 * @returns {Promise<T>}
 */
async function tx(name, mode, fn) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = fn(db.transaction(name, mode).objectStore(name));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Everything this phone saved for a pop-up: its last guest list, its unsent taps oldest first, and its notes.
 * Rejects where the browser can't store anything.
 * @param {string} popupId
 * @returns {Promise<{ snap: Snapshot | null, queue: Queued[], device: Partial<Device> | null }>}
 */
export async function loadSaved(popupId) {
  /** @type {Snapshot | undefined} */
  const snap = await tx("snapshots", "readonly", (s) => s.get(popupId));
  /** @type {Queued[]} */
  const all = await tx("queue", "readonly", (s) => s.getAll());
  /** @type {Partial<Device> | undefined} */
  const device = await tx("device", "readonly", (s) => s.get(popupId));
  return {
    snap: snap ?? null,
    queue: all.filter((i) => i.popupId === popupId).sort((a, b) => a.queuedAt - b.queuedAt),
    device: device ?? null,
  };
}

/** @param {string} popupId @param {Snapshot} snap */
export const saveSnapshot = (popupId, snap) => tx("snapshots", "readwrite", (s) => s.put(snap, popupId));

/** @param {string} popupId @param {Device} device */
export const saveDevice = (popupId, device) => tx("device", "readwrite", (s) => s.put(device, popupId));

/** @param {Queued} row */
export const saveTap = (row) => tx("queue", "readwrite", (s) => s.put(row));

/** @param {string} uid */
export const forgetTap = (uid) => tx("queue", "readwrite", (s) => s.delete(uid));

/**
 * Remove a pop-up's saved guest list, with its guests' names and phones. Its unsent taps stay until they sync.
 * @param {string} popupId
 */
export const forgetSnapshot = (popupId) => tx("snapshots", "readwrite", (s) => s.delete(popupId));

/** Remove every saved guest list, on signing out. Unsent taps stay, to sync when someone signs in again. */
export const forgetGuestLists = () => tx("snapshots", "readwrite", (s) => s.clear());

/**
 * Remove what is saved for pop-ups whose door has closed, once their taps are all sent.
 * @param {number} now
 */
export async function forgetClosedDoors(now) {
  /** @type {Snapshot[]} */
  const snaps = await tx("snapshots", "readonly", (s) => s.getAll());
  /** @type {IDBValidKey[]} */
  const ids = await tx("snapshots", "readonly", (s) => s.getAllKeys());
  /** @type {Queued[]} */
  const queue = await tx("queue", "readonly", (s) => s.getAll());
  const done = ids.filter((id, i) => doorIsDone(snaps[i], now) && !queue.some((q) => q.popupId === id));
  for (const id of done) {
    await tx("snapshots", "readwrite", (s) => s.delete(id));
    await tx("device", "readwrite", (s) => s.delete(id));
  }
}
