// @ts-check
// Door mode. The guest list is downloaded when the page opens and kept in IndexedDB, and every tap is queued there
// before it is sent, so the door keeps working without signal and nothing is lost if the page reloads. The server
// applies each queued tap once, by its id, and answers with the fresh guest list. What the screen shows comes from
// door-view.js; this file holds the state, storage, camera and taps.

import {
  checkText,
  codeInLink,
  doorHours,
  guestPanel,
  issuesList,
  linesList,
  onEnter,
  resultsList,
  tally,
  timeOf,
  view,
  walkinBar,
} from "./door-view.js";

/** @typedef {import("./door-view.js").Snapshot} Snapshot */
/** @typedef {import("./door-view.js").Item} Item */
/** @typedef {import("./door-view.js").Selection} Selection */
/** @typedef {import("./door-view.js").View} View */
/** @typedef {Item & { popupId: string, queuedAt: number }} Queued */
/** @typedef {{ uid: string, outcome: string, collectedAt?: string | null, detail?: string }} Result */
/**
 * What this phone remembers beyond the queue, so a reload keeps it: its own walk-ins (newest last, so "undo" takes
 * back this phone's last tap), the warnings not yet cleared, and the passes it handed over.
 * @typedef {{ walkins: { uid: string, slug: string }[], issues: string[], handed: string[] }} Device
 */

const root = /** @type {HTMLElement} */ (document.getElementById("door"));
const popupId = root.dataset.popup ?? "";
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const query = /** @type {HTMLInputElement} */ ($("door-query"));

// ---- Storage ----

