// Customers in the admin (worker/admin/customers.js): one person put together from their orders, passes, requests,
// waitlist signups and priority-list entries, against a real Postgres.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadCustomer, loadCustomers } from "../worker/admin/customers.js";
import { listCustomers } from "../worker/db/customers.js";
import { searchOrders } from "../worker/db/orders.js";
import { insertPriorityEntry } from "../worker/db/priority.js";
import { insertRequest } from "../worker/db/requests.js";
import { insertWaitlist } from "../worker/db/waitlist.js";
import { emailKey } from "../worker/domain/popup.js";
import { adminHarness } from "./support/admin.js";

const at = (/** @type {number} */ day) => `2026-11-${String(day).padStart(2, "0")}T04:00:00.000Z`;

/** @param {ReturnType<typeof adminHarness>} h @param {Record<string, unknown>} o */
async function order(h, o) {
  const row = {
    access_key: "k",
    kind: "menu",
    status: "paid",
    name: "Mia Tan",
    email: "mia@example.com",
    phone: "+60123456789",
    note: "",
    pickup_date: "2026-11-20",
    pickup_slot: "11-13",
    cakes: 1,
    total_sen: 48000,
    created_at: at(1),
    updated_at: at(1),
    ...o,
  };
  const keys = Object.keys(row);
  await h.db
    .prepare(`INSERT INTO orders (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`)
    .bind(.../** @type {(string | number | null)[]} */ (Object.values(row)))
    .run();
}

/** @param {ReturnType<typeof adminHarness>} h @param {string} id @param {{ name: string, email: string, phone: string, day: number }} e */
async function signup(h, id, e) {
  await h.db
    .prepare(
      `INSERT INTO waitlist_entries (id, waitlist_id, code, access_key, name, email, email_key, phone, been, slices, created_at, updated_at)
       VALUES (?, 'waitlist-09', ?, 'k', ?, ?, ?, ?, 'new', 1, ?, ?)`,
    )
    .bind(id, id, e.name, e.email, emailKey(e.email), e.phone, at(e.day), at(e.day))
    .run();
}

/** @param {ReturnType<typeof adminHarness>} h */
async function withWaitlist(h) {
  const f = { title: "Pop-up №9", opensAt: at(1), closesAt: at(28), popupId: null, flavours: [] };
  await insertWaitlist(h.db, "waitlist-09", f, new Date(at(1)));
}

const request = (/** @type {Record<string, string>} */ r) => ({
  id: "REQ-ABC234",
  name: "Mia Tan",
  email: "mia@example.com",
  phone: "+60123456789",
  wantedDate: "2026-12-20",
  servings: "",
  flavour: "",
  design: "A dinosaur",
  budget: "",
  createdAt: at(3),
  ...r,
});

test("one person is every record with their email, however it was typed", async () => {
  const h = adminHarness();
  await withWaitlist(h);
  await order(h, { id: "BIC-AAAAAA", email: "Mia.Tan@gmail.com" });
  await order(h, { id: "BIC-BBBBBB", email: "miatan+cake@gmail.com", created_at: at(2), total_sen: 30000 });
  await order(h, { id: "BIC-CCCCCC", email: "miatan@gmail.com", status: "expired", created_at: at(4) });
  await insertRequest(h.db, request({ email: "miatan@googlemail.com" }));
  await signup(h, "11111111-aaaa", { name: "Mia T", email: "miatan@gmail.com", phone: "+60123456789", day: 5 });
  await insertPriorityEntry(
    h.db,
    { name: "Mia", phone: "+60123456789", email: "", note: "front row" },
    new Date(at(6)),
  );
  await order(h, { id: "BIC-DDDDDD", name: "Ben", email: "ben@example.com", phone: "+60199999999", created_at: at(1) });

  const v = await loadCustomers(h.ctx(), {});
  assert.equal(v.total, 2, "Mia once, Ben once");
  const mia = v.customers[0];
  assert.equal(mia.summary, "2 cake orders, RM780, 1 request, waitlist, priority list", "an unpaid order isn't one");
  assert.equal(v.customers[1].name, "Ben");

  for (const id of ["BIC-AAAAAA", "REQ-ABC234", "11111111-aaaa", mia.id]) {
    const p = await loadCustomer(h.ctx(), id);
    assert.equal(p?.deeds.length, 6, `the same person from ${id}`);
    assert.equal(p?.cakes, 2);
    assert.equal(p?.spentSen, 78000);
    assert.equal(p?.email, "miatan+cake@gmail.com", "the latest record they paid for");
    assert.equal(p?.onPriorityList, true);
  }
  const p = await loadCustomer(h.ctx(), "BIC-AAAAAA");
  assert.deepEqual(
    p?.deeds.map((d) => d.href.split("/")[2]),
    ["priority", "waitlist", "orders", "requests", "orders", "orders"],
    "newest first",
  );
  assert.equal(p?.deeds[0].note, "front row");
});

