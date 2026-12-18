import assert from "node:assert/strict";
import { test } from "node:test";
import { localD1 } from "../tools/d1-local.mjs";
import { createAdminRoutes } from "../worker/admin/app.js";
import { bakingList, calendarDay, dayStatus, parseDayForm } from "../worker/admin/calendar.js";
import { needsYou } from "../worker/admin/inbox.js";
import { productFromDraft, slugify } from "../worker/admin/menu.js";
import { orderDetailBody, pickupCard } from "../worker/admin/orders.js";
import { quoteFromDraft } from "../worker/admin/requests.js";
import { settingsDraft, settingsDraftFromForm, settingsFromDraft } from "../worker/admin/settings.js";
import { bakeNext, timeline } from "../worker/admin/today.js";
import { returnPath } from "../worker/admin/ui.js";
import {
  addEvent,
  dayOverrides,
  getOrder,
  getProduct,
  getRequest,
  getSettings,
  insertOrderIfRoom,
  insertRequest,
  moveOrder,
  saveSettings,
} from "../worker/db.js";
import { addDays, todayInMalaysia } from "../worker/domain/calendar.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import * as orders from "../worker/orders/commands.js";
import { PAID_AFTER_CANCEL } from "../worker/orders/commands.js";

const ORIGIN = "http://localhost:8787";
const ADMIN = "marina@example.com";

/** @param {Partial<import("../worker/db.js").Order>} over */
const order = (over = {}) => ({
  id: "BIC-ABC234",
  accessKey: "k",
  kind: "menu",
  status: "paid",
  name: "Aisyah",
  email: "a@example.com",
  phone: "+60 12-345 6789",
  note: "",
  pickupDate: "2026-12-12",
  pickupSlot: "11-13",
  cakes: 1,
  totalSen: 25800,
  holdUntil: null,
  paymentId: null,
  paymentUrl: null,
  requestId: null,
  paidAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  items: [
    {
      slug: "triple-chocolate",
      name: "Triple Chocolate",
      size: "8in",
      sizeLabel: '8"',
      qty: 1,
      message: "",
      unitPriceSen: 24800,
    },
  ],
  ...over,
});

function harness() {
  const db = localD1();
  const env = { DB: db, ADMIN_EMAILS: ` ${ADMIN.toUpperCase()} ,other@example.com`, SITE_URL: ORIGIN, DEV: "1" };
  const mails = [];
  const moves = [];
  const quotes = [];
  const routes = createAdminRoutes({
    sendEmail: async (_env, mail) => void mails.push(mail),
    orders: {
      ...orders,
      move: async (_env, { orderId: id, to }, { actor }) => {
        moves.push({ id, to, actor });
        return to !== "baking" ? { ok: true } : { ok: false, code: "conflict", error: "stale" };
      },
      quote: async (_env, { requestId: id, ...quote }, { actor }) => {
        quotes.push({ id, quote, actor });
        return { ok: true, orderId: "BIC-QUOTE2" };
      },
    },
  });
  let cookie = "";
  /** @param {string} path @param {{ form?: Record<string, string | string[]>, origin?: string, cookie?: string }} [o] */
  async function call(path, { form, origin = ORIGIN, cookie: jar = cookie } = {}) {
    const url = new URL(path, ORIGIN);
    const headers = new Headers({ cookie: jar });
    let body;
    if (form) {
      headers.set("origin", origin);
      body = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) for (const one of [v].flat()) body.append(k, one);
    }
    const pending = [];
    const response = await routes(
      new Request(url, { method: form ? "POST" : "GET", headers, body }),
      env,
      { waitUntil: (p) => pending.push(p) },
      url,
    );
    await Promise.all(pending);
    return response;
  }
  async function signIn() {
    await call("/admin/login", { form: { email: ADMIN } });
    const token = new URL(mails.at(-1).text.match(/http\S+/)[0]).searchParams.get("t");
    const response = await call("/admin/auth", { form: { t: token } });
    cookie = response.headers.get("set-cookie").split(";")[0];
    return response;
  }
  return { db, env, mails, moves, quotes, call, signIn };
}

test("admin routes leave every non-admin path alone", async () => {
  const { call } = harness();
  for (const path of ["/", "/admin.css", "/administrator", "/js/admin/admin.js"])
    assert.equal(await call(path), null, path);
});

test("signed-out visitors are sent to the login page", async () => {
  const { call } = harness();
  for (const path of ["/admin", "/admin/", "/admin/menu", "/admin/orders/BIC-ABC234"]) {
    const response = await call(path);
    assert.equal(response.status, 303, path);
    assert.equal(response.headers.get("location"), "/admin/login");
  }
  assert.equal((await call("/admin/settings", { form: { leadDays: "1" } })).headers.get("location"), "/admin/login");
});

