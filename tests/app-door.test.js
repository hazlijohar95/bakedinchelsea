// Door mode: the screen's pure logic (app/lib/door-view.js, app/lib/door-queue.js) without a browser, and the JSON
// endpoints and heading loader (worker/popups/door.js) against a real Postgres. The React frame isn't run here.
import assert from "node:assert/strict";
import { test } from "node:test";
import decodeQR from "qr/decode.js";
import { BATCH, notesFor, outgoing, resultsIn, snapshotIn, syncLine } from "../app/lib/door-queue.js";
import {
  checkText,
  codeInLink,
  doorHours,
  doorIsDone,
  findGuests,
  guestPanel,
  linesList,
  onEnter,
  resultsList,
  view,
  walkinBar,
} from "../app/lib/door-view.js";
import { readPicture } from "../app/lib/qr-reader.js";
import { screenAwake } from "../app/lib/screen-awake.js";
import { encodeQr } from "../site/js/qr.js";
import { getPopup, insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { doorApiRoutes, loadDoor } from "../worker/popups/door.js";
import { adminHarness, form, ORIGIN } from "./support/admin.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** @typedef {import("../app/lib/door-view.js").Snapshot} Snapshot */
/** @typedef {import("../app/lib/door-queue.js").Queued} Queued */

/**
 * A pass's QR code as a camera sees it: turned, off centre, unevenly lit and noisy.
 * @param {string} text @param {{ angle: number, module: number }} view
 */
function photographed(text, { angle, module }) {
  const { size, dark } = encodeQr(text);
  const [width, height] = [960, 720];
  const data = new Uint8ClampedArray(width * height * 4);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  let seed = 7;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [dx, dy] = [x - 520, y - 330];
      const col = Math.floor((dx * cos + dy * sin) / module + size / 2);
      const row = Math.floor((dy * cos - dx * sin) / module + size / 2);
      const quiet = row >= -4 && col >= -4 && row < size + 4 && col < size + 4;
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const light = (dark[row]?.[col] ? 40 : quiet ? 215 : 120) * (0.7 + (0.3 * x) / width) + (seed % 24) - 12;
      data.set([light, light, light, 255], (y * width + x) * 4);
    }
  return { width, height, data };
}

test("an iPhone's reader finds the pass in a camera frame, and nothing where there is none", () => {
  const link = "https://bakedinchelsea.com/pass/BIC-7K2M9Q?k=ABCDEFGHJKMNPQRSTUVWXYZ2";
  for (const seen of [
    { angle: 0, module: 7 },
    { angle: 0.35, module: 6 },
    { angle: 2.1, module: 9 },
  ]) {
    const [read] = readPicture(decodeQR, photographed(link, seen));
    assert.equal(read, link, JSON.stringify(seen));
    assert.equal(codeInLink(read), "BIC-7K2M9Q");
  }
  const blank = { width: 960, height: 720, data: new Uint8ClampedArray(960 * 720 * 4).fill(128) };
  assert.deepEqual(readPicture(decodeQR, blank), []);
});

test("a guest list is done with once its door has closed", () => {
  const snap = snapshot();
  const closes = Date.parse(snap.popup.doorClosesAt);
  assert.equal(doorIsDone(snap, closes), false);
  assert.equal(doorIsDone(snap, closes + 1), true);
});

// ---- The screen ----