test("a phone typed with someone's email doesn't replace the one they paid with", async () => {
  const h = adminHarness();
  await withWaitlist(h);
  await order(h, { id: "BIC-AAAAAA" });
  const typed = { name: "Not Mia", phone: "+60198765432" };
  await insertRequest(h.db, request(typed));
  await order(h, { id: "BIC-BBBBBB", ...typed, status: "expired", created_at: at(4) });
  await signup(h, "11111111-aaaa", { ...typed, email: "mia@example.com", day: 5 });
  const p = await loadCustomer(h.ctx(), "REQ-ABC234");
  assert.deepEqual([p?.name, p?.phone, p?.otherPhones], ["Mia Tan", "+60123456789", ["+60198765432"]]);
  assert.deepEqual(p?.confirmed, { name: "Mia Tan", phone: "+60123456789" });
  const [listed] = (await loadCustomers(h.ctx(), {})).customers;
  assert.deepEqual([listed.name, listed.phone], ["Mia Tan", "+60123456789"]);

  await h.db.prepare("UPDATE waitlist_entries SET confirmed_at = ?").bind(at(6)).run();
  const confirmed = await loadCustomer(h.ctx(), "BIC-AAAAAA");
  assert.deepEqual([confirmed?.phone, confirmed?.otherPhones], ["+60198765432", []], "confirmed by email, and newer");
});

test("a shared phone doesn't make two people one, but is pointed out", async () => {
  const h = adminHarness();
  await order(h, { id: "BIC-AAAAAA" });
  await order(h, { id: "BIC-BBBBBB", name: "Dad Tan", email: "dad@example.com", created_at: at(2) });
  assert.equal((await loadCustomers(h.ctx(), {})).total, 2);
  const mia = await loadCustomer(h.ctx(), "BIC-AAAAAA");
  assert.deepEqual(mia?.samePhone, [{ id: "BIC-BBBBBB", name: "Dad Tan" }]);
  assert.equal(mia?.deeds.length, 1);
});

test("a phone on the priority list belongs to the one person who has paid or confirmed with it", async () => {
  const h = adminHarness();
  const phone = "+60111222333";
  await order(h, { id: "BIC-AAAAAA", email: "aunty@example.com", phone, created_at: at(1) });
  await order(h, { id: "BIC-BBBBBB", email: "typed@example.com", phone, status: "expired", created_at: at(5) });
  const id = await insertPriorityEntry(h.db, { name: "Aunty", phone, email: "", note: "" }, new Date(at(6)));
  const listed = async () =>
    (await listCustomers(h.db, { filter: "all", query: "", limit: 50, offset: 0 })).customers
      .map((c) => [c.email, c.priority])
      .sort();
  assert.deepEqual(await listed(), [
    ["aunty@example.com", true],
    ["typed@example.com", false],
  ]);
  assert.equal((await loadCustomer(h.ctx(), id))?.email, "aunty@example.com", "her page agrees with the list");
  assert.equal((await loadCustomer(h.ctx(), "BIC-BBBBBB"))?.onPriorityList, false);

  await h.db.prepare("UPDATE orders SET status = 'collected', paid_at = created_at WHERE id = 'BIC-BBBBBB'").run();
  assert.deepEqual(await listed(), [
    ["", true],
    ["aunty@example.com", false],
    ["typed@example.com", false],
  ]);
  assert.equal((await loadCustomer(h.ctx(), id))?.email, "", "two people's phone is neither's");
});

