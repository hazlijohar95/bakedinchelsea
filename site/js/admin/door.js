// @ts-check
// Door mode. The guest list is downloaded when the page opens and kept in IndexedDB, and every tap is queued there
// before it is sent, so the door keeps working without signal and nothing is lost if the page reloads. The server
// applies each queued tap once, by its id, and answers with the fresh guest list.

const root = /** @type {HTMLElement} */ (document.getElementById("door"));
const popupId = root.dataset.popup ?? "";
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * @typedef {{ id: string, name: string, phone: string, lines: { slug: string, name: string, qty: number }[],
 *   slices: number, window: string | null, status: string, collectedAt: string | null, handovers: number }} Guest
 * @typedef {{ slug: string, name: string, stock: number, held: number, walkins: number, replacements: number,
 *   left: number }} Stock
 * @typedef {{ serverTime: string, popup: { id: string, title: string, startsAt: string, endsAt: string, phase: string,
 *   flavours: { slug: string, name: string }[] }, inventory: Stock[], guests: Guest[] }} Snapshot
 * @typedef {{ uid: string, type: "redeem", orderId: string, at: string, replace: { from: string, to: string }[] }
 *   | { uid: string, type: "undo_redeem", orderId: string, at: string }
 *   | { uid: string, type: "walkin", slug: string, at: string }
 *   | { uid: string, type: "undo_walkin", target: string, slug: string, at: string }} Item
 * @typedef {{ uid: string, outcome: string, collectedAt?: string | null, detail?: string }} Result
 */

// ---- Storage ----

/** @type {Promise<IDBDatabase>} */
const store = new Promise((resolve, reject) => {
  const open = indexedDB.open("bic-door", 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore("snapshots");
    open.result.createObjectStore("queue", { keyPath: "uid" });
  };
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});

/**
 * @template T
 * @param {"snapshots" | "queue"} name @param {IDBTransactionMode} mode @param {(s: IDBObjectStore) => IDBRequest<T>} fn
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

/** @returns {Promise<(Item & { popupId: string, queuedAt: number })[]>} */
const queued = async () =>
  (await tx("queue", "readonly", (s) => s.getAll()))
    .filter((i) => i.popupId === popupId)
    .sort((a, b) => a.queuedAt - b.queuedAt);

// ---- State ----

/** @type {Snapshot | null} */
let snap = null;
/** @type {(Item & { popupId: string, queuedAt: number })[]} */
let queue = [];
/** @type {string | null} */
let selected = null;
let syncing = false;
/** @type {{ at: number, problem: string | null }} */
let lastSync = { at: 0, problem: null };
/** Walk-in ids tapped on this device, newest last, so "undo" takes back this device's own tap. @type {{ uid: string, slug: string }[]} */
const myWalkins = [];
/** Taps this page queued and hasn't posted yet. Only these can be dropped on undo; once posted, the server may already have applied one. */
const unsent = new Set();
/** @type {string[]} */
const issues = [];
/** Passes handed over from this phone since the page opened, so its own tap doesn't read as a repeat. */
const handedHere = new Set();

