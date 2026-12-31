// Customers' accounts in the admin (worker/admin/accounts.js): who uses theirs, why someone can't sign in, and what
// Marina can change, against a real Postgres. tests/accounts.test.js has the customer's side.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { BUSY_GAP_MS, CODE_TRIES, CODE_TTL_MS, issueCode, SESSION_TTL_MS } from "../worker/account/session.js";
import { saveCustomerDetails, signOutCustomer, stopCustomerUpdates } from "../worker/admin/accounts.js";
import { loadCustomer, loadCustomers } from "../worker/admin/customers.js";
import { detailsOf, extendSession, insertSession, saveDetails, tryCode } from "../worker/db/accounts.js";
import { addOccasion } from "../worker/db/occasions.js";
import { insertPriorityEntry } from "../worker/db/priority.js";
import { insertRequest } from "../worker/db/requests.js";
import { insertWaitlist, joinWaitlist } from "../worker/db/waitlist.js";
import { emailKey } from "../worker/domain/popup.js";
import { FORM_LIMITS } from "../worker/notify.js";
import { ADMIN, adminHarness, form, landed } from "./support/admin.js";

const DAY = 24 * 60 * 60_000;
const NOW = new Date("2026-12-29T04:00:00.000Z");
const ago = (/** @type {number} */ days) => new Date(NOW.getTime() - days * DAY).toISOString();
const MIA = { email: "mia@example.com", emailKey: "mia@example.com" };

/** @typedef {ReturnType<typeof adminHarness>} Harness */

/** Sign someone in on a device, as the right code does. @param {Harness} h @param {string} device @param {number} days  Ago. */
const signIn = (h, device, days, who = MIA) =>
  insertSession(
    h.db,
    { ...who, idHash: device, expiresAt: new Date(NOW.getTime() - days * DAY + SESSION_TTL_MS).toISOString() },
    ago(days),
  );

/** @param {Harness} h */
const request = (h, over = {}) =>
  insertRequest(h.db, {
    id: "REQ-ABC234",
    name: "Mia Tan",
    email: "Mia+cake@example.com",
    phone: "+60123456789",
    wantedDate: "2027-01-20",
    servings: "",
    flavour: "",
    design: "A dinosaur",
    budget: "",
    createdAt: ago(20),
    ...over,
  });

/** @param {Harness} h @param {string} id */
async function customer(h, id) {
  const found = await loadCustomer(h.ctx(NOW), id);
  assert.ok(found, id);
  return found;
}

test("a customer's page says whether they have signed in, when they were last here, and on how many devices", async () => {
  const h = adminHarness();
  await request(h);
  const before = (await customer(h, "REQ-ABC234")).account;
  assert.deepEqual([before?.firstSeen, before?.lastSeen, before?.devices], [null, null, 0]);

  await signIn(h, "phone", 10);
  await signIn(h, "laptop", 5);
  await signIn(h, "old", 200);
  await extendSession(
    h.db,
    { ...MIA, idHash: "phone", expiresAt: new Date(NOW.getTime() + SESSION_TTL_MS).toISOString() },
    ago(1),
  );
  const after = (await customer(h, "REQ-ABC234")).account;
  assert.equal(after?.devices, 2, "one whose sign-in has run out isn't signed in");
  assert.equal(after?.lastSeen, "28 December 2026");
  assert.equal(after?.firstSeen, "19 December 2026");
});

test("someone who has only signed in has a page of their own, whose address holds no email", async () => {
  const h = adminHarness();
  await signIn(h, "phone", 3);
  const { customers, total } = await loadCustomers(h.ctx(NOW), {});
  assert.equal(total, 1);
  assert.equal(customers[0].summary, "Only an account so far");
  assert.match(customers[0].id, /^[0-9a-f-]{36}$/);
  const page = await customer(h, customers[0].id);
  assert.deepEqual([page.name, page.email, page.phone, page.deeds], ["", MIA.email, "", []]);

  await saveDetails(h.db, { ...MIA, name: "Mia", phone: "+60123456789", updates: true }, ago(2));
  assert.equal((await customer(h, customers[0].id)).name, "Mia");
  assert.equal((await loadCustomers(h.ctx(NOW), { q: "012-345 6789" })).total, 1, "and is found by what they saved");
});

test("the list of people who use their account puts the last visit first, with how much accounts are used", async () => {
  const h = adminHarness();
  await request(h);
  await signIn(h, "phone", 40);
  await signIn(h, "tablet", 2, { email: "ben@example.com", emailKey: "ben@example.com" });
  await request(h, { id: "REQ-NOBODY", email: "never@example.com" });
  const v = await loadCustomers(h.ctx(NOW), { show: "accounts" });
  assert.deepEqual(
    v.customers.map((p) => [p.email, p.here]),
    [
      ["ben@example.com", "Last here 27 December 2026"],
      [MIA.email, "Last here 19 November 2026"],
    ],
  );
  assert.deepEqual(v.use, { ever: 2, lately: 1, days: 30, codes: 0, codesMax: FORM_LIMITS.account_code.total });
  const everyone = await loadCustomers(h.ctx(NOW), {});
  assert.deepEqual([everyone.total, everyone.use], [3, null]);
});

