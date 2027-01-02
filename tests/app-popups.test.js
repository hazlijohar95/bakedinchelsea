// The admin app's pop-up screens: the loaders and actions behind the list, the editor, a pop-up's page and its prep
// list, and the editor's own logic (app/lib/popup-form.js), against a real Postgres.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  beforePublishing,
  foldRows,
  keptDraft,
  movesTheDay,
  revealRow,
  sameDraft,
  summarise,
  valuesOfDraft,
  withRows,
} from "../app/lib/popup-form.js";
import { loadOrders } from "../worker/admin/orders.js";
import { loadToday } from "../worker/admin/today.js";
import { getOrder } from "../worker/db/orders.js";
import { insertPassIfRoom } from "../worker/db/passes.js";
import { getPopup, insertPopup, setPopupStatus, updatePopup, usageOf } from "../worker/db/popups.js";
import { emailKey } from "../worker/domain/popup.js";
import {
  autosavePopup,
  cancelPass,
  cancelPopup,
  createPopup as create,
  duplicatePopup,
  loadCancelPopup,
  loadNewPopup,
  loadPopup,
  loadPopupList,
  loadPrep,
  markPassRefunded,
  publishPopup,
  refundPass,
  savePopup,
  unpublishPopup,
} from "../worker/popups/admin.js";
import { runPopupSchedules } from "../worker/popups/schedule.js";
import { ADMIN, adminHarness, form, landed } from "./support/admin.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const realFetch = globalThis.fetch;
console.log = () => {};
console.error = () => {};

/** @type {{ to: string, subject: string, text: string }[]} */
let emails;
/** Refunds CHIP was asked for, and how it answers the next one: a status, or "down" for no answer. */
/** @type {{ purchase: string, amount: unknown }[]} */
let refunds;
/** @type {number | "down"} */
let refundReply;
/** @type {Map<string, string>} */
let chip;
/** @type {ReturnType<typeof adminHarness>} */
let h;
/** @type {import("../worker/env.js").Env} */
let env;