const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});
const timeOf = (/** @type {string} */ iso) => clock.format(new Date(iso)).replace(" ", "");
const esc = (/** @type {string} */ s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
const newId = () => crypto.randomUUID();

/** The guest list with this device's unsynced taps applied, so the screen matches what happened at the table. */
function view() {
  if (!snap) return null;
  /** @type {Map<string, Guest>} */
  const guests = new Map(snap.guests.map((g) => [g.id, { ...g }]));
  /** @type {Map<string, Stock>} */
  const stock = new Map(snap.inventory.map((s) => [s.slug, { ...s }]));
  for (const item of queue) {
    if (item.type === "redeem") {
      const g = guests.get(item.orderId);
      if (g && g.status === "paid") {
        g.status = "collected";
        g.collectedAt = item.at;
        for (const swap of item.replace) {
          const s = stock.get(swap.to);
          if (s) {
            s.left -= 1;
            s.replacements += 1;
          }
        }
      }
    } else if (item.type === "undo_redeem") {
      const g = guests.get(item.orderId);
      if (g && g.status === "collected") {
        g.status = "paid";
        g.collectedAt = null;
      }
    } else if (item.type === "walkin") {
      const s = stock.get(item.slug);
      if (s) {
        s.left -= 1;
        s.walkins += 1;
      }
    } else if (item.type === "undo_walkin") {
      const s = stock.get(item.slug);
      if (s) {
        s.left += 1;
        s.walkins -= 1;
      }
    }
  }
  return { guests: [...guests.values()], stock: [...stock.values()] };
}

// ---- Rendering ----

function renderSync() {
  const el = $("door-sync");
  const waiting = queue.length;
  el.dataset.state = lastSync.problem ? "problem" : waiting ? "waiting" : "synced";
  if (!snap) {
    el.textContent = lastSync.problem ?? "Loading the guest list…";
    return;
  }
  if (lastSync.problem) {
    el.innerHTML = `${esc(lastSync.problem)}${waiting ? ` ${waiting} tap${waiting === 1 ? "" : "s"} saved on this phone.` : ""}`;
    return;
  }
  if (syncing) el.textContent = waiting ? `Sending ${waiting} tap${waiting === 1 ? "" : "s"}…` : "Checking…";
  else if (waiting)
    el.textContent = `${waiting} tap${waiting === 1 ? "" : "s"} saved on this phone, waiting for signal.`;
  else el.textContent = `All synced at ${timeOf(new Date(lastSync.at).toISOString())}.`;
}

/** @param {Guest} g */
function statusLine(g) {
  if (g.status === "collected" && handedHere.has(g.id) && g.handovers <= 1)
    return `<p class="door-state door-state--go"><strong>Handed over${g.collectedAt ? ` at ${timeOf(g.collectedAt)}` : ""}.</strong></p>`;
  if (g.status === "collected")
    return `<p class="door-state door-state--done"><strong>Already collected${g.collectedAt ? ` at ${timeOf(g.collectedAt)}` : ""}.</strong>${g.handovers > 1 ? " Handed over twice. Check the second hand-over." : ""}</p>`;
  if (g.status === "unpaid")
    return `<p class="door-state door-state--stop"><strong>Not paid.</strong> This checkout is still open. Don't hand over.</p>`;
  if (g.status === "cancelled")
    return `<p class="door-state door-state--stop"><strong>Cancelled.</strong> Don't hand over.</p>`;
  return `<p class="door-state door-state--go"><strong>Paid.</strong> Hand over ${g.slices} slice${g.slices === 1 ? "" : "s"}.</p>`;
}

function renderGuest() {
  const panel = $("door-guest");
  const v = view();
  const g = v?.guests.find((x) => x.id === selected);
  if (!v || !g || !snap) {
    panel.hidden = true;
    return;
  }
  const flavours = snap.popup.flavours;
  const swaps = g.lines
    .map(
      (l) => `<label class="field"><span>Swap one ${esc(l.name)} for</span>
      <select data-swap="${esc(l.slug)}"><option value="">No swap</option>${flavours
        .filter((f) => f.slug !== l.slug)
        .map((f) => {
          const left = v.stock.find((s) => s.slug === f.slug)?.left ?? 0;
          return `<option value="${esc(f.slug)}" ${left > 0 ? "" : "disabled"}>${esc(f.name)} (${left} free)</option>`;
        })
        .join("")}</select></label>`,
    )
    .join("");
  panel.hidden = false;
  panel.dataset.status = g.status;
  panel.innerHTML = `<div class="door-guest__head"><div><p class="door-code-text">${esc(g.id)}</p><h2>${esc(g.name)}</h2>
    <p class="muted">${esc(g.phone)}${g.window ? ` · ${esc(g.window)}` : ""}</p></div>
    <button class="btn" type="button" data-close>Done</button></div>
  ${statusLine(g)}
  <ul class="door-lines">${g.lines.map((l) => `<li><b>${l.qty}</b> ${esc(l.name)}</li>`).join("")}</ul>
  ${
    g.status === "paid"
      ? `<button class="btn primary big" type="button" data-redeem>Hand over ${g.slices} slice${g.slices === 1 ? "" : "s"}</button>
    ${flavours.length > 1 ? `<details class="door-swap"><summary>A slice is damaged? Swap it</summary>${swaps}</details>` : ""}`
      : ""
  }
  ${g.status === "collected" ? `<button class="btn small" type="button" data-undo>Undo hand-over</button>` : ""}
  <p class="muted small">Whoever shows the pass collects it. A friend collecting is fine.</p>`;
}

function renderTally() {
  const v = view();
  if (!v || !snap) return;
  const preorders = v.guests.filter((g) => g.status === "paid" || g.status === "collected");
  const collected = preorders.filter((g) => g.status === "collected");
  const slicesOut = collected.reduce((n, g) => n + g.slices, 0);
  const slicesAll = preorders.reduce((n, g) => n + g.slices, 0);
  $("door-tally").innerHTML =
    `<p class="door-progress"><b>${collected.length}</b> of ${preorders.length} passes collected (${slicesOut} of ${slicesAll} slices).</p>
  <ul class="door-stock">${v.stock
    .map(
      (s) => `<li data-slug="${esc(s.slug)}">
      <div><strong>${esc(s.name)}</strong><span class="muted small">${s.held} on passes · ${s.walkins} walk-in${s.replacements ? ` · ${s.replacements} swapped` : ""}</span></div>
      <span class="door-left ${s.left === 0 ? "is-out" : ""}">${s.left === 0 ? "None free" : `${s.left} free`}</span>
      <button class="btn primary" type="button" data-walkin ${s.left > 0 ? "" : "disabled"} aria-label="Sold one ${esc(s.name)} to a walk-in">+1 walk-in</button>
      <button class="btn small" type="button" data-unwalkin ${myWalkins.some((w) => w.slug === s.slug) ? "" : "disabled"} aria-label="Undo the last ${esc(s.name)} walk-in">Undo</button>
    </li>`,
    )
    .join("")}</ul>`;
}

function renderIssues() {
  const el = $("door-issues");
  el.hidden = issues.length === 0;
  el.innerHTML = `<h2>Check these</h2><ul>${issues.map((i) => `<li>${esc(i)}</li>`).join("")}</ul><button class="btn small" type="button" data-clear-issues>Clear</button>`;
}

function renderResults() {
  const list = $("door-results");
  const v = view();
  const q = /** @type {HTMLInputElement} */ ($("door-query")).value.trim();
  if (!v || q.length < 2) {
    list.innerHTML = "";
    return;
  }
  const upper = q.toUpperCase().replace(/\s+/g, "");
  const code = upper.startsWith("BIC-") ? upper : `BIC-${upper}`;
  const digits = q.replace(/\D/g, "");
  const lower = q.toLowerCase();
  const hits = v.guests
    .filter(
      (g) =>
        g.id.startsWith(code) ||
        g.name.toLowerCase().includes(lower) ||
        (digits.length >= 4 && g.phone.replace(/\D/g, "").endsWith(digits)),
    )
    .slice(0, 8);
  list.innerHTML = hits.length
    ? hits
        .map(
          (g) =>
            `<li><button type="button" data-guest="${esc(g.id)}"><b>${esc(g.name)}</b> <span class="muted">${esc(g.id)} · ${g.slices} slice${g.slices === 1 ? "" : "s"} · ${g.status === "collected" ? "collected" : g.status}</span></button></li>`,
        )
        .join("")
    : `<li class="muted">No pass matches. Check the spelling, or try the last four digits of their phone.</li>`;
}

function render() {
  renderSync();
  renderGuest();
  renderTally();
  renderIssues();
  renderResults();
}

// ---- Queue and sync ----

/** @param {Item} item */
async function enqueue(item) {
  const row = { ...item, popupId, queuedAt: Date.now() };
  await tx("queue", "readwrite", (s) => s.put(row));
  queue.push(row);
  unsent.add(row.uid);
  render();
  sync();
}

/** @param {Result} r @param {Item | undefined} item */
function noteResult(r, item) {
  if (!item) return;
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
  } else if (item.type === "walkin" && r.outcome === "none_left") {
    issues.push(`A walk-in slice at ${timeOf(item.at)} wasn't counted because none of that flavour was free.`);
  } else if (r.outcome === "cancelled") {
    issues.push("This pop-up is cancelled. Nothing more is recorded.");
  }
}