/** @type {Promise<IDBDatabase>} */
const store = new Promise((resolve, reject) => {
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

/**
 * @template T
 * @param {"snapshots" | "queue" | "device"} name @param {IDBTransactionMode} mode @param {(s: IDBObjectStore) => IDBRequest<T>} fn
 * @returns {Promise<T>}
 */
async function tx(name, mode, fn) {
  const db = await store;
  return new Promise((resolve, reject) => {
    const request = fn(db.transaction(name, mode).objectStore(name));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// ---- State ----

/** @type {Snapshot | null} */
let snap = null;
/** @type {Queued[]} */
let queue = [];
/** @type {Selection | null} */
let selection = null;
let syncing = false;
/** Whether Marina asked for this sync herself; only then does the status say it is checking. */
let manualSync = false;
const scrollMode = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
/** @type {{ at: number, problem: string | null }} */
let lastSync = { at: 0, problem: null };
/** @type {Device} */
let device = { walkins: [], issues: [], handed: [] };
/** Taps this page queued and hasn't posted yet. Only these can be dropped on undo; once posted, the server may already have applied one. */
const unsent = new Set();
/** What asking CHIP about the open pass has said, keyed by its code, so a redraw keeps it. */
let checking = { id: "", text: "" };
/** When the open pass last changed state, so a tap meant for the button that was just there is ignored. */
let panelChangedAt = 0;
const newId = () => crypto.randomUUID();

const saveDevice = () => tx("device", "readwrite", (s) => s.put(device, popupId)).catch(() => {});

/** @param {string} issue */
function warn(issue) {
  device.issues.push(issue);
  saveDevice();
  $("door-alert").textContent = issue;
}

// ---- Rendering ----

/** @type {WeakMap<HTMLElement, string>} */
const drawn = new WeakMap();

const FOCUS_KEYS = ["walkin", "unwalkin", "check", "guest", "swap"];
const FOCUS_FLAGS = ["data-undo", "data-redeem", "data-close", "data-sync", "data-clear-issues"];

/** A selector that finds the same control again after a redraw. @param {Element} el */
function selectorFor(el) {
  if (!(el instanceof HTMLElement)) return null;
  for (const key of FOCUS_KEYS) {
    const value = el.dataset[key];
    if (value !== undefined) return `[data-${key}="${CSS.escape(value)}"]`;
  }
  const flag = FOCUS_FLAGS.find((f) => el.hasAttribute(f));
  return flag ? `[${flag}]` : null;
}

/**
 * Replace an element's markup only when it changed, so a background sync doesn't reset what Marina is doing. A control
 * that had keyboard focus keeps it across the redraw; if it is gone or disabled, focus stays in the section. `restore`
 * puts back state the markup doesn't carry, such as an open <details>, before focus looks for the control inside it.
 * @param {HTMLElement} el @param {string} markup @param {() => void} [restore]
 */
function setHtml(el, markup, restore) {
  if (drawn.get(el) === markup) return false;
  drawn.set(el, markup);
  const focused = document.activeElement;
  const refocus = focused && el.contains(focused) ? selectorFor(focused) : null;
  const hadFocus = Boolean(focused && el.contains(focused));
  el.innerHTML = markup;
  restore?.();
  if (hadFocus) {
    const again = refocus ? el.querySelector(refocus) : null;
    if (again instanceof HTMLElement && !again.matches(":disabled")) again.focus({ preventScroll: true });
    else el.focus({ preventScroll: true });
  }
  return true;
}

function renderSync() {
  const el = $("door-sync");
  const waiting = queue.length;
  const taps = `${waiting} tap${waiting === 1 ? "" : "s"}`;
  // The line is a live region: it is written only when its words change, and a background check leaves it alone.
  if (snap && !lastSync.problem && syncing && !waiting && !manualSync) return;
  el.dataset.state = lastSync.problem ? "problem" : waiting ? "waiting" : "synced";
  const text = !snap
    ? (lastSync.problem ?? "Loading the guest list…")
    : lastSync.problem
      ? `${lastSync.problem}${waiting ? ` ${taps} saved on this phone.` : ""}`
      : syncing
        ? waiting
          ? `Sending ${taps}…`
          : "Checking…"
        : waiting
          ? `${taps} saved on this phone, waiting for signal.`
          : `All synced at ${timeOf(new Date(lastSync.at).toISOString())}.`;
  if (el.textContent !== text) el.textContent = text;
}

/** @param {View | null} v */
function renderGuest(v) {
  const panel = $("door-guest");
  const panelView =
    snap && selection && v
      ? guestPanel({
          selection,
          view: v,
          popup: snap.popup,
          now: Date.now(),
          handedHere: selection.kind === "guest" && device.handed.includes(selection.id),
          checking: checking.id === (selection.kind === "guest" ? selection.id : selection.code) ? checking.text : "",
        })
      : null;
  if (!panelView) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  if (panel.dataset.status !== panelView.status) panelChangedAt = Date.now();
  panel.dataset.status = panelView.status;
  // A swap half chosen survives a redraw: the open section and each picked flavour are carried across.
  const swap = panel.querySelector("details.door-swap");
  const open = swap instanceof HTMLDetailsElement && swap.open;
  const picked = new Map(
    Array.from(panel.querySelectorAll("select[data-swap]"), (s) => [
      s instanceof HTMLSelectElement ? (s.dataset.swap ?? "") : "",
      s instanceof HTMLSelectElement ? s.value : "",
    ]),
  );
  setHtml(panel, panelView.html, () => {
    const fresh = panel.querySelector("details.door-swap");
    if (fresh instanceof HTMLDetailsElement) fresh.open = open;
    for (const s of panel.querySelectorAll("select[data-swap]")) {
      if (!(s instanceof HTMLSelectElement)) continue;
      const value = picked.get(s.dataset.swap ?? "") ?? "";
      const option = Array.from(s.options).find((o) => o.value === value);
      if (option && !option.disabled) s.value = value;
    }
    showMix();
  });
}

/** The swaps picked on the open pass. */
const pickedSwaps = () =>
  Array.from($("door-guest").querySelectorAll("select[data-swap]"))
    .map((s) => (s instanceof HTMLSelectElement ? { from: s.dataset.swap ?? "", to: s.value } : { from: "", to: "" }))
    .filter((s) => s.from && s.to);

/** The open pass's slices with the picked swaps applied, so she hands over what the list says. */
function showMix() {
  const list = $("door-guest").querySelector(".door-lines");
  const guest =
    snap && selection?.kind === "guest" ? view(snap, queue).guests.find((g) => g.id === selection?.id) : undefined;
  if (!list || !snap || guest?.status !== "paid") return;
  list.innerHTML = linesList(guest.lines, pickedSwaps(), snap.popup.flavours);
}

function render() {
  const v = snap ? view(snap, queue) : null;
  renderSync();
  renderGuest(v);
  const issues = $("door-issues");
  issues.hidden = device.issues.length === 0;
  setHtml(issues, device.issues.length ? issuesList(device.issues) : "");
  if (!snap || !v) return;
  setHtml($("door-walkins"), walkinBar(v, snap.popup, Date.now()));
  setHtml($("door-tally"), tally(v, device.walkins));
  if (setHtml($("door-results"), resultsList(query.value, v))) {
    const found = $("door-results").querySelectorAll("[data-guest]").length;
    $("door-found").textContent =
      query.value.trim().length < 2
        ? ""
        : found
          ? `${found} ${found === 1 ? "pass matches" : "passes match"}`
          : "No pass matches";
  }
}

// ---- Queue and sync ----

/**
 * Queue a tap. It joins the in-memory queue before anything is awaited, so the screen redraws from it at once and a
 * second tap in the same moment sees the first.
 * @param {Item} item
 */
function enqueue(item) {
  const row = { ...item, popupId, queuedAt: Date.now() };
  queue.push(row);
  unsent.add(row.uid);
  render();
  tx("queue", "readwrite", (s) => s.put(row))
    .catch(() => {})
    .then(() => sync());
}

/** Take back a tap not yet posted. @param {string} uid */
function drop(uid) {
  unsent.delete(uid);
  queue = queue.filter((i) => i.uid !== uid);
  render();
  tx("queue", "readwrite", (s) => s.delete(uid)).catch(() => {});
}

/** @param {Result} r @param {Queued | undefined} item */
function noteResult(r, item) {
  if (!item) return;
  if (item.type === "redeem") {
    if (r.outcome === "already_collected")
      warn(
        `${item.orderId} was already collected${r.collectedAt ? ` at ${timeOf(r.collectedAt)}` : ""}, before this hand-over at ${timeOf(item.at)}. The slices may have gone out twice.`,
      );
    else if (r.outcome === "not_paid")
      warn(`${item.orderId} wasn't paid when it was handed over at ${timeOf(item.at)}.`);
    else if (r.outcome === "cancelled")
      warn(`${item.orderId} is cancelled, but was handed over at ${timeOf(item.at)}.`);
    else if (r.outcome === "outside_hours")
      warn(`${item.orderId} was tapped outside the pop-up's hours, so it wasn't recorded.`);
    else if (r.outcome === "unknown") warn(`${item.orderId} isn't a pass for this pop-up.`);
    if (r.detail) warn(`${item.orderId}: ${r.detail}`);
  } else if (item.type === "walkin" && r.outcome !== "recorded") {
    device.walkins = device.walkins.filter((w) => w.uid !== item.uid);
    saveDevice();
    if (r.outcome === "none_left")
      warn(`A walk-in slice at ${timeOf(item.at)} wasn't counted because none of that flavour was free.`);
    else if (r.outcome === "outside_hours")
      warn(`A walk-in slice at ${timeOf(item.at)} was tapped outside the pop-up's hours, so it wasn't counted.`);
    else if (r.outcome === "cancelled") warn("This pop-up is cancelled. Nothing more is recorded.");
  } else if (r.outcome === "cancelled") {
    warn("This pop-up is cancelled. Nothing more is recorded.");
  }
}

const BATCH = 25;

async function sync(manual = false) {
  if (syncing) return;
  syncing = true;
  manualSync = manual;
  renderSync();
  try {
    do {
      const batch = queue.slice(0, BATCH);
      for (const i of batch) unsent.delete(i.uid);
      const body = new FormData();
      body.set("payload", JSON.stringify({ items: batch.map(({ popupId: _p, queuedAt: _q, ...item }) => item) }));
      const response = await fetch(`/admin/popups/${popupId}/door/sync`, {
        method: "POST",
        body,
        headers: { accept: "application/json" },
      });
      if (!(response.headers.get("content-type") ?? "").includes("application/json")) {
        lastSync = { at: lastSync.at, problem: "Signed out. Open the admin in a new tab, sign in, then come back." };
        break;
      }
      if (!response.ok) {
        lastSync = { at: lastSync.at, problem: "The shop couldn't take the taps just now. Trying again shortly." };
        break;
      }
      const data = /** @type {Snapshot & { results: Result[] }} */ (await response.json());
      const byUid = new Map(batch.map((i) => [i.uid, i]));
      for (const r of data.results) {
        noteResult(r, byUid.get(r.uid));
        await tx("queue", "readwrite", (s) => s.delete(r.uid));
      }
      const done = new Set(data.results.map((r) => r.uid));
      queue = queue.filter((i) => !done.has(i.uid));
      snap = { serverTime: data.serverTime, popup: data.popup, inventory: data.inventory, guests: data.guests };
      await tx("snapshots", "readwrite", (s) => s.put(snap, popupId));
      lastSync = { at: Date.now(), problem: null };
      const awaited = selection?.kind === "missing" ? selection.code : null;
      if (awaited && snap.guests.some((g) => g.id === awaited))
        openPass({ kind: "guest", id: awaited }, { quiet: true });
      render();
      // The server answers as many taps as it can each time; a reply that answers none means try again later.
      if (batch.length && !done.size) break;
    } while (queue.length > 0);
  } catch {
    lastSync = { at: lastSync.at, problem: navigator.onLine ? "Couldn't reach the shop." : "No signal." };
  } finally {
    syncing = false;
    manualSync = false;
    render();
  }
}

/**
 * Ask CHIP whether a pass is paid. Online only: the answer brings the fresh guest list, so a pass confirmed now opens
 * ready to hand over.
 * @param {string} id
 */
async function checkPayment(id) {
  checking = { id, text: "Asking CHIP…" };
  render();
  try {
    const body = new FormData();
    body.set("order", id);
    const response = await fetch(`/admin/popups/${popupId}/door/check`, {
      method: "POST",
      body,
      headers: { accept: "application/json" },
    });
    if (!(response.headers.get("content-type") ?? "").includes("application/json")) {
      checking = { id, text: "Signed out. Open the admin in a new tab, sign in, then come back." };
    } else {
      const data = /** @type {Snapshot & { outcome: string }} */ (await response.json());
      snap = { serverTime: data.serverTime, popup: data.popup, inventory: data.inventory, guests: data.guests };
      await tx("snapshots", "readwrite", (s) => s.put(snap, popupId)).catch(() => {});
      checking = { id, text: checkText(data.outcome) };
      if (selection?.kind === "missing" && snap.guests.some((g) => g.id === id)) selection = { kind: "guest", id };
    }
  } catch {
    checking = { id, text: checkText("offline") };
  }
  render();
}

// ---- Camera ----

/** @typedef {{ detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> }} Detector */

/** @type {"off" | "starting" | "on"} */
let camera = "off";
/** @type {MediaStream | null} */
let stream = null;
/** The last code read, so keep-scanning doesn't reopen the pass still in front of the lens. */
let lastRead = { code: "", at: 0 };
const keepScanning = () => /** @type {HTMLInputElement} */ ($("door-keep")).checked;

function stopCamera() {
  camera = "off";
  for (const track of stream?.getTracks() ?? []) track.stop();
  stream = null;
  $("door-camera").hidden = true;
}

/** @returns {Promise<Detector | null>} A QR reader, or null where the browser can't read QR codes. */
async function qrDetector() {
  /** @type {unknown} */
  const Detector = Reflect.get(window, "BarcodeDetector");
  if (typeof Detector !== "function" || !navigator.mediaDevices) return null;
  try {
    /** @type {unknown} */
    const formats = await Reflect.get(Detector, "getSupportedFormats")?.call(Detector);
    if (!Array.isArray(formats) || !formats.includes("qr_code")) return null;
    return /** @type {Detector} */ (Reflect.construct(Detector, [{ formats: ["qr_code"] }]));
  } catch {
    return null;
  }
}

async function startCamera() {
  if (camera !== "off") return;
  camera = "starting";
  const detector = await qrDetector();
  const video = /** @type {HTMLVideoElement} */ ($("door-video"));
  try {
    if (!detector) throw new Error("no QR reader");
    const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    // Closed, or the page hidden, while the permission prompt was up.
    if (camera !== "starting") {
      for (const track of opened.getTracks()) track.stop();
      return;
    }
    stream = opened;
    video.srcObject = stream;
    $("door-camera").hidden = false;
    await video.play();
  } catch {
    stopCamera();
    warn("The camera didn't start. Allow camera access in the browser's settings, or type the code instead.");
    render();
    return;
  }
  camera = "on";
  $("door-camera").scrollIntoView({ block: "start", behavior: scrollMode });
  const tick = async () => {
    if (camera !== "on" || !detector) return;
    try {
      const found = await detector.detect(video);
      const code = found.map((f) => codeInLink(f.rawValue)).find(Boolean);
      if (code && !(code === lastRead.code && Date.now() - lastRead.at < 4000)) {
        lastRead = { code, at: Date.now() };
        if (!keepScanning()) stopCamera();
        openPass(snap?.guests.some((g) => g.id === code) ? { kind: "guest", id: code } : { kind: "missing", code });
      }
    } catch {}
    setTimeout(tick, 150);
  };
  tick();
}

// ---- Opening a pass ----

/** @param {Selection} next @param {{ quiet?: boolean }} [opts]  quiet: opened by a background sync, so focus stays put. */
function openPass(next, { quiet = false } = {}) {
  selection = next;
  if (next.kind === "missing") sync();
  else navigator.vibrate?.(60);
  render();
  const panel = $("door-guest");
  if (quiet) return;
  panel.scrollIntoView({ block: "start", behavior: scrollMode });
  // Focus goes to the pass's heading, so a screen reader reads who it is once instead of the whole panel.
  panel.querySelector("h2")?.focus({ preventScroll: true });
}

/**
 * Ready for the next person: the box cleared, or the camera back in view when it stays on. With the camera on, focus
 * goes to its Close button rather than the box, which would raise the phone's keyboard over the viewfinder.
 */
function nextPerson() {
  query.value = "";
  render();
  if (camera === "on") {
    $("door-camera").scrollIntoView({ block: "start", behavior: scrollMode });
    $("door-camera-close").focus({ preventScroll: true });
  } else query.focus();
}

// ---- Events ----

root.addEventListener("click", (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  const button = target.closest("button");
  if (!button || button.disabled) return;
  const at = new Date().toISOString();
  const v = snap ? view(snap, queue) : null;
  const chosen = selection;
  const open = chosen?.kind === "guest" ? v?.guests.find((g) => g.id === chosen.id) : undefined;
  const hoursOpen = snap ? doorHours(snap.popup, Date.parse(at)).open : false;
  if (button.id === "door-scan") startCamera();
  else if (button.id === "door-camera-close") {
    stopCamera();
    $("door-scan").focus();
  } else if (button.hasAttribute("data-sync")) sync(true);
  else if (button.dataset.check) checkPayment(button.dataset.check);
  else if (button.dataset.guest) openPass({ kind: "guest", id: button.dataset.guest });
  else if (button.hasAttribute("data-close")) {
    selection = null;
    nextPerson();
  } else if (button.hasAttribute("data-redeem")) {
    // The view already has any queued hand-over applied, so a second tap on the same pass finds it collected.
    if (open?.status !== "paid" || !hoursOpen) return;
    const replace = pickedSwaps();
    device.handed = [...device.handed.filter((id) => id !== open.id), open.id];
    saveDevice();
    enqueue({ uid: newId(), type: "redeem", orderId: open.id, at, replace });
    nextPerson();
  } else if (button.hasAttribute("data-undo")) {
    if (open?.status !== "collected" || Date.now() - panelChangedAt < 1000) return;
    device.handed = device.handed.filter((id) => id !== open.id);
    saveDevice();
    const pending = queue.find((i) => i.type === "redeem" && i.orderId === open.id && unsent.has(i.uid));
    if (pending) drop(pending.uid);
    else enqueue({ uid: newId(), type: "undo_redeem", orderId: open.id, at });
  } else if (button.dataset.walkin) {
    if (!hoursOpen) return;
    const uid = newId();
    device.walkins.push({ uid, slug: button.dataset.walkin });
    saveDevice();
    enqueue({ uid, type: "walkin", slug: button.dataset.walkin, at });
  } else if (button.dataset.unwalkin) {
    const slug = button.dataset.unwalkin;
    const index = device.walkins.findLastIndex((w) => w.slug === slug);
    if (index < 0) return;
    const [mine] = device.walkins.splice(index, 1);
    saveDevice();
    if (unsent.has(mine.uid)) drop(mine.uid);
    else enqueue({ uid: newId(), type: "undo_walkin", target: mine.uid, slug, at });
  } else if (button.hasAttribute("data-clear-issues")) {
    device.issues = [];
    saveDevice();
    render();
    // The warnings card is hidden now, so focus moves on to the section after it.
    $("door-tally").focus({ preventScroll: true });
  }
});

query.addEventListener("input", render);
$("door-guest").addEventListener("change", (event) => {
  if (event.target instanceof HTMLSelectElement && event.target.matches("[data-swap]")) showMix();
});
$("door-code").addEventListener("submit", (event) => {
  event.preventDefault();
  const next = snap ? onEnter(query.value, view(snap, queue).guests) : null;
  if (next) openPass(next);
});

window.addEventListener("online", () => sync());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopCamera();
  else sync();
});
window.addEventListener("pagehide", stopCamera);
setInterval(() => {
  if (!document.hidden) sync();
}, 20_000);
window.addEventListener("beforeunload", (event) => {
  if (queue.length > 0) event.preventDefault();
});

(async () => {
  try {
    snap = (await tx("snapshots", "readonly", (s) => s.get(popupId))) ?? null;
    queue = (await tx("queue", "readonly", (s) => s.getAll()))
      .filter((i) => i.popupId === popupId)
      .sort((a, b) => a.queuedAt - b.queuedAt);
    device = { ...device, ...((await tx("device", "readonly", (s) => s.get(popupId))) ?? {}) };
  } catch {
    lastSync = { at: 0, problem: "This browser can't save the guest list. Keep signal on, or use another phone." };
  }
  if (await qrDetector()) $("door-scanning").hidden = false;
  render();
  await sync();
})();
