import assert from "node:assert/strict";
import { test } from "node:test";
import { localD1 } from "../tools/d1-local.mjs";
import { createAdminRoutes } from "../worker/admin/app.js";
import { getProduct, getSettings, insertOrderIfRoom, listOrders, listProducts } from "../worker/db.js";
import { addDays, todayInMalaysia } from "../worker/domain/calendar.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import * as orders from "../worker/orders/commands.js";

const ORIGIN = "http://localhost:8787";
const ADMIN = "marina@example.com";

function harness() {
  const db = localD1();
  const env = { DB: db, ADMIN_EMAILS: ADMIN, SITE_URL: ORIGIN, DEV: "1" };
  const mails = [];
  const routes = createAdminRoutes({
    sendEmail: async (_env, mail) => void mails.push(mail),
    orders: { ...orders, move: async () => ({ ok: true }), quote: async () => ({ ok: true, orderId: "BIC-QUOTE2" }) },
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
  }
  return { db, call, signIn };
}

const today = () => todayInMalaysia(new Date());
const getProductOf = (h, slug) => getProduct(h.db, slug);
const listProductsOf = (h) => listProducts(h.db, { includeHidden: true });

/** A stored cake as its edit form would post it. */
const formOf = (p) => ({
  name: p.name,
  tagline: p.tagline,
  description: p.description,
  inside: p.inside,
  allergens: p.allergens,
  collection: p.collection,
  photo: p.images,
  cover: p.images[0] ?? "",
  price_6in: p.prices["6in"] === undefined ? "" : String(p.prices["6in"] / 100),
  price_8in: p.prices["8in"] === undefined ? "" : String(p.prices["8in"] / 100),
  active: p.active ? "on" : "",
});

/** Book a paid-up order straight into the database. */
async function book(db, { id, date, slot, label = null, status = "paid", cakes = 1, items, note = "" }) {
  const lines = items ?? [
    {
      slug: "black-forest",
      name: "Black Forest",
      size: "8in",
      sizeLabel: '8"',
      qty: cakes,
      message: "",
      unitPriceSen: 1,
    },
  ];
  await insertOrderIfRoom(
    db,
    {
      id,
      accessKey: "k",
      kind: "menu",
      name: `Customer ${id}`,
      email: "c@example.com",
      phone: "+60123456789",
      note,
      pickupDate: date,
      pickupSlot: slot,
      pickupSlotLabel: label,
      cakes: lines.reduce((n, l) => n + l.qty, 0),
      totalSen: 1,
      holdUntil: new Date(Date.now() + 60_000).toISOString(),
      requestId: null,
      clientKey: null,
      lines,
    },
    100,
    new Date(),
    "customer",
  );
  if (status !== "pending_payment")
    await db.prepare("UPDATE orders SET status = ? WHERE id = ?").bind(status, id).run();
}

/** The settings form as the page would post it, with `over` on top. */
function settingsForm(s, over = {}) {
  return {
    leadDays: String(s.leadDays),
    dailyCapacity: String(s.dailyCapacity),
    weekday: s.pickupWeekdays.map(String),
    slotId: [...s.slots.map((x) => x.id), ""],
    slotLabel: [...s.slots.map((x) => x.label), ""],
    plaquePrice: "10",
    pickupArea: "Bangsar",
    pickupAddress: "12 Jalan Telawi",
    windowDays: String(s.windowDays),
    holdMinutes: String(s.holdMinutes),
    quoteDays: String(s.quoteDays),
    ...over,
  };
}

// ---- Settings ----

test("removing a time with upcoming orders says how many, and retyping it brings back the same code", async () => {
  const h = harness();
  await h.signIn();
  await book(h.db, { id: "BIC-AAA234", date: addDays(today(), 4), slot: "14-16", label: "2–4pm" });
  await book(h.db, { id: "BIC-BBB234", date: addDays(today(), 5), slot: "14-16", label: "2–4pm" });

  const before = await (await h.call("/admin/settings")).text();
  assert.match(before, /2 upcoming orders at this time\./);

  const s = await getSettings(h.db);
  const removed = await h.call("/admin/settings", {
    form: settingsForm(s, { slotLabel: ["11am–1pm", "", "4–6pm", ""] }),
  });
  assert.equal(removed.headers.get("location"), "/admin/settings?m=saved", "a warning, not a refusal");
  assert.deepEqual(
    (await getSettings(h.db)).slots.map((x) => x.id),
    ["11-13", "16-18"],
  );
  const after = await (await h.call("/admin/settings?m=saved")).text();
  assert.match(after, /2 upcoming orders are booked for 2–4pm, a time you removed\. They keep that time\./);

  const s2 = await getSettings(h.db);
  await h.call("/admin/settings", {
    form: settingsForm(s2, { slotId: ["11-13", "16-18", ""], slotLabel: ["11am–1pm", "4–6pm", "2-4pm"] }),
  });
  assert.deepEqual(
    (await getSettings(h.db)).slots,
    [
      { id: "11-13", label: "11am–1pm" },
      { id: "16-18", label: "4–6pm" },
      { id: "14-16", label: "2-4pm" },
    ],
    "the retyped time matches its old orders again",
  );
  assert.doesNotMatch(await (await h.call("/admin/settings")).text(), /a time you removed/);
});

test("renaming a booked time warns that those orders keep the time they booked", async () => {
  const h = harness();
  await h.signIn();
  await book(h.db, { id: "BIC-AAA234", date: addDays(today(), 4), slot: "14-16", label: "2–4pm" });
  const s = await getSettings(h.db);
  await h.call("/admin/settings", { form: settingsForm(s, { slotLabel: ["11am–1pm", "2–5pm", "4–6pm", ""] }) });
  assert.match(
    await (await h.call("/admin/settings")).text(),
    /1 upcoming order was booked for 2–4pm, now called 2–5pm\. They keep 2–4pm\./,
  );
});

test("the same time typed twice is refused, however the dash is typed, and focus lands on the second box", async () => {
  const h = harness();
  await h.signIn();
  const s = await getSettings(h.db);
  const response = await h.call("/admin/settings", {
    form: settingsForm(s, {
      slotId: ["11-13", "14-16", "16-18", ""],
      slotLabel: ["6–8pm", "2–4pm", "4–6pm", "6 - 8PM"],
    }),
  });
  assert.equal(response.status, 400);
  const page = await response.text();
  assert.match(page, /&quot;6 - 8PM&quot; is listed twice\. Change or clear one\./);
  assert.match(page, /<input type="text" name="slotLabel" id="f-slot-3"[^>]*aria-invalid="true"[^>]*autofocus/);
  assert.equal(page.match(/autofocus/g).length, 1);
  assert.deepEqual((await getSettings(h.db)).slots, DEFAULT_SETTINGS.slots, "nothing saved");
});

test("clearing every time is refused with focus on the first time box, and the cleared codes come back", async () => {
  const h = harness();
  await h.signIn();
  const s = await getSettings(h.db);
  const page = await (
    await h.call("/admin/settings", { form: settingsForm(s, { slotLabel: ["", "", "", ""] }) })
  ).text();
  assert.match(page, /<a href="#f-slot-0">Add at least one collection time\.<\/a>/);
  assert.match(page, /id="f-slot-0"[^>]*autofocus/);
  for (const id of ["11-13", "14-16", "16-18"]) assert.match(page, new RegExp(`name="slotId" value="${id}"`));
});

test("every problem in the form is listed at once, in form order, and only the first is focused", async () => {
  const h = harness();
  await h.signIn();
  const s = await getSettings(h.db);
  const response = await h.call("/admin/settings", {
    form: settingsForm(s, { dailyCapacity: "", leadDays: "99", plaquePrice: "", pickupArea: "", windowDays: "2" }),
  });
  assert.equal(response.status, 400);
  const page = await response.text();
  const listed = [...page.matchAll(/<li><a href="#f-([\w-]+)">/g)].map((m) => m[1]);
  assert.deepEqual(listed, ["dailyCapacity", "leadDays", "pickupArea", "plaquePrice", "windowDays"]);
  assert.match(page, /5 things to fix before saving/);
  assert.equal(page.match(/autofocus/g).length >= 1, true);
  assert.ok(page.indexOf("autofocus") < page.indexOf('name="leadDays"'), "the first problem takes focus");
  assert.match(page, /<details class="card fold" open>/, "Advanced opens to show its problem");
});

test("an empty plaque price is an error; 0 makes it free", async () => {
  const h = harness();
  await h.signIn();
  const s = await getSettings(h.db);
  const empty = await h.call("/admin/settings", { form: settingsForm(s, { plaquePrice: "" }) });
  assert.equal(empty.status, 400);
  assert.match(await empty.text(), /Enter the plaque price, like 10 or 10\.50\. Use 0 to make it free\./);
  assert.equal((await getSettings(h.db)).plaquePriceSen, 1000);
  await h.call("/admin/settings", { form: settingsForm(s, { plaquePrice: "0" }) });
  assert.equal((await getSettings(h.db)).plaquePriceSen, 0);
});

test("Settings warns when no collection days are ticked or the address is empty", async () => {
  const h = harness();
  await h.signIn();
  const s = await getSettings(h.db);
  const saved = await h.call("/admin/settings", { form: settingsForm(s, { weekday: [], pickupAddress: "" }) });
  assert.equal(saved.headers.get("location"), "/admin/settings?m=saved");
  const page = await (await h.call("/admin/settings?m=saved")).text();
  assert.match(page, /No collection days are ticked, so customers can only book days you open in the Calendar\./);
  assert.match(page, /The full address is empty, so paid customers aren&#39;t told where to collect\./);
});

test("pausing and resuming orders is one tap, and saving the long form leaves it as it is", async () => {
  const h = harness();
  await h.signIn();
  const open = await (await h.call("/admin/settings")).text();
  assert.match(open, /<strong>Taking orders\.<\/strong> Customers can check out\./);
  assert.ok(open.indexOf("Pause orders") < open.indexOf("How much you take on"), "the switch sits at the top");

  const paused = await h.call("/admin/settings/orders", { form: { open: "0" } });
  assert.equal(paused.headers.get("location"), "/admin/settings?m=orders_paused");
  assert.equal((await getSettings(h.db)).ordersOpen, false);
  const page = await (await h.call("/admin/settings?m=orders_paused")).text();
  assert.match(page, /Orders paused\. The menu stays up\./);
  assert.match(page, /<button class="btn primary">Resume orders<\/button>/);

  await h.call("/admin/settings", { form: settingsForm(await getSettings(h.db)) });
  assert.equal((await getSettings(h.db)).ordersOpen, false, "Save settings doesn't resume orders");
  await h.call("/admin/settings/orders", { form: { open: "1" } });
  assert.equal((await getSettings(h.db)).ordersOpen, true);
});

test("one empty box for a new time, and Add another time gives one more without saving", async () => {
  const h = harness();
  await h.signIn();
  const page = await (await h.call("/admin/settings")).text();
  assert.equal(page.match(/placeholder="e\.g\. 6–8pm"/g).length, 1);
  const s = await getSettings(h.db);
  const added = await h.call("/admin/settings", {
    form: settingsForm(s, { slotLabel: ["11am–1pm", "2–4pm", "4–6pm", "6–8pm"], leadDays: "7", edit: "add" }),
  });
  assert.equal(added.status, 200);
  const body = await added.text();
  assert.equal(body.match(/placeholder="e\.g\. 6–8pm"/g).length, 1, "the typed box keeps its text, a new one opens");
  assert.match(body, /value="6–8pm"/);
  assert.match(body, /name="leadDays"[^>]*value="7"/);
  assert.match(body, /Not saved yet/);
  assert.equal((await getSettings(h.db)).leadDays, DEFAULT_SETTINGS.leadDays);
});

test("times move up and down, and orders follow the order of the day rather than the time's code", async () => {
  const h = harness();
  await h.signIn();
  const s = await getSettings(h.db);
  await h.call("/admin/settings", {
    form: settingsForm(s, {
      slotId: ["11-13", "14-16", "16-18", ""],
      slotLabel: ["11am–1pm", "2–4pm", "4–6pm", "9–11am"],
    }),
  });
  const withMorning = await getSettings(h.db);
  assert.equal(withMorning.slots.at(-1).id, "9-11am");

  const date = addDays(today(), 4);
  await book(h.db, { id: "BIC-LATE23", date, slot: "16-18" });
  await book(h.db, { id: "BIC-EARLY2", date, slot: "9-11am" });

  let form = settingsForm(withMorning);
  for (const step of ["up:3", "up:2", "up:1"]) {
    const moved = await h.call("/admin/settings", { form: { ...form, edit: step } });
    assert.equal(moved.status, 200);
    const page = await moved.text();
    const ids = [...page.matchAll(/name="slotId" value="([^"]*)"/g)].map((m) => m[1]).filter(Boolean);
    const labels = [...page.matchAll(/name="slotLabel"[^>]*value="([^"]*)"/g)].map((m) => m[1]);
    form = { ...form, slotId: [...ids, ""], slotLabel: labels };
  }
  assert.deepEqual(form.slotId, ["9-11am", "11-13", "14-16", "16-18", ""]);
  assert.deepEqual((await getSettings(h.db)).slots.at(-1).id, "9-11am", "moving alone doesn't save");
  await h.call("/admin/settings", { form });
  assert.deepEqual(
    (await getSettings(h.db)).slots.map((x) => x.id),
    ["9-11am", "11-13", "14-16", "16-18"],
  );

  const listed = await listOrders(h.db, { from: date, to: date });
  assert.deepEqual(
    listed.map((o) => o.id),
    ["BIC-EARLY2", "BIC-LATE23"],
  );
  const past = await listOrders(h.db, { to: date, order: "desc" });
  assert.deepEqual(
    past.map((o) => o.id),
    ["BIC-LATE23", "BIC-EARLY2"],
  );
});

test("the booking window, checkout hold and quote length are editable under Advanced, within their bounds", async () => {
  const h = harness();
  await h.signIn();
  const page = await (await h.call("/admin/settings")).text();
  assert.match(page, /<summary>Advanced<\/summary>/);
  assert.match(page, /How far ahead customers can book\./);
  const s = await getSettings(h.db);
  await h.call("/admin/settings", { form: settingsForm(s, { windowDays: "60", holdMinutes: "30", quoteDays: "5" }) });
  const saved = await getSettings(h.db);
  assert.deepEqual([saved.windowDays, saved.holdMinutes, saved.quoteDays], [60, 30, 5]);
  const bad = await h.call("/admin/settings", { form: settingsForm(saved, { holdMinutes: "5" }) });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /Checkout hold is a whole number from 10 to 240\./);
  const tooShort = await h.call("/admin/settings", { form: settingsForm(saved, { leadDays: "10", windowDays: "9" }) });
  assert.match(await tooShort.text(), /The booking window has to be longer than the days&#39; notice\./);
});

// ---- Calendar ----

const rows = async (db, date) =>
  (await db.prepare("SELECT capacity, note FROM day_overrides WHERE date = ?").bind(date).all()).results.map((r) => ({
    ...r,
  }));

/** The next day, `from` days ahead or later, that the default week is open on. */
const openDay = (from) => {
  let date = addDays(today(), from);
  while (!DEFAULT_SETTINGS.pickupWeekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) date = addDays(date, 1);
  return date;
};

test("a note saved at the usual number doesn't pin the day, and clearing it leaves no override", async () => {
  const h = harness();
  await h.signIn();
  const date = openDay(5);
  await h.call(`/admin/calendar/${date}`, { form: { action: "save", capacity: "6", note: "Van booked" } });
  assert.deepEqual(await rows(h.db, date), [{ capacity: null, note: "Van booked" }]);
  const s = await getSettings(h.db);
  await h.call("/admin/settings", { form: settingsForm(s, { dailyCapacity: "9" }) });
  assert.match(await (await h.call(`/admin/calendar/${date}`)).text(), /0 of 9 cakes · Van booked/);
  await h.call(`/admin/calendar/${date}`, { form: { action: "save", capacity: "9", note: "" } });
  assert.deepEqual(await rows(h.db, date), []);
  await h.call(`/admin/calendar/${date}`, { form: { action: "save", capacity: "4", note: "" } });
  assert.deepEqual(await rows(h.db, date), [{ capacity: 4, note: "" }], "a different number still sticks");
});

test("opening a closed day at the usual number takes it back to usual, closure note and all", async () => {
  const h = harness();
  await h.signIn();
  const date = openDay(5);
  await h.call(`/admin/calendar/${date}`, { form: { action: "close", note: "Wedding" } });
  const closed = await (await h.call(`/admin/calendar/${date}`)).text();
  assert.match(closed, /Open this day/);
  await h.call(`/admin/calendar/${date}`, { form: { action: "save", capacity: "6", note: "Wedding" } });
  assert.deepEqual(await rows(h.db, date), []);
  assert.match(await (await h.call(`/admin/calendar/${date}`)).text(), /<p class="lede">0 of 6 cakes<\/p>/);
});

test("a closed day's note changes without opening the day, by button or by Enter", async () => {
  const h = harness();
  await h.signIn();
  const date = openDay(5);
  await h.call(`/admin/calendar/${date}`, { form: { action: "close", note: "Wedding" } });
  const page = await (await h.call(`/admin/calendar/${date}`)).text();
  assert.ok(
    page.indexOf('value="note"') < page.indexOf('value="save"'),
    "Enter in the form presses Save note, not Open this day",
  );
  await h.call(`/admin/calendar/${date}`, { form: { action: "note", capacity: "6", note: "Wedding, Sat too" } });
  assert.match(
    await (await h.call(`/admin/calendar/${date}`)).text(),
    /<p class="lede">Closed · Wedding, Sat too<\/p>/,
  );
});

test("a past day shows what was baked but can't be changed", async () => {
  const h = harness();
  await h.signIn();
  const yesterday = addDays(today(), -1);
  await book(h.db, {
    id: "BIC-PAST23",
    date: yesterday,
    slot: "11-13",
    status: "collected",
    note: "Candles in a separate bag",
  });
  const page = await (await h.call(`/admin/calendar/${yesterday}`)).text();
  assert.match(page, /<h2>Baked<\/h2>/);
  assert.match(page, /Black Forest/);
  assert.match(page, /href="\/admin\/orders\/BIC-PAST23"/);
  assert.match(page, /This day has passed, so it can't be changed\./);
  assert.doesNotMatch(page, /Close this day|name="capacity"/);
  const refused = await h.call(`/admin/calendar/${yesterday}`, { form: { action: "close", note: "x" } });
  assert.equal(refused.status, 400);
  assert.deepEqual(await rows(h.db, yesterday), []);
});

test("the day form shows what's booked before saving, and saving fewer than that says so", async () => {
  const h = harness();
  await h.signIn();
  const date = openDay(5);
  await book(h.db, { id: "BIC-AAA234", date, slot: "11-13", cakes: 3 });
  assert.match(
    await (await h.call(`/admin/calendar/${date}`)).text(),
    /3 cakes booked so far\. A lower number doesn&#39;t cancel them\./,
  );
  const saved = await h.call(`/admin/calendar/${date}`, { form: { action: "save", capacity: "2", note: "" } });
  assert.equal(saved.headers.get("location"), `/admin/calendar/${date}?m=saved_overbooked`);
  const page = await (await h.call(saved.headers.get("location"))).text();
  assert.match(page, /More cakes are booked than this day now takes; they stay booked\./);
  assert.match(page, /3 cakes booked, more than the 2 this day takes\. Booked cakes stay booked\./);
});

test("the calendar marks closed days that still have bookings, days too soon to book, and can show last week", async () => {
  const h = harness();
  await h.signIn();
  const closed = openDay(5);
  await book(h.db, { id: "BIC-AAA234", date: closed, slot: "11-13", cakes: 3 });
  await h.call(`/admin/calendar/${closed}`, { form: { action: "close", note: "Wedding" } });
  const page = await (await h.call("/admin/calendar")).text();
  assert.match(
    page,
    new RegExp(`<a class="day-cell warn" href="/admin/calendar/${closed}">[\\s\\S]*?Closed · Wedding · 3 cakes booked`),
  );
  // The default week never leaves a gap longer than the default notice, so an open day always falls inside it.
  const soon = openDay(0);
  assert.ok(soon < addDays(today(), DEFAULT_SETTINGS.leadDays));
  const cellOf = (date) => {
    const at = page.indexOf(`/admin/calendar/${date}"`);
    return page.slice(at, page.indexOf("</a>", at));
  };
  assert.match(cellOf(soon), /<span class="day-soon">Too soon for new orders<\/span>/);
  const cell = cellOf(openDay(DEFAULT_SETTINGS.leadDays));
  assert.doesNotMatch(cell, /day-soon/, "the first bookable day isn't tagged");

  assert.doesNotMatch(page, new RegExp(`/admin/calendar/${addDays(today(), -1)}"`));
  assert.match(page, /href="\/admin\/calendar\?past=1">Past week<\/a>/);
  const withPast = await (await h.call("/admin/calendar?past=1")).text();
  assert.match(
    withPast,
    new RegExp(`<a class="day-cell[^"]* past[^"]*" href="/admin/calendar/${addDays(today(), -1)}"`),
  );
});

test("To bake leaves out cakes already made, and the print sheet has a block per order with its note", async () => {
  const h = harness();
  await h.signIn();
  const date = openDay(5);
  const plaque = [
    {
      slug: "black-forest",
      name: "Black Forest",
      size: "8in",
      sizeLabel: '8"',
      qty: 1,
      message: "Happy 7th Sara",
      unitPriceSen: 1,
    },
  ];
  await book(h.db, { id: "BIC-AAA234", date, slot: "14-16", label: "2–4pm", items: plaque, note: "Nut allergy" });
  await book(h.db, { id: "BIC-BBB234", date, slot: "11-13", label: "11am–1pm", status: "ready", cakes: 2 });
  const page = await (await h.call(`/admin/calendar/${date}`)).text();
  const toBake = page.slice(page.indexOf("<h2>To bake</h2>"), page.indexOf('class="print-only'));
  assert.match(toBake, /<span class="qty">1×<\/span>/);
  assert.match(toBake, /Already made: 2 cakes\./);
  const sheet = page.slice(
    page.indexOf('class="print-only'),
    page.indexOf("</section>", page.indexOf('class="print-only')),
  );
  const blocks = [...sheet.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);
  assert.deepEqual(blocks, ["11am–1pm · Customer BIC-BBB234", "2–4pm · Customer BIC-AAA234"]);
  assert.match(sheet, /plaque: <mark>Happy 7th Sara<\/mark>/);
  assert.match(sheet, /<p class="note">Nut allergy<\/p>/);
});

// ---- Menu ----

const cakeForm = (over = {}) => ({
  name: "Kaya Toast",
  collection: "caramel",
  photo: "11_november17",
  cover: "11_november17",
  price_6in: "120",
  price_8in: "",
  active: "on",
  ...over,
});

test("the photo list matches site/assets/img, so a new photo can't be forgotten", async () => {
  const { PHOTOS } = await import("../worker/admin/photos.js");
  const { photoStems } = await import("../tools/photo-stems.mjs");
  assert.deepEqual(PHOTOS, photoStems(), "run node tools/photo-stems.mjs");
});

test("a cake can't use a photo that isn't on file, and the form says which one", async () => {
  const h = harness();
  await h.signIn();
  const response = await h.call("/admin/menu/new", { form: cakeForm({ photo: ["11_november17", "13_nowhere"] }) });
  assert.equal(response.status, 400);
  const page = await response.text();
  assert.match(
    page,
    /&quot;13_nowhere&quot; isn&#39;t in site\/assets\/img in both sizes\. Untick it, or add the files\./,
  );
  assert.match(page, /Missing: 13_nowhere/);
  assert.match(page, /id="f-images" checked autofocus/);
  assert.equal(await getProductOf(h, "kaya-toast"), null);
});

test("the photo picker offers every photo on file and saving untouched keeps the photos and their order", async () => {
  const h = harness();
  await h.signIn();
  const before = await getProductOf(h, "caramel-walnut");
  const page = await (await h.call("/admin/menu/caramel-walnut")).text();
  for (const stem of ["01_december01_editorial", "12_november17_studio"])
    assert.match(page, new RegExp(`name="photo" value="${stem}"`));
  const ticked = [...page.matchAll(/name="photo" value="([^"]+)"(?: id="f-images")? checked/g)].map((m) => m[1]);
  assert.deepEqual(ticked, before.images);
  assert.match(page, new RegExp(`name="cover" value="${before.images[0]}" checked`));
  assert.match(
    page,
    /<img src="\/assets\/img\/[\w-]+_s\.webp" alt="" width="96" height="96" loading="lazy" decoding="async">/,
  );

  const saved = await h.call("/admin/menu/caramel-walnut", {
    form: {
      ...formOf(before),
      photo: ticked,
      cover: before.images[0],
    },
  });
  assert.equal(saved.headers.get("location"), "/admin/menu/caramel-walnut?m=saved", "back on the cake, with Saved.");
  assert.deepEqual((await getProductOf(h, "caramel-walnut")).images, before.images);

  await h.call("/admin/menu/caramel-walnut", {
    form: { ...formOf(before), photo: [before.images[1]], cover: before.images[1] },
  });
  assert.deepEqual((await getProductOf(h, "caramel-walnut")).images, [before.images[1]]);
});

test("names without Latin letters, the name New, and repeated names each get a fitting answer", async () => {
  const h = harness();
  await h.signIn();
  const mango = await h.call("/admin/menu/new", { form: cakeForm({ name: "芒果蛋糕" }) });
  assert.equal(mango.headers.get("location"), "/admin/menu/cake?m=added");
  assert.equal((await getProductOf(h, "cake")).name, "芒果蛋糕");
  const second = await h.call("/admin/menu/new", { form: cakeForm({ name: "草莓蛋糕" }) });
  assert.equal(second.headers.get("location"), "/admin/menu/cake-2?m=added");
  const fresh = await h.call("/admin/menu/new", { form: cakeForm({ name: "New" }) });
  assert.equal(fresh.headers.get("location"), "/admin/menu/new-cake?m=added");
  const twin = await h.call("/admin/menu/new", { form: cakeForm({ name: "  black forest " }) });
  assert.equal(twin.status, 400);
  assert.match(await twin.text(), /There&#39;s already a cake called Black Forest\. Pick a different name\./);
});

test("a hidden cake is saved as hidden, not added to the menu, and lands on its own page", async () => {
  const h = harness();
  await h.signIn();
  const hidden = await h.call("/admin/menu/new", { form: cakeForm({ active: "" }) });
  assert.equal(hidden.headers.get("location"), "/admin/menu/kaya-toast?m=added_hidden");
  const page = await (await h.call(hidden.headers.get("location"))).text();
  assert.match(page, /Cake saved\. It stays hidden until you turn on Show on the menu\./);
  assert.doesNotMatch(page, /Cake added to the menu/);
  assert.equal((await getProductOf(h, "kaya-toast")).active, false);
});

test("the arrows on the menu list reorder what customers see", async () => {
  const h = harness();
  await h.signIn();
  const order = async () => (await listProductsOf(h)).filter((p) => p.active).map((p) => p.slug);
  const before = await order();
  const list = await (await h.call("/admin/menu")).text();
  assert.match(
    list,
    new RegExp(`action="/admin/menu/${before[0]}/move"[\\s\\S]*?value="up" aria-label="Move [^"]+ up" disabled`),
  );
  assert.doesNotMatch(list, /name="sort"|Position on the menu/);
  const moved = await h.call(`/admin/menu/${before[1]}/move`, { form: { dir: "up" } });
  assert.equal(moved.headers.get("location"), `/admin/menu#p-${before[1]}`);
  assert.deepEqual(await order(), [before[1], before[0], ...before.slice(2)]);
  await h.call(`/admin/menu/${before.at(-1)}/move`, { form: { dir: "down" } });
  assert.deepEqual((await order()).at(-1), before.at(-1), "the last cake stays last");
  await h.call(`/admin/menu/${before[1]}`, { form: { ...formOf(await getProductOf(h, before[1])) } });
  assert.equal((await order())[0], before[1], "saving a cake keeps its place");
});

test("a hidden cake nobody ordered can be deleted after a confirmation; others can't", async () => {
  const h = harness();
  await h.signIn();
  await h.call("/admin/menu/new", { form: cakeForm({ active: "" }) });
  const edit = await (await h.call("/admin/menu/kaya-toast")).text();
  assert.match(edit, /href="\/admin\/menu\/kaya-toast\/delete">Delete this cake/);
  assert.match(
    await (await h.call("/admin/menu/kaya-toast/delete")).text(),
    /This can&#39;t be undone|This can't be undone/,
  );
  assert.ok(await getProductOf(h, "kaya-toast"), "the confirmation page changes nothing");
  const deleted = await h.call("/admin/menu/kaya-toast/delete", { form: {} });
  assert.equal(deleted.headers.get("location"), "/admin/menu?m=cake_deleted");
  assert.equal(await getProductOf(h, "kaya-toast"), null);

  assert.match(await (await h.call("/admin/menu/black-forest")).text(), /To delete this cake, hide it first\./);
  await h.call("/admin/menu/black-forest/delete", { form: {} });
  assert.ok(await getProductOf(h, "black-forest"), "a cake on the menu isn't deleted");

  const bf = await getProductOf(h, "black-forest");
  await h.call("/admin/menu/black-forest", { form: { ...formOf(bf), active: "" } });
  await book(h.db, { id: "BIC-SOLD23", date: addDays(today(), 4), slot: "11-13" });
  assert.match(await (await h.call("/admin/menu/black-forest")).text(), /This cake has been ordered/);
  await h.call("/admin/menu/black-forest/delete", { form: {} });
  assert.ok(await getProductOf(h, "black-forest"), "a cake that was sold stays");
});

test("Duplicate starts a new hidden cake with the copy, prices and photos filled in", async () => {
  const h = harness();
  await h.signIn();
  const page = await (await h.call("/admin/menu/new?from=black-forest")).text();
  const bf = await getProductOf(h, "black-forest");
  assert.match(page, /Copied from Black Forest/);
  assert.match(page, /id="f-name" name="name"[^>]*value=""/);
  assert.match(page, new RegExp(`name="price_6in"[^>]*value="${bf.prices["6in"] / 100}"`));
  assert.match(page, new RegExp(`name="cover" value="${bf.images[0]}" checked`));
  assert.doesNotMatch(page, /name="active" checked/);
});

test("menu thumbnails load lazily at their display size", async () => {
  const h = harness();
  await h.signIn();
  const list = await (await h.call("/admin/menu")).text();
  const thumbs = list.match(/<img src="\/assets\/img\/[^"]+_s\.webp"[^>]*>/g);
  assert.ok(thumbs.length > 0);
  for (const t of thumbs) assert.match(t, /width="56" height="56" loading="lazy" decoding="async"/);
});

test("unticking the cover takes that photo off the cake, even one missing from disk", async () => {
  const h = harness();
  await h.signIn();
  const before = await getProductOf(h, "caramel-walnut");
  const [cover, second] = before.images;
  const base = { ...formOf(before), coverWas: cover };
  await h.call("/admin/menu/caramel-walnut", { form: { ...base, photo: [second], cover } });
  assert.deepEqual((await getProductOf(h, "caramel-walnut")).images, [second], "the next photo becomes the cover");

  await h.call("/admin/menu/caramel-walnut", {
    form: { ...base, coverWas: second, photo: [second], cover: "01_december01" },
  });
  assert.deepEqual(
    (await getProductOf(h, "caramel-walnut")).images,
    ["01_december01", second],
    "choosing Cover on an unticked photo uses it",
  );

  await h.db
    .prepare("UPDATE products SET images = ?, active = 0 WHERE slug = 'caramel-walnut'")
    .bind(JSON.stringify(["13_nowhere", second]))
    .run();
  const stale = await getProductOf(h, "caramel-walnut");
  const refused = await h.call("/admin/menu/caramel-walnut", {
    form: { ...formOf(stale), coverWas: "13_nowhere" },
  });
  assert.equal(refused.status, 400);
  const page = await refused.text();
  assert.match(page, /name="coverWas" value="13_nowhere"/);
  const fixed = await h.call("/admin/menu/caramel-walnut", {
    form: { ...formOf(stale), photo: [second], cover: "13_nowhere", coverWas: "13_nowhere" },
  });
  assert.equal(fixed.headers.get("location"), "/admin/menu/caramel-walnut?m=saved");
  assert.deepEqual((await getProductOf(h, "caramel-walnut")).images, [second]);

  await h.call("/admin/menu/caramel-walnut", {
    form: { ...formOf(stale), photo: [], cover: second, coverWas: second },
  });
  assert.deepEqual((await getProductOf(h, "caramel-walnut")).images, [], "a hidden cake can have no photos");
});

test("every seeded cake's photos are on file, so each can be saved as it is", async () => {
  const { PHOTOS } = await import("../worker/admin/photos.js");
  const h = harness();
  for (const p of await listProductsOf(h)) for (const stem of p.images) assert.ok(PHOTOS.includes(stem), stem);
});

test("orders still list when the stored settings are unreadable", async () => {
  const h = harness();
  const date = addDays(today(), 4);
  await book(h.db, { id: "BIC-AAA234", date, slot: "14-16" });
  await book(h.db, { id: "BIC-BBB234", date, slot: "11-13" });
  await h.db
    .prepare("INSERT INTO settings (key, value) VALUES ('shop', '{') ON CONFLICT (key) DO UPDATE SET value = '{'")
    .run();
  assert.deepEqual(
    (await listOrders(h.db, { from: date, to: date })).map((o) => o.id),
    ["BIC-BBB234", "BIC-AAA234"],
  );
});