/** A door snapshot as the server sends it, with hand-overs open from an hour ago. @param {Partial<Snapshot>} [over] @returns {Snapshot} */
function snapshot(over = {}) {
  const start = Date.now() + HOUR;
  return {
    serverTime: new Date().toISOString(),
    popup: {
      id: "popup-02",
      title: "Pop-up",
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(start + 3 * HOUR).toISOString(),
      phase: "closed",
      doorOpensAt: new Date(start - 2 * HOUR).toISOString(),
      doorClosesAt: new Date(start + 5 * HOUR).toISOString(),
      flavours: [
        { slug: "black-forest", name: "Black Forest" },
        { slug: "mango", name: "Mango" },
      ],
    },
    inventory: [
      { slug: "black-forest", name: "Black Forest", stock: 6, held: 2, walkins: 0, replacements: 0, left: 4 },
      { slug: "mango", name: "Mango", stock: 6, held: 0, walkins: 0, replacements: 0, left: 6 },
    ],
    guests: [
      {
        id: "BIC-7K2M9Q",
        name: "Fatima Zahra",
        phone: "+60123456789",
        lines: [{ slug: "black-forest", name: "Black Forest", qty: 2 }],
        slices: 2,
        window: null,
        status: "paid",
        collectedAt: null,
        handovers: 0,
      },
      {
        id: "BIC-HAZWAN",
        name: "Aisha Rahman",
        phone: "+60198887777",
        lines: [{ slug: "mango", name: "Mango", qty: 1 }],
        slices: 1,
        window: null,
        status: "paid",
        collectedAt: null,
        handovers: 0,
      },
    ],
    ...over,
  };
}

test("door: a hand-over queued on this phone shows at once, so a second tap finds nothing to hand over", () => {
  const snap = snapshot();
  const at = new Date().toISOString();
  const v = view(snap, [{ uid: "a", type: "redeem", orderId: "BIC-7K2M9Q", at, replace: [] }]);
  const panel = guestPanel({
    selection: { kind: "guest", id: "BIC-7K2M9Q" },
    view: v,
    popup: snap.popup,
    now: Date.now(),
    handedHere: true,
  });
  assert.ok(panel);
  assert.equal(panel.status, "handed");
  assert.doesNotMatch(panel.html, /data-redeem/);
  assert.match(panel.html, /Collected at/);
});

test("door: Undo hand-over sits at the foot of the panel, not where Hand over was", () => {
  const snap = snapshot();
  const paid = guestPanel({
    selection: { kind: "guest", id: "BIC-7K2M9Q" },
    view: view(snap, []),
    popup: snap.popup,
    now: Date.now(),
    handedHere: false,
  });
  const collected = guestPanel({
    selection: { kind: "guest", id: "BIC-7K2M9Q" },
    view: view(snap, [{ uid: "a", type: "redeem", orderId: "BIC-7K2M9Q", at: new Date().toISOString(), replace: [] }]),
    popup: snap.popup,
    now: Date.now(),
    handedHere: true,
  });
  assert.ok(paid && collected);
  const note = (/** @type {string} */ html) => html.indexOf("Anyone holding the pass");
  assert.ok(paid.html.indexOf("data-redeem") < note(paid.html), "Hand over is above the note");
  assert.ok(collected.html.indexOf("data-undo") > note(collected.html), "Undo is below the note, in the foot");
});

test("door: a picked swap changes the slices listed, and a collected pass says what was swapped in", () => {
  const snap = snapshot();
  const lines = snap.guests[0].lines;
  assert.equal(
    linesList(lines, [{ from: "black-forest", to: "mango" }], snap.popup.flavours),
    '<li><b>1</b> Black Forest</li><li><b>1</b> Mango <span class="muted">(replacement)</span></li>',
  );
  assert.equal(
    linesList(lines, [{ from: "mango", to: "black-forest" }], snap.popup.flavours),
    "<li><b>2</b> Black Forest</li>",
    "a swap away from a flavour the pass doesn't have changes nothing",
  );
  const at = new Date().toISOString();
  const handed = view(snap, [
    { uid: "a", type: "redeem", orderId: "BIC-7K2M9Q", at, replace: [{ from: "black-forest", to: "mango" }] },
  ]);
  const panel = guestPanel({
    selection: { kind: "guest", id: "BIC-7K2M9Q" },
    view: handed,
    popup: snap.popup,
    now: Date.now(),
    handedHere: true,
  });
  assert.match(panel?.html ?? "", /Replacements for damaged slices: 1 Mango\./);
  const undone = view(snap, [
    { uid: "a", type: "redeem", orderId: "BIC-7K2M9Q", at, replace: [{ from: "black-forest", to: "mango" }] },
    { uid: "b", type: "undo_redeem", orderId: "BIC-7K2M9Q", at },
  ]);
  assert.deepEqual(undone.guests[0].swappedIn, []);
});