test("someone known only by phone has a page, and removed details belong to nobody", async () => {
  const h = adminHarness();
  const id = await insertPriorityEntry(h.db, { name: "Aunty", phone: "+60111222333", email: "", note: "" }, new Date());
  await order(h, { id: "BIC-AAAAAA", name: "", email: "", phone: "", redacted_at: at(9) });
  await order(h, { id: "BIC-BBBBBB", name: "", email: "", phone: "", redacted_at: at(9) });
  const v = await loadCustomers(h.ctx(), {});
  assert.deepEqual(
    v.customers.map((p) => p.name),
    ["Aunty"],
  );
  const aunty = await loadCustomer(h.ctx(), id);
  assert.equal(aunty?.deeds.length, 1);
  assert.deepEqual(aunty?.samePhone, []);
  assert.equal(await loadCustomer(h.ctx(), "BIC-AAAAAA"), null);
  assert.equal(await loadCustomer(h.ctx(), "nope'; --"), null);
});

test("search finds a name, an address longer than a LIKE pattern may be, and a phone typed the local way", async () => {
  const h = adminHarness();
  const long = "a.very.long.address.for.a.very.long.company.name@subdomain.example.com";
  await order(h, { id: "BIC-AAAAAA", name: "100% Mia_Tan", email: long });
  await order(h, { id: "BIC-BBBBBB", name: "Ben", email: "ben@example.com", phone: "+60199999999" });
  const found = async (/** @type {string} */ q) =>
    (await loadCustomers(h.ctx(), { q })).customers.map((p) => p.id).join();
  assert.equal(await found("mia_t"), "BIC-AAAAAA");
  assert.equal(await found("100%"), "BIC-AAAAAA", "% is a character, not a wildcard");
  assert.equal(await found(long.toUpperCase()), "BIC-AAAAAA");
  assert.equal(await found("012-345 6789"), "BIC-AAAAAA");
  assert.equal(await found("nobody"), "");
  assert.equal((await searchOrders(h.db, long, 10)).length, 1, "and so does the orders search");
});

test("filters and pages: regulars bought twice, and a waitlist signup is on a waitlist", async () => {
  const h = adminHarness();
  await withWaitlist(h);
  for (let i = 0; i < 55; i++)
    await order(h, {
      id: `BIC-X${String(i).padStart(5, "0")}`,
      email: `p${i}@example.com`,
      phone: `+6017000${1000 + i}`,
    });
  await order(h, { id: "BIC-YYYYYY", email: "p1@example.com", phone: "+60170001001" });
  await signup(h, "22222222-bbbb", { name: "Wen", email: "wen@example.com", phone: "+60180000000", day: 9 });
  const first = await loadCustomers(h.ctx(), {});
  assert.deepEqual([first.total, first.customers.length, first.pages], [56, 50, 2]);
  const second = await loadCustomers(h.ctx(), { page: "2" });
  assert.deepEqual([second.customers.length, second.page], [6, 2]);
  const seen = new Set([...first.customers, ...second.customers].map((p) => p.email));
  assert.equal(seen.size, 56, "nobody twice across pages");
  assert.equal((await loadCustomers(h.ctx(), { show: "regulars" })).total, 1);
  const waiting = await loadCustomers(h.ctx(), { show: "waitlist" });
  assert.deepEqual(
    waiting.customers.map((p) => p.summary),
    ["Waitlist"],
  );
  assert.equal((await loadCustomers(h.ctx(), { show: "constructor", page: "-4" })).total, 56);
});

test("a cancelled order that was paid says a refund is owed until it's made", async () => {
  const h = adminHarness();
  await order(h, { id: "BIC-AAAAAA", status: "cancelled", paid_at: at(1) });
  const pill = async () => (await loadCustomer(h.ctx(), "BIC-AAAAAA"))?.deeds[0].pill?.label;
  assert.equal(await pill(), "Refund owed");
  await h.db.prepare("UPDATE orders SET refunded_at = '2026-11-03T00:00:00.000Z'").run();
  assert.equal(await pill(), "Cancelled");
  assert.equal((await loadCustomer(h.ctx(), "BIC-AAAAAA"))?.spentSen, 0);
});

test("the database reads an address as emailKey does", async () => {
  const h = adminHarness();
  for (const email of [
    "Mia.Tan+cake@Gmail.com",
    "mia.tan@googlemail.com",
    "mia.tan+x+y@example.com",
    " plain@example.com ",
    "+odd@gmail.com",
  ]) {
    const row = await h.db.prepare("SELECT person_key(?) AS k").bind(email).first();
    assert.equal(row?.k, emailKey(email), email);
  }
  assert.equal((await h.db.prepare("SELECT person_key('') AS k").first())?.k, null, "a blanked address is nobody's");
});