const BATCH = 100;

async function sync() {
  if (syncing) return;
  syncing = true;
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
      render();
    } while (queue.length > 0);
  } catch {
    lastSync = { at: lastSync.at, problem: navigator.onLine ? "Couldn't reach the shop." : "No signal." };
  } finally {
    syncing = false;
    render();
  }
}

// ---- Camera ----

/** @type {MediaStream | null} */
let stream = null;
let scanning = false;

/** @param {string} raw */
function codeFrom(raw) {
  const match = raw.match(/BIC-[A-Z0-9]{6}/i);
  return match ? match[0].toUpperCase() : null;
}

function stopCamera() {
  scanning = false;
  for (const track of stream?.getTracks() ?? []) track.stop();
  stream = null;
  $("door-camera").hidden = true;
}

async function startCamera() {
  /** @type {unknown} */
  const Detector = Reflect.get(window, "BarcodeDetector");
  if (typeof Detector !== "function") return;
  const detector = /** @type {{ detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> }} */ (
    Reflect.construct(Detector, [{ formats: ["qr_code"] }])
  );
  const video = /** @type {HTMLVideoElement} */ ($("door-video"));
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
  } catch {
    issues.push("The camera didn't start. Allow camera access, or type the code instead.");
    render();
    return;
  }
  video.srcObject = stream;
  $("door-camera").hidden = false;
  await video.play();
  scanning = true;
  const tick = async () => {
    if (!scanning) return;
    try {
      const found = await detector.detect(video);
      const code = found.map((f) => codeFrom(f.rawValue)).find(Boolean);
      if (code) {
        stopCamera();
        open(code);
        return;
      }
    } catch {}
    setTimeout(tick, 150);
  };
  tick();
}

