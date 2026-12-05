// The pop-up lane of the admin: door mode, the pop-up pages and custom requests, against a real SQLite.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { codeInLink, doorHours, guestPanel, onEnter, view, walkinBar } from "../site/js/admin/door-view.js";
import { localD1 } from "../tools/d1-local.mjs";
import { createAdminRoutes } from "../worker/admin/app.js";
import * as db from "../worker/db.js";
import { emailKey } from "../worker/domain/popup.js";
import { sendEmail } from "../worker/notify.js";
import { quoteRequest, updateStatus } from "../worker/orders.js";
import { getPopup, insertPassIfRoom, insertPopup, setPopupStatus } from "../worker/popups/store.js";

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
    updateStatus,
    quoteRequest,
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
  assert.equal(panel.status, "collected");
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
