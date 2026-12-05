import assert from "node:assert/strict";
import { test } from "node:test";
import { localD1 } from "../tools/d1-local.mjs";
import { createAdminRoutes } from "../worker/admin/app.js";
import { getSettings, insertOrderIfRoom, listOrders } from "../worker/db.js";
import { addDays, todayInMalaysia } from "../worker/domain/calendar.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";

const ORIGIN = "http://localhost:8787";
const ADMIN = "marina@example.com";

function harness() {
  const db = localD1();
  const env = { DB: db, ADMIN_EMAILS: ADMIN, SITE_URL: ORIGIN, DEV: "1" };
  const mails = [];
  const routes = createAdminRoutes({
    sendEmail: async (_env, mail) => void mails.push(mail),
    updateStatus: async () => true,
    quoteRequest: async () => ({ ok: true, orderId: "BIC-QUOTE2" }),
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
  assert.match(page, /<details class="card fold stack" open>/, "Advanced opens to show its problem");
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