/** @param {string} code */
function open(code) {
  const v = view();
  if (!v?.guests.some((g) => g.id === code)) {
    issues.push(
      `${code} isn't on this pop-up's guest list. It may be for another pop-up or bought in the last minute. Sync and try again.`,
    );
    selected = null;
    sync();
  } else {
    selected = code;
    navigator.vibrate?.(60);
  }
  render();
  $("door-guest").scrollIntoView({ block: "start", behavior: "smooth" });
}

// ---- Events ----

root.addEventListener("click", (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  const button = target.closest("button");
  if (!button || button.disabled) return;
  const at = new Date().toISOString();
  if (button.id === "door-scan") startCamera();
  else if (button.id === "door-camera-close") stopCamera();
  else if (button.dataset.guest) open(button.dataset.guest);
  else if (button.hasAttribute("data-close")) {
    selected = null;
    /** @type {HTMLInputElement} */ ($("door-query")).value = "";
    render();
    /** @type {HTMLInputElement} */ ($("door-query")).focus();
  } else if (button.hasAttribute("data-redeem") && selected) {
    const replace = Array.from($("door-guest").querySelectorAll("select[data-swap]"))
      .map((s) => (s instanceof HTMLSelectElement ? { from: s.dataset.swap ?? "", to: s.value } : { from: "", to: "" }))
      .filter((s) => s.from && s.to);
    handedHere.add(selected);
    enqueue({ uid: newId(), type: "redeem", orderId: selected, at, replace });
  } else if (button.hasAttribute("data-undo") && selected) {
    handedHere.delete(selected);
    const pending = queue.find((i) => i.type === "redeem" && i.orderId === selected && unsent.has(i.uid));
    if (pending) {
      unsent.delete(pending.uid);
      tx("queue", "readwrite", (s) => s.delete(pending.uid)).then(() => {
        queue = queue.filter((i) => i.uid !== pending.uid);
        render();
      });
    } else enqueue({ uid: newId(), type: "undo_redeem", orderId: selected, at });
  } else if (button.hasAttribute("data-walkin")) {
    const slug = button.closest("li")?.dataset.slug ?? "";
    const uid = newId();
    myWalkins.push({ uid, slug });
    enqueue({ uid, type: "walkin", slug, at });
  } else if (button.hasAttribute("data-unwalkin")) {
    const slug = button.closest("li")?.dataset.slug ?? "";
    const index = myWalkins.findLastIndex((w) => w.slug === slug);
    if (index < 0) return;
    const [mine] = myWalkins.splice(index, 1);
    if (unsent.delete(mine.uid)) {
      tx("queue", "readwrite", (s) => s.delete(mine.uid)).then(() => {
        queue = queue.filter((i) => i.uid !== mine.uid);
        render();
      });
    } else enqueue({ uid: newId(), type: "undo_walkin", target: mine.uid, slug, at });
  } else if (button.hasAttribute("data-clear-issues")) {
    issues.length = 0;
    render();
  }
});

$("door-query").addEventListener("input", renderResults);
$("door-code").addEventListener("submit", (event) => {
  event.preventDefault();
  const q = /** @type {HTMLInputElement} */ ($("door-query")).value.trim().toUpperCase();
  const code = codeFrom(q) ?? codeFrom(`BIC-${q}`);
  if (code) open(code);
});

window.addEventListener("online", () => sync());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) sync();
});
setInterval(() => {
  if (!document.hidden) sync();
}, 20_000);
window.addEventListener("beforeunload", (event) => {
  if (queue.length > 0) event.preventDefault();
});

(async () => {
  try {
    snap = (await tx("snapshots", "readonly", (s) => s.get(popupId))) ?? null;
    queue = await queued();
  } catch {
    lastSync = { at: 0, problem: "This browser can't save the guest list. Keep signal on, or use another phone." };
  }
  if ("BarcodeDetector" in window && navigator.mediaDevices) $("door-scan").hidden = false;
  render();
  await sync();
})();
