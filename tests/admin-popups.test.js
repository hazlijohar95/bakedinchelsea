// The pop-up lane of the admin: door mode, the pop-up pages and custom requests, against a real SQLite.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  checkText,
  codeInLink,
  doorHours,
  guestPanel,
  linesList,
  onEnter,
  view,
  walkinBar,
} from "../site/js/admin/door-view.js";
import { localD1 } from "../tools/d1-local.mjs";
import { createAdminRoutes } from "../worker/admin/app.js";
import * as db from "../worker/db.js";
import { emailKey } from "../worker/domain/popup.js";
import { sendEmail } from "../worker/notify.js";
import * as orders from "../worker/orders/commands.js";
import { runPopupSchedules } from "../worker/popups/schedule.js";
import { getPopup, insertPassIfRoom, insertPopup, setPopupStatus, updatePopup } from "../worker/popups/store.js";

const ORIGIN = "https://bakedinchelsea.com";
const ADMIN = "marina@example.com";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const realFetch = globalThis.fetch;
console.log = () => {};
console.error = () => {};

/** @type {Map<string, string>} */
let chip;
/** @type {{ to: string, subject: string, text: string }[]} */
let emails;
let env;
/** @type {Promise<unknown>[]} */
const pending = [];
const ctx = { waitUntil: (/** @type {Promise<unknown>} */ p) => void pending.push(p), passThroughOnException() {} };

beforeEach(() => {
  chip = new Map();
  emails = [];
  let purchases = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.telegram.org/")) return Response.json({ ok: true });
    if (url.endsWith("/purchases/") && init?.method === "POST") {
      const id = `purchase-${++purchases}`;
      chip.set(id, "created");
      return Response.json({ id, checkout_url: `https://gate.chip-in.asia/p/${id}/` });
    }
    const cancel = url.match(/\/purchases\/([^/]+)\/cancel\/$/);
    if (cancel) {
      chip.set(cancel[1], "cancelled");
      return Response.json({});
    }
    const get = url.match(/\/purchases\/([^/]+)\/$/);
    if (get) return Response.json({ status: chip.get(decodeURIComponent(get[1])) ?? "created" });
    throw new Error(`unexpected fetch ${url}`);
  };
  env = {
    DB: localD1(),
    DEV: "0",
    SITE_URL: ORIGIN,
    MAIL_FROM: "orders@bakedinchelsea.com",
    ADMIN_EMAILS: ADMIN,
    CHIP_BRAND_ID: "brand",
    CHIP_SECRET_KEY: "sk_test",
    REPLY_TO: "",
    TELEGRAM_BOT_TOKEN: "bot",
    TELEGRAM_CHAT_ID: "chat",
    EMAIL: {
      async send(/** @type {{ to: string, subject: string, text: string }} */ mail) {
        emails.push({ to: mail.to, subject: mail.subject, text: mail.text });
      },
    },
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

// ---- Helpers ----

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

/** @param {string} id @param {Partial<import("../worker/domain/popup.js").PopupFields>} [over] */
async function createPopup(id, over = {}, { publish = true } = {}) {
  const now = new Date(Date.now() - 2 * DAY);
  assert.ok(await insertPopup(env.DB, id, fields(over), now));
  if (publish) assert.ok(await setPopupStatus(env.DB, id, ["draft"], "published", now));
  const popup = await getPopup(env.DB, id);
  assert.ok(popup);
  return popup;
}

let passes = 0;
/**
 * A pass straight into the store, then marked as Marina's records would have it.
 * @param {string} popupId @param {{ name?: string, phone?: string, lines?: { slug: string, name: string, qty: number }[], status?: string, windowId?: string, createdAt?: string }} [o]
 */
async function pass(popupId, o = {}) {
  const n = ++passes;
  const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  const id = `BIC-${Array.from({ length: 6 }, (_, i) => alphabet[Math.floor(n / 31 ** (5 - i)) % 31]).join("")}`;
  const lines = o.lines ?? [{ slug: "black-forest", name: "Black Forest", qty: 1 }];
  const slices = lines.reduce((s, l) => s + l.qty, 0);
  const popup = await getPopup(env.DB, popupId);
  assert.ok(popup);
  const now = new Date();
  const ok = await insertPassIfRoom(
    env.DB,
    {
      id,
      accessKey: "k".repeat(43),
      popupId,
      name: o.name ?? `Guest ${n}`,
      email: `g${n}@example.com`,
      emailKey: emailKey(`g${n}@example.com`),
      phone: o.phone ?? `+6012000${String(n).padStart(4, "0")}`,
      pickupDate: popup.startsAt.slice(0, 10),
      windowId: o.windowId ?? "any",
      lines,
      slices,
      unitPriceSen: popup.priceSen,
      holdUntil: new Date(now.getTime() + 20 * MIN).toISOString(),
      clientKey: null,
    },
    now,
  );
  assert.ok(ok, "pass inserted");
  const status = o.status ?? "paid";
  env.DB.sqlite
    .prepare(
      "UPDATE orders SET status = ?, paid_at = ?, payment_id = ?, created_at = COALESCE(?, created_at) WHERE id = ?",
    )
    .run(status, status === "pending_payment" ? null : now.toISOString(), `pay-${n}`, o.createdAt ?? null, id);
  return id;
}

function admin() {
  const mails = [];
  const routes = createAdminRoutes({
    sendEmail: async (e, mail) => {
      if (mail.to === ADMIN) mails.push(mail);
      else await sendEmail(e, mail);
    },
    orders,
  });
  let cookie = "";
  /** @param {string} path @param {{ form?: Record<string, string | string[]> }} [o] */
  async function call(path, { form } = {}) {
    const url = new URL(path, ORIGIN);
    const headers = new Headers({ cookie });
    let body;
    if (form) {
      headers.set("origin", ORIGIN);
      body = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) for (const one of [v].flat()) body.append(k, one);
    }
    const response = await routes(new Request(url, { method: form ? "POST" : "GET", headers, body }), env, ctx, url);
    await Promise.all(pending.splice(0));
    assert.ok(response, `no admin route for ${path}`);
    return response;
  }
  return {
    call,
    /** @param {string} path */
    async text(path) {
      const response = await call(path);
      assert.equal(response.status, 200, path);
      return response.text();
    },
    async signIn() {
      await call("/admin/login", { form: { email: ADMIN } });
      const token = new URL(mails.at(-1).text.match(/http\S+/)[0]).searchParams.get("t");
      const response = await call("/admin/auth", { form: { t: token } });
      cookie = response.headers.get("set-cookie").split(";")[0];
    },
    /** @param {string} popupId @param {unknown[]} items */
    async sync(popupId, items) {
      const response = await call(`/admin/popups/${popupId}/door/sync`, {
        form: { payload: JSON.stringify({ items }) },
      });
      assert.equal(response.status, 200);
      return response.json();
    },
  };
}

let uids = 0;
const uid = () => `tap-${String(++uids).padStart(8, "0")}`;

/** A door snapshot as the server sends it, with the hours at `opens`. @param {Partial<import("../site/js/admin/door-view.js").Snapshot>} [over] */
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

// ---- Door mode ----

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
  assert.match(panel.html, /Handed over at/);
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
  const note = (/** @type {string} */ html) => html.indexOf("Whoever shows the pass");
  assert.ok(paid.html.indexOf("data-redeem") < note(paid.html), "Hand over is above the note");
  assert.ok(collected.html.indexOf("data-undo") > note(collected.html), "Undo is below the note, in the foot");
});