test("door: Enter opens the one matching pass, and only code-shaped text is looked up as a code", () => {
  const guests = snapshot().guests;
  assert.deepEqual(onEnter("Fatima", guests), { kind: "guest", id: "BIC-7K2M9Q" });
  assert.deepEqual(onEnter("BIC-FATIMA", guests), null, "I isn't in the code alphabet, so it's no code");
  assert.deepEqual(onEnter("0123456789", guests), { kind: "guest", id: "BIC-7K2M9Q" }, "a whole phone number");
  assert.deepEqual(onEnter("6789", guests), { kind: "guest", id: "BIC-7K2M9Q" });
  assert.deepEqual(onEnter("7k2m9q", guests), { kind: "guest", id: "BIC-7K2M9Q" });
  assert.deepEqual(onEnter("hazwan", guests), { kind: "guest", id: "BIC-HAZWAN" }, "a code beats a name");
  assert.deepEqual(onEnter("BIC-ZZZZ22", guests), { kind: "missing", code: "BIC-ZZZZ22" });
  assert.equal(onEnter("Ra", guests), null, "two names match, so the list shows both");
  assert.equal(codeInLink("https://bakedinchelsea.com/pass/BIC-7K2M9Q?k=abc"), "BIC-7K2M9Q");
});

test("door: typing the start of a pass code finds it, with or without BIC and its dash", () => {
  const guest = (/** @type {string} */ id, /** @type {string} */ name, /** @type {string} */ phone) => ({
    ...snapshot().guests[0],
    id,
    name,
    phone,
  });
  const guests = [guest("BIC-P01TST", "Aisha Rahman", "+60123456701"), guest("BIC-Q22ABC", "Wei Ming", "+60123456705")];
  const ids = (/** @type {string} */ q) => findGuests(q, guests).map((g) => g.id);
  assert.deepEqual(ids("BIC"), ["BIC-P01TST", "BIC-Q22ABC"]);
  assert.deepEqual(ids("bic-p"), ["BIC-P01TST"]);
  assert.deepEqual(ids("BICQ2"), ["BIC-Q22ABC"]);
  assert.deepEqual(ids("p01"), ["BIC-P01TST"]);
  assert.deepEqual(ids("aisha"), ["BIC-P01TST"]);
  assert.deepEqual(ids("6705"), ["BIC-Q22ABC"]);
});

test("door: a code not on the list offers Sync now and says it will open when it arrives", () => {
  const snap = snapshot();
  const panel = guestPanel({
    selection: { kind: "missing", code: "BIC-ZZZZ22" },
    view: view(snap, []),
    popup: snap.popup,
    now: Date.now(),
    handedHere: false,
  });
  assert.ok(panel);
  assert.match(panel.html, /data-sync[^>]*>Sync now/);
  assert.match(panel.html, /opens automatically once synced/);
});

test("door: an unpaid pass or an unknown code offers a payment check, and its answer stays on the panel", () => {
  const snap = snapshot();
  const unpaid = { ...snap.guests[0], status: "unpaid" };
  const base = { view: view({ ...snap, guests: [unpaid] }, []), popup: snap.popup, now: Date.now(), handedHere: false };
  const panel = guestPanel({ ...base, selection: { kind: "guest", id: unpaid.id }, checking: checkText("not_paid") });
  assert.ok(panel);
  assert.match(panel.html, new RegExp(`data-check="${unpaid.id}"[^>]*>Check payment with CHIP`));
  assert.match(panel.html, /role="status">No payment found in CHIP/);
  assert.doesNotMatch(panel.html, /data-redeem/);
  const missing = guestPanel({ ...base, selection: { kind: "missing", code: "BIC-ZZZZ22" } });
  assert.match(missing?.html ?? "", /data-check="BIC-ZZZZ22"/);
  const paid = guestPanel({ ...base, view: view(snap, []), selection: { kind: "guest", id: snap.guests[0].id } });
  assert.doesNotMatch(paid?.html ?? "", /data-check/, "a paid pass needs no check");
});