test("cross-site posts are refused", async () => {
  const { call, mails } = harness();
  const response = await call("/admin/login", { form: { email: ADMIN }, origin: "https://evil.example" });
  assert.equal(response.status, 403);
  assert.equal(mails.length, 0);
});

test("login replies the same for allowed and unknown emails, and only emails the allowed one", async () => {
  const { call, mails } = harness();
  const allowed = await call("/admin/login", { form: { email: "Marina@Example.com " } });
  const unknown = await call("/admin/login", { form: { email: "stranger@example.com" } });
  assert.equal(allowed.status, 303);
  assert.equal(allowed.headers.get("location"), unknown.headers.get("location"));
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, ADMIN);
  assert.match(mails[0].text, new RegExp(`^${ORIGIN}/admin/auth\\?t=[\\w-]{43}$`, "m"));
  assert.match(await (await call("/admin/login?sent=1")).text(), /Check your email/);
  await call("/admin/login", { form: { email: ADMIN } });
  assert.equal(mails.length, 1, "no second email within a minute");
});

test("opening the emailed link doesn't use it up; the Sign in button does, once", async () => {
  const { call, mails } = harness();
  await call("/admin/login", { form: { email: ADMIN } });
  const link = new URL(mails[0].text.match(/http\S+/)[0]);
  const token = link.searchParams.get("t");
  const landing = await call(`${link.pathname}${link.search}`);
  assert.equal(landing.status, 200);
  assert.match(await landing.text(), new RegExp(`name="t" value="${token}"`));
  const signedIn = await call("/admin/auth", { form: { t: token } });
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.get("location"), "/admin");
  assert.match(
    signedIn.headers.get("set-cookie"),
    /^bic_admin=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/,
  );
  const again = await call("/admin/auth", { form: { t: token } });
  assert.equal(again.status, 400);
  assert.equal(again.headers.get("set-cookie"), null);
});

test("signing in from a deep link goes back to it; an old link while signed in goes to the dashboard", async () => {
  const h = harness();
  const sent = await h.call("/admin/menu/black-forest?x=1");
  assert.equal(sent.headers.get("location"), "/admin/login");
  const remembered = /** @type {string} */ (sent.headers.get("set-cookie")).split(";")[0];
  assert.equal(remembered, "bic_admin_return=/admin/menu/black-forest?x=1");
  await h.call("/admin/login", { form: { email: ADMIN } });
  const token = new URL(h.mails.at(-1).text.match(/http\S+/)[0]).searchParams.get("t");
  const back = await h.call("/admin/auth", { form: { t: token }, cookie: remembered });
  assert.equal(back.headers.get("location"), "/admin/menu/black-forest?x=1");
  assert.match(back.headers.get("set-cookie") ?? "", /bic_admin_return=; .*Max-Age=0/);
  const session = (back.headers.get("set-cookie") ?? "").split(";")[0];
  const reused = await h.call("/admin/auth", { form: { t: token }, cookie: session });
  assert.equal(reused.status, 303);
  assert.equal(reused.headers.get("location"), "/admin");
  const outside = await h.call("/admin/auth", {
    form: { t: token },
    cookie: `${session}; bic_admin_return=//evil.example`,
  });
  assert.equal(outside.headers.get("location"), "/admin", "only an /admin path is followed");
});

test("every signed-in page's nav counts the requests waiting for a quote", async () => {
  const h = harness();
  await h.signIn();
  await insertRequest(h.db, {
    id: "REQ-WAIT01",
    name: "Nadia",
    email: "n@example.com",
    phone: "+60122223333",
    wantedDate: addDays(todayInMalaysia(new Date()), 10),
    servings: "10",
    flavour: "Chocolate",
    design: "Flowers",
    budget: "",
    createdAt: new Date().toISOString(),
  });
  for (const path of [
    "/admin",
    "/admin/menu",
    "/admin/settings",
    "/admin/calendar",
    "/admin/popups",
    "/admin/requests",
  ]) {
    const page = await (await h.call(path)).text();
    assert.match(page, /class="nav-badge"><span class="sr-only">, <\/span>1</, path);
  }
});

test("a session opens the dashboard until sign-out", async () => {
  const h = harness();
  await h.signIn();
  const home = await h.call("/admin");
  assert.equal(home.status, 200);
  const page = await home.text();
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.match(page, /No collections today/);
  const out = await h.call("/admin/logout", { form: {} });
  assert.match(out.headers.get("set-cookie"), /^bic_admin=; .*Max-Age=0$/);
  assert.equal((await h.call("/admin")).headers.get("location"), "/admin/login");
});