test("door: a picked swap changes the slices listed, and a collected pass says what was swapped in", () => {
  const snap = snapshot();
  const lines = snap.guests[0].lines;
  assert.equal(
    linesList(lines, [{ from: "black-forest", to: "mango" }], snap.popup.flavours),
    '<li><b>1</b> Black Forest</li><li><b>1</b> Mango <span class="muted">(swap)</span></li>',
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
  assert.match(panel?.html ?? "", /Swapped in for damaged slices: 1 Mango\./);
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
  assert.match(panel.html, /opens here by itself/);
});

test("door: an unpaid pass or an unknown code offers a payment check, and its answer stays on the panel", () => {
  const snap = snapshot();
  const unpaid = snap.guests.find((g) => g.status === "unpaid") ?? { ...snap.guests[0], status: "unpaid" };
  const base = { view: view({ ...snap, guests: [unpaid] }, []), popup: snap.popup, now: Date.now(), handedHere: false };
  const panel = guestPanel({ ...base, selection: { kind: "guest", id: unpaid.id }, checking: checkText("not_paid") });
  assert.ok(panel);
  assert.match(panel.html, new RegExp(`data-check="${unpaid.id}"[^>]*>Check payment with CHIP`));
  assert.match(panel.html, /role="status">CHIP has no payment for it yet/);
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
  assert.match(panel.html, /Hand-overs open \w{3} \d+ \w{3} at \d+:\d\d[ap]m\./);
  const bar = walkinBar(view(snap, []), snap.popup, early);
  assert.equal((bar.match(/data-walkin="[^"]+" disabled/g) ?? []).length, 2);
  assert.equal(doorHours(snap.popup, Date.parse(snap.popup.doorOpensAt) + MIN).open, true);
  assert.match(doorHours(snap.popup, Date.parse(snap.popup.doorClosesAt) + MIN).message, /Hand-overs closed at/);
});

test("door: the server refuses walk-ins outside hand-over hours and sends the hours in the snapshot", async () => {
  const popup = await createPopup("popup-02", {
    startsAt: myt(hourFrom(Date.now() + DAY)),
    endsAt: myt(hourFrom(Date.now() + DAY) + 3 * HOUR),
  });
  const a = admin();
  await a.signIn();
  const sync = await a.sync("popup-02", [{ uid: uid(), type: "walkin", slug: "mango", at: new Date().toISOString() }]);
  assert.deepEqual(
    sync.results.map((r) => r.outcome),
    ["outside_hours"],
  );
  assert.equal(sync.inventory.find((f) => f.slug === "mango").left, 6, "online stock untouched");
  assert.equal(sync.popup.doorOpensAt, new Date(Date.parse(popup.startsAt) - 2 * HOUR).toISOString());
  assert.equal(sync.popup.doorClosesAt, new Date(Date.parse(popup.endsAt) + 2 * HOUR).toISOString());
});

test("door: a long offline queue is applied in parts that fit D1's per-request limit, each tap once", async () => {
  const start = Date.now() - 10 * MIN;
  await createPopup("popup-02", {
    startsAt: myt(start),
    endsAt: myt(start + 3 * HOUR),
    flavours: [{ slug: "mango", name: "Mango", stock: 60 }],
  });
  const a = admin();
  await a.signIn();
  const at = new Date().toISOString();
  let queue = Array.from({ length: 40 }, () => ({ uid: uid(), type: "walkin", slug: "mango", at }));
  let rounds = 0;
  while (queue.length && rounds < 10) {
    const sync = await a.sync("popup-02", queue);
    assert.ok(sync.results.length > 0 && sync.results.length < 40, "each reply answers some, not all");
    const done = new Set(sync.results.map((r) => r.uid));
    queue = queue.filter((i) => !done.has(i.uid));
    rounds++;
  }
  assert.equal(queue.length, 0);
  const left = env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM popup_tally WHERE popup_id = 'popup-02'").get();
  assert.equal(left.n, 40);
});

// ---- Custom requests ----

/** @param {string} id @param {Partial<Parameters<typeof db.insertRequest>[1]>} [over] */
async function request(id, over = {}) {
  await db.insertRequest(env.DB, {
    id,
    name: "Hana Yusof",
    email: "hana@example.com",
    phone: "+60122223333",
    wantedDate: "2027-03-20",
    servings: "20",
    flavour: "Chocolate",
    design: "Flowers",
    budget: "RM400",
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  });
}

const collectDay = () => new Date(Date.now() + 10 * DAY + 8 * HOUR).toISOString().slice(0, 10);
const quoteForm = () => ({
  amount: "420",
  pickupDate: collectDay(),
  pickupSlot: "11-13",
  description: "Chocolate floral",
});

test("requests: a declined request can still be quoted", async () => {
  await request("REQ-DEC234");
  const a = admin();
  await a.signIn();
  await a.call("/admin/requests/REQ-DEC234/decline", { form: {} });
  const page = await a.text("/admin/requests/REQ-DEC234");
  assert.match(page, /Send a quote/);
  const sent = await a.call("/admin/requests/REQ-DEC234/quote", { form: quoteForm() });
  assert.match(sent.headers.get("location") ?? "", /^\/admin\/orders\/BIC-[A-Z0-9]{6}\?m=quoted$/);
  assert.equal((await db.getRequest(env.DB, "REQ-DEC234"))?.status, "quoted");
  assert.ok(
    emails.some((m) => m.to === "hana@example.com"),
    "the customer has the quote",
  );
});

test("requests: a quote that lapsed unpaid says so and can be sent again as it was", async () => {
  await request("REQ-LAP234");
  const a = admin();
  await a.signIn();
  const sent = await a.call("/admin/requests/REQ-LAP234/quote", { form: quoteForm() });
  const orderId = (sent.headers.get("location") ?? "").match(/BIC-[A-Z0-9]{6}/)?.[0];
  assert.ok(orderId);
  let list = await a.text("/admin/requests");
  assert.match(list, /Waiting for payment/);
  assert.doesNotMatch(await a.text("/admin/requests/REQ-LAP234"), /Send the quote again|Send a quote/);

  env.DB.sqlite.prepare("UPDATE orders SET status = 'expired' WHERE id = ?").run(orderId);
  const page = await a.text("/admin/requests/REQ-LAP234");
  assert.match(page, /Quote lapsed/);
  assert.match(page, /<button class="btn primary big">Send the quote again<\/button>/);
  assert.match(page, /name="amount"[^>]*value="420"/, "last time's price is filled in");
  assert.match(page, new RegExp(`value="${collectDay()}"`));
  list = await a.text("/admin/requests");
  assert.match(list, /Quote lapsed/);
  const again = await a.call("/admin/requests/REQ-LAP234/quote", { form: quoteForm() });
  const second = (again.headers.get("location") ?? "").match(/BIC-[A-Z0-9]{6}/)?.[0];
  assert.ok(second && second !== orderId, "a new order, a new payment link");
});

test("requests: the list and the page say when a quote was paid, with a link to the order", async () => {
  await request("REQ-PAY234");
  const a = admin();
  await a.signIn();
  const sent = await a.call("/admin/requests/REQ-PAY234/quote", { form: quoteForm() });
  const orderId = (sent.headers.get("location") ?? "").match(/BIC-[A-Z0-9]{6}/)?.[0];
  env.DB.sqlite
    .prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?")
    .run(new Date().toISOString(), orderId);
  assert.match(await a.text("/admin/requests"), /<span class="pill done">Paid<\/span>/);
  const page = await a.text("/admin/requests/REQ-PAY234");
  assert.match(page, /RM420(\.00)? for Chocolate floral/);
  assert.match(page, new RegExp(`href="/admin/orders/${orderId}"`));
  assert.equal((await a.call("/admin/requests/REQ-PAY234/quote", { form: quoteForm() })).status, 303);
  assert.equal(
    env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM orders").get().n,
    1,
    "a paid quote can't be quoted twice",
  );
});

test("requests: declining says so only when it declined, and offers a message to send", async () => {
  await request("REQ-NO2345");
  const a = admin();
  await a.signIn();
  const first = await a.call("/admin/requests/REQ-NO2345/decline", { form: {} });
  assert.equal(first.headers.get("location"), "/admin/requests/REQ-NO2345?m=declined");
  const second = await a.call("/admin/requests/REQ-NO2345/decline", { form: {} });
  assert.equal(second.headers.get("location"), "/admin/requests/REQ-NO2345");
  const page = await a.text("/admin/requests/REQ-NO2345");
  assert.match(page, /href="https:\/\/wa\.me\/60122223333\?text=Hi%20Hana%2C/);
  assert.match(page, /href="mailto:hana@example\.com\?subject=Your%20cake%20request&body=Hi%20Hana/);
});

test("requests: to quote, soonest wanted date first, with a passed date flagged", async () => {
  await request("REQ-LATE22", { name: "Later", wantedDate: "2027-06-01" });
  await request("REQ-SOON22", { name: "Sooner", wantedDate: "2027-01-10" });
  await request("REQ-PAST22", { name: "Missed", wantedDate: "2026-01-02" });
  const a = admin();
  await a.signIn();
  const list = await a.text("/admin/requests");
  const order = ["Missed", "Sooner", "Later"].map((n) => list.indexOf(`<strong>${n}</strong>`));
  assert.deepEqual(
    [...order].sort((x, y) => x - y),
    order,
  );
  assert.match(list, /Missed<\/strong>[\s\S]*?date passed[\s\S]*?Sooner/);
  assert.equal((list.match(/date passed/g) ?? []).length, 1);
});

test("requests: the quote form shows what is booked on the collection day, and Check day works without JS", async () => {
  await request("REQ-DAY234", { wantedDate: collectDay() });
  for (const [i, cakes] of [2, 1].entries())
    env.DB.sqlite
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes, total_sen, created_at, updated_at)
         VALUES (?, 'k', 'menu', 'paid', 'X', 'x@example.com', '', '', ?, '11-13', ?, 1000, ?, ?)`,
      )
      .run(`BIC-DAY22${i + 2}`, collectDay(), cakes, new Date().toISOString(), new Date().toISOString());
  const a = admin();
  await a.signIn();
  assert.match(await a.text("/admin/requests/REQ-DAY234"), /Booked that day: 3 cakes/);
  const other = new Date(Date.now() + 11 * DAY + 8 * HOUR).toISOString().slice(0, 10);
  const checked = await a.text(
    `/admin/requests/REQ-DAY234?amount=500&pickupDate=${other}&pickupSlot=11-13&description=Tall`,
  );
  assert.match(checked, /Booked that day: 0 cakes/);
  assert.match(checked, /name="amount"[^>]*value="500"/, "what she typed comes back");
  assert.match(checked, /formmethod="get"[^>]*>Check day/);
});

// ---- The pop-up pages ----

/** The editor's form for a pop-up, as the admin page posts it. @param {import("../worker/domain/popup.js").Popup} p */
function editForm(p, over = {}) {
  const parts = (/** @type {string} */ iso) => {
    const local = new Date(Date.parse(iso) + 8 * HOUR).toISOString();
    return { date: local.slice(0, 10), time: local.slice(11, 16) };
  };
  return {
    title: p.title,
    venue: p.venue,
    area: p.area,
    mapsQuery: p.mapsQuery,
    date: parts(p.startsAt).date,
    start: parts(p.startsAt).time,
    end: parts(p.endsAt).time,
    price: String(p.priceSen / 100),
    perPersonMax: String(p.perPersonMax),
    walkinReserve: String(p.walkinReserve),
    earlyHours: String(p.earlyHours),
    windowMinutes: String(p.windowMinutes),
    windowCapacity: String(p.windowCapacity || 1),
    flavourSlug: p.flavours.map((f) => f.slug),
    flavourName: p.flavours.map((f) => f.name),
    flavourStock: p.flavours.map((f) => String(f.stock)),
    ...over,
  };
}

/** A pop-up that already happened. @param {string} id @param {number} daysAgo */
async function pastPopup(id, daysAgo, over = {}) {
  const start = hourFrom(Date.now() - daysAgo * DAY);
  assert.ok(
    await insertPopup(
      env.DB,
      id,
      fields({ startsAt: myt(start), endsAt: myt(start + 3 * HOUR), ...over }),
      new Date(start - 5 * DAY),
    ),
  );
  env.DB.sqlite
    .prepare("UPDATE popups SET status = 'published', published_at = ? WHERE id = ?")
    .run(myt(start - 5 * DAY), id);
}

/** @param {string} popupId @param {string} slug @param {"walkin" | "replacement"} kind */
const tallyRow = (popupId, slug, kind = "walkin") =>
  env.DB.sqlite
    .prepare("INSERT INTO popup_tally (id, popup_id, slug, kind, order_id, at, actor) VALUES (?, ?, ?, ?, NULL, ?, ?)")
    .run(uid(), popupId, slug, kind, new Date().toISOString(), ADMIN);

test("editor: a flavour with slices sold can't be renamed, and a new row gets its own flavour", async () => {
  const popup = await createPopup("popup-02");
  await pass("popup-02", { lines: [{ slug: "black-forest", name: "Black Forest", qty: 2 }] });
  const a = admin();
  await a.signIn();
  const renamed = await a.call("/admin/popups/popup-02", {
    form: editForm(popup, { flavourName: ["Pandan", "Mango & Cream"] }),
  });
  assert.equal(renamed.status, 400);
  const page = await renamed.text();
  assert.match(
    page,
    /<p class="field-error popup-flavour__error" id="e-flavour-0">Black Forest can&#39;t be renamed: 2 slices are already sold or held\./,
  );
  assert.match(page, /<a href="#f-flavour-0">Black Forest can&#39;t be renamed/);
  assert.equal((await getPopup(env.DB, "popup-02"))?.flavours[0].name, "Black Forest");

  const added = await a.call("/admin/popups/popup-02", {
    form: editForm(popup, {
      flavourSlug: [...popup.flavours.map((f) => f.slug), ""],
      flavourName: [...popup.flavours.map((f) => f.name), "Pandan"],
      flavourStock: ["6", "6", "4"],
    }),
  });
  assert.equal(added.status, 303);
  assert.deepEqual(
    (await getPopup(env.DB, "popup-02"))?.flavours.map((f) => [f.slug, f.name]),
    [
      ["black-forest", "Black Forest"],
      ["mango", "Mango & Cream"],
      ["pandan", "Pandan"],
    ],
  );
});

test("editor: errors sit beside their fields, tied to them, and the top message links to the first", async () => {
  const popup = await createPopup("popup-02", {}, { publish: false });
  const a = admin();
  await a.signIn();
  const response = await a.call("/admin/popups/popup-02", {
    form: editForm(popup, { title: "", flavourStock: ["6", "lots"] }),
  });
  assert.equal(response.status, 400);
  const page = await response.text();
  assert.match(page, /<a href="#f-title">Required\. And 1 more below\.<\/a>/);
  assert.match(page, /id="f-title" name="title" aria-describedby="e-title" aria-invalid="true"/);
  assert.match(page, /<p class="field-error" id="e-title">Required\.<\/p>/);
  assert.match(page, /id="f-flavour-1"[^>]*aria-describedby="e-flavour-1" aria-invalid="true"/);
  assert.match(page, /id="e-flavour-1">Mango &amp; Cream: slices must be a whole number/);
});

test("editor: a new pop-up with no cut-off closes pre-orders at 8pm the evening before, and says so", async () => {
  const a = admin();
  await a.signIn();
  assert.match(await a.text("/admin/popups/new"), /Leave empty to close them at 8pm the evening before\./);
  const start = new Date(hourFrom(Date.now() + 3 * DAY));
  const date = new Date(start.getTime() + 8 * HOUR).toISOString().slice(0, 10);
  const evening = new Date(Date.parse(`${date}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
  const form = {
    ...editForm(await createPopup("template", {}, { publish: false })),
    id: "popup-new",
    date,
    start: "15:00",
    end: "18:00",
  };
  const created = await a.call("/admin/popups/new", { form });
  assert.equal(created.status, 303);
  assert.equal((await getPopup(env.DB, "popup-new"))?.cutoffAt, `${evening}T20:00:00+08:00`);
  assert.match(
    await a.text("/admin/popups/popup-new"),
    /Leave empty to close them at 8pm the evening before\./,
    "a draft keeps the default",
  );

  await a.call("/admin/popups/new", { form: { ...form, id: "popup-own", cutoffDate: date, cutoffTime: "12:00" } });
  assert.equal((await getPopup(env.DB, "popup-own"))?.cutoffAt, `${date}T12:00:00+08:00`, "a cut-off she sets is kept");

  const gone = new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10);
  await a.call("/admin/popups/new", { form: { ...form, id: "popup-past", date: gone } });
  assert.equal((await getPopup(env.DB, "popup-past"))?.cutoffAt, null, "no evening before a date already gone");
  await a.call("/admin/popups/popup-past", { form: { ...form, id: "popup-past", cutoffDate: "", cutoffTime: "" } });
  assert.equal(
    (await getPopup(env.DB, "popup-past"))?.cutoffAt,
    `${evening}T20:00:00+08:00`,
    "fixing the date of a draft gives it the evening before",
  );

  await a.call("/admin/popups/new", { form: { ...form, id: "" } });
  await a.call("/admin/popups/new", { form: { ...form, id: "" } });
  const made = (
    await env.DB.prepare("SELECT id FROM popups WHERE title = ? ORDER BY id").bind(form.title).all()
  ).results.map((r) => String(r.id));
  assert.ok(
    made.some((id) => /-2$/.test(id)),
    "a second pop-up with the same title gets the next address",
  );
});

test("editor: a default cut-off follows a new date, one Marina set stays, and a duplicate gets the default", async () => {
  const a = admin();
  await a.signIn();
  const start = hourFrom(Date.now() + 5 * DAY);
  const evening = (/** @type {number} */ t) =>
    `${new Date(t + 8 * HOUR - DAY).toISOString().slice(0, 10)}T20:00:00+08:00`;
  await createPopup(
    "moved",
    { startsAt: myt(start), endsAt: myt(start + 3 * HOUR), cutoffAt: evening(start) },
    { publish: false },
  );
  const moved = await getPopup(env.DB, "moved");
  assert.ok(moved);
  const later = start + 2 * DAY;
  const date = new Date(later + 8 * HOUR).toISOString().slice(0, 10);
  const cutoffParts = { cutoffDate: evening(start).slice(0, 10), cutoffTime: "20:00" };
  await a.call("/admin/popups/moved", { form: { ...editForm(moved), ...cutoffParts, date } });
  assert.equal((await getPopup(env.DB, "moved"))?.cutoffAt, evening(later));
  const earlier = start - 2 * DAY;
  const back = await a.call("/admin/popups/moved", {
    form: {
      ...editForm(/** @type {import("../worker/domain/popup.js").Popup} */ (await getPopup(env.DB, "moved"))),
      cutoffDate: evening(later).slice(0, 10),
      cutoffTime: "20:00",
      date: new Date(earlier + 8 * HOUR).toISOString().slice(0, 10),
    },
  });
  assert.equal(back.status, 303, "moving it earlier isn't refused for a cut-off after the new start");
  assert.equal((await getPopup(env.DB, "moved"))?.cutoffAt, evening(earlier));

  await createPopup(
    "own",
    { startsAt: myt(start), endsAt: myt(start + 3 * HOUR), cutoffAt: myt(start - 2 * HOUR) },
    { publish: false },
  );
  const own = await getPopup(env.DB, "own");
  assert.ok(own);
  const ownParts = { cutoffDate: myt(start - 2 * HOUR).slice(0, 10), cutoffTime: myt(start - 2 * HOUR).slice(11, 16) };
  await a.call("/admin/popups/own", { form: { ...editForm(own), ...ownParts, date } });
  assert.equal((await getPopup(env.DB, "own"))?.cutoffAt, own.cutoffAt, "her own cut-off stays");

  await pastPopup("old-1", 3);
  const copied = await a.call("/admin/popups/old-1/duplicate", { form: {} });
  const id = new URL(copied.headers.get("location") ?? "", "http://x").pathname.split("/").pop() ?? "";
  const copy = await getPopup(env.DB, id);
  assert.equal(copy?.cutoffAt, copy && evening(Date.parse(copy.startsAt)));
});

test("editor: a save checks collection windows against live passes too, not only in JS", async () => {
  const popup = await createPopup("windows-1", { windowMinutes: 20, windowCapacity: 3 });
  await pass("windows-1", { windowId: "0" });
  await pass("windows-1", { windowId: "0" });
  await pass("windows-1", { windowId: "160" });
  const save = (/** @type {Partial<import("../worker/domain/popup.js").PopupFields>} */ over) =>
    updatePopup(env.DB, "windows-1", { ...popup, ...over }, { notify: false }, new Date());
  assert.equal(await save({ windowCapacity: 1 }), false, "two passes in one window");
  assert.equal(await save({ windowMinutes: 15 }), false, "passes are booked into 20-minute windows");
  assert.equal(
    await save({ endsAt: new Date(Date.parse(popup.startsAt) + 2 * HOUR).toISOString() }),
    false,
    "a pass in the 160-minute window",
  );
  assert.equal(await save({ windowCapacity: 2, title: "Renamed" }), true);
  assert.equal((await getPopup(env.DB, "windows-1"))?.title, "Renamed");
});

test("editor: a draft whose cut-off has passed can't be published into a closed sale", async () => {
  const start = hourFrom(Date.now() + 3 * DAY);
  await createPopup(
    "late-1",
    { startsAt: myt(start), endsAt: myt(start + HOUR), cutoffAt: myt(Date.now() - HOUR) },
    { publish: false },
  );
  const a = admin();
  await a.signIn();
  const response = await a.call("/admin/popups/late-1/publish", { form: {} });
  assert.equal(response.status, 400);
  assert.match(await response.text(), /has passed, so pre-orders would open already closed/);
  assert.equal((await getPopup(env.DB, "late-1"))?.status, "draft");
});

test("editor: delete sits at the foot, unpublish asks first, and early access says when it's off", async () => {
  await createPopup("draft-1", { earlyHours: 24 }, { publish: false });
  await createPopup("live-1", { earlyHours: 24 });
  const a = admin();
  await a.signIn();
  const draft = await a.text("/admin/popups/draft-1");
  assert.ok(
    draft.indexOf("Delete draft") > draft.indexOf("Create draft") ||
      draft.indexOf("Delete draft") > draft.indexOf(">Save<"),
  );
  assert.ok(draft.indexOf("Delete draft") > draft.indexOf("Publish"), "delete is nowhere near Publish");
  assert.match(draft, /class="other-actions"[\s\S]*Delete draft/);
  assert.match(
    draft,
    /data-out="early">Off for now\. Set when pre-orders open, and early access starts 24 hours before that\./,
  );
  const live = await a.text("/admin/popups/live-1");
  assert.match(live, /data-confirm="Take Pop-up №2 off the website\? It goes back to a draft\.">Unpublish/);
});

test("editor: on a published pop-up it folds behind Edit details; a cancelled one shows a summary instead", async () => {
  const popup = await createPopup("popup-02");
  await createPopup("gone-1");
  env.DB.sqlite
    .prepare("UPDATE popups SET status = 'cancelled', cancelled_at = ? WHERE id = 'gone-1'")
    .run(new Date().toISOString());
  const a = admin();
  await a.signIn();
  const page = await a.text("/admin/popups/popup-02");
  assert.match(page, /<details class="popup-edit"><summary class="btn">Edit details<\/summary>/);
  const refused = await (await a.call("/admin/popups/popup-02", { form: editForm(popup, { title: "" }) })).text();
  assert.match(refused, /<details class="popup-edit" open>/, "a refused save shows its own errors");
  const cancelled = await a.text("/admin/popups/gone-1");
  assert.doesNotMatch(cancelled, /<form[^>]*popup-editor/);
  assert.match(cancelled, /<h2>Details<\/h2>/);
});

test("editor: cover photos are small lazy thumbnails to tap", async () => {
  await createPopup("popup-02", { cover: "01_december01" }, { publish: false });
  const a = admin();
  await a.signIn();
  const page = await a.text("/admin/popups/popup-02");
  assert.match(
    page,
    /<input type="radio" name="cover" value="01_december01" checked><img src="\/assets\/img\/01_december01_s\.webp"[^>]*loading="lazy"/,
  );
  assert.doesNotMatch(page, /<option value="01_december01"/);
});

test("editor: without JS every row is there to fill, and the summaries are worked out on the server", async () => {
  await createPopup("draft-1", { windowMinutes: 0, windowCapacity: 0 }, { publish: false });
  const a = admin();
  await a.signIn();
  const blank = await a.text("/admin/popups/new");
  assert.equal(blank.match(/class="popup-flavour" data-row/g)?.length, 6, "six flavour rows, none hidden");
  assert.doesNotMatch(blank, /data-row hidden/);
  assert.equal(blank.match(/data-add hidden>/g)?.length, 3, "Add buttons wait for the script");
  assert.match(blank, /<div class="popup-grid__cell" data-needs-windows>/, "capacity stays reachable without JS");
  const draft = await a.text("/admin/popups/draft-1");
  assert.match(draft, /data-out="slices" role="status">12 slices: 12 for pre-orders\. RM360 if every slice sells\.</);
  assert.match(draft, /<dt>Pre-orders open<\/dt><dd>as soon as you publish<\/dd>/);
  assert.doesNotMatch(draft, /data-out="address"/, "a saved pop-up's address can't change, so there's no preview");
});

test("editor: a pop-up at the same time as another says so on both pages, and links to the other", async () => {
  const start = hourFrom(Date.now() + 3 * DAY);
  await createPopup("first-1", { title: "First", startsAt: myt(start), endsAt: myt(start + 3 * HOUR) });
  await createPopup(
    "second-1",
    { title: "Second", startsAt: myt(start + 2 * HOUR), endsAt: myt(start + 4 * HOUR) },
    { publish: false },
  );
  await createPopup("after-1", { title: "After", startsAt: myt(start + 4 * HOUR), endsAt: myt(start + 6 * HOUR) });
  await createPopup("gone-1", { title: "Gone", startsAt: myt(start), endsAt: myt(start + 3 * HOUR) });
  env.DB.sqlite
    .prepare("UPDATE popups SET status = 'cancelled', cancelled_at = ? WHERE id = 'gone-1'")
    .run(new Date().toISOString());
  const a = admin();
  await a.signIn();
  const first = await a.text("/admin/popups/first-1");
  assert.match(
    first,
    /<p class="notice" role="note">Same time as <a href="\/admin\/popups\/second-1">Second<\/a> \(draft\),/,
  );
  assert.doesNotMatch(first, /Same time as <a[^>]*>(After|Gone)</, "back to back or cancelled isn't a clash");
  const second = await a.text("/admin/popups/second-1");
  assert.match(second, /Same time as <a href="\/admin\/popups\/first-1">First<\/a>,/);
  assert.doesNotMatch(second, /Same time as <a[^>]*>After</, "ending as the other starts isn't a clash");
  assert.doesNotMatch(await a.text("/admin/popups/gone-1"), /Same time as/, "a cancelled one isn't warned");
});

test("passes: by window then name, codes on one line, with a search and a not-collected list to message", async () => {
  await createPopup("popup-02", { windowMinutes: 20, windowCapacity: 5 });
  await pass("popup-02", { name: "Zara", windowId: "20" });
  await pass("popup-02", { name: "Yusuf", windowId: "0" });
  await pass("popup-02", { name: "Adam", windowId: "20", status: "collected" });
  await pass("popup-02", { name: "Bella", windowId: "100" });
  const a = admin();
  await a.signIn();
  const page = await a.text("/admin/popups/popup-02");
  const order = ["Yusuf", "Adam", "Zara", "Bella"].map((n) => page.indexOf(`<td>${n}`));
  assert.ok(order.every((i) => i > 0));
  assert.deepEqual(
    [...order].sort((x, y) => x - y),
    order,
    "window 0, then 20 by name, then 100",
  );
  assert.match(page, /<td class="nowrap"><a href="\/pass\/BIC-/);
  const waiting = await a.text("/admin/popups/popup-02?show=waiting");
  assert.doesNotMatch(waiting, /<td>Adam/);
  assert.match(waiting, /<td>Zara<div class="contact">[\s\S]*?wa\.me/);
  const found = await a.text("/admin/popups/popup-02?q=bel");
  assert.match(found, /<td>Bella/);
  assert.doesNotMatch(found, /<td>Zara/);
});

test("refunds: each can be marked done, and done ones fold away from what's still owed", async () => {
  await createPopup("popup-02");
  const first = await pass("popup-02", { name: "Owed One" });
  const second = await pass("popup-02", { name: "Owed Two" });
  env.DB.sqlite.prepare("UPDATE orders SET status = 'cancelled' WHERE popup_id = 'popup-02'").run();
  const a = admin();
  await a.signIn();
  assert.match(await a.text("/admin/popups/popup-02"), /<h2>Refunds to make<\/h2><strong>RM60(\.00)?<\/strong>/);
  const done = await a.call("/admin/popups/popup-02/refunded", { form: { order: first } });
  assert.equal(done.headers.get("location"), "/admin/popups/popup-02?m=refunded");
  assert.ok(env.DB.sqlite.prepare("SELECT refunded_at FROM orders WHERE id = ?").get(first).refunded_at);
  const page = await a.text("/admin/popups/popup-02");
  assert.match(page, /<h2>Refunds to make<\/h2><strong>RM30(\.00)?<\/strong>/);
  assert.match(page, /<summary>Refunded \(1\)<\/summary>[\s\S]*Owed One/);
  assert.match(page, new RegExp(`name="order" value="${second}"`));
  assert.doesNotMatch(page, new RegExp(`name="order" value="${first}"`));
});

test("refunds: a cancelled pass shows on Today until it's marked refunded, one row for the pop-up", async () => {
  await createPopup("owes");
  const first = await pass("owes", { name: "Nadia Owed" });
  const second = await pass("owes", { name: "Farid Owed" });
  const a = admin();
  await a.signIn();
  assert.doesNotMatch(await a.text("/admin"), /Refunds? owed/);
  await a.call("/admin/popups/owes/cancel-pass", { form: { order: first } });
  assert.match(
    await a.text("/admin"),
    /href="\/admin\/popups\/owes#refunds"[\s\S]*?Refund owed[\s\S]*?Nadia Owed · RM30/,
  );
  await a.call("/admin/popups/owes/cancel-pass", { form: { order: second } });
  assert.match(await a.text("/admin"), /Refunds owed<\/strong><span class="muted">[^<]* · 2 passes · RM60/);
  await a.call("/admin/popups/owes/refunded", { form: { order: first } });
  await a.call("/admin/popups/owes/refunded", { form: { order: second } });
  assert.doesNotMatch(await a.text("/admin"), /Refunds? owed/, "marking them refunded clears Today");
});

test("end of day: collected, no-shows, walk-ins at the slice price, swaps and takings", async () => {
  await pastPopup("last-week", 7);
  await pass("last-week", { status: "collected", lines: [{ slug: "black-forest", name: "Black Forest", qty: 2 }] });
  await pass("last-week", { status: "paid" });
  tallyRow("last-week", "mango");
  tallyRow("last-week", "mango");
  tallyRow("last-week", "black-forest");
  tallyRow("last-week", "mango", "replacement");
  const a = admin();
  await a.signIn();
  const page = await a.text("/admin/popups/last-week");
  assert.match(page, /<h2>How the day went<\/h2>/);
  assert.match(page, /Pre-orders collected<\/dt><dd>1 of 2 passes, 2 slices/);
  assert.match(page, /No-shows<\/dt><dd>1 pass, 1 slice/);
  assert.match(page, /Walk-ins<\/dt><dd>3 slices × RM30(\.00)? = RM90(\.00)?/);
  assert.match(page, /Swapped for damage<\/dt><dd>1 slice/);
  assert.match(page, /Takings<\/dt><dd><strong>RM180(\.00)?<\/strong>/);
  await createPopup("next-week");
  assert.doesNotMatch(await a.text("/admin/popups/next-week"), /How the day went|So far today/);
});

test("duplicate: a new draft with the same details and stock, weeks later on the same weekday", async () => {
  await pastPopup("last-week", 9, { windowMinutes: 20, windowCapacity: 4, walkinReserve: 2, perPersonMax: 3 });
  await pass("last-week", { status: "collected" });
  const original = await getPopup(env.DB, "last-week");
  const a = admin();
  await a.signIn();
  const response = await a.call("/admin/popups/last-week/duplicate", { form: {} });
  const id = (response.headers.get("location") ?? "").match(/^\/admin\/popups\/([a-z0-9-]+)\?m=duplicated$/)?.[1];
  assert.ok(id, response.headers.get("location") ?? "");
  const copy = await getPopup(env.DB, id);
  assert.ok(copy && original);
  assert.equal(copy.status, "draft");
  assert.deepEqual(copy.flavours, original.flavours);
  for (const key of /** @type {const} */ ([
    "venue",
    "area",
    "priceSen",
    "perPersonMax",
    "walkinReserve",
    "windowMinutes",
    "windowCapacity",
    "notes",
  ]))
    assert.deepEqual(copy[key], original[key], key);
  const shift = Date.parse(copy.startsAt) - Date.parse(original.startsAt);
  assert.equal(shift % (7 * DAY), 0, "whole weeks");
  assert.ok(Date.parse(copy.startsAt) > Date.now(), "in the future");
  assert.equal(Date.parse(copy.endsAt) - Date.parse(copy.startsAt), 3 * HOUR);
  assert.equal(env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM orders WHERE popup_id = ?").get(id).n, 0);
});

test("prep list: slices to set aside per flavour, and each window's passes", async () => {
  await createPopup("popup-02", { windowMinutes: 20, windowCapacity: 5 });
  await pass("popup-02", {
    name: "Early Bird",
    windowId: "0",
    lines: [{ slug: "mango", name: "Mango & Cream", qty: 2 }],
  });
  await pass("popup-02", {
    name: "Late One",
    windowId: "40",
    lines: [{ slug: "black-forest", name: "Black Forest", qty: 1 }],
  });
  await pass("popup-02", { name: "Not Paid", windowId: "40", status: "pending_payment" });
  const a = admin();
  await a.signIn();
  const page = await a.text("/admin/popups/popup-02/prep");
  assert.match(page, /<th scope="row">Mango &amp; Cream<\/th><td class="num"><strong>2<\/strong>/);
  assert.match(page, /<th scope="row">Black Forest<\/th><td class="num"><strong>1<\/strong>/);
  assert.match(page, /data-print/);
  assert.ok(page.indexOf("Early Bird") < page.indexOf("Late One"));
  assert.doesNotMatch(page, /Not Paid/);
});

test("list: only the last ten past pop-ups, with a link to the rest", async () => {
  for (let i = 1; i <= 12; i++) await pastPopup(`past-${String(i).padStart(2, "0")}`, i * 7, { title: `Past ${i}` });
  await createPopup("next-1", { title: "Coming up" });
  const a = admin();
  await a.signIn();
  const page = await a.text("/admin/popups");
  const past = page.slice(page.indexOf(">Past</h2>"));
  assert.match(page.slice(0, page.indexOf(">Past</h2>")), /Coming up/);
  assert.equal((past.match(/class="row-link"/g) ?? []).length, 10);
  assert.match(past, /Past 1</);
  assert.doesNotMatch(past, /Past 12</);
  const total = env.DB.sqlite
    .prepare("SELECT COUNT(*) AS n FROM popups WHERE status = 'published' AND ends_at < ?")
    .get(myt(Date.now())).n;
  assert.ok(total >= 12);
  assert.match(past, new RegExp(`href="/admin/popups\\?past=all">Show all ${total} past pop-ups`));
  assert.match(await a.text("/admin/popups?past=all"), /Past 12</);
});

test("change notice: a pass paid in the same millisecond as the change is told", async () => {
  await createPopup("popup-02");
  const id = await pass("popup-02");
  const paidAt = env.DB.sqlite.prepare("SELECT paid_at FROM orders WHERE id = ?").get(id).paid_at;
  env.DB.sqlite.prepare("UPDATE popups SET changed_at = ?, revision = 1 WHERE id = 'popup-02'").run(paidAt);
  emails = [];
  await runPopupSchedules(env, new Date(Date.parse(paidAt) + 11 * MIN));
  assert.equal(emails.filter((m) => /is now/.test(m.subject)).length, 1);
});
