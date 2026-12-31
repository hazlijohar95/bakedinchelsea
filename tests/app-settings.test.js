// Settings' loaders and actions (worker/admin/settings.js), as the admin app calls them, and the rules the page uses
// to add and move collection times without saving.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  editDraft,
  loadSettings,
  saveSettingsForm,
  setCakeOrders,
  setOrdersOpen,
  settingsDraft,
  settingsDraftFromForm,
  settingsFromDraft,
  settingsVersion,
} from "../worker/admin/settings.js";
import { insertOrderIfRoom, listOrders } from "../worker/db/orders.js";
import { getSettings } from "../worker/db/settings.js";
import { addDays, todayInMalaysia } from "../worker/domain/dates.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { adminHarness, form, landed } from "./support/admin.js";

const today = () => todayInMalaysia(new Date());

/** Where an action sent her, as path and query. */
const to = (result) => {
  const url = landed(result);
  return `${url.pathname}${url.search}`;
};

/** Book a paid-up order straight into the database. */
async function book(db, { id, date, slot, label = null }) {
  const lines = [
    { slug: "black-forest", name: "Black Forest", size: "8in", sizeLabel: '8"', qty: 1, message: "", unitPriceSen: 1 },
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
      note: "",
      pickupDate: date,
      pickupSlot: slot,
      pickupSlotLabel: label,
      cakes: 1,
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
  await db.prepare("UPDATE orders SET status = 'paid' WHERE id = ?").bind(id).run();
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

/** Save the long form as posted. */
const save = (h, fields) => saveSettingsForm(h.ctx(), form(fields));

// ---- The rules ----

test("a new collection time gets its code from its label; clearing a label removes the time", () => {
  const data = new FormData();
  for (const [id, label] of [
    ["11-13", "11am to 1pm"],
    ["14-16", ""],
    ["", "6–8pm"],
    ["", ""],
  ]) {
    data.append("slotId", id);
    data.append("slotLabel", label);
  }
  const d = { ...settingsDraft(DEFAULT_SETTINGS), slots: settingsDraftFromForm(data).slots };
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

// ---- Saving ----

test("saving settings through the form persists them", async () => {
  const h = adminHarness();
  const result = await save(h, {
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
  });
  assert.equal(to(result), "/admin/settings?m=saved");
  const saved = await getSettings(h.db);
  assert.equal(saved.dailyCapacity, 8);
  assert.deepEqual(saved.pickupWeekdays, [5, 6]);
  assert.deepEqual(saved.slots, [
    { id: "am", label: "Morning" },
    { id: "pm", label: "Afternoon" },
  ]);
  assert.equal(saved.plaquePriceSen, 1250);
});

test("the page loads the form as stored", async () => {
  const h = adminHarness();
  const v = await loadSettings(h.ctx());
  assert.deepEqual(v.draft, settingsDraft(await getSettings(h.db)));
  assert.equal(v.draft.blankRows, 1, "one empty box for a new time");
  assert.equal(v.ordersOpen, true);
});

test("removing a time with upcoming orders says how many, and retyping it brings back the same code", async () => {
  const h = adminHarness();
  await book(h.db, { id: "BIC-AAA234", date: addDays(today(), 4), slot: "14-16", label: "2–4pm" });
  await book(h.db, { id: "BIC-BBB234", date: addDays(today(), 5), slot: "14-16", label: "2–4pm" });

  assert.equal((await loadSettings(h.ctx())).upcoming["14-16"], 2, "2 upcoming orders at this time");

  const s = await getSettings(h.db);
  const removed = await save(h, settingsForm(s, { slotLabel: ["11am–1pm", "", "4–6pm", ""] }));
  assert.equal(to(removed), "/admin/settings?m=saved", "a warning, not a refusal");
  assert.deepEqual(
    (await getSettings(h.db)).slots.map((x) => x.id),
    ["11-13", "16-18"],
  );
  assert.ok(
    (await loadSettings(h.ctx())).notices.includes(
      "2 upcoming orders are booked for 2–4pm, a time you removed. They keep that time.",
    ),
  );

  const s2 = await getSettings(h.db);
  await save(h, settingsForm(s2, { slotId: ["11-13", "16-18", ""], slotLabel: ["11am–1pm", "4–6pm", "2-4pm"] }));
  assert.deepEqual(
    (await getSettings(h.db)).slots,
    [
      { id: "11-13", label: "11am–1pm" },
      { id: "16-18", label: "4–6pm" },
      { id: "14-16", label: "2-4pm" },
    ],
    "the retyped time matches its old orders again",
  );
  assert.ok(!(await loadSettings(h.ctx())).notices.some((n) => n.includes("a time you removed")));
});

test("renaming a booked time warns that those orders keep the time they booked", async () => {
  const h = adminHarness();
  await book(h.db, { id: "BIC-AAA234", date: addDays(today(), 4), slot: "14-16", label: "2–4pm" });
  const s = await getSettings(h.db);
  await save(h, settingsForm(s, { slotLabel: ["11am–1pm", "2–5pm", "4–6pm", ""] }));
  assert.ok(
    (await loadSettings(h.ctx())).notices.includes(
      "1 upcoming order was booked for 2–4pm, now called 2–5pm. They keep 2–4pm.",
    ),
  );
});

test("the same time typed twice is refused, however the dash is typed, and the second box is the one named", async () => {
  const h = adminHarness();
  const s = await getSettings(h.db);
  const result = await save(
    h,
    settingsForm(s, { slotId: ["11-13", "14-16", "16-18", ""], slotLabel: ["6–8pm", "2–4pm", "4–6pm", "6 - 8PM"] }),
  );
  const problem = { field: "slot-3", error: '"6 - 8PM" is listed twice. Change or clear one.' };
  assert.deepEqual(result, { ...problem, errors: [problem] });
  assert.deepEqual((await getSettings(h.db)).slots, DEFAULT_SETTINGS.slots, "nothing saved");
});

test("clearing every time is refused on the first time box, and the cleared codes come back", async () => {
  const h = adminHarness();
  const s = await getSettings(h.db);
  const fields = settingsForm(s, { slotLabel: ["", "", "", ""] });
  const result = await save(h, fields);
  assert.equal(result.field, "slot-0");
  assert.equal(result.error, "Add at least one collection time.");
  // The page redraws the times as she sent them, so each box keeps its code for retyping.
  assert.deepEqual(
    settingsDraftFromForm(form(fields)).slots.map((x) => x.id),
    ["11-13", "14-16", "16-18"],
  );
});

test("every problem in the form is listed at once, in form order, and the first is the one answered", async () => {
  const h = adminHarness();
  const s = await getSettings(h.db);
  const result = await save(
    h,
    settingsForm(s, { dailyCapacity: "", leadDays: "99", plaquePrice: "", pickupArea: "", windowDays: "2" }),
  );
  assert.deepEqual(
    result.errors.map((e) => e.field),
    ["dailyCapacity", "leadDays", "pickupArea", "plaquePrice", "windowDays"],
  );
  assert.equal(result.field, "dailyCapacity", "the first problem takes focus");
  assert.equal(result.error, result.errors[0].error);
});

test("an empty plaque price is an error; 0 makes it free", async () => {
  const h = adminHarness();
  const s = await getSettings(h.db);
  const empty = await save(h, settingsForm(s, { plaquePrice: "" }));
  assert.equal(empty.field, "plaquePrice");
  assert.equal(empty.error, "Enter the plaque price, like 10 or 10.50. Use 0 to make it free.");
  assert.equal((await getSettings(h.db)).plaquePriceSen, 1000);
  await save(h, settingsForm(s, { plaquePrice: "0" }));
  assert.equal((await getSettings(h.db)).plaquePriceSen, 0);
});

test("Settings warns when no collection days are ticked or the address is empty", async () => {
  const h = adminHarness();
  const s = await getSettings(h.db);
  const saved = await save(h, settingsForm(s, { weekday: [], pickupAddress: "" }));
  assert.equal(to(saved), "/admin/settings?m=saved");
  const { notices } = await loadSettings(h.ctx());
  assert.ok(
    notices.includes("No collection days are ticked, so customers can only book days you open in the Calendar."),
  );
  assert.ok(notices.includes("The full address is empty, so paid customers aren't told where to collect."));
});

test("pausing and resuming orders is one tap, and saving the long form leaves it as it is", async () => {
  const h = adminHarness();
  assert.equal((await loadSettings(h.ctx())).ordersOpen, true);

  const paused = await setOrdersOpen(h.ctx(), form({ open: "0" }));
  assert.equal(to(paused), "/admin/settings?m=orders_paused");
  assert.equal((await getSettings(h.db)).ordersOpen, false);
  assert.equal((await loadSettings(h.ctx())).ordersOpen, false);

  await save(h, settingsForm(await getSettings(h.db)));
  assert.equal((await getSettings(h.db)).ordersOpen, false, "Save settings doesn't resume orders");
  const resumed = await setOrdersOpen(h.ctx(), form({ open: "1" }));
  assert.equal(to(resumed), "/admin/settings?m=orders_resumed");
  assert.equal((await getSettings(h.db)).ordersOpen, true);
});

test("cake orders start as opening soon, open in one tap, and saving the long form leaves them as they are", async () => {
  const h = adminHarness();
  assert.equal((await loadSettings(h.ctx())).cakeOrders, "soon", "nothing is sold until Marina opens");

  const opened = await setCakeOrders(h.ctx(), form({ cakes: "open" }));
  assert.equal(to(opened), "/admin/settings?m=cakes_open");
  await save(h, settingsForm(await getSettings(h.db)));
  assert.equal((await getSettings(h.db)).cakeOrders, "open");

  assert.equal(to(await setCakeOrders(h.ctx(), form({ cakes: "soon" }))), "/admin/settings?m=cakes_soon");
  assert.equal((await getSettings(h.db)).cakeOrders, "soon");
  assert.equal((await getSettings(h.db)).ordersOpen, true, "pop-up slices still sell");
});

// ---- Adding and moving times on the page ----

test("one empty box for a new time, and Add another time gives one more without saving", async () => {
  const h = adminHarness();
  const s = await getSettings(h.db);
  assert.equal(settingsDraft(s).blankRows, 1);
  const typed = settingsDraftFromForm(
    form(settingsForm(s, { slotLabel: ["11am–1pm", "2–4pm", "4–6pm", "6–8pm"], leadDays: "7" })),
  );
  const added = editDraft(typed, "add");
  assert.equal(added.blankRows, 1, "the typed box keeps its text, a new one opens");
  assert.deepEqual(added.slots.at(-1), { id: "", label: "6–8pm" });
  assert.equal(added.leadDays, "7");
  assert.equal(editDraft({ ...added, blankRows: 6 }, "add").blankRows, 6, "at most six empty boxes");
  const gone = editDraft(typed, "remove:0");
  assert.deepEqual(gone.slots[0], { ...typed.slots[0], label: "" }, "its row waits, empty, until the save");
  assert.equal(
    editDraft({ ...typed, slots: [...typed.slots, { id: "", label: "9pm" }] }, `remove:${typed.slots.length}`).slots
      .length,
    typed.slots.length,
    "one never saved just goes",
  );
  assert.equal(editDraft(added, "save"), null, "anything else isn't an edit");
  assert.equal((await getSettings(h.db)).leadDays, DEFAULT_SETTINGS.leadDays);
});

test("times move up and down, and orders follow the order of the day rather than the time's code", async () => {
  const h = adminHarness();
  const s = await getSettings(h.db);
  await save(
    h,
    settingsForm(s, { slotId: ["11-13", "14-16", "16-18", ""], slotLabel: ["11am–1pm", "2–4pm", "4–6pm", "9–11am"] }),
  );
  const withMorning = await getSettings(h.db);
  assert.equal(withMorning.slots.at(-1).id, "9-11am");

  const date = addDays(today(), 4);
  await book(h.db, { id: "BIC-LATE23", date, slot: "16-18" });
  await book(h.db, { id: "BIC-EARLY2", date, slot: "9-11am" });

  // Each arrow reads the form as it stands and redraws the times; the page posts what it drew.
  let fields = settingsForm(withMorning);
  for (const step of ["up:3", "up:2", "up:1"]) {
    const moved = editDraft(settingsDraftFromForm(form(fields)), step);
    fields = {
      ...fields,
      slotId: [...moved.slots.map((x) => x.id), ""],
      slotLabel: [...moved.slots.map((x) => x.label), ""],
    };
  }
  assert.deepEqual(fields.slotId, ["9-11am", "11-13", "14-16", "16-18", ""]);
  assert.deepEqual(
    editDraft(settingsDraftFromForm(form(fields)), "up:0").slots.map((x) => x.id),
    ["9-11am", "11-13", "14-16", "16-18"],
    "the first time can't go higher",
  );
  assert.equal((await getSettings(h.db)).slots.at(-1).id, "9-11am", "moving alone doesn't save");
  await save(h, fields);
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
  const h = adminHarness();
  const s = await getSettings(h.db);
  await save(h, settingsForm(s, { windowDays: "60", holdMinutes: "30", quoteDays: "5" }));
  const saved = await getSettings(h.db);
  assert.deepEqual([saved.windowDays, saved.holdMinutes, saved.quoteDays], [60, 30, 5]);
  const bad = await save(h, settingsForm(saved, { holdMinutes: "5" }));
  assert.deepEqual(bad.errors, [{ field: "holdMinutes", error: "Checkout hold is a whole number from 10 to 240." }]);
  const tooShort = await save(h, settingsForm(saved, { leadDays: "10", windowDays: "9" }));
  assert.deepEqual(tooShort.errors, [
    { field: "windowDays", error: "The booking window has to be longer than the days' notice." },
  ]);
});

test("orders still list when the stored settings are unreadable", async () => {
  const h = adminHarness();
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

test("a save over newer settings is refused, and one sent again after a lost answer isn't", async () => {
  const h = adminHarness();
  const base = settingsVersion((await loadSettings(h.ctx())).draft);
  const mine = settingsForm(await getSettings(h.db), { base, leadDays: "4", slotLabel: ["9am to 11am"], slotId: [""] });
  assert.equal(to(await save(h, mine)), "/admin/settings?m=saved");
  assert.equal(to(await save(h, mine)), "/admin/settings?m=saved", "the same save again");

  const old = await save(h, { ...mine, leadDays: "6" });
  assert.ok("error" in old);
  assert.match(old.error, /changed since you opened this page/);
  assert.equal((await getSettings(h.db)).leadDays, 4, "nothing was saved");

  // The switches at the top aren't in the form, so using one doesn't make an open form old.
  const now = settingsVersion((await loadSettings(h.ctx())).draft);
  await setOrdersOpen(h.ctx(), form({ open: "0" }));
  assert.equal(to(await save(h, { ...mine, base: now, leadDays: "6" })), "/admin/settings?m=saved");
  assert.equal((await getSettings(h.db)).leadDays, 6);
});