beforeEach(() => {
  emails = [];
  refunds = [];
  refundReply = 200;
  chip = new Map();
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.telegram.org/")) return Response.json({ ok: true });
    const refund = url.match(/\/purchases\/([^/]+)\/refund\/$/);
    if (refund && init?.method === "POST") {
      if (refundReply === "down") throw new TypeError("fetch failed");
      if (refundReply !== 200) return Response.json({ __all__: { message: "no", code: "x" } }, { status: refundReply });
      refunds.push({ purchase: decodeURIComponent(refund[1]), amount: JSON.parse(String(init.body)).amount });
      chip.set(decodeURIComponent(refund[1]), "refunded");
      return Response.json({ type: "payment", payment: { payment_type: "refund" } });
    }
    const cancel = url.match(/\/purchases\/([^/]+)\/cancel\/$/);
    if (cancel) {
      chip.set(decodeURIComponent(cancel[1]), "cancelled");
      return Response.json({});
    }
    const get = url.match(/\/purchases\/([^/]+)\/$/);
    if (get) return Response.json({ status: chip.get(decodeURIComponent(get[1])) ?? "paid" });
    throw new Error(`unexpected fetch ${url}`);
  };
  // Real emails and a real (faked) CHIP, so the actions' messages and refunds can be checked.
  h = adminHarness({
    env: {
      DEV: "0",
      MAIL_FROM: "orders@bakedinchelsea.com",
      REPLY_TO: "",
      CHIP_BRAND_ID: "brand",
      CHIP_SECRET_KEY: "sk_test",
      EMAIL: {
        async send(/** @type {{ to: string, subject: string, text: string }} */ mail) {
          emails.push({ to: mail.to, subject: mail.subject, text: mail.text });
        },
      },
    },
  });
  env = /** @type {import("../worker/env.js").Env} */ (h.env);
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

/** @param {string} id @param {Partial<import("../worker/domain/popup.js").PopupFields>} [over] */
async function createPopup(id, over = {}, { publish = true } = {}) {
  const now = new Date(Date.now() - 2 * DAY);
  assert.ok(await insertPopup(h.db, id, fields(over), now));
  if (publish) assert.ok(await setPopupStatus(h.db, id, ["draft"], "published", now));
  const popup = await getPopup(h.db, id);
  assert.ok(popup);
  return popup;
}

/** @param {string} id */
async function popupOf(id) {
  const popup = await getPopup(h.db, id);
  assert.ok(popup, id);
  return popup;
}

let passes = 0;
/**
 * A pass straight into the store, then marked as Marina's records would have it.
 * @param {string} popupId @param {{ name?: string, phone?: string, email?: string, lines?: { slug: string, name: string, qty: number }[], status?: string, windowId?: string }} [o]
 */
async function pass(popupId, o = {}) {
  const n = ++passes;
  const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  const id = `BIC-${Array.from({ length: 6 }, (_, i) => alphabet[Math.floor(n / 31 ** (5 - i)) % 31]).join("")}`;
  const lines = o.lines ?? [{ slug: "black-forest", name: "Black Forest", qty: 1 }];
  const slices = lines.reduce((s, l) => s + l.qty, 0);
  const popup = await popupOf(popupId);
  const now = new Date();
  const email = o.email ?? `g${n}@example.com`;
  const ok = await insertPassIfRoom(
    h.db,
    {
      id,
      accessKey: "k".repeat(43),
      popupId,
      name: o.name ?? `Guest ${n}`,
      email,
      emailKey: emailKey(email),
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
  await h.db
    .prepare("UPDATE orders SET status = ?, paid_at = ?, payment_id = ? WHERE id = ?")
    .bind(status, status === "pending_payment" ? null : now.toISOString(), `pay-${n}`, id)
    .run();
  return id;
}

/** The editor's form for a pop-up, as the page posts it, with the pop-up's id as the hidden field. @param {import("../worker/domain/popup.js").Popup} p */
function editForm(p, over = {}) {
  const parts = (/** @type {string} */ iso) => {
    const local = new Date(Date.parse(iso) + 8 * HOUR).toISOString();
    return { date: local.slice(0, 10), time: local.slice(11, 16) };
  };
  return {
    id: p.id,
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
    listReserve: String(p.listReserve),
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
      h.db,
      id,
      fields({ startsAt: myt(start), endsAt: myt(start + 3 * HOUR), ...over }),
      new Date(start - 5 * DAY),
    ),
  );
  await h.db
    .prepare("UPDATE popups SET status = 'published', published_at = ? WHERE id = ?")
    .bind(myt(start - 5 * DAY), id)
    .run();
}

let uids = 0;
/** @param {string} popupId @param {string} slug @param {"walkin" | "replacement"} kind */
const tallyRow = async (popupId, slug, kind = "walkin") =>
  await h.db
    .prepare("INSERT INTO popup_tally (id, popup_id, slug, kind, order_id, at, actor) VALUES (?, ?, ?, ?, NULL, ?, ?)")
    .bind(`tap-${String(++uids).padStart(8, "0")}`, popupId, slug, kind, new Date().toISOString(), ADMIN)
    .run();

/** An action, then the emails and other work it leaves running. @template T @param {Promise<T>} result */
async function settled(result) {
  const out = await result;
  await h.settled();
  return out;
}

/** The page's data for a pop-up that exists. @param {string} id @param {{ q?: string, show?: string }} [filter] */
async function page(id, filter) {
  const v = await loadPopup(h.ctx(), id, filter);
  assert.ok(v, id);
  return v;
}

/** @param {import("../worker/admin/app.js").ActionResult} result */
function refusal(result) {
  assert.ok("error" in result, `Expected a form error, got ${JSON.stringify(result)}`);
  return result;
}

/** A refused save, with each field's complaint. @param {Awaited<ReturnType<typeof savePopup>>} result */
function editorRefusal(result) {
  assert.ok("errors" in result, `Expected a refused save, got ${JSON.stringify(result)}`);
  return result;
}

/** @param {string} id */
const statusOf = async (id) => (await getOrder(h.db, id))?.status;

// ---- The editor ----

test("editor: a flavour with slices sold can't be renamed, and a new row gets its own flavour", async () => {
  const popup = await createPopup("popup-02");
  await pass("popup-02", { lines: [{ slug: "black-forest", name: "Black Forest", qty: 2 }] });
  const renamed = editorRefusal(
    await savePopup(h.ctx(), form(editForm(popup, { flavourName: ["Pandan", "Mango & Cream"] }))),
  );
  assert.match(renamed.errors["flavour-0"], /^Black Forest can't be renamed: 2 slices are already sold or held\./);
  assert.equal(renamed.field, "flavour-0", "the top message links to the row");
  assert.match(renamed.error, /^Black Forest can't be renamed/);
  assert.equal((await popupOf("popup-02")).flavours[0].name, "Black Forest");

  landed(
    await savePopup(
      h.ctx(),
      form(
        editForm(popup, {
          flavourSlug: [...popup.flavours.map((f) => f.slug), ""],
          flavourName: [...popup.flavours.map((f) => f.name), "Pandan"],
          flavourStock: ["6", "6", "4"],
        }),
      ),
    ),
  );
  assert.deepEqual(
    (await popupOf("popup-02")).flavours.map((f) => [f.slug, f.name]),
    [
      ["black-forest", "Black Forest"],
      ["mango", "Mango & Cream"],
      ["pandan", "Pandan"],
    ],
  );
});

test("editor: each field gets its own complaint, and the top message names the first and counts the rest", async () => {
  const popup = await createPopup("popup-02", {}, { publish: false });
  const refused = editorRefusal(
    await savePopup(h.ctx(), form(editForm(popup, { title: "", flavourStock: ["6", "lots"] }))),
  );
  assert.equal(refused.error, "Enter a title. 1 more error below.");
  assert.equal(refused.field, "title");
  assert.equal(refused.errors.title, "Enter a title.");
  assert.match(refused.errors["flavour-1"], /^Mango & Cream: stock must be a whole number/);
});

test("a blank new pop-up isn't told its web address is wrong; one she typed is", async () => {
  const blank = editorRefusal(await create(h.ctx(), form({ title: "", id: "" })));
  assert.equal(blank.errors.title, "Enter a title.");
  assert.equal("id" in blank.errors, false);
  const typed = editorRefusal(await create(h.ctx(), form({ title: "", id: "Not OK!" })));
  assert.match(typed.errors.id, /lowercase letters/);
});

test("sales tell slices paid for from slices held by a checkout still being paid", async () => {
  await createPopup("popup-02");
  await pass("popup-02");
  await pass("popup-02", { status: "pending_payment" });
  const { sales } = await page("popup-02");
  assert.ok(sales);
  assert.deepEqual([sales.paidSlices > 0, sales.heldSlices > 0], [true, true]);
  assert.equal(
    sales.flavours.reduce((n, f) => n + f.paid, 0),
    sales.paidSlices,
  );
  assert.equal(
    sales.flavours.reduce((n, f) => n + f.held, 0),
    sales.heldSlices,
  );
});

test("editor: a new pop-up with no cut-off closes pre-orders at 8pm the evening before", async () => {
  const blank = await loadNewPopup(h.ctx());
  assert.equal(blank.draft.cutoffDate, "", "the cut-off starts empty, for the default");
  const start = new Date(hourFrom(Date.now() + 3 * DAY));
  const date = new Date(start.getTime() + 8 * HOUR).toISOString().slice(0, 10);
  const evening = new Date(Date.parse(`${date}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
  const typed = {
    ...editForm(await createPopup("template", {}, { publish: false })),
    id: "popup-new",
    date,
    start: "15:00",
    end: "18:00",
  };
  assert.equal(landed(await create(h.ctx(), form(typed))).pathname, "/admin/popups/popup-new");
  assert.equal((await getPopup(h.db, "popup-new"))?.cutoffAt, `${evening}T20:00:00+08:00`);

  await create(h.ctx(), form({ ...typed, id: "popup-own", cutoffDate: date, cutoffTime: "12:00" }));
  assert.equal((await getPopup(h.db, "popup-own"))?.cutoffAt, `${date}T12:00:00+08:00`, "a cut-off she sets is kept");

  const gone = new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10);
  await create(h.ctx(), form({ ...typed, id: "popup-past", date: gone }));
  assert.equal((await getPopup(h.db, "popup-past"))?.cutoffAt, null, "no evening before a date already gone");
  landed(await savePopup(h.ctx(), form({ ...typed, id: "popup-past", cutoffDate: "", cutoffTime: "" })));
  assert.equal(
    (await getPopup(h.db, "popup-past"))?.cutoffAt,
    `${evening}T20:00:00+08:00`,
    "fixing the date of a draft gives it the evening before",
  );

  await create(h.ctx(), form({ ...typed, id: "" }));
  await create(h.ctx(), form({ ...typed, id: "" }));
  const made = (
    await h.db.prepare("SELECT id FROM popups WHERE title = ? ORDER BY id").bind(typed.title).all()
  ).results.map((r) => String(r.id));
  assert.ok(
    made.some((id) => /-2$/.test(id)),
    "a second pop-up with the same title gets the next address",
  );

  const taken = editorRefusal(await create(h.ctx(), form({ ...typed, id: "popup-own" })));
  assert.deepEqual(taken.errors, { id: "This URL is already in use." }, "an address she typed isn't renumbered");
});

test("editor: a default cut-off follows a new date, one Marina set stays, and a duplicate gets the default", async () => {
  const start = hourFrom(Date.now() + 5 * DAY);
  const evening = (/** @type {number} */ t) =>
    `${new Date(t + 8 * HOUR - DAY).toISOString().slice(0, 10)}T20:00:00+08:00`;
  const moved = await createPopup(
    "moved",
    { startsAt: myt(start), endsAt: myt(start + 3 * HOUR), cutoffAt: evening(start) },
    { publish: false },
  );
  const later = start + 2 * DAY;
  const date = new Date(later + 8 * HOUR).toISOString().slice(0, 10);
  const cutoffParts = { cutoffDate: evening(start).slice(0, 10), cutoffTime: "20:00" };
  landed(await savePopup(h.ctx(), form({ ...editForm(moved), ...cutoffParts, date })));
  assert.equal((await getPopup(h.db, "moved"))?.cutoffAt, evening(later));
  const earlier = start - 2 * DAY;
  const back = await savePopup(
    h.ctx(),
    form({
      ...editForm(await popupOf("moved")),
      cutoffDate: evening(later).slice(0, 10),
      cutoffTime: "20:00",
      date: new Date(earlier + 8 * HOUR).toISOString().slice(0, 10),
    }),
  );
  landed(back);
  assert.equal((await getPopup(h.db, "moved"))?.cutoffAt, evening(earlier), "moving it earlier isn't refused");

  const own = await createPopup(
    "own",
    { startsAt: myt(start), endsAt: myt(start + 3 * HOUR), cutoffAt: myt(start - 2 * HOUR) },
    { publish: false },
  );
  const ownParts = { cutoffDate: myt(start - 2 * HOUR).slice(0, 10), cutoffTime: myt(start - 2 * HOUR).slice(11, 16) };
  await savePopup(h.ctx(), form({ ...editForm(own), ...ownParts, date }));
  assert.equal((await getPopup(h.db, "own"))?.cutoffAt, own.cutoffAt, "her own cut-off stays");

  await pastPopup("old-1", 3);
  const copied = landed(await duplicatePopup(h.ctx(), form({ id: "old-1" })));
  const copy = await popupOf(copied.pathname.split("/").pop() ?? "");
  assert.equal(copy.cutoffAt, evening(Date.parse(copy.startsAt)));
});

test("editor: a save checks collection windows against live passes too", async () => {
  const popup = await createPopup("windows-1", { windowMinutes: 20, windowCapacity: 3 });
  await pass("windows-1", { windowId: "0" });
  await pass("windows-1", { windowId: "0" });
  await pass("windows-1", { windowId: "160" });
  const save = (/** @type {Partial<import("../worker/domain/popup.js").PopupFields>} */ over) =>
    updatePopup(h.db, "windows-1", { ...popup, ...over }, { notify: false }, new Date());
  assert.equal(await save({ windowCapacity: 1 }), false, "two passes in one window");
  assert.equal(await save({ windowMinutes: 15 }), false, "passes are booked into 20-minute windows");
  assert.equal(
    await save({ endsAt: new Date(Date.parse(popup.startsAt) + 2 * HOUR).toISOString() }),
    false,
    "a pass in the 160-minute window",
  );
  assert.equal(await save({ windowCapacity: 2, title: "Renamed" }), true);
  assert.equal((await getPopup(h.db, "windows-1"))?.title, "Renamed");
});

test("editor: a draft whose cut-off has passed can't be published into a closed sale", async () => {
  const start = hourFrom(Date.now() + 3 * DAY);
  await createPopup(
    "late-1",
    { startsAt: myt(start), endsAt: myt(start + HOUR), cutoffAt: myt(Date.now() - HOUR) },
    { publish: false },
  );
  const refused = refusal(await publishPopup(h.ctx(), form({ id: "late-1" })));
  assert.match(refused.error, /is in the past\. Update or clear it/);
  assert.equal(refused.field, "cutoff", "beside the cut-off in the editor");
  assert.equal((await getPopup(h.db, "late-1"))?.status, "draft");

  await pastPopup("gone-1", 2);
  await h.db.prepare("UPDATE popups SET status = 'draft' WHERE id = 'gone-1'").run();
  assert.equal(refusal(await publishPopup(h.ctx(), form({ id: "gone-1" }))).field, "date");

  await createPopup("ready-1", {}, { publish: false });
  assert.equal(landed(await publishPopup(h.ctx(), form({ id: "ready-1" }))).search, "?m=published");
  assert.equal((await getPopup(h.db, "ready-1"))?.status, "published");
});

test("editor: delete is offered for a draft without passes, unpublish for one without sales, early access says when it's off", async () => {
  await createPopup("draft-1", { earlyHours: 24 }, { publish: false });
  await createPopup("live-1", { earlyHours: 24 });
  const draft = await page("draft-1");
  assert.equal(draft.popup.status, "draft");
  assert.equal(draft.hasPasses, false, "Delete draft is offered");
  assert.ok(draft.editor);
  const saved = { startsAt: draft.popup.startsAt, cutoffAt: draft.popup.cutoffAt };
  assert.equal(
    summarise(valuesOfDraft(draft.editor.draft, { isNew: false, published: false, saved }), new Date()).early,
    "Inactive until you set a pre-order opening time. Early access starts 24 hours before it.",
  );
  const live = await page("live-1");
  assert.equal(live.holding, false, "Unpublish is offered");
  assert.notEqual(live.phase, "done");
  landed(await unpublishPopup(h.ctx(), form({ id: "live-1" })));
  assert.equal((await getPopup(h.db, "live-1"))?.status, "draft");
});

test("editor: a published pop-up has the editor and its sales; a cancelled one only its details", async () => {
  const popup = await createPopup("popup-02");
  await createPopup("gone-1");
  await h.db
    .prepare("UPDATE popups SET status = 'cancelled', cancelled_at = ? WHERE id = 'gone-1'")
    .bind(new Date().toISOString())
    .run();
  const published = await page("popup-02");
  assert.ok(published.editor && published.sales);
  editorRefusal(await savePopup(h.ctx(), form(editForm(popup, { title: "" }))));
  const cancelled = await page("gone-1");
  assert.equal(cancelled.editor, null);
  assert.equal(cancelled.popup.status, "cancelled");
  assert.ok(cancelled.popup.cancelledAt);
  assert.equal(landed(await savePopup(h.ctx(), form(editForm(cancelled.popup)))).search, "", "a save does nothing");
});

test("editor: the cover photos to pick from include the lookbook's, with the saved one picked", async () => {
  await createPopup("popup-02", { cover: "01_december01" }, { publish: false });
  const v = await page("popup-02");
  assert.ok(v.editor);
  assert.equal(v.editor.draft.cover, "01_december01");
  assert.ok(v.editor.covers.includes("01_december01"));
  assert.equal(new Set(v.editor.covers).size, v.editor.covers.length, "each photo once");
});

test("editor: rows fold to the filled ones and one to type in, and the summaries come from the draft", async () => {
  await createPopup("draft-1", { windowMinutes: 0, windowCapacity: 0 }, { publish: false });
  const blank = withRows((await loadNewPopup(h.ctx())).draft);
  assert.equal(blank.flavours.length, 6, "six flavour rows");
  assert.equal(blank.notes.length, 3);
  assert.equal(blank.partners.length, 3);
  assert.deepEqual(foldRows(blank.flavours), [true, false, false, false, false, false], "one empty row to type in");
  const v = await page("draft-1");
  assert.ok(v.editor);
  const rows = withRows(v.editor.draft);
  assert.equal(rows.flavours.length, 6, "two flavours and three empty rows, at least six");
  assert.deepEqual(foldRows(rows.flavours), [true, true, true, false, false, false]);
  assert.deepEqual(foldRows(rows.notes), [true, true, false], "a note's icon alone isn't typing");
  const sum = summarise(
    valuesOfDraft(rows, { isNew: false, published: false, saved: { startsAt: v.popup.startsAt, cutoffAt: null } }),
    new Date(),
  );
  assert.deepEqual(sum.slices, {
    text: "12 slices: 12 for pre-orders. Maximum revenue: RM360. With no walk-in reserve, the website says slices are by pre-order only.",
    warn: false,
  });
  assert.deepEqual(sum.timeline[0], { label: "Pre-orders open", text: "on publishing" });
  assert.equal(sum.address, null, "a saved pop-up's address can't change, so there's no preview");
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
  await h.db
    .prepare("UPDATE popups SET status = 'cancelled', cancelled_at = ? WHERE id = 'gone-1'")
    .bind(new Date().toISOString())
    .run();
  const first = await page("first-1");
  assert.deepEqual(
    first.clashes.map((x) => [x.id, x.title, x.draft]),
    [["second-1", "Second", true]],
    "back to back or cancelled isn't a clash",
  );
  const second = await page("second-1");
  assert.deepEqual(
    second.clashes.map((x) => [x.id, x.draft]),
    [["first-1", false]],
    "ending as the other starts isn't a clash",
  );
  assert.deepEqual((await page("gone-1")).clashes, [], "a cancelled one isn't warned");
});

// ---- The pop-up's page ----

test("passes: by window then name, with a search and a not-collected list", async () => {
  await createPopup("popup-02", { windowMinutes: 20, windowCapacity: 5 });
  await pass("popup-02", { name: "Zara", windowId: "20" });
  await pass("popup-02", { name: "Yusuf", windowId: "0" });
  await pass("popup-02", { name: "Adam", windowId: "20", status: "collected" });
  await pass("popup-02", { name: "Bella", windowId: "100" });
  const all = (await page("popup-02")).passes;
  assert.ok(all);
  assert.deepEqual(
    all.shown.map((x) => x.name),
    ["Yusuf", "Adam", "Zara", "Bella"],
    "window 0, then 20 by name, then 100",
  );
  assert.equal(all.shown[0].accessKey, "k".repeat(43), "each opens its pass");
  assert.ok(
    all.shown.every((x) => x.window),
    "with its window",
  );
  const waiting = (await page("popup-02", { show: "waiting" })).passes;
  assert.ok(waiting?.waitingOnly);
  assert.deepEqual(
    waiting.shown.map((x) => x.name),
    ["Yusuf", "Zara", "Bella"],
  );
  assert.ok(
    waiting.shown.every((x) => x.phone && x.email),
    "with their details, to message them",
  );
  const found = (await page("popup-02", { q: "bel" })).passes;
  assert.deepEqual(
    found?.shown.map((x) => x.name),
    ["Bella"],
  );
  assert.equal(found?.total, 4);
  assert.deepEqual(
    (await page("popup-02", { q: "000" })).passes?.shown,
    [],
    "fewer than four digits isn't a phone search",
  );
});

test("refunds: each can be marked done, and done ones fold away from what's still owed", async () => {
  await createPopup("popup-02");
  const first = await pass("popup-02", { name: "Owed One" });
  const second = await pass("popup-02", { name: "Owed Two" });
  await h.db.prepare("UPDATE orders SET status = 'cancelled' WHERE popup_id = 'popup-02'").run();
  assert.equal((await page("popup-02")).refunds?.owedSen, 6000);
  const done = landed(await markPassRefunded(h.ctx(), form({ id: "popup-02", order: first })));
  assert.equal(`${done.pathname}${done.search}`, "/admin/popups/popup-02?m=refunded");
  assert.ok((await h.db.prepare("SELECT refunded_at FROM orders WHERE id = ?").bind(first).first()).refunded_at);
  const refunds = (await page("popup-02")).refunds;
  assert.equal(refunds?.owedSen, 3000);
  assert.deepEqual(
    refunds?.done.map((x) => x.name),
    ["Owed One"],
  );
  assert.deepEqual(
    refunds?.toDo.map((x) => x.id),
    [second],
  );
});

test("end of day: collected, no-shows, walk-ins at the slice price, swaps and takings", async () => {
  await pastPopup("last-week", 7);
  await pass("last-week", { status: "collected", lines: [{ slug: "black-forest", name: "Black Forest", qty: 2 }] });
  await pass("last-week", { status: "paid" });
  await tallyRow("last-week", "mango");
  await tallyRow("last-week", "mango");
  await tallyRow("last-week", "black-forest");
  await tallyRow("last-week", "mango", "replacement");
  const day = (await page("last-week")).dayEnd;
  assert.ok(day);
  assert.equal(day.over, true, "How the day went");
  assert.deepEqual([day.collectedPasses, day.paidPasses, day.collectedSlices], [1, 2, 2]);
  assert.deepEqual([day.waitingPasses, day.waitingSlices], [1, 1], "no-shows");
  assert.deepEqual([day.walkins, day.priceSen, day.walkinSen], [3, 3000, 9000]);
  assert.equal(day.swaps, 1);
  assert.equal(day.preorderSen + day.walkinSen, 18000, "takings");
  await createPopup("next-week");
  assert.equal((await page("next-week")).dayEnd, null);
});

test("duplicate: a new draft with the same details and stock, weeks later on the same weekday", async () => {
  await pastPopup("last-week", 9, { windowMinutes: 20, windowCapacity: 4, walkinReserve: 2, perPersonMax: 3 });
  await pass("last-week", { status: "collected" });
  const original = await popupOf("last-week");
  const to = landed(await duplicatePopup(h.ctx(), form({ id: "last-week" })));
  const id = `${to.pathname}${to.search}`.match(/^\/admin\/popups\/([a-z0-9-]+)\?m=duplicated$/)?.[1];
  assert.ok(id, to.href);
  const copy = await popupOf(id);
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
  assert.equal((await h.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE popup_id = ?").bind(id).first()).n, 0);
});

test("duplicate: a pop-up kept by invitation by closing as it opened gets the setting, with the same early access", async () => {
  const start = hourFrom(Date.now() + 9 * DAY);
  const opens = start - 2 * DAY;
  const times = {
    startsAt: myt(start),
    endsAt: myt(start + 3 * HOUR),
    opensAt: myt(opens),
    cutoffAt: myt(opens + MIN),
  };
  await createPopup("workaround", { ...times, earlyHours: 48 });
  await createPopup("setting", { ...times, cutoffAt: myt(start - DAY), invitedOnly: true });
  await createPopup("open", { ...times, cutoffAt: myt(start - DAY), earlyHours: 48 });
  const copyOf = async (/** @type {string} */ id) => {
    const to = landed(await duplicatePopup(h.ctx(), form({ id })));
    const copy = await popupOf(to.pathname.split("/").pop() ?? "");
    return [copy.invitedOnly, copy.opensAt, copy.cutoffAt];
  };
  const week = 7 * DAY;
  assert.deepEqual(await copyOf("workaround"), [true, myt(opens - 2 * DAY + week), myt(opens + MIN + week)]);
  assert.deepEqual(await copyOf("setting"), [true, myt(opens + week), myt(start - DAY + week)]);
  assert.deepEqual(await copyOf("open"), [false, myt(opens + week), myt(start - DAY + week)]);
});

test("editor: a new pop-up is invited only, and opening it to everyone later keeps those invited in", async () => {
  assert.equal((await loadNewPopup(h.ctx())).draft.access, "invited");
  const popup = await createPopup("popup-02", { invitedOnly: true, opensAt: myt(hourFrom(Date.now() - 5 * HOUR)) });
  const { editor } = await page("popup-02");
  assert.equal(editor?.draft.access, "invited");
  const parts = (/** @type {number} */ t) => ({ opensDate: myt(t).slice(0, 10), opensTime: myt(t).slice(11, 16) });
  const kept = form(editForm(popup, { access: "invited", ...parts(Date.parse(popup.opensAt ?? "")) }));
  landed(await savePopup(h.ctx(), kept));
  assert.deepEqual(
    [(await popupOf("popup-02")).invitedOnly, (await popupOf("popup-02")).opensAt],
    [true, popup.opensAt],
  );

  const opens = hourFrom(Date.now() + 10 * HOUR);
  landed(await savePopup(h.ctx(), form(editForm(popup, { access: "everyone", ...parts(opens) }))));
  const now = await popupOf("popup-02");
  assert.equal(now.invitedOnly, false);
  assert.ok(now.earlyHours >= 14, `${now.earlyHours} hours reach back to when invited people could order`);
  assert.equal((await page("popup-02")).phase, "early", "still open to them, and to nobody else yet");

  await createPopup("old", {}, { publish: false });
  assert.equal((await page("old")).editor?.draft.access, "everyone", "one from before the setting");
});

test("the orders search finds a pass by its number, and leads to it in its pop-up", async () => {
  await createPopup("popup-02");
  const id = await pass("popup-02", { name: "Pass Holder" });
  const search = (/** @type {string} */ q) => loadOrders(h.ctx(), { q });
  const found = await search(id.slice(4).toLowerCase());
  assert.deepEqual(found.orders, []);
  assert.deepEqual(found.pass, {
    id,
    name: "Pass Holder",
    standing: "paid",
    popup: (await popupOf("popup-02")).title,
    href: `/admin/popups/popup-02?q=${id}#passes`,
  });
  await h.db.prepare("UPDATE orders SET status = 'expired' WHERE id = ?").bind(id).run();
  assert.equal((await search(id)).pass?.href, "/admin/popups/popup-02", "never paid for, so not in its list");
  assert.equal((await search("BIC-ZZZZZZ")).pass, null);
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
  const prep = await loadPrep(h.ctx(), "popup-02");
  assert.ok(prep);
  assert.deepEqual(
    prep.flavours.map((f) => [f.name, f.paid, f.unpaid]),
    [
      ["Black Forest", 1, 1],
      ["Mango & Cream", 2, 0],
    ],
  );
  assert.equal(prep.unpaid, true, "held slices get their own column");
  assert.deepEqual(
    prep.windows?.map((w) => w.passes.map((x) => x.name)),
    [["Early Bird"], ["Late One"]],
    "each window with passes, in order, without the unpaid",
  );
  assert.equal(prep.windows?.[0].flavours, "2 Mango & Cream");
  assert.equal(await loadPrep(h.ctx(), "no-such-popup"), null);
});

test("list: only the last ten past pop-ups, with a count of the rest", async () => {
  for (let i = 1; i <= 12; i++) await pastPopup(`past-${String(i).padStart(2, "0")}`, i * 7, { title: `Past ${i}` });
  await createPopup("next-1", { title: "Coming up" });
  const list = await loadPopupList(h.ctx(), { all: false });
  assert.deepEqual(
    list.current.map((p) => p.title),
    ["Coming up"],
  );
  assert.deepEqual(list.current[0].preordered, { held: 0, of: 12 });
  assert.equal(list.past.length, 10);
  assert.equal(list.past[0].title, "Past 1");
  assert.ok(!list.past.some((p) => p.title === "Past 12"));
  const total = (
    await h.db
      .prepare("SELECT COUNT(*) AS n FROM popups WHERE status = 'published' AND ends_at < ?")
      .bind(myt(Date.now()))
      .first()
  ).n;
  assert.ok(total >= 12, "the migrations may bring past pop-ups of their own");
  assert.equal(list.pastTotal, total, "Show all says how many");
  assert.ok((await loadPopupList(h.ctx(), { all: true })).past.some((p) => p.title === "Past 12"));
});

test("change notice: a pass paid in the same millisecond as the change is told", async () => {
  await createPopup("popup-02");
  const id = await pass("popup-02");
  const paidAt = (await h.db.prepare("SELECT paid_at FROM orders WHERE id = ?").bind(id).first()).paid_at;
  await h.db.prepare("UPDATE popups SET changed_at = ?, revision = 1 WHERE id = 'popup-02'").bind(paidAt).run();
  emails = [];
  await runPopupSchedules(env, new Date(Date.parse(paidAt) + 11 * MIN));
  assert.equal(emails.filter((m) => /is now/.test(m.subject)).length, 1);
});

test("a missing pop-up: the page is not found, and an action goes to its address", async () => {
  assert.equal(await loadPopup(h.ctx(), "no-such-popup"), null);
  assert.equal(
    landed(await publishPopup(h.ctx(), form({ id: "no-such-popup" }))).pathname,
    "/admin/popups/no-such-popup",
  );
  assert.equal(landed(await cancelPopup(h.ctx(), form({ id: "../x" }))).pathname, "/admin/popups");
});

// ---- Selling, cancelling and refunding (from tests/popups.test.js) ----

test("stock can't be edited below what is sold, and a pop-up with sales can't be unpublished", async () => {
  const popup = await createPopup("popup-02");
  await pass("popup-02", { lines: [{ slug: "mango", name: "Mango & Cream", qty: 2 }] });
  const tooFew = editorRefusal(await savePopup(h.ctx(), form(editForm(popup, { flavourStock: ["6", "1"] }))));
  assert.match(tooFew.errors["flavour-1"], /Mango & Cream stock can't be less than 2/);
  assert.equal((await popupOf("popup-02")).flavours[1].stock, 6);
  assert.equal((await page("popup-02")).holding, true, "the page says to cancel instead");
  assert.match(
    refusal(await unpublishPopup(h.ctx(), form({ id: "popup-02" }))).error,
    /can't be unpublished\. Cancel the pop-up instead/,
  );
  assert.equal((await popupOf("popup-02")).status, "published");
});

test("a change of time after sales tells pass holders once, ten minutes after the last edit", async () => {
  const popup = await createPopup("popup-02");
  const id = await pass("popup-02", { email: "aisha@example.com" });
  emails = [];
  const later = new Date(Date.parse(popup.startsAt) + HOUR + 8 * HOUR).toISOString().slice(11, 16);
  landed(await savePopup(h.ctx(), form(editForm(popup, { start: later }))));
  const changed = await popupOf("popup-02");
  assert.equal(changed.revision, 1);
  await runPopupSchedules(env, new Date());
  assert.deepEqual(emails, [], "not while Marina may still be editing");
  await runPopupSchedules(env, new Date(Date.now() + 11 * MIN));
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, "aisha@example.com");
  assert.ok(emails[0].text.includes(id));
  landed(await savePopup(h.ctx(), form(editForm(changed, { title: "Pop-up №2, now with gelato" }))));
  assert.equal((await popupOf("popup-02")).revision, 1, "a new title alone isn't a change notice");
});

test("cancelling asks first, with who hears and what goes back", async () => {
  await createPopup("popup-02");
  await pass("popup-02");
  await pass("popup-02", { lines: [{ slug: "mango", name: "Mango & Cream", qty: 2 }] });
  await pass("popup-02", { status: "collected" });
  await pass("popup-02", { status: "pending_payment" });
  const v = await loadCancelPopup(h.ctx(), "popup-02");
  assert.ok(v && !("redirect" in v));
  assert.deepEqual([v.holders, v.slices, v.owedSen, v.collected, v.paying], [2, 3, 9000, 1, 1]);
  assert.equal((await popupOf("popup-02")).status, "published", "nothing has changed yet");
  await settled(cancelPopup(h.ctx(), form({ id: "popup-02" })));
  assert.deepEqual(await loadCancelPopup(h.ctx(), "popup-02"), { redirect: "/admin/popups/popup-02" });
  assert.equal(await loadCancelPopup(h.ctx(), "nope"), null);
});

test("cancelling refunds everyone who paid, stops unpaid checkouts, and lists the refunds", async () => {
  await createPopup("popup-02");
  const paid = await pass("popup-02", { email: "aisha@example.com" });
  const unpaid = await pass("popup-02", { email: "b@example.com", status: "pending_payment" });
  emails = [];
  const to = landed(await settled(cancelPopup(h.ctx(), form({ id: "popup-02" }))));
  assert.equal(to.search, "?m=popup_cancelled");
  assert.equal(await statusOf(paid), "cancelled");
  assert.equal(await statusOf(unpaid), "cancelled");
  assert.equal(chip.get(`pay-${passes}`), "cancelled", "the unpaid checkout can't be paid now");
  assert.deepEqual(
    emails.map((e) => e.to),
    ["aisha@example.com"],
  );
  assert.match(emails[0].text, /RM30/);
  const refunds = (await page("popup-02")).refunds;
  assert.deepEqual(
    refunds?.toDo.map((x) => x.id),
    [paid],
  );
  assert.ok(refunds?.toDo[0].paymentId, "the CHIP purchase to refund");
});

test("refunds: a cancelled pass shows on Today until it's marked refunded, one row for the pop-up", async () => {
  await createPopup("owes");
  const first = await pass("owes", { name: "Nadia Owed" });
  const second = await pass("owes", { name: "Farid Owed" });
  const owed = async () =>
    (await loadToday(h.db, new Date())).inbox
      .filter((i) => i.title.startsWith("Refund "))
      .map((i) => [i.title, i.href, i.detail]);
  assert.deepEqual(await owed(), []);
  await settled(cancelPass(h.ctx(), form({ id: "owes", order: first })));
  const [one] = await owed();
  assert.equal(one[0], "Refund RM30 to Nadia Owed");
  assert.equal(one[1], "/admin/popups/owes#refunds");
  assert.match(one[2], / pass\. Cancelled after payment\.$/);
  await settled(cancelPass(h.ctx(), form({ id: "owes", order: second })));
  const [both, ...rest] = await owed();
  assert.deepEqual(rest, []);
  assert.equal(both[0], "Refund 2 passes, RM60");
  await markPassRefunded(h.ctx(), form({ id: "owes", order: first }));
  await markPassRefunded(h.ctx(), form({ id: "owes", order: second }));
  assert.deepEqual(await owed(), [], "marking them refunded clears Today");
});

test("a pop-up that has ended can't be cancelled, so its no-shows aren't refunded", async () => {
  await createPopup("popup-02");
  const id = await pass("popup-02");
  const startedAt = Date.now() - 5 * HOUR;
  await h.db
    .prepare("UPDATE popups SET starts_at = ?, ends_at = ? WHERE id = 'popup-02'")
    .bind(myt(startedAt), myt(startedAt + 2 * HOUR))
    .run();
  emails = [];
  assert.match(
    refusal(await settled(cancelPopup(h.ctx(), form({ id: "popup-02" })))).error,
    /has ended and can't be cancelled/,
  );
  assert.equal((await popupOf("popup-02")).status, "published");
  assert.equal(await statusOf(id), "paid");
  assert.deepEqual(emails, []);
});

test("one pass can be cancelled: its slices go back on sale and its holder is told once", async () => {
  await createPopup("popup-02");
  const aisha = await pass("popup-02", {
    email: "aisha@example.com",
    lines: [{ slug: "mango", name: "Mango & Cream", qty: 2 }],
  });
  const bea = await pass("popup-02", {
    email: "bea@example.com",
    lines: [{ slug: "mango", name: "Mango & Cream", qty: 2 }],
  });
  const heldBefore = (await usageOf(h.db, "popup-02", new Date())).held;
  emails = [];
  const to = landed(await settled(cancelPass(h.ctx(), form({ id: "popup-02", order: aisha }))));
  assert.equal(`${to.search}${to.hash}`, "?m=pass_cancelled#refunds");
  assert.equal(await statusOf(aisha), "cancelled");
  assert.equal((await usageOf(h.db, "popup-02", new Date())).held, heldBefore - 2, "its slices are free again");
  assert.deepEqual(
    emails.map((e) => [e.to, e.subject]),
    [["aisha@example.com", `Your pass ${aisha} for Pop-up №2 is cancelled`]],
  );
  const toDo = (await page("popup-02")).refunds?.toDo;
  assert.deepEqual(
    toDo?.map((x) => [x.id, x.totalSen]),
    [[aisha, 6000]],
  );

  await h.db.prepare("UPDATE orders SET status = 'collected' WHERE id = ?").bind(bea).run();
  assert.match(
    refusal(await cancelPass(h.ctx(), form({ id: "popup-02", order: bea }))).error,
    /already been collected and can't be cancelled/,
  );
  assert.equal(await statusOf(bea), "collected");

  emails = [];
  await settled(cancelPopup(h.ctx(), form({ id: "popup-02" })));
  assert.deepEqual(emails, [], "cancelling the pop-up later doesn't email Aisha a second time");
});

test("a pass can't be cancelled once the pop-up has ended, and the page stops offering it", async () => {
  await createPopup("popup-02");
  const aisha = await pass("popup-02");
  await h.db
    .prepare("UPDATE popups SET ends_at = ? WHERE id = 'popup-02'")
    .bind(myt(Date.now() - MIN))
    .run();
  assert.match(
    refusal(await cancelPass(h.ctx(), form({ id: "popup-02", order: aisha }))).error,
    /can't be cancelled because the pop-up has ended/,
  );
  assert.equal(await statusOf(aisha), "paid");
  assert.equal((await page("popup-02")).passes?.cancellable, false);
});

test("a refund goes through CHIP once, and one CHIP refuses or doesn't answer stays owed", async () => {
  await createPopup("popup-02");
  const aisha = await pass("popup-02");
  const bea = await pass("popup-02");
  await settled(cancelPass(h.ctx(), form({ id: "popup-02", order: aisha })));
  await settled(cancelPass(h.ctx(), form({ id: "popup-02", order: bea })));
  const purchaseOf = async (/** @type {string} */ id) => (await getOrder(h.db, id))?.paymentId;
  const refund = (/** @type {string} */ order) => refundPass(h.ctx(), form({ id: "popup-02", order }));

  assert.match(landed(await refund(aisha)).search, /m=refund_sent/);
  assert.deepEqual(refunds, [{ purchase: await purchaseOf(aisha), amount: 3000 }], "the whole amount, stated");
  const order = await getOrder(h.db, aisha);
  assert.ok(order?.refundedAt);
  assert.ok(order.events.some((e) => e.status === "refunded" && e.actor === `${ADMIN}, RM30 via CHIP`));
  await refund(aisha);
  assert.equal(refunds.length, 1, "a second click sends nothing");

  refundReply = 400;
  assert.match(refusal(await refund(bea)).error, new RegExp(`CHIP rejected the refund for ${bea} `));
  assert.equal((await getOrder(h.db, bea))?.refundedAt, null, "still owed");

  refundReply = "down";
  assert.match(refusal(await refund(bea)).error, /CHIP isn't responding/);
  const stillOwed = await getOrder(h.db, bea);
  assert.equal(stillOwed?.refundedAt, null);
  assert.ok(!stillOwed?.events.some((e) => e.status === "refunded"), "no refund left in its history");

  refundReply = 200;
  const purchase = String(await purchaseOf(bea));
  for (const status of ["refunded", "pending_refund"]) {
    chip.set(purchase, status);
    assert.match(refusal(await refund(bea)).error, /already has a refund/, "the answer that was lost said yes");
  }
  assert.equal(refunds.length, 1, "so nothing more is sent");
  assert.equal((await getOrder(h.db, bea))?.refundedAt, null, "hers to mark as refunded");

  chip.set(purchase, "paid");
  landed(await refund(bea));
  assert.equal(refunds.length, 2);
  assert.ok((await getOrder(h.db, bea))?.refundedAt);

  assert.match(refusal(await refund("BIC-NOPE22")).error, /no payment to refund/);
});

// ---- The editor's logic (from tests/popup-editor.test.js) ----

const NOW = new Date("2027-01-01T00:00:00+08:00");

/** @param {Partial<import("../app/lib/popup-form.js").Values>} [over] */
const values = (over = {}) => ({
  isNew: true,
  published: false,
  saved: null,
  title: "Slice night at Telawi",
  id: "",
  date: "2027-01-09",
  start: "15:00",
  end: "18:00",
  opensDate: "",
  opensTime: "",
  cutoffDate: "",
  cutoffTime: "",
  access: "everyone",
  earlyHours: "0",
  windowMinutes: "0",
  windowCapacity: "10",
  perPersonMax: "4",
  price: "30",
  walkinReserve: "4",
  listReserve: "0",
  stocks: ["12", "8", ""],
  ...over,
});

test("summary: the web address comes from the title until one is typed, and only a new pop-up has one", () => {
  assert.equal(summarise(values(), NOW).address, "bakedinchelsea.com/popups/slice-night-at-telawi");
  assert.equal(summarise(values({ id: "popup-02" }), NOW).address, "bakedinchelsea.com/popups/popup-02");
  assert.equal(summarise(values({ title: "" }), NOW).address, null);
  assert.equal(summarise(values({ id: "Pop Up 3" }), NOW).address, null, "a typed address the save refuses");
  assert.equal(summarise(values({ id: "new" }), NOW).address, null, "taken by the page that makes one");
});

test("summary: the time reads as a day and a length, and an end before the start runs past midnight", () => {
  const day = summarise(values(), NOW);
  assert.equal(day.when, "Saturday 9 January 2027, 3–6pm, 3 hours");
  assert.equal(day.overnight, null);
  const late = summarise(values({ start: "22:30", end: "01:00" }), NOW);
  assert.equal(late.when, "Saturday 9 January 2027, 10:30pm–1am, 2 hours 30 minutes");
  assert.equal(late.overnight, "Ends the next day, Sunday 10 January.");
  assert.equal(summarise(values({ end: "" }), NOW).when, null);
});

test("summary: slices add up across flavours, less the walk-in reserve, with the takings if all sell", () => {
  assert.deepEqual(summarise(values(), NOW).slices, {
    text: "20 slices: 16 for pre-orders, 4 reserved for walk-ins. Maximum revenue: RM600.",
    warn: false,
  });
  assert.deepEqual(summarise(values({ walkinReserve: "30" }), NOW).slices, {
    text: "The walk-in reserve (30) exceeds total stock (20).",
    warn: true,
  });
  const walkIn = summarise(values({ stocks: ["", ""] }), NOW);
  assert.match(walkIn.slices.text, /Walk-in only/);
  assert.deepEqual(walkIn.timeline, [], "no pre-orders, so no ordering timeline");
});

test("summary: the timeline runs from early access to the start, with the cut-off a save would give", () => {
  const steps = summarise(values({ opensDate: "2027-01-05", opensTime: "20:00", earlyHours: "24" }), NOW).timeline;
  assert.deepEqual(steps, [
    { label: "Early access", text: "from Mon 4 Jan, 8pm" },
    { label: "Pre-orders open", text: "Tue 5 Jan, 8pm" },
    { label: "Pre-orders close", text: "Fri 8 Jan, 8pm" },
    { label: "Pop-up", text: "Sat 9 Jan, 3–6pm" },
  ]);
  const draft = summarise(values({ isNew: false }), NOW).timeline;
  assert.deepEqual(draft.slice(0, 2), [
    { label: "Pre-orders open", text: "on publishing" },
    { label: "Pre-orders close", text: "Fri 8 Jan, 8pm" },
  ]);
  const live = summarise(values({ isNew: false, published: true }), NOW).timeline;
  assert.deepEqual(live[1], { label: "Pre-orders close", text: "when the pop-up starts, Sat 9 Jan, 3pm" });
  assert.deepEqual(summarise(values({ isNew: false, published: true }), NOW).timeline[0], {
    label: "Pre-orders open",
    text: "since publishing",
  });
  const own = summarise(values({ cutoffDate: "2027-01-09", cutoffTime: "12:00" }), NOW).timeline;
  assert.deepEqual(own[1], { label: "Pre-orders close", text: "Sat 9 Jan, 12pm" });
});

test("summary: invited only, the timeline never mentions everyone, and the reserve stays until pre-orders close", () => {
  const typed = { access: "invited", opensDate: "2027-01-05", opensTime: "20:00", earlyHours: "24", listReserve: "6" };
  const sum = summarise(values(typed), NOW);
  assert.deepEqual(sum.timeline.slice(0, 2), [
    { label: "Pre-orders open", text: "Tue 5 Jan, 8pm, by invitation only" },
    { label: "Pre-orders close", text: "Fri 8 Jan, 8pm" },
  ]);
  assert.match(
    sum.list?.text ?? "",
    /^6 reserved for the priority list, 10 for .* stay reserved until pre-orders close/,
  );
  const draft = summarise(values({ access: "invited", earlyHours: "24" }), NOW);
  assert.equal(draft.timeline[0].text, "on publishing, by invitation only");
  assert.equal(draft.early, null, "the hours don't apply");

  const minute = { ...typed, cutoffDate: "2027-01-05", cutoffTime: "20:01" };
  assert.match(summarise(values(minute), NOW).order ?? "", /at least 5 minutes to order/);
  const old = summarise(values({ ...minute, access: "everyone" }), NOW);
  assert.equal(old.order, null);
  assert.equal(old.timeline[1].text, "never to everyone: by invitation only");
  assert.doesNotMatch(old.list?.text ?? "", /open to everyone/, "one that closes as it opens");

  const early = { invitedOnly: true, from: "2026-12-01T20:00:00+08:00" };
  const saved = { startsAt: "2027-01-09T15:00:00+08:00", cutoffAt: null, early };
  const live = { isNew: false, published: true, saved };
  const now = summarise(values(live), NOW);
  assert.deepEqual([now.opensNow, now.timeline[0].text], [true, "to everyone, as soon as you save"]);
  const later = summarise(values({ ...live, opensDate: "2027-01-05", opensTime: "20:00" }), NOW);
  assert.equal(later.opensNow, false);
  assert.deepEqual(later.timeline[0], { label: "Early access", text: "from Tue 1 Dec, 8pm" });
  assert.equal(summarise(values({ ...live, access: "invited" }), NOW).opensNow, false);
  assert.equal(summarise(values({ ...live, saved: { ...saved, early: null } }), NOW).opensNow, false);
});

test("summary: a saved cut-off still at its default moves with a new date, as the save moves it", () => {
  const saved = { startsAt: "2027-01-09T15:00:00+08:00", cutoffAt: "2027-01-08T20:00:00+08:00" };
  const typed = { isNew: false, saved, cutoffDate: "2027-01-08", cutoffTime: "20:00" };
  const close = (/** @type {Partial<import("../app/lib/popup-form.js").Values>} */ over) =>
    summarise(values({ ...typed, ...over }), NOW).timeline.find((s) => s.label === "Pre-orders close")?.text;
  assert.equal(close({}), "Fri 8 Jan, 8pm");
  assert.equal(close({ date: "2027-01-16" }), "Fri 15 Jan, 8pm");
  assert.equal(close({ date: "2027-01-16", cutoffDate: "2027-01-10" }), "Sun 10 Jan, 8pm", "one she changed stays");
  const own = { ...saved, cutoffAt: "2027-01-09T12:00:00+08:00" };
  assert.equal(
    close({ saved: own, cutoffDate: "2027-01-09", cutoffTime: "12:00", date: "2027-01-16" }),
    "Sat 9 Jan, 12pm",
    "a cut-off she set doesn't follow",
  );
});

test("summary: a date already gone is pointed out, with its year, while it can still be fixed", () => {
  const past = summarise(values({ date: "2026-01-31", start: "18:00", end: "20:24" }), NOW);
  assert.equal(past.when, "Saturday 31 January 2026, 6–8:24pm, 2 hours 24 minutes");
  assert.equal(past.passed, "Saturday 31 January 2026 is in the past. Check the date and year.");
  const yearWrong = summarise(
    values({ date: "2026-01-31", start: "18:00", end: "20:24", cutoffDate: "2026-12-31", cutoffTime: "18:30" }),
    NOW,
  );
  assert.equal(
    yearWrong.order,
    "Pre-orders close after the pop-up starts because its date is in the past. Check the date and year above.",
    "the fix is the date, not the cut-off",
  );
  assert.equal(summarise(values(), NOW).passed, null);
  const saved = { startsAt: "2026-01-31T18:00:00+08:00", cutoffAt: null };
  assert.equal(
    summarise(values({ isNew: false, saved, date: "2026-01-31", start: "18:00", end: "20:24" }), NOW).passed,
    null,
    "an ended pop-up left on its date",
  );
});

test("summary: steps the save refuses are said as she types: closing after the start, opening after closing", () => {
  const late = summarise(values({ date: "2027-01-09", cutoffDate: "2027-01-10", cutoffTime: "12:00" }), NOW);
  assert.equal(late.order, "Pre-orders must close before the pop-up starts (Sat 9 Jan, 3pm).");
  const backwards = summarise(
    values({ opensDate: "2027-01-08", opensTime: "21:00", cutoffDate: "2027-01-08", cutoffTime: "20:00" }),
    NOW,
  );
  assert.equal(backwards.order, "Pre-orders must open before they close.");
  assert.equal(summarise(values(), NOW).order, null);
});

test("summary: early access says it's off without an opening time, and windows are counted with their passes", () => {
  assert.equal(
    summarise(values({ earlyHours: "24" }), NOW).early,
    "Inactive until you set a pre-order opening time. Early access starts 24 hours before it.",
  );
  assert.equal(summarise(values({ earlyHours: "0" }), NOW).early, null);
  assert.equal(summarise(values({ windowMinutes: "15" }), NOW).windows, "12 windows of 15 minutes, up to 120 passes.");
  assert.equal(
    summarise(values({ windowMinutes: "20", end: "16:10" }), NOW).windows,
    "4 windows of 20 minutes, up to 40 passes.",
  );
  assert.equal(summarise(values(), NOW).windows, null);
  const few = { windowMinutes: "20", windowCapacity: "1", perPersonMax: "1" };
  assert.equal(
    summarise(values(few), NOW).windows,
    "9 windows of 20 minutes, up to 9 passes. Capacity is 9 slices at 1 per person, but 16 are available for pre-order. Increase the passes per window.",
  );
  assert.equal(
    summarise(values({ ...few, perPersonMax: "2" }), NOW).windows,
    "9 windows of 20 minutes, up to 9 passes.",
    "18 slices is enough for 16",
  );
});

test("rows: Add shows the next row waiting, and says when there's no more room", () => {
  assert.deepEqual(revealRow([true, false, false]), { shown: [true, true, false], full: false });
  assert.deepEqual(revealRow([true, true, false]), { shown: [true, true, true], full: true });
  assert.deepEqual(foldRows([{ slug: "bf", name: "", stock: "" }]), [true], "a saved flavour cleared stays in view");
});

test("kept typing: a whole draft comes back, anything else starts afresh", async () => {
  const draft = withRows((await loadNewPopup(h.ctx())).draft);
  const typed = {
    ...draft,
    title: "Slice night",
    flavours: [{ slug: "", name: "Pandan", stock: "8" }, ...draft.flavours],
  };
  assert.deepEqual(keptDraft(JSON.parse(JSON.stringify(typed))), typed);
  assert.equal(keptDraft(null), null);
  assert.equal(keptDraft("not a draft"), null);
  assert.equal(keptDraft({ ...typed, title: 3 }), null);
  const { access: _, ...older } = typed;
  assert.equal(keptDraft(older)?.access, "everyone", "typed before there was a choice");
  assert.equal(keptDraft({ ...typed, notes: [{ icon: "slice" }] }), null);
});

// ---- Saving as she types, and publishing what is on the screen ----

test("autosave: a draft is stored as typed, and each save carries on from the last", async () => {
  const popup = await createPopup("popup-02", {}, { publish: false });
  const first = await autosavePopup(h.ctx(), form(editForm(popup, { title: "One", base: popup.updatedAt })));
  assert.ok("saved" in first);
  assert.equal((await popupOf("popup-02")).title, "One");
  assert.equal(first.saved.updatedAt, (await popupOf("popup-02")).updatedAt, "the base for the next save");
  const later = new Date(Date.now() + MIN);
  const second = await autosavePopup(
    h.ctx(later),
    form(editForm(popup, { title: "Two", base: first.saved.updatedAt })),
  );
  assert.ok("saved" in second);
  assert.equal((await popupOf("popup-02")).title, "Two");
});

test("autosave: a stale tab can't overwrite, and a save whose answer was lost isn't a conflict", async () => {
  const popup = await createPopup("popup-02", {}, { publish: false });
  const base = { base: popup.updatedAt, wasStartsAt: popup.startsAt, wasCutoffAt: popup.cutoffAt ?? "" };
  const mine = editForm(popup, { ...base, editor: "editor-1" });
  const later = (/** @type {number} */ n) => h.ctx(new Date(Date.now() + n * MIN));

  // She moves the date a week, and the answer never comes. The editor still shows the old cut-off and version.
  const date = new Date(Date.parse(`${mine.date}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const first = await autosavePopup(h.ctx(), form({ ...mine, title: "One", date }));
  assert.ok("saved" in first);
  const typedOn = await autosavePopup(later(1), form({ ...mine, title: "Two", date }));
  assert.ok("saved" in typedOn, "typing on, then trying again, follows on from her own save");
  assert.equal(typedOn.saved.cutoffAt, first.saved.cutoffAt, "the cut-off still follows the date");
  assert.notEqual(typedOn.saved.cutoffAt, popup.cutoffAt);

  for (const other of [mine, { ...mine, editor: "editor" }, { ...mine, editor: "editor-2" }, { ...mine, editor: "" }]) {
    const old = { ...other, title: "Old tab" };
    if (other === mine)
      await autosavePopup(later(2), form(editForm(await popupOf("popup-02"), { editor: "editor-3" })));
    assert.match(editorRefusal(await autosavePopup(later(3), form(old))).error, /updated elsewhere/);
    editorRefusal(await savePopup(later(3), form(old)));
  }
  assert.equal((await popupOf("popup-02")).title, "Two");
});

test("kept typing is told from what's saved by what it says, not the order of its fields", async () => {
  const { draft } = await loadNewPopup(h.ctx());
  const kept = keptDraft(JSON.parse(JSON.stringify(withRows(draft))));
  assert.ok(kept);
  assert.equal(sameDraft(kept, withRows(draft)), true);
  assert.equal(sameDraft({ ...kept, title: "Typed" }, withRows(draft)), false);
});

test("autosave: only a draft, only what can be stored, and the cut-off follows the date", async () => {
  const live = await createPopup("popup-02");
  assert.match(
    editorRefusal(await autosavePopup(h.ctx(), form(editForm(live, { title: "X" })))).error,
    /updated elsewhere/,
  );
  assert.equal((await popupOf("popup-02")).title, live.title);
  assert.match(editorRefusal(await autosavePopup(h.ctx(), form({ id: "popup-99" }))).error, /deleted/);

  const draft = await createPopup("popup-03", {}, { publish: false });
  const empty = editorRefusal(await autosavePopup(h.ctx(), form(editForm(draft, { title: "" }))));
  assert.deepEqual([empty.field, empty.error], ["title", "Enter a title."]);
  const saved = await autosavePopup(h.ctx(), form(editForm(draft)));
  assert.ok("saved" in saved);
  assert.equal(saved.saved.cutoffAt, (await popupOf("popup-03")).cutoffAt);
  assert.ok(saved.saved.cutoffAt?.includes("T20:00"), "8pm the evening before");
});

test("publish: what is on the screen is what goes up, or nothing is stored", async () => {
  const popup = await createPopup("popup-02", {}, { publish: false });
  const base = popup.updatedAt;
  const passed = { cutoffDate: "2020-01-01", cutoffTime: "20:00" };
  const refused = refusal(await publishPopup(h.ctx(), form(editForm(popup, { title: "Typed", base, ...passed }))));
  assert.equal(refused.field, "cutoff");
  assert.deepEqual(await popupOf("popup-02"), popup, "so her next autosave still carries on from it");
  assert.equal(refusal(await publishPopup(h.ctx(), form(editForm(popup, { venue: "", base })))).field, "venue");

  landed(await publishPopup(h.ctx(), form(editForm(popup, { title: "Typed", base }))));
  const up = await popupOf("popup-02");
  assert.deepEqual([up.status, up.title], ["published", "Typed"]);
  const other = refusal(await publishPopup(h.ctx(), form(editForm(popup, { title: "Other tab", base }))));
  assert.match(other.error, /updated elsewhere/);
  assert.equal((await popupOf("popup-02")).title, "Typed");
});

test("before publishing: what must be done is told apart from what's worth a look", async () => {
  const draft = withRows((await loadNewPopup(h.ctx())).draft);
  const list = (/** @type {Partial<import("../app/lib/popup-form.js").PopupDraft>} */ over) => {
    const d = { ...draft, ...over };
    return beforePublishing(d, summarise(valuesOfDraft(d, { isNew: false, published: false, saved: null }), NOW));
  };
  const blank = list({});
  assert.deepEqual(
    blank.filter((t) => t.must).map((t) => t.field),
    ["title", "venue", "area", "date"],
  );
  const whole = {
    access: "everyone",
    title: "T",
    venue: "V",
    area: "A",
    date: "2027-01-09",
    start: "15:00",
    end: "18:00",
    flavours: [{ slug: "", name: "Mango", stock: "8" }],
  };
  assert.deepEqual(
    list(whole).map((t) => [t.field, t.must]),
    [
      ["cover", false],
      ["opens", false],
    ],
  );
  assert.deepEqual(
    list({ ...whole, cutoffDate: "2020-01-01", cutoffTime: "12:00" })
      .filter((t) => t.must)
      .map((t) => t.field),
    ["cutoff"],
    "as publishing would refuse",
  );
  const waitlist = { title: "Pop-up №2", phase: /** @type {const} */ ("open"), closesAt: "2027-01-05T23:59:00+08:00" };
  const opening = (/** @type {Partial<import("../app/lib/popup-form.js").PopupDraft>} */ over) => {
    const d = { ...draft, ...whole, cover: "poster_next", ...over };
    const sum = summarise(valuesOfDraft(d, { isNew: false, published: false, saved: null }), NOW);
    return beforePublishing(d, sum, waitlist).map((t) => [t.field, t.must]);
  };
  assert.deepEqual(opening({}), [["opens", true]], "would open before the waitlist closes");
  assert.deepEqual(opening({ opensDate: "2027-01-07", opensTime: "20:00", earlyHours: "48" }), []);
  assert.deepEqual(opening({ opensDate: "2027-01-07", opensTime: "20:00", earlyHours: "0" }), [["earlyHours", false]]);
  const invited = { access: "invited", opensDate: "2027-01-04", opensTime: "20:00" };
  assert.deepEqual(opening(invited), [], "people can be invited while others still join");
  assert.deepEqual(
    list({ ...whole, cover: "poster_next", access: "invited" }).map((t) => [t.field, t.must]),
    [
      ["access", false],
      ["opens", false],
    ],
    "with no waitlist there may be nobody to invite",
  );
  assert.equal(movesTheDay({ ...draft, ...whole }, { ...draft, ...whole, title: "New name" }), false);
  assert.equal(movesTheDay({ ...draft, ...whole }, { ...draft, ...whole, venue: "Elsewhere" }), true);
});

test("a pop-up's page says which waitlist invites to it", async () => {
  await createPopup("popup-02");
  assert.equal((await page("popup-02")).waitlist, null);
  await h.db.prepare("UPDATE waitlists SET popup_id = 'popup-02'").run();
  const linked = await page("popup-02");
  assert.equal(linked.waitlist?.id, "waitlist-01");
  assert.equal(linked.waitlist?.total, 0);
  assert.equal(linked.editor?.waitlist?.url, "/waitlist", "the preview shows Join the waitlist");
});
