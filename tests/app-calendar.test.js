// The calendar's loaders and actions: the weeks view, a day, and the form that sets, closes or resets it.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bakingList,
  calendarDay,
  dayStatus,
  loadCalendar,
  loadDay,
  parseDayForm,
  saveDay,
} from "../worker/admin/calendar.js";
import { dayOverrides } from "../worker/db/calendar.js";
import { insertOrderIfRoom } from "../worker/db/orders.js";
import { insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { getSettings, saveSettings } from "../worker/db/settings.js";
import { addDays, todayInMalaysia } from "../worker/domain/dates.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { adminHarness, form, landed } from "./support/admin.js";

const today = () => todayInMalaysia(new Date());

/** The next day, `from` days ahead or later, that the default week is open on. @param {number} from */
const openDay = (from) => {
  let date = addDays(today(), from);
  while (!DEFAULT_SETTINGS.pickupWeekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) date = addDays(date, 1);
  return date;
};

/** @param {import("../worker/env.js").Env["DB"]} db @param {string} date */
const rows = async (db, date) =>
  (await db.prepare("SELECT capacity, note FROM day_overrides WHERE date = ?").bind(date).all()).results.map((r) => ({
    ...r,
  }));

/** Book an order straight into the database, paid unless `status` says otherwise. */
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

/** @param {Partial<import("../worker/db/orders.js").Order>} over */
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
  items: [],
  ...over,
});

/** @param {string} name @param {number} qty @param {string} [message] */
const line = (name, qty, message = "") => ({
  slug: "t",
  name,
  size: "8in",
  sizeLabel: '8"',
  qty,
  message,
  unitPriceSen: 1,
});

test("calendar days say why they're closed and still show what's booked", () => {
  const settings = { ...DEFAULT_SETTINGS, pickupWeekdays: [6], dailyCapacity: 6 };
  const saturday = "2026-12-12";
  const monday = "2026-12-14";
  assert.equal(dayStatus(calendarDay(settings, saturday, undefined, 4)), "4 of 6 cakes");
  assert.equal(dayStatus(calendarDay(settings, saturday, undefined, 4, 1)), "4 of 6 cakes, 1 unpaid");
  assert.equal(dayStatus(calendarDay(settings, monday, undefined, 0)), "Closed");
  assert.equal(
    dayStatus(calendarDay(settings, saturday, { capacity: 0, note: "Wedding" }, 2)),
    "Closed, 2 cakes booked. Wedding",
  );
  assert.equal(dayStatus(calendarDay(settings, monday, { capacity: 3, note: "" }, 1)), "1 of 3 cakes");
});

