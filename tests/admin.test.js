import assert from "node:assert/strict";
import { test } from "node:test";
import { sqliteD1 } from "../tools/sqlite-d1.js";
import { createAdminRoutes } from "../worker/admin/app.js";
import { bakingList, calendarDay, dayStatus, parseDayForm } from "../worker/admin/calendar.js";
import { productFromDraft, slugify } from "../worker/admin/menu.js";
import { orderCard } from "../worker/admin/orders.js";
import { quoteFromDraft } from "../worker/admin/requests.js";
import { settingsDraft, settingsFromDraft } from "../worker/admin/settings.js";
import { returnPath } from "../worker/admin/ui.js";
import { dayOverrides, getProduct, getRequest, getSettings, insertOrderIfRoom, insertRequest } from "../worker/db.js";
import { addDays, todayInMalaysia } from "../worker/domain/calendar.js";
import { STATUSES } from "../worker/domain/order.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";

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
  const db = sqliteD1();
  const env = { DB: db, ADMIN_EMAILS: ` ${ADMIN.toUpperCase()} ,other@example.com`, SITE_URL: ORIGIN, DEV: "1" };
  const mails = [];
  const moves = [];
  const quotes = [];
  const routes = createAdminRoutes({
    sendEmail: async (_env, mail) => void mails.push(mail),
    updateStatus: async (_env, id, to, actor) => {
      moves.push({ id, to, actor });
      return to !== "baking";
    },
    quoteRequest: async (_env, id, quote, actor) => {
      quotes.push({ id, quote, actor });
      return { ok: true, orderId: "BIC-QUOTE2" };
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
    form: { to: "ready", back: "/admin?tab=today#o-BIC-ABC234" },
  });
  assert.deepEqual(h.moves, [{ id: "BIC-ABC234", to: "ready", actor: ADMIN }]);
  assert.equal(ok.headers.get("location"), "/admin?tab=today&m=moved#o-BIC-ABC234");
  const stale = await h.call("/admin/orders/BIC-ABC234/status", {
    form: { to: "baking", back: "https://evil.example/" },
  });
  assert.equal(stale.headers.get("location"), "/admin/orders/BIC-ABC234?m=stale");
  await h.call("/admin/orders/BIC-ABC234/status", { form: { to: "eaten" } });
  assert.equal(h.moves.length, 2, "unknown statuses never reach updateStatus");
});

test("an order card shows the plaque to pipe, WhatsApp, and only the allowed next moves", () => {
  const card = orderCard(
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
    }),
    DEFAULT_SETTINGS,
    "/admin?tab=today",
  ).value;
  assert.match(card, /<mark>Happy 30th &lt;3<\/mark>/);
  assert.match(card, /href="https:\/\/wa\.me\/60123456789"/);
  assert.match(card, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.match(card, /11am–1pm/);
  const buttons = [...card.matchAll(/name="to" value="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(buttons, STATUSES.paid.next);
  assert.equal(
    orderCard(order({ status: "cancelled" }), DEFAULT_SETTINGS, "/admin").value.includes('name="to"'),
    false,
  );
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
    capacity: 8,
    note: "busy",
  });
  assert.deepEqual(parseDayForm(form({ action: "close", capacity: "8", note: "Away" })), {
    ok: true,
    capacity: 0,
    note: "Away",
  });
  assert.deepEqual(parseDayForm(form({ action: "reset", capacity: "8" })), { ok: true, capacity: null, note: "" });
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
  images: "05_december01, 06_december01",
  prices: { "6in": "168.50", "8in": "" },
  active: true,
  sort: "5",
  ...over,
});

test("a product draft becomes a product; an empty price means that size isn't sold", () => {
  const result = productFromDraft(draft(), "mango-sticky-rice");
  assert.ok(result.ok);
  assert.deepEqual(result.product.prices, { "6in": 16850 });
  assert.deepEqual(result.product.images, ["05_december01", "06_december01"]);
  assert.equal(productFromDraft(draft({ prices: { "6in": "abc", "8in": "" } }), "x").ok, false);
  assert.equal(
    productFromDraft(draft({ prices: { "6in": "", "8in": "" } }), "x").ok,
    false,
    "shown cakes need a price",
  );
  assert.equal(productFromDraft(draft({ prices: { "6in": "", "8in": "" }, active: false }), "x").ok, true);
  assert.equal(productFromDraft(draft({ collection: "savoury" }), "x").ok, false);
  assert.equal(productFromDraft(draft({ images: "../../etc/passwd" }), "x").ok, false);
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
    images: "x",
    price_6in: "100",
    price_8in: "",
    sort: "1",
    active: "on",
  };
  const clash = await h.call("/admin/menu/new", { form });
  assert.equal(clash.status, 400);
  assert.match(await clash.text(), /already a cake with that name/);
  assert.equal((await getProduct(h.db, "black-forest")).prices["6in"], 17800);
  const added = await h.call("/admin/menu/new", { form: { ...form, name: "Kaya Toast" } });
  assert.equal(added.headers.get("location"), "/admin/menu?m=added");
  assert.deepEqual((await getProduct(h.db, "kaya-toast")).prices, { "6in": 10000 });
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
    "/admin?tab=today",
    "/admin?tab=upcoming",
    "/admin?tab=pending",
    "/admin?tab=past",
    "/admin/orders/BIC-ABC234",
    "/admin/calendar",
    `/admin/calendar/${addDays(today, 2)}`,
    "/admin/menu",
    "/admin/menu/new",
    "/admin/menu/black-forest",
    "/admin/requests",
    "/admin/settings",
  ]) {
    assert.equal((await h.call(path)).status, 200, path);
  }
  assert.match(await (await h.call("/admin?tab=pending")).text(), /BIC-ABC234/);
  assert.equal((await h.call("/admin/orders/BIC-ZZZZZZ")).status, 404);
  assert.equal((await h.call("/admin/nope")).status, 404);
});

test("redirect targets stay inside the admin", () => {
  assert.equal(returnPath("/admin?tab=today#o-1", "/x"), "/admin?tab=today#o-1");
  assert.equal(returnPath("/admin", "/x"), "/admin");
  assert.equal(returnPath("//evil.example/admin", "/x"), "/x");
  assert.equal(returnPath("/administrator", "/x"), "/x");
  assert.equal(returnPath("https://evil.example/admin", "/x"), "/x");
});