test("what became of a sign-in code: waiting, run out, typed wrong too often, or used", async () => {
  const h = adminHarness();
  await request(h);
  const code = async (/** @type {number} */ ms) =>
    (await loadCustomer(h.ctx(new Date(NOW.getTime() + ms)), "REQ-ABC234"))?.account?.code;
  assert.equal(await code(0), null, "never asked for one");
  await issueCode(h.db, MIA.email, NOW, { clientKey: null });
  assert.match((await code(1000)) ?? "", /haven't used it yet\. It works until 12:15 pm.* They can ask for another at/);
  assert.doesNotMatch(
    (await code(BUSY_GAP_MS)) ?? "",
    /another/,
    "once they can ask again there's nothing to wait for",
  );
  assert.match((await code(CODE_TTL_MS)) ?? "", /didn't use it in time/);
  assert.equal(await code(DAY), null, "yesterday's is no news");
  const row = await h.db.prepare("SELECT id_hash, code_hash FROM account_codes").first();
  const attempt = (/** @type {string} */ hash) =>
    tryCode(h.db, String(row?.id_hash), hash, NOW.toISOString(), CODE_TRIES);
  for (let i = 0; i < CODE_TRIES; i++) await attempt("wrong");
  assert.match((await code(1000)) ?? "", /typed it wrong 5 times/);
  await h.db.prepare("UPDATE account_codes SET tries = 0").run();
  await attempt(String(row?.code_hash));
  assert.equal(await code(1000), null, "they're in");
});

test("putting a name or phone right fills in their next order, says who did it, and leaves the email choice alone", async () => {
  const h = adminHarness();
  await insertWaitlist(
    h.db,
    "waitlist-09",
    { title: "Pop-up №9", opensAt: ago(30), closesAt: ago(-30), popupId: null, flavours: [] },
    new Date(ago(30)),
  );
  const joined = await joinWaitlist(
    h.db,
    "waitlist-09",
    {
      ...MIA,
      name: "Mai Tan",
      phone: "+60123456780",
      been: "new",
      flavours: [],
      slices: 1,
      why: "",
      source: "",
      updates: true,
      ref: "",
      landing: "",
    },
    null,
    new Date(ago(9)),
  );
  const id = joined?.id ?? "";
  await h.db.prepare("UPDATE waitlist_entries SET confirmed_at = ?").bind(ago(8)).run();
  const save = (/** @type {Record<string, string>} */ f) => saveCustomerDetails(h.ctx(NOW), form({ id, ...f }));
  assert.deepEqual(await save({ name: "", phone: "012 345 6789" }), { error: "Add their name.", field: "name" });
  assert.equal(Reflect.get(await save({ name: "Mia Tan", phone: "123" }), "field"), "phone");
  assert.equal((await customer(h, id)).name, "Mai Tan", "a refused form saves nothing");

  const to = landed(await save({ name: "Mia Tan", phone: "012 345 6789" }));
  assert.deepEqual([to.pathname, to.searchParams.get("m")], [`/admin/customers/${id}`, "saved"]);
  assert.deepEqual(await detailsOf(h.db, MIA.emailKey), { name: "Mia Tan", phone: "+60123456789", updates: true });
  const page = await customer(h, id);
  assert.deepEqual([page.name, page.phone], ["Mia Tan", "+60123456789"]);
  assert.equal(page.account?.saved, `Saved 29 December 2026 by ${ADMIN}.`);
  assert.equal(page.account?.lastSeen, null, "Marina saving isn't them signing in");
  const listed = await loadCustomers(h.ctx(NOW), {});
  assert.deepEqual([listed.total, listed.customers[0].name, listed.customers[0].id], [1, "Mia Tan", id]);
  assert.equal((await loadCustomers(h.ctx(NOW), { show: "accounts" })).total, 0);

  assert.equal(landed(await stopCustomerUpdates(h.ctx(NOW), form({ id }))).searchParams.get("m"), "updates_stopped");
  assert.deepEqual(await detailsOf(h.db, MIA.emailKey), { name: "Mia Tan", phone: "+60123456789", updates: false });

  await saveDetails(h.db, { ...MIA, name: "Mia T", phone: "+60123456789", updates: true }, NOW.toISOString());
  assert.equal((await customer(h, id)).account?.saved, "Saved 29 December 2026 by them.");
  assert.equal((await customer(h, id)).updates, true, "only they can turn it back on");
});

test("signing someone out ends every device of theirs and nobody else's", async () => {
  const h = adminHarness();
  await request(h);
  await signIn(h, "phone", 1);
  await signIn(h, "laptop", 1);
  await signIn(h, "ben", 1, { email: "ben@example.com", emailKey: "ben@example.com" });
  landed(await signOutCustomer(h.ctx(NOW), form({ id: "REQ-ABC234" })));
  const { results } = await h.db.prepare("SELECT id_hash FROM account_sessions").all();
  assert.deepEqual(
    results.map((r) => r.id_hash),
    ["ben"],
  );
  const { account } = await customer(h, "REQ-ABC234");
  assert.deepEqual([account?.devices, account?.lastSeen], [0, "28 December 2026"], "they still used it");
});

test("an action on a customer who is gone, or has no email, changes nothing", async () => {
  const h = adminHarness();
  const aunty = await insertPriorityEntry(h.db, { name: "Aunty", phone: "+60111222333", email: "", note: "" }, NOW);
  assert.equal((await customer(h, aunty)).account, null);
  for (const act of [saveCustomerDetails, stopCustomerUpdates, signOutCustomer])
    for (const id of [aunty, "nope'; --", ""])
      assert.ok("error" in (await act(h.ctx(NOW), form({ id, name: "X", phone: "0123456789" }))), id);
  assert.equal((await h.db.prepare("SELECT COUNT(*) AS n FROM account_profiles").first())?.n, 0);
});

test("dates to remember show without the key to their reminder's link", async () => {
  const h = adminHarness();
  await signIn(h, "phone", 1);
  await addOccasion(h.db, { ...MIA, label: "Mum's birthday", month: 5, day: 3, own: false }, NOW);
  const [{ id }] = (await loadCustomers(h.ctx(NOW), {})).customers;
  const { account } = await customer(h, id);
  assert.deepEqual(account?.dates, [{ label: "Mum's birthday", day: "3 May" }]);
});

test("the database keeps the person key on orders and requests, whatever writes them", async () => {
  const h = adminHarness();
  await request(h, { email: "Mia.Tan+x@googlemail.com" });
  const key = async () => (await h.db.prepare("SELECT email_key FROM custom_requests").first())?.email_key;
  assert.equal(await key(), emailKey("miatan@gmail.com"));
  await h.db.prepare("UPDATE custom_requests SET email_key = 'someone@else.com'").run();
  assert.equal(await key(), "miatan@gmail.com");
  await h.db.prepare("UPDATE custom_requests SET email = ''").run();
  assert.equal(await key(), null);
});

test("0008 keys the records from before it, and lists everyone who had signed in", async () => {
  const pg = await PGlite.create();
  const folder = new URL("../postgres/", import.meta.url);
  const files = readdirSync(folder).sort();
  const run = async (/** @type {string[]} */ names) => {
    for (const name of names) await pg.exec(readFileSync(new URL(name, folder), "utf8"));
  };
  const at = files.indexOf("0008_accounts_in_admin.sql");
  await run(files.slice(0, at));
  await pg.exec(`
    INSERT INTO orders (id, access_key, status, name, email, phone, pickup_date, pickup_slot, cakes, total_sen, created_at, updated_at)
      VALUES ('old', 'k', 'collected', 'M', 'Mia.Tan@gmail.com', '1', '2026-12-01', '', 1, 100, '2026-11-01T00:00:00.000Z', 'x'),
        ('blank', 'k', 'expired', '', '', '', '2026-12-01', '', 1, 100, '2026-11-01T00:00:00.000Z', 'x');
    INSERT INTO custom_requests (id, status, name, email, phone, wanted_date, servings, flavour, design, budget, created_at)
      VALUES ('r', 'new', 'M', 'miatan+a@gmail.com', '1', '', '', '', '', '', '2026-11-02T00:00:00.000Z');
    INSERT INTO account_sessions (id_hash, email, email_key, expires_at)
      VALUES ('s1', 'miatan@gmail.com', 'miatan@gmail.com', '2027-06-18T01:02:03.000Z');
    INSERT INTO account_profiles (email_key, email, name, phone, updated_at)
      VALUES ('miatan@gmail.com', 'miatan@gmail.com', 'Mia', '1', '2026-12-18T00:00:00.000Z');`);
  await run([files[at]]);
  const keys = await pg.query(
    "SELECT id, email_key FROM orders UNION ALL SELECT id, email_key FROM custom_requests ORDER BY id",
  );
  assert.deepEqual(keys.rows, [
    { id: "blank", email_key: null },
    { id: "old", email_key: "miatan@gmail.com" },
    { id: "r", email_key: "miatan@gmail.com" },
  ]);
  const accounts = await pg.query("SELECT email_key, created_at, seen_at FROM accounts");
  assert.deepEqual(accounts.rows, [
    { email_key: "miatan@gmail.com", created_at: "2026-12-18T00:00:00.000Z", seen_at: "2026-12-20T01:02:03.000Z" },
  ]);
});