test("the baking list totals paid cakes by product and size and lists every plaque", () => {
  const list = bakingList([
    order({ id: "BIC-AAAAAA", items: [line("Triple Chocolate", 1, "Sara")] }),
    order({ id: "BIC-BBBBBB", status: "baking", items: [line("Triple Chocolate", 2)] }),
    order({ id: "BIC-CCCCCC", status: "pending_payment", items: [line("Triple Chocolate", 5, "Unpaid")] }),
    order({
      id: "BIC-DDDDDD",
      kind: "custom",
      items: [{ ...line("Two-tier floral", 1), slug: "custom", size: "custom", sizeLabel: "Custom" }],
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

  const h = adminHarness();
  const date = addDays(today(), 3);
  const saved = await saveDay(h.ctx(), form({ date, action: "close", note: "Wedding" }));
  assert.deepEqual(saved, { to: `/admin/calendar/${date}?m=saved` });
  assert.deepEqual(await dayOverrides(h.db, date, date), [{ date, capacity: 0, note: "Wedding" }]);
  await saveDay(h.ctx(), form({ date, action: "reset" }));
  assert.deepEqual(await dayOverrides(h.db, date, date), []);
});

test("a bad capacity stays on the form beside its box, and a date that isn't one goes back to the calendar", async () => {
  const h = adminHarness();
  const date = openDay(5);
  assert.deepEqual(await saveDay(h.ctx(), form({ date, action: "save", capacity: "lots" })), {
    error: "Enter a number of cakes from 0 to 100.",
    field: "capacity",
  });
  assert.deepEqual(await rows(h.db, date), []);
  assert.deepEqual(await saveDay(h.ctx(), form({ date: "soon", action: "close" })), { to: "/admin/calendar" });
  assert.equal(await loadDay(h.ctx(), "soon"), null, "the page is not found");
  assert.equal(await loadDay(h.ctx(), "2026-13-45"), null, "nor for a month that doesn't exist");
});

test("a note on a day doesn't pin its capacity", async () => {
  const h = adminHarness();
  const date = addDays(today(), 5);
  await h.db
    .prepare("INSERT INTO day_overrides (date, capacity, note) VALUES (?, NULL, 'Delivery van')")
    .bind(date)
    .run();
  assert.deepEqual(await dayOverrides(h.db, date, date), [{ date, capacity: null, note: "Delivery van" }]);
});

test("a note saved at the usual number doesn't pin the day, and clearing it leaves no override", async () => {
  const h = adminHarness();
  const date = openDay(5);
  await saveDay(h.ctx(), form({ date, action: "save", capacity: "6", note: "Van booked" }));
  assert.deepEqual(await rows(h.db, date), [{ capacity: null, note: "Van booked" }]);
  await saveSettings(h.db, { ...(await getSettings(h.db)), dailyCapacity: 9 });
  assert.equal((await loadDay(h.ctx(), date))?.status, "0 of 9 cakes. Van booked");
  await saveDay(h.ctx(), form({ date, action: "save", capacity: "9", note: "" }));
  assert.deepEqual(await rows(h.db, date), []);
  await saveDay(h.ctx(), form({ date, action: "save", capacity: "4", note: "" }));
  assert.deepEqual(await rows(h.db, date), [{ capacity: 4, note: "" }], "a different number still sticks");
});

test("opening a closed day at the usual number takes it back to usual, closure note and all", async () => {
  const h = adminHarness();
  const date = openDay(5);
  await saveDay(h.ctx(), form({ date, action: "close", note: "Wedding" }));
  const closed = await loadDay(h.ctx(), date);
  assert.equal(closed?.day.closedBy, "override", "the form offers Open this day");
  assert.equal(closed?.capacity, "6", "its box starts at the number that opens it");
  await saveDay(h.ctx(), form({ date, action: "save", capacity: "6", note: "Wedding" }));
  assert.deepEqual(await rows(h.db, date), []);
  assert.equal((await loadDay(h.ctx(), date))?.status, "0 of 6 cakes");
});

test("a closed day's note changes without opening the day", async () => {
  const h = adminHarness();
  const date = openDay(5);
  await saveDay(h.ctx(), form({ date, action: "close", note: "Wedding" }));
  const noted = await saveDay(h.ctx(), form({ date, action: "note", capacity: "6", note: "Wedding, Sat too" }));
  assert.equal(landed(noted).searchParams.get("m"), "day_note");
  const day = await loadDay(h.ctx(), date);
  assert.equal(day?.status, "Closed. Wedding, Sat too");
  assert.equal(day?.usual, "6 cakes", "Back to usual says what usual is");
});

test("a past day shows what was baked but can't be changed", async () => {
  const h = adminHarness();
  const yesterday = addDays(today(), -1);
  await book(h.db, {
    id: "BIC-PAST23",
    date: yesterday,
    slot: "11-13",
    status: "collected",
    note: "Candles in a separate bag",
  });
  const day = await loadDay(h.ctx(), yesterday);
  assert.ok(day);
  assert.equal(day.past, true, "the page says Baked, and shows no form");
  assert.deepEqual(day.list.rows, [{ name: "Black Forest", sizeLabel: '8"', qty: 1 }]);
  assert.deepEqual(
    day.orders.map((o) => o.id),
    ["BIC-PAST23"],
  );
  assert.deepEqual(await saveDay(h.ctx(), form({ date: yesterday, action: "close", note: "x" })), {
    error: "That day has passed, so it can't be changed.",
  });
  assert.deepEqual(await rows(h.db, yesterday), []);
});

test("the day form shows what's booked before saving, and saving fewer than that says so", async () => {
  const h = adminHarness();
  const date = openDay(5);
  await book(h.db, { id: "BIC-AAA234", date, slot: "11-13", cakes: 3 });
  assert.equal(
    (await loadDay(h.ctx(), date))?.bookedHint,
    "3 cakes booked so far. A lower number doesn't cancel them.",
  );
  const saved = await saveDay(h.ctx(), form({ date, action: "save", capacity: "2", note: "" }));
  assert.deepEqual(saved, { to: `/admin/calendar/${date}?m=saved_overbooked` });
  const day = await loadDay(h.ctx(), date);
  assert.equal(day?.bookedHint, "3 cakes booked, more than the 2 this day takes. Booked cakes stay booked.");
  assert.equal(day?.status, "3 booked, takes 2");
});

test("a closed day with bookings still counts them", async () => {
  const h = adminHarness();
  const date = openDay(5);
  await book(h.db, { id: "BIC-AAA234", date, slot: "11-13", cakes: 2 });
  await saveDay(h.ctx(), form({ date, action: "close", note: "" }));
  const day = await loadDay(h.ctx(), date);
  assert.equal(day?.day.booked, 2, "the page warns they're still booked");
  assert.equal(day?.status, "Closed, 2 cakes booked");
});

test("the calendar marks closed days that still have bookings, and can show last week", async () => {
  const h = adminHarness();
  const closed = openDay(5);
  await book(h.db, { id: "BIC-AAA234", date: closed, slot: "11-13", cakes: 3 });
  await saveDay(h.ctx(), form({ date: closed, action: "close", note: "Wedding" }));
  const v = await loadCalendar(h.ctx(), {});
  const cell = (/** @type {string} */ date) => v.days.find((d) => d.date === date);
  assert.equal(cell(closed)?.closedBy, "override", "a closed cell with bookings is drawn as a warning");
  assert.equal(cell(closed)?.booked, 3);
  assert.equal(cell(closed)?.status, "Closed, 3 cakes booked. Wedding");
  assert.equal(cell(today())?.today, true);

  assert.equal(v.days[0].date, today());
  assert.equal(cell(addDays(today(), -1)), undefined);
  assert.equal(v.past, false);
  assert.equal(v.pastHref, "/admin/calendar?past=1");
  assert.equal(v.weeksHref, "/admin/calendar?weeks=8");
  assert.equal(v.days.at(-1)?.weekday, 0, "whole weeks, ending on a Sunday");

  const withPast = await loadCalendar(h.ctx(), { past: "1" });
  const yesterday = withPast.days.find((d) => d.date === addDays(today(), -1));
  assert.equal(yesterday?.past, true);
  assert.equal(withPast.days[0].date, addDays(today(), -7));
  assert.equal(withPast.pastHref, "/admin/calendar");
  assert.equal(withPast.weeksHref, "/admin/calendar?weeks=8&past=1");

  const long = await loadCalendar(h.ctx(), { weeks: "8" });
  assert.equal(long.long, true);
  assert.equal(long.days.length - v.days.length, 28, "four more weeks");
  assert.equal(long.weeksHref, "/admin/calendar");
});

test("To bake leaves out cakes already made, and the print sheet has a block per order with its note", async () => {
  const h = adminHarness();
  const date = openDay(5);
  await book(h.db, {
    id: "BIC-AAA234",
    date,
    slot: "14-16",
    label: "2–4pm",
    items: [{ ...line("Black Forest", 1, "Happy 7th Sara"), slug: "black-forest" }],
    note: "Nut allergy",
  });
  await book(h.db, { id: "BIC-BBB234", date, slot: "11-13", label: "11am–1pm", status: "ready", cakes: 2 });
  await book(h.db, { id: "BIC-CCC234", date, slot: "11-13", status: "pending_payment" });
  const day = await loadDay(h.ctx(), date);
  assert.ok(day);
  assert.deepEqual(day.list.rows, [{ name: "Black Forest", sizeLabel: '8"', qty: 1 }]);
  assert.equal(day.made, 2, "Already made: 2 cakes.");
  assert.equal(day.unpaid, 1, "the unpaid order isn't counted");
  assert.deepEqual(
    day.sheet.map((o) => [o.id, o.pickupSlotLabel, o.note]),
    [
      ["BIC-BBB234", "11am–1pm", ""],
      ["BIC-AAA234", "2–4pm", "Nut allergy"],
    ],
    "the sheet is in the order of the day, unpaid orders left off",
  );
  assert.equal(day.sheet[1].items[0].message, "Happy 7th Sara");
});

test("a pop-up shows on its day, drafts said so and cancelled ones left out", async () => {
  const h = adminHarness();
  const date = addDays(today(), 6);
  const at = (/** @type {string} */ time) => `${date}T${time}:00+08:00`;
  const popup = (/** @type {string} */ title) => ({
    title,
    venue: "Paolo Paolo",
    area: "Kuala Lumpur",
    mapsQuery: "",
    startsAt: at("00:30"),
    endsAt: at("03:00"),
    notes: [],
    partners: [],
    cover: "",
    priceSen: 3000,
    perPersonMax: 4,
    walkinReserve: 0,
    listReserve: 0,
    opensAt: null,
    cutoffAt: null,
    earlyHours: 0,
    windowMinutes: /** @type {0} */ (0),
    windowCapacity: 0,
    flavours: [
      { slug: "black-forest", name: "Black Forest", stock: 6 },
      { slug: "mango", name: "Mango", stock: 8 },
    ],
  });
  const now = new Date();
  for (const id of ["sunday", "maybe", "off"]) await insertPopup(h.db, id, popup(id), now);
  await setPopupStatus(h.db, "sunday", ["draft"], "published", now);
  await setPopupStatus(h.db, "off", ["draft"], "cancelled", now);
  const v = await loadCalendar(h.ctx(), {});
  const shown = v.days.filter((d) => d.popups.length);
  assert.deepEqual(
    shown.map((d) => d.date),
    [date],
    "on its Malaysian day, though it is still the day before in UTC",
  );
  const expected = [
    { id: "maybe", title: "maybe", slices: 14, draft: true },
    { id: "sunday", title: "sunday", slices: 14, draft: false },
  ];
  const byId = (/** @type {{ id: string }[]} */ list) => list.toSorted((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(byId(shown[0].popups), expected);
  assert.deepEqual(byId((await loadDay(h.ctx(), date))?.popups ?? []), expected);
});