test("a session stops working once its email leaves ADMIN_EMAILS", async () => {
  const h = harness();
  await h.signIn();
  h.env.ADMIN_EMAILS = "other@example.com";
  assert.equal((await h.call("/admin")).status, 303);
});

test("status buttons move the order as the signed-in admin and land back on the card", async () => {
  const h = harness();
  await h.signIn();
  const ok = await h.call("/admin/orders/BIC-ABC234/status", {
    form: { to: "ready", from: "baking", back: "/admin#o-BIC-ABC234" },
  });
  assert.deepEqual(h.moves, [{ id: "BIC-ABC234", to: "ready", actor: ADMIN }]);
  assert.equal(ok.headers.get("location"), "/admin?m=moved&o=BIC-ABC234&s=ready#o-BIC-ABC234");
  const undone = await h.call("/admin/orders/BIC-ABC234/status", {
    form: { to: "ready", from: "collected", undo: "1", back: "/admin/orders/BIC-ABC234" },
  });
  assert.equal(undone.headers.get("location"), "/admin/orders/BIC-ABC234?m=undone&o=BIC-ABC234");
  h.moves.pop();
  const stale = await h.call("/admin/orders/BIC-ABC234/status", {
    form: { to: "baking", from: "paid", back: "https://evil.example/" },
  });
  assert.equal(stale.headers.get("location"), "/admin/orders/BIC-ABC234?m=stale&o=BIC-ABC234");
  await h.call("/admin/orders/BIC-ABC234/status", { form: { to: "eaten", from: "paid" } });
  assert.equal(h.moves.length, 2, "unknown statuses never reach the move command");
});

const plaqueOrder = (over = {}) =>
  order({
    name: "<script>x</script>",
    items: [
      {
        slug: "b",
        name: "Black Forest",
        size: "6in",
        sizeLabel: '6"',
        qty: 2,
        message: "Happy 30th <3",
        unitPriceSen: 1,
      },
    ],
    ...over,
  });
const movesIn = (markup) => [...markup.matchAll(/name="to" value="(\w+)"/g)].map((m) => m[1]);

