// The admin app's priority list: the loaders and actions behind the list, its add form and an entry's page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { listPriority } from "../worker/db/priority.js";
import {
  addPriority,
  loadPriorityEntry,
  loadPriorityList,
  removePriority,
  savePriority,
} from "../worker/popups/priority.js";
import { adminHarness, form, landed } from "./support/admin.js";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const myt = (/** @type {number} */ t) => `${new Date(t + 8 * HOUR).toISOString().slice(0, 16)}:00+08:00`;

/** A published pop-up in three days. @param {ReturnType<typeof adminHarness>} h @param {string} id @param {Partial<import("../worker/domain/popup.js").PopupFields>} [over] */
async function nextPopup(h, id, over = {}) {
  const start = Math.ceil((Date.now() + 3 * DAY) / HOUR) * HOUR;
  const now = new Date(Date.now() - DAY);
  const fields = {
    title: "Pop-up №2",
    venue: "Paolo Paolo @ The Five",
    area: "Damansara Heights, Kuala Lumpur",
    mapsQuery: "",
    startsAt: myt(start),
    endsAt: myt(start + 3 * HOUR),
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
    windowMinutes: /** @type {0 | 15 | 20} */ (0),
    windowCapacity: 0,
    flavours: [{ slug: "black-forest", name: "Black Forest", stock: 6 }],
    ...over,
  };
  assert.ok(await insertPopup(h.db, id, fields, now));
  assert.ok(await setPopupStatus(h.db, id, ["draft"], "published", now));
}

/** @param {import("../worker/admin/app.js").ActionResult} result */
function refusal(result) {
  assert.ok("error" in result, `Expected a form error, got ${JSON.stringify(result)}`);
  return result;
}

test("Marina keeps the list in the admin: add, check, correct and remove", async () => {
  const h = adminHarness();
  await nextPopup(h, "popup-02");
  let list = await loadPriorityList(h.ctx());
  assert.deepEqual(list.entries, [], "Nobody on the list yet");
  assert.equal(list.next?.id, "popup-02");
  assert.equal(list.next?.earlyFrom, null, "warns that the next pop-up has no early window");

  const bad = refusal(await addPriority(h.ctx(), form({ name: "Ben", phone: "12", email: "" })));
  assert.deepEqual(bad, { error: "Enter a valid phone number, e.g. 012 345 6789.", field: "phone" });
  const none = refusal(await addPriority(h.ctx(), form({ name: "Ben", phone: "", email: "" })));
  assert.match(none.error, /Enter a phone number or an email/);
  assert.equal(refusal(await addPriority(h.ctx(), form({ name: "", phone: "0122222222" }))).field, "name");
  assert.equal(refusal(await addPriority(h.ctx(), form({ name: "Ben", email: "ben@" }))).field, "email");

  const added = landed(
    await addPriority(
      h.ctx(),
      form({ name: "Ben", phone: "012-222 2222", email: "Ben@Example.com", note: "Email unclear" }),
    ),
  );
  assert.equal(`${added.pathname}${added.search}${added.hash}`, "/admin/priority?m=priority_added#add");
  const [entry] = await listPriority(h.db, new Date());
  assert.deepEqual(
    { name: entry.name, phone: entry.phone, email: entry.email, note: entry.note, position: entry.position },
    { name: "Ben", phone: "+60122222222", email: "ben@example.com", note: "Email unclear", position: 1 },
  );
  list = await loadPriorityList(h.ctx());
  assert.deepEqual(
    list.entries.map((e) => `${e.position}. ${e.name}`),
    ["1. Ben"],
  );

  const page = await loadPriorityEntry(h.ctx(), entry.id);
  assert.equal(page?.name, "Ben");
  assert.equal(page?.usedBy, null, "Hasn't used their early access yet");
  assert.equal(await loadPriorityEntry(h.ctx(), "not-an-entry"), null);

  assert.equal(
    refusal(await savePriority(h.ctx(), form({ id: entry.id, name: "", phone: "0122222222" }))).field,
    "name",
  );
  const saved = landed(
    await savePriority(
      h.ctx(),
      form({ id: entry.id, name: "Ben Tan", phone: "0122222222", email: "ben@example.com", note: "" }),
    ),
  );
  assert.equal(`${saved.pathname}${saved.search}`, "/admin/priority?m=saved");
  assert.equal((await listPriority(h.db, new Date()))[0].name, "Ben Tan");

  const removed = landed(await removePriority(h.ctx(), form({ id: entry.id })));
  assert.equal(`${removed.pathname}${removed.search}`, "/admin/priority?m=priority_removed");
  assert.equal((await listPriority(h.db, new Date())).length, 0);
  assert.equal(
    landed(await savePriority(h.ctx(), form({ id: entry.id, name: "Ben", phone: "0122222222" }))).pathname,
    `/admin/priority/${entry.id}`,
    "a save for an entry removed meanwhile goes to its page, which says it's gone",
  );
});

test("adding someone again after an answer that never came keeps one entry, as last typed", async () => {
  const h = adminHarness();
  const id = crypto.randomUUID();
  const ben = { id, name: "Ben", phone: "0122222222", email: "", note: "" };
  await addPriority(h.ctx(), form(ben));
  landed(await addPriority(h.ctx(), form({ ...ben, name: "Ben Tan" })));
  await addPriority(h.ctx(), form({ ...ben, id: crypto.randomUUID(), name: "Ben's sister" }));
  assert.deepEqual(
    (await listPriority(h.db, new Date())).map((e) => `${e.position}. ${e.name}`),
    ["1. Ben Tan", "2. Ben's sister"],
    "two people may still share a phone",
  );
});

test("the list says when early access starts at the next pop-up, and skips a cancelled one", async () => {
  const h = adminHarness();
  assert.equal((await loadPriorityList(h.ctx())).next, null, "No pop-up is coming up");
  const opens = myt(Math.ceil((Date.now() + 2 * DAY) / HOUR) * HOUR);
  await nextPopup(h, "popup-02", { opensAt: opens, earlyHours: 24 });
  const { next } = await loadPriorityList(h.ctx());
  assert.deepEqual([next?.earlyUntil, next?.inviteOnly], [opens, false]);
  assert.equal(next?.earlyFrom && Date.parse(opens) - Date.parse(next.earlyFrom), 24 * HOUR);
  await h.db.prepare("UPDATE popups SET status = 'cancelled' WHERE id = 'popup-02'").run();
  assert.equal((await loadPriorityList(h.ctx())).next, null);
});