test("door: before hand-over hours, Hand over and +1 are off and say when they open", () => {
  const snap = snapshot();
  const early = Date.parse(snap.popup.doorOpensAt) - 26 * HOUR;
  const panel = guestPanel({
    selection: { kind: "guest", id: "BIC-7K2M9Q" },
    view: view(snap, []),
    popup: snap.popup,
    now: early,
    handedHere: false,
  });
  assert.ok(panel);
  assert.match(panel.html, /data-redeem disabled/);
  assert.match(panel.html, /Check-in opens \w{3} \d+ \w{3} at \d+:\d\d[ap]m\./);
  const bar = walkinBar(view(snap, []), snap.popup, early);
  assert.equal((bar.match(/data-walkin="[^"]+" disabled/g) ?? []).length, 2);
  assert.equal(doorHours(snap.popup, Date.parse(snap.popup.doorOpensAt) + MIN).open, true);
  assert.match(doorHours(snap.popup, Date.parse(snap.popup.doorClosesAt) + MIN).message, /Check-in closed at/);
});

test("door: a walk-in can be taken back from the bar for two minutes", () => {
  const snap = snapshot();
  const now = Date.parse(snap.popup.startsAt) + MIN;
  const bar = (/** @type {number} */ ago) =>
    walkinBar(view(snap, []), snap.popup, now, [{ slug: "mango", at: new Date(now - ago).toISOString() }]);
  assert.match(bar(5000), /Mango sold\..*data-unwalkin="mango"/);
  assert.doesNotMatch(bar(3 * MIN), /data-unwalkin/);
  assert.doesNotMatch(walkinBar(view(snap, []), snap.popup, now, [{ slug: "mango" }]), /data-unwalkin/);
});

test("door: search results say how each pass stands, and one letter asks for another", () => {
  const v = view(snapshot(), []);
  assert.equal(resultsList("", v), "");
  assert.match(resultsList("a", v), /at least 2 characters/);
  assert.match(resultsList("BIC", v), /<span class="pill ready">Paid<\/span>/);
  assert.doesNotMatch(resultsList("BIC", v), /more\./);
});

test("door: a search with more passes than it shows says how many are left", () => {
  const v = view(snapshot(), []);
  const guests = Array.from({ length: 11 }, (_, i) => ({ ...v.guests[0], id: `BIC-NUR${i}`, name: `Nur ${i}` }));
  const list = resultsList("nur", { ...v, guests });
  assert.equal(list.match(/data-guest=/g)?.length, 8);
  assert.match(list, /<li class="muted">3 more results\. Refine your search/);
  assert.doesNotMatch(resultsList("nur", { ...v, guests: guests.slice(0, 8) }), /more\./);
});

// ---- The screen ----

/** A browser's wake lock, whose locks can be let go of as a hidden page's are. */
function wakeLocks() {
  /** @type {(EventTarget & { released: boolean, release: () => Promise<void> })[]} */
  const locks = [];
  let refuse = false;
  const request = async () => {
    if (refuse) throw new DOMException("Low battery", "NotAllowedError");
    const lock = Object.assign(new EventTarget(), {
      released: false,
      release: async () => {
        lock.released = true;
        lock.dispatchEvent(new Event("release"));
      },
    });
    locks.push(lock);
    return lock;
  };
  return {
    request,
    locks,
    refuse: (/** @type {boolean} */ on) => {
      refuse = on;
    },
  };
}

test("door: the screen stays on with one lock, asked for again once the browser lets go", async () => {
  const phone = wakeLocks();
  const awake = screenAwake(phone);
  await Promise.all([awake(true), awake(true)]);
  await awake(true);
  assert.equal(phone.locks.length, 1);
  await phone.locks[0].release();
  await awake(true);
  assert.equal(phone.locks.length, 2, "back from being hidden");
  await awake(false);
  assert.equal(phone.locks[1].released, true);
  await Promise.all([awake(true), awake(false)]);
  assert.ok(
    phone.locks.every((lock) => lock.released),
    "left while the browser was answering",
  );
});

test("door: a phone that refuses to keep the screen on, or can't, carries on quietly", async () => {
  const phone = wakeLocks();
  const awake = screenAwake(phone);
  phone.refuse(true);
  await awake(true);
  phone.refuse(false);
  await awake(true);
  assert.equal(phone.locks.length, 1, "asked again later");
  await screenAwake(undefined)(true);
});

// ---- The queue ----

/** @param {Partial<Queued>} over @returns {Queued} */
const queued = (over) =>
  /** @type {Queued} */ ({
    uid: "tap-1",
    type: "walkin",
    slug: "mango",
    at: new Date().toISOString(),
    popupId: "popup-02",
    queuedAt: 1,
    ...over,
  });

test("door: a sync sends the oldest taps in batches, without what only this phone needs", () => {
  const queue = Array.from({ length: BATCH + 5 }, (_, i) => queued({ uid: `tap-${i}`, queuedAt: i }));
  const { batch, payload } = outgoing(queue);
  assert.equal(batch.length, BATCH);
  assert.equal(batch[0].uid, "tap-0");
  const items = JSON.parse(payload).items;
  assert.equal(items.length, BATCH);
  assert.deepEqual(Object.keys(items[0]).sort(), ["at", "slug", "type", "uid"]);
});

test("door: the server's answers become warnings, and a walk-in it didn't count can't be undone", () => {
  const at = "2026-12-20T12:30:00.000Z";
  const redeem = queued({ type: "redeem", orderId: "BIC-7K2M9Q", at, replace: [] });
  const twice = notesFor(
    { uid: "tap-1", outcome: "already_collected", collectedAt: "2026-12-20T12:00:00.000Z" },
    redeem,
  );
  assert.deepEqual(twice.issues, [
    "BIC-7K2M9Q was already collected at 8:00pm, before this check-in at 8:30pm. Possible duplicate collection.",
  ]);
  assert.equal(twice.forgetWalkin, false);
  assert.deepEqual(
    notesFor({ uid: "tap-1", outcome: "collected", detail: "Replacement not recorded: Mango out of stock." }, redeem)
      .issues,
    ["BIC-7K2M9Q: Replacement not recorded: Mango out of stock."],
  );
  assert.deepEqual(notesFor({ uid: "tap-1", outcome: "collected" }, redeem).issues, []);
  const walkin = queued({ at });
  assert.deepEqual(notesFor({ uid: "tap-1", outcome: "recorded" }, walkin), { issues: [], forgetWalkin: false });
  assert.deepEqual(notesFor({ uid: "tap-1", outcome: "none_left" }, walkin), {
    issues: ["The walk-in sale at 8:30pm wasn't recorded: flavour out of stock."],
    forgetWalkin: true,
  });
  assert.deepEqual(notesFor({ uid: "tap-1", outcome: "invalid" }, undefined), { issues: [], forgetWalkin: false });
});

test("door: the sync line counts waiting taps, and a background check leaves it alone", () => {
  const base = { loaded: true, problem: null, syncing: false, manual: false, waiting: 0, at: 0 };
  assert.deepEqual(syncLine({ ...base, loaded: false }), { state: "synced", text: "Loading passes…" });
  assert.equal(syncLine({ ...base, syncing: true }), null);
  assert.deepEqual(syncLine({ ...base, syncing: true, manual: true }), { state: "synced", text: "Syncing…" });
  assert.deepEqual(syncLine({ ...base, syncing: true, waiting: 1 }), { state: "waiting", text: "Syncing 1 change…" });
  assert.deepEqual(syncLine({ ...base, waiting: 2 }), {
    state: "waiting",
    text: "2 changes saved on this device, pending sync.",
  });
  assert.deepEqual(syncLine({ ...base, problem: "Offline.", waiting: 3 }), {
    state: "problem",
    text: "Offline. 3 changes saved on this device.",
  });
  assert.match(syncLine(base)?.text ?? "", /^Last synced \d+:\d\d[ap]m\.$/);
});

test("door: a reply without a guest list, such as an error, changes nothing", () => {
  assert.equal(snapshotIn({ error: "Not found" }), null);
  assert.equal(snapshotIn(null), null);
  assert.deepEqual(resultsIn({ error: "Bad sync" }), []);
  const snap = snapshot();
  assert.deepEqual(snapshotIn({ results: [], ...snap }), snap);
  assert.deepEqual(resultsIn({ results: [{ uid: "a", outcome: "recorded" }, { nope: 1 }] }), [
    { uid: "a", outcome: "recorded" },
  ]);
});

// ---- The server ----

const myt = (/** @type {number} */ t) => `${new Date(t + 8 * HOUR).toISOString().slice(0, 16)}:00+08:00`;
const hourFrom = (/** @type {number} */ t) => Math.ceil(t / HOUR) * HOUR;

/** @param {Partial<import("../worker/domain/popup.js").PopupFields>} [over] */
function fields(over = {}) {
  const start = hourFrom(Date.now() + 3 * DAY);
  return {
    title: "Pop-up №2",
    venue: "Paolo Paolo @ The Five",
    area: "Damansara Heights, Kuala Lumpur",
    mapsQuery: "",
    startsAt: myt(start),
    endsAt: myt(start + 3 * HOUR),
    notes: [{ icon: /** @type {const} */ ("slice"), text: "Slices only" }],
    partners: [],
    cover: "",
    priceSen: 3000,
    perPersonMax: 4,
    walkinReserve: 0,
    listReserve: 0,
    opensAt: null,
    cutoffAt: null,
    earlyHours: 0,
    windowMinutes: /** @type {0 | 15 | 20} */ (0),
    windowCapacity: 0,
    flavours: [
      { slug: "black-forest", name: "Black Forest", stock: 6 },
      { slug: "mango", name: "Mango & Cream", stock: 6 },
    ],
    ...over,
  };
}

/**
 * A pop-up in the harness's database, published unless asked otherwise.
 * @param {ReturnType<typeof adminHarness>} h @param {string} id @param {Partial<import("../worker/domain/popup.js").PopupFields>} [over]
 */
async function createPopup(h, id, over = {}, { publish = true } = {}) {
  const now = new Date(Date.now() - 2 * DAY);
  assert.ok(await insertPopup(h.db, id, fields(over), now));
  if (publish) assert.ok(await setPopupStatus(h.db, id, ["draft"], "published", now));
  const popup = await getPopup(h.db, id);
  assert.ok(popup);
  return popup;
}

/**
 * Call one of the door's JSON endpoints as the gate does, signed in.
 * @param {ReturnType<typeof adminHarness>} h @param {"GET" | "POST"} method @param {string} path @param {Record<string, string>} [fields]
 */
async function call(h, method, path, fields = {}) {
  const url = new URL(path, ORIGIN);
  const route = doorApiRoutes.find((r) => r.method === method && r.path.test(url.pathname));
  assert.ok(route, `no door endpoint for ${method} ${path}`);
  const response = await route.handle({
    ...h.ctx(),
    url,
    params: url.pathname.match(route.path)?.slice(1) ?? [],
    form: form(fields),
  });
  await h.settled();
  return response;
}

let uids = 0;
const uid = () => `tap-${String(++uids).padStart(8, "0")}`;

/** @param {ReturnType<typeof adminHarness>} h @param {string} popupId @param {unknown[]} items */
async function sync(h, popupId, items) {
  const response = await call(h, "POST", `/admin/popups/${popupId}/door/sync`, { payload: JSON.stringify({ items }) });
  assert.equal(response.status, 200);
  return response.json();
}

test("door: the server refuses walk-ins outside hand-over hours and sends the hours in the snapshot", async () => {
  const h = adminHarness();
  const popup = await createPopup(h, "popup-02", {
    startsAt: myt(hourFrom(Date.now() + DAY)),
    endsAt: myt(hourFrom(Date.now() + DAY) + 3 * HOUR),
  });
  const reply = await sync(h, "popup-02", [
    { uid: uid(), type: "walkin", slug: "mango", at: new Date().toISOString() },
  ]);
  assert.deepEqual(
    reply.results.map((/** @type {{ outcome: string }} */ r) => r.outcome),
    ["outside_hours"],
  );
  assert.equal(
    reply.inventory.find((/** @type {{ slug: string }} */ f) => f.slug === "mango").left,
    6,
    "online stock untouched",
  );
  assert.equal(reply.popup.doorOpensAt, new Date(Date.parse(popup.startsAt) - 2 * HOUR).toISOString());
  assert.equal(reply.popup.doorClosesAt, new Date(Date.parse(popup.endsAt) + 2 * HOUR).toISOString());
  assert.ok(snapshotIn(reply), "the screen reads the reply as a guest list");
});

test("door: a long offline queue is applied in parts that fit one request's limit, each tap once", async () => {
  const h = adminHarness();
  const start = Date.now() - 10 * MIN;
  await createPopup(h, "popup-02", {
    startsAt: myt(start),
    endsAt: myt(start + 3 * HOUR),
    flavours: [{ slug: "mango", name: "Mango", stock: 60 }],
  });
  const at = new Date().toISOString();
  let queue = Array.from({ length: 40 }, () => ({ uid: uid(), type: "walkin", slug: "mango", at }));
  let rounds = 0;
  while (queue.length && rounds < 10) {
    const reply = await sync(h, "popup-02", queue);
    assert.ok(reply.results.length > 0 && reply.results.length < 40, "each reply answers some, not all");
    const done = new Set(reply.results.map((/** @type {{ uid: string }} */ r) => r.uid));
    queue = queue.filter((i) => !done.has(i.uid));
    rounds++;
  }
  assert.equal(queue.length, 0);
  const left = await h.db.prepare("SELECT COUNT(*) AS n FROM popup_tally WHERE popup_id = 'popup-02'").first();
  assert.equal(left.n, 40);
});

test("door: the endpoints answer a draft or unknown pop-up with 404, and a garbled sync with 400", async () => {
  const h = adminHarness();
  await createPopup(h, "popup-03", {}, { publish: false });
  await createPopup(h, "popup-02");
  assert.equal((await call(h, "GET", "/admin/popups/popup-03/door/data")).status, 404);
  assert.equal((await call(h, "GET", "/admin/popups/nope-99/door/data")).status, 404);
  const data = await call(h, "GET", "/admin/popups/popup-02/door/data");
  assert.equal(data.status, 200);
  assert.ok(snapshotIn(await data.json()));
  const bad = await call(h, "POST", "/admin/popups/popup-02/door/sync", { payload: "{" });
  assert.equal(bad.status, 400);
  assert.equal(doorApiRoutes.length, 3, "only the JSON endpoints; the page is the app's");
});

test("door: the screen's heading is the pop-up's title; a draft isn't found and a cancelled one goes to its page", async () => {
  const h = adminHarness();
  await createPopup(h, "popup-02");
  await createPopup(h, "popup-03", {}, { publish: false });
  await createPopup(h, "popup-04");
  assert.ok(await setPopupStatus(h.db, "popup-04", ["published"], "cancelled", new Date()));
  assert.deepEqual(await loadDoor(h.ctx(), "popup-02"), { id: "popup-02", title: "Pop-up №2" });
  assert.equal(await loadDoor(h.ctx(), "popup-03"), null);
  assert.equal(await loadDoor(h.ctx(), "nope-99"), null);
  assert.equal(await loadDoor(h.ctx(), "Not An Id"), null);
  assert.deepEqual(await loadDoor(h.ctx(), "popup-04"), { to: "/admin/popups/popup-04" });
});