test("a card on today's timeline shows the plaque to pipe and only the next step", () => {
  const card = pickupCard(plaqueOrder(), "/admin", { settings: DEFAULT_SETTINGS, today: "2026-12-05" }).value;
  assert.match(card, /<mark>Happy 30th &lt;3<\/mark>/);
  assert.match(card, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(card, /name="back" value="\/admin#o-BIC-ABC234"/);
  assert.deepEqual(movesIn(card), ["baking"], "no undo or cancel to hit by mistake");
  assert.equal(card.includes("wa.me"), false);
  const ready = pickupCard(plaqueOrder({ status: "ready" }), "/admin", {
    settings: DEFAULT_SETTINGS,
    today: "2026-12-05",
  }).value;
  assert.deepEqual(movesIn(ready), ["collected"]);
  assert.match(ready, /href="https:\/\/wa\.me\/60123456789\?text=/, "a ready cake is waiting on the customer");
  const collected = pickupCard(plaqueOrder({ status: "collected" }), "/admin", {
    settings: DEFAULT_SETTINGS,
    today: "2026-12-05",
  }).value;
  assert.deepEqual(movesIn(collected), []);
});

test("an order's page has the contact buttons, every allowed move, and cancel behind a confirmation", () => {
  const view = (over) =>
    orderDetailBody({
      order: { ...plaqueOrder(over), events: [] },
      settings: DEFAULT_SETTINGS,
      today: "2026-12-05",
      admin: ADMIN,
    }).value;
  const paid = view();
  assert.match(paid, /href="https:\/\/wa\.me\/60123456789\?text=/);
  assert.match(paid, /href="tel:\+60 12-345 6789"/);
  assert.match(paid, /11am–1pm/);
  assert.match(paid, /To bake/, "statuses use Marina's words");
  assert.deepEqual(movesIn(paid), ["baking"]);
  assert.match(paid, /href="\/admin\/orders\/BIC-ABC234\/cancel"/);
  assert.deepEqual(movesIn(view({ status: "ready" })), ["collected", "baking"]);
  assert.equal(view({ status: "ready" }).includes("/cancel"), false);
  const cancelled = view({ status: "cancelled" });
  assert.deepEqual(movesIn(cancelled), []);
  assert.equal(cancelled.includes("/cancel"), false);
});

test("cancelling asks first: the confirmation page changes nothing until its button is pressed", async () => {
  const h = harness();
  await h.signIn();
  const today = todayInMalaysia(new Date());
  await insertOrderIfRoom(
    h.db,
    { ...order({ pickupDate: today }), holdUntil: new Date(Date.now() + 60_000).toISOString(), lines: order().items },
    6,
    new Date(),
    "customer",
  );
  const confirm = await h.call("/admin/orders/BIC-ABC234/cancel");
  assert.equal(confirm.status, 200);
  const page = await confirm.text();
  assert.match(page, /Cancel Aisyah's order\?/);
  assert.deepEqual(movesIn(page), ["cancelled"]);
  assert.equal(h.moves.length, 0);
  assert.equal((await getOrder(h.db, "BIC-ABC234")).status, "pending_payment");
  await moveOrder(h.db, "BIC-ABC234", ["pending_payment"], "expired", "system", new Date());
  assert.equal(
    (await h.call("/admin/orders/BIC-ABC234/cancel")).headers.get("location"),
    "/admin/orders/BIC-ABC234",
    "nothing to confirm once it can't be cancelled",
  );
});

test("today's timeline follows the day's slots, and Bake next leaves out cakes already made", () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    slots: [
      { id: "pm", label: "Afternoon" },
      { id: "am", label: "Morning" },
    ],
  };
  const slots = timeline(
    [
      order({ id: "A", pickupSlot: "am" }),
      order({ id: "B", pickupSlot: "pm" }),
      order({ id: "C", pickupSlot: "gone" }),
    ],
    settings,
  );
  assert.deepEqual(
    slots.map((s) => [s.label, s.orders.map((o) => o.id)]),
    [
      ["Afternoon", ["B"]],
      ["Morning", ["A"]],
      ["Another time", ["C"]],
    ],
  );
  const bake = bakeNext([
    order({ pickupDate: "2026-12-05", status: "ready" }),
    order({ pickupDate: "2026-12-06", status: "paid" }),
    order({ pickupDate: "2026-12-06", status: "baking" }),
    order({ pickupDate: "2026-12-07", status: "collected" }),
    order({ pickupDate: "2026-12-08" }),
    order({ pickupDate: "2026-12-09" }),
    order({ pickupDate: "2026-12-10" }),
  ]);
  assert.deepEqual(
    bake.map((d) => [d.date, d.list.cakes]),
    [
      ["2026-12-06", 2],
      ["2026-12-08", 1],
      ["2026-12-09", 1],
    ],
  );
});

test("Needs you lists problems first and folds a long queue of requests into one row", () => {
  const request = (id) => ({ id, name: `R${id}`, wantedDate: "2026-12-20", servings: "", flavour: "" });
  const items = needsYou({
    refunds: [
      { id: "BIC-AAAAAA", name: "Ravi", totalSen: 27000, late: true, bakeable: true, popupId: null, popupTitle: null },
    ],
    failedEmails: [{ id: "BIC-BBBBBB", name: "Priya", what: "quote" }],
    uncollected: [order({ id: "BIC-CCCCCC", pickupDate: "2026-12-04" })],
    requests: [1, 2, 3].map(request),
    requestCount: 5,
  });
  assert.deepEqual(
    items.map((i) => [i.tone, i.title, i.href]),
    [
      ["problem", "Paid after you cancelled", "/admin/orders/BIC-AAAAAA"],
      ["problem", "Quote email didn't send", "/admin/orders/BIC-BBBBBB"],
      ["problem", "Not marked collected", "/admin/orders/BIC-CCCCCC"],
      ["todo", "Custom cake to quote", "/admin/requests/1"],
      ["todo", "Custom cake to quote", "/admin/requests/2"],
      ["todo", "Custom cake to quote", "/admin/requests/3"],
      ["todo", "2 more requests to quote", "/admin/requests"],
    ],
  );
  assert.deepEqual(needsYou({ refunds: [], failedEmails: [], uncollected: [], requests: [], requestCount: 0 }), []);
});

test("Needs you folds a pop-up's refunds into one row that leads to its refund list", () => {
  /** @param {string} id @param {string} popupId */
  const pass = (id, popupId) => ({
    id,
    name: `Holder ${id}`,
    totalSen: 6000,
    late: false,
    bakeable: false,
    popupId,
    popupTitle: popupId === "telawi" ? "Slice night" : "Sunday slices",
  });
  const items = needsYou({
    refunds: [pass("BIC-P1", "telawi"), pass("BIC-P2", "telawi"), pass("BIC-P3", "telawi"), pass("BIC-P4", "row")],
    failedEmails: [],
    uncollected: [],
    requests: [],
    requestCount: 0,
  });
  assert.deepEqual(
    items.map((i) => [i.title, i.href, i.detail]),
    [
      [
        "Refunds owed",
        "/admin/popups/telawi#refunds",
        "Slice night · 3 passes · RM180. Refund them on the pop-up's page.",
      ],
      [
        "Refund owed",
        "/admin/popups/row#refunds",
        "Holder BIC-P4 · RM60, Sunday slices pass. Refund it on the pop-up's page.",
      ],
    ],
  );
});

test("Today finds its problems in the database, and each one clears when the order moves on", async () => {
  const h = harness();
  await h.signIn();
  const now = new Date();
  const today = todayInMalaysia(now);
  const place = async (id, name, day) => {
    await insertOrderIfRoom(
      h.db,
      {
        ...order({ id, name, pickupDate: addDays(today, day) }),
        holdUntil: new Date(now.getTime() + 60_000).toISOString(),
        lines: order().items,
      },
      20,
      now,
      "customer",
    );
    await moveOrder(h.db, id, ["pending_payment"], "paid", "payment", now);
  };
  await place("BIC-LATE22", "Jason", -1);
  await place("BIC-MAIL22", "Priya", 2);
  await place("BIC-GONE22", "Ravi", 3);
  await moveOrder(h.db, "BIC-GONE22", ["paid"], "cancelled", ADMIN, now);
  await addEvent(h.db, "BIC-GONE22", "cancelled", PAID_AFTER_CANCEL, now);
  await h.db
    .prepare("INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES ('ops', ?, 'telegram', ?)")
    .bind("email_failed:confirmation:BIC-MAIL22", now.toISOString())
    .run();
  const home = async () => (await (await h.call("/admin")).text()).replace(/\s+/g, " ");
  const before = await home();
  assert.match(before, /Paid after you cancelled<\/strong><span class="muted">Ravi · RM258/);
  assert.match(before, /Confirmation email didn&#39;t send<\/strong><span class="muted">Priya/);
  assert.match(before, /Not marked collected<\/strong><span class="muted">Jason/);
  assert.match(before, /1 new order since yesterday/);
  assert.equal(before.includes("Nothing needs you"), false);
  for (const id of ["BIC-LATE22", "BIC-MAIL22"]) {
    await moveOrder(h.db, id, ["paid"], "baking", ADMIN, now);
    await moveOrder(h.db, id, ["baking"], "ready", ADMIN, now);
    await moveOrder(h.db, id, ["ready"], "collected", ADMIN, now);
  }
  const after = await home();
  assert.equal(after.includes("Confirmation email"), false);
  assert.equal(after.includes("Not marked collected"), false);
  assert.match(after, /Paid after you cancelled/, "money for a cancelled order stays until its window passes");
});

test("calendar days say why they're closed and still show what's booked", () => {
  const settings = { ...DEFAULT_SETTINGS, pickupWeekdays: [6], dailyCapacity: 6 };
  const saturday = "2026-12-12";
  const monday = "2026-12-14";
  assert.equal(dayStatus(calendarDay(settings, saturday, undefined, 4)), "4 of 6 cakes");
  assert.equal(dayStatus(calendarDay(settings, monday, undefined, 0)), "Closed · Mondays");
  assert.equal(
    dayStatus(calendarDay(settings, saturday, { capacity: 0, note: "Wedding" }, 2)),
    "Closed · Wedding · 2 cakes booked",
  );
  assert.equal(dayStatus(calendarDay(settings, monday, { capacity: 3, note: "" }, 1)), "1 of 3 cakes");
});

test("the baking list totals paid cakes by product and size and lists every plaque", () => {
  const list = bakingList([
    order({
      id: "BIC-AAAAAA",
      items: [
        { slug: "t", name: "Triple Chocolate", size: "8in", sizeLabel: '8"', qty: 1, message: "Sara", unitPriceSen: 1 },
      ],
    }),
    order({
      id: "BIC-BBBBBB",
      status: "baking",
      items: [
        { slug: "t", name: "Triple Chocolate", size: "8in", sizeLabel: '8"', qty: 2, message: "", unitPriceSen: 1 },
      ],
    }),
    order({
      id: "BIC-CCCCCC",
      status: "pending_payment",
      items: [
        {
          slug: "t",
          name: "Triple Chocolate",
          size: "8in",
          sizeLabel: '8"',
          qty: 5,
          message: "Unpaid",
          unitPriceSen: 1,
        },
      ],
    }),
    order({
      id: "BIC-DDDDDD",
      kind: "custom",
      items: [
        {
          slug: "custom",
          name: "Two-tier floral",
          size: "custom",
          sizeLabel: "Custom",
          qty: 1,
          message: "",
          unitPriceSen: 1,
        },
      ],
    }),
  ]);
  assert.deepEqual(list.rows, [
    { name: "Triple Chocolate", sizeLabel: '8"', qty: 3 },
    { name: "Two-tier floral", sizeLabel: "Custom", qty: 1 },
  ]);
  assert.equal(list.cakes, 4);
  assert.deepEqual(
    list.plaques.map((p) => [p.message, p.orderId]),
    [["Sara", "BIC-AAAAAA"]],
  );
});

test("the day form sets, closes or resets a day", async () => {
  const form = (o) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };
  assert.deepEqual(parseDayForm(form({ action: "save", capacity: "8", note: " busy " })), {
    ok: true,
    action: "save",
    capacity: 8,
    note: "busy",
  });
  assert.deepEqual(parseDayForm(form({ action: "close", capacity: "8", note: "Away" })), {
    ok: true,
    action: "close",
    capacity: 0,
    note: "Away",
  });
  assert.deepEqual(parseDayForm(form({ action: "reset", capacity: "8" })), {
    ok: true,
    action: "reset",
    capacity: null,
    note: "",
  });
  assert.equal(parseDayForm(form({ action: "save", capacity: "-1" })).ok, false);
  assert.equal(parseDayForm(form({ action: "save", capacity: "" })).ok, false);

  const h = harness();
  await h.signIn();
  const date = addDays(todayInMalaysia(new Date()), 3);
  const saved = await h.call(`/admin/calendar/${date}`, { form: { action: "close", note: "Wedding" } });
  assert.equal(saved.headers.get("location"), `/admin/calendar/${date}?m=saved`);
  assert.deepEqual(await dayOverrides(h.db, date, date), [{ date, capacity: 0, note: "Wedding" }]);
  await h.call(`/admin/calendar/${date}`, { form: { action: "reset" } });
  assert.deepEqual(await dayOverrides(h.db, date, date), []);
});

const draft = (over = {}) => ({
  name: "Mango Sticky Rice",
  tagline: "",
  description: "",
  inside: "",
  allergens: "",
  collection: "fruit",
  images: ["05_december01", "06_december01"],
  prices: { "6in": "168.50", "8in": "" },
  active: true,
  ...over,
});

test("a product draft becomes a product; an empty price means that size isn't sold", () => {
  const result = productFromDraft(draft(), "mango-sticky-rice", 5);
  assert.ok(result.ok);
  assert.deepEqual(result.product.prices, { "6in": 16850 });
  assert.deepEqual(result.product.images, ["05_december01", "06_december01"]);
  assert.equal(productFromDraft(draft({ prices: { "6in": "abc", "8in": "" } }), "x", 1).ok, false);
  assert.equal(
    productFromDraft(draft({ prices: { "6in": "", "8in": "" } }), "x", 1).ok,
    false,
    "shown cakes need a price",
  );
  assert.equal(productFromDraft(draft({ prices: { "6in": "", "8in": "" }, active: false }), "x", 1).ok, true);
  assert.equal(productFromDraft(draft({ collection: "savoury" }), "x", 1).ok, false);
  assert.equal(productFromDraft(draft({ images: ["../../etc/passwd"] }), "x", 1).ok, false);
});

test("slugs come from the name", () => {
  assert.equal(slugify("Mango & Passionfruit!"), "mango-passionfruit");
  assert.equal(slugify("  Crème Brûlée  "), "creme-brulee");
  assert.equal(slugify("!!!"), "");
});

test("adding a cake never overwrites an existing one", async () => {
  const h = harness();
  await h.signIn();
  const form = {
    name: "Black Forest",
    collection: "chocolate",
    photo: "11_november17",
    price_6in: "100",
    price_8in: "",
    active: "on",
  };
  const clash = await h.call("/admin/menu/new", { form });
  assert.equal(clash.status, 400);
  assert.match(await clash.text(), /already a cake called Black Forest/);
  assert.equal((await getProduct(h.db, "black-forest")).prices["6in"], 27000);
  const added = await h.call("/admin/menu/new", { form: { ...form, name: "Kaya Toast" } });
  assert.equal(added.headers.get("location"), "/admin/menu/kaya-toast?m=added");
  assert.deepEqual((await getProduct(h.db, "kaya-toast")).prices, { "6in": 10000 });
});

test("a new collection time gets its code from its label; clearing a label removes the time", () => {
  const form = new FormData();
  for (const [id, label] of [
    ["11-13", "11am to 1pm"],
    ["14-16", ""],
    ["", "6–8pm"],
    ["", ""],
  ]) {
    form.append("slotId", id);
    form.append("slotLabel", label);
  }
  const d = { ...settingsDraft(DEFAULT_SETTINGS), slots: settingsDraftFromForm(form).slots };
  const result = settingsFromDraft(d, DEFAULT_SETTINGS);
  assert.ok(result.ok);
  assert.deepEqual(result.settings.slots, [
    { id: "11-13", label: "11am to 1pm" },
    { id: "6-8pm", label: "6–8pm" },
  ]);
});

test("settings keep the fields the form doesn't show and allow a free plaque", () => {
  const current = { ...DEFAULT_SETTINGS, windowDays: 60, holdMinutes: 45, quoteDays: 5 };
  const d = { ...settingsDraft(current), plaquePrice: "0", pickupWeekdays: [0, 6, 6], leadDays: "2" };
  const result = settingsFromDraft(d, current);
  assert.ok(result.ok);
  assert.equal(result.settings.windowDays, 60);
  assert.equal(result.settings.holdMinutes, 45);
  assert.equal(result.settings.quoteDays, 5);
  assert.equal(result.settings.plaquePriceSen, 0);
  assert.equal(result.settings.leadDays, 2);
  assert.deepEqual(result.settings.pickupWeekdays, [0, 6]);
  assert.equal(
    settingsFromDraft({ ...d, leadDays: "45" }, current).ok,
    false,
    "out of range is an error, not a silent default",
  );
  assert.equal(
    settingsFromDraft(
      {
        ...d,
        slots: [
          { id: "a", label: "A" },
          { id: "a", label: "B" },
        ],
      },
      current,
    ).ok,
    false,
  );
  assert.equal(settingsFromDraft({ ...d, slots: [{ id: "a", label: "" }] }, current).ok, false);
});

test("saving settings through the form persists them", async () => {
  const h = harness();
  await h.signIn();
  const response = await h.call("/admin/settings", {
    form: {
      ordersOpen: "on",
      leadDays: "4",
      dailyCapacity: "8",
      weekday: ["5", "6"],
      slotId: ["am", "pm", "", ""],
      slotLabel: ["Morning", "Afternoon", "", ""],
      plaquePrice: "12.50",
      pickupArea: "Bangsar",
      pickupAddress: "12 Jalan Telawi",
      windowDays: "45",
      holdMinutes: "20",
      quoteDays: "3",
    },
  });
  assert.equal(response.headers.get("location"), "/admin/settings?m=saved");
  const saved = await getSettings(h.db);
  assert.equal(saved.dailyCapacity, 8);
  assert.deepEqual(saved.pickupWeekdays, [5, 6]);
  assert.deepEqual(saved.slots, [
    { id: "am", label: "Morning" },
    { id: "pm", label: "Afternoon" },
  ]);
  assert.equal(saved.plaquePriceSen, 1250);
});

test("a quote needs a price, a date from today and a real slot", async () => {
  const today = "2026-12-05";
  const ok = quoteFromDraft(
    { amount: "RM 380", pickupDate: "2026-12-20", pickupSlot: "14-16", description: "Two tiers" },
    DEFAULT_SETTINGS,
    today,
  );
  assert.deepEqual(ok, {
    ok: true,
    quote: { totalSen: 38000, pickupDate: "2026-12-20", pickupSlot: "14-16", description: "Two tiers" },
  });
  const base = { amount: "380", pickupDate: "2026-12-20", pickupSlot: "14-16", description: "x" };
  assert.equal(quoteFromDraft({ ...base, amount: "" }, DEFAULT_SETTINGS, today).ok, false);
  assert.equal(quoteFromDraft({ ...base, pickupDate: "2026-12-04" }, DEFAULT_SETTINGS, today).ok, false);
  assert.equal(quoteFromDraft({ ...base, pickupSlot: "midnight" }, DEFAULT_SETTINGS, today).ok, false);

  const h = harness();
  await h.signIn();
  await insertRequest(h.db, {
    id: "REQ-ABC234",
    name: "Hana",
    email: "h@example.com",
    phone: "+60122223333",
    wantedDate: "2026-12-20",
    servings: "20",
    flavour: "Chocolate",
    design: "Flowers",
    budget: "RM400",
    createdAt: "2026-12-01T00:00:00.000Z",
  });
  const sent = await h.call("/admin/requests/REQ-ABC234/quote", {
    form: {
      amount: "420",
      pickupDate: addDays(todayInMalaysia(new Date()), 5),
      pickupSlot: "11-13",
      description: "Chocolate floral",
    },
  });
  assert.equal(sent.headers.get("location"), "/admin/orders/BIC-QUOTE2?m=quoted");
  const rejected = await h.call("/admin/requests/REQ-ABC234/quote", {
    form: { amount: "lots", pickupDate: "2026-12-20", pickupSlot: "11-13", description: "Chocolate floral" },
  });
  assert.equal(rejected.status, 400);
  const page = await rejected.text();
  assert.match(page, /name="amount" aria-describedby="e-amount" aria-invalid="true"/);
  assert.match(page, /<p class="field-error" id="e-amount">Enter the price, like 380 or 380\.50\.<\/p>/);
  assert.match(page, /value="lots"/, "what she typed comes back");
  assert.equal(h.quotes.length, 1);
  assert.equal(h.quotes[0].actor, ADMIN);
  assert.equal(h.quotes[0].quote.totalSen, 42000);
  await h.call("/admin/requests/REQ-ABC234/decline", { form: {} });
  assert.equal((await getRequest(h.db, "REQ-ABC234")).status, "declined");
});

test("every signed-in page renders against seeded orders", async () => {
  const h = harness();
  await h.signIn();
  const today = todayInMalaysia(new Date());
  await insertOrderIfRoom(
    h.db,
    {
      ...order({ pickupDate: addDays(today, 2) }),
      holdUntil: new Date(Date.now() + 60_000).toISOString(),
      lines: order().items,
    },
    6,
    new Date(),
    "customer",
  );
  for (const path of [
    "/admin",
    "/admin/more",
    "/admin/orders",
    "/admin/orders?show=new",
    "/admin/orders?show=waiting",
    "/admin/orders?show=past",
    "/admin/orders/BIC-ABC234",
    "/admin/orders/BIC-ABC234/cancel",
    "/admin/calendar",
    "/admin/calendar?weeks=8",
    `/admin/calendar/${addDays(today, 2)}`,
    "/admin/menu",
    "/admin/menu/new",
    "/admin/menu/black-forest",
    "/admin/requests",
    "/admin/settings",
  ]) {
    assert.equal((await h.call(path)).status, 200, path);
  }
  assert.match(await (await h.call("/admin/orders?show=waiting")).text(), /href="\/admin\/orders\/BIC-ABC234"/);
  assert.equal((await h.call("/admin/orders/BIC-ZZZZZZ")).status, 404);
  assert.equal((await h.call("/admin/nope")).status, 404);
});

test("redirect targets stay inside the admin", () => {
  assert.equal(returnPath("/admin?show=new#o-1", "/x"), "/admin?show=new#o-1");
  assert.equal(returnPath("/admin", "/x"), "/admin");
  assert.equal(returnPath("//evil.example/admin", "/x"), "/x");
  assert.equal(returnPath("/administrator", "/x"), "/x");
  assert.equal(returnPath("https://evil.example/admin", "/x"), "/x");
});

test("an order keeps the collection time it was booked with when settings rename the time", async () => {
  const h = harness();
  await h.signIn();
  const today = todayInMalaysia(new Date());
  const hold = new Date(Date.now() + 60_000).toISOString();
  const booked = { ...order({ pickupDate: addDays(today, 2) }), holdUntil: hold, lines: order().items };
  await insertOrderIfRoom(h.db, { ...booked, pickupSlotLabel: "11am–1pm" }, 6, new Date(), "customer");
  await insertOrderIfRoom(h.db, { ...booked, id: "BIC-OLD234", pickupSlotLabel: null }, 6, new Date(), "customer");
  const settings = await getSettings(h.db);
  await saveSettings(h.db, {
    ...settings,
    slots: settings.slots.map((s) => (s.id === "11-13" ? { ...s, label: "6–8pm" } : s)),
  });
  const kept = await (await h.call("/admin/orders/BIC-ABC234")).text();
  assert.match(kept, /11am–1pm/);
  assert.doesNotMatch(kept, /6–8pm/);
  assert.match(await (await h.call("/admin/orders/BIC-OLD234")).text(), /6–8pm/, "older orders follow settings");
});

test("More lists every rarer section with its icon and what it's for", async () => {
  const h = harness();
  await h.signIn();
  const body = await (await h.call("/admin/more")).text();
  for (const href of ["/admin/requests", "/admin/popups", "/admin/priority", "/admin/menu", "/admin/settings"])
    assert.match(body, new RegExp(`href="${href}"`), href);
  assert.doesNotMatch(body, /<span class="row-icon"><\/span>/);
  assert.doesNotMatch(body, /<span class="muted"><\/span>/);
});

test("a note on a day doesn't pin its capacity", async () => {
  const h = harness();
  const date = addDays(todayInMalaysia(new Date()), 5);
  await h.db
    .prepare("INSERT INTO day_overrides (date, capacity, note) VALUES (?, NULL, 'Delivery van')")
    .bind(date)
    .run();
  assert.deepEqual(await dayOverrides(h.db, date, date), [{ date, capacity: null, note: "Delivery van" }]);
});
