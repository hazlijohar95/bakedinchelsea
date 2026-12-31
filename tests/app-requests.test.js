// Custom requests' loaders and actions: the list, a request's page, quoting and declining.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { CONFIRM_FIELD } from "../worker/admin/orders.js";
import {
  declineRequest,
  loadDayLoad,
  loadRequest,
  loadRequests,
  quoteFromDraft,
  quoteKey,
  quoteRequest,
} from "../worker/admin/requests.js";
import { setDayOverride } from "../worker/db/calendar.js";
import { getRequest, insertRequest } from "../worker/db/requests.js";
import { addDays, todayInMalaysia } from "../worker/domain/dates.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { removePersonalData } from "../worker/retention.js";
import { ADMIN, adminHarness, form, landed } from "./support/admin.js";

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

// In development, emails print instead of sending: keep them, to see who was emailed.
/** @type {string[]} */
let printed = [];
const realLog = console.log;
before(() => {
  console.log = (...args) => void printed.push(args.join(" "));
});
after(() => {
  console.log = realLog;
});

/** @param {ReturnType<typeof adminHarness>} h @param {string} id @param {Record<string, string>} [over] */
const request = (h, id, over = {}) =>
  insertRequest(h.db, {
    id,
    name: "Hana Yusof",
    email: "hana@example.com",
    phone: "+60122223333",
    wantedDate: "2027-03-20",
    servings: "20",
    flavour: "Chocolate",
    design: "Flowers",
    budget: "RM400",
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  });

const collectDay = () => {
  const day = new Date(Date.now() + 10 * DAY + 8 * HOUR);
  while (!DEFAULT_SETTINGS.pickupWeekdays.includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
};
/** @param {string} id */
const quoteForm = (id) =>
  saidYes({ id, amount: "420", pickupDate: collectDay(), pickupSlot: "11-13", description: "Chocolate floral" });

/** A quote she has already said yes to. @param {Record<string, string>} fields */
const saidYes = (fields) => form({ ...fields, [CONFIRM_FIELD]: quoteKey(form(fields)) });

/** The order a quote landed on. @param {import("./support/admin.js").ActionResult} result */
const orderOf = (result) => landed(result).pathname.match(/BIC-[A-Z0-9]{6}/)?.[0];

/** @param {ReturnType<typeof adminHarness>} h */
const orderCount = async (h) => (await h.db.prepare("SELECT COUNT(*) AS n FROM orders").first())?.n;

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

  /** @type {{ id: string, quote: object, actor: string }[]} */
  const quotes = [];
  const h = adminHarness({
    orders: {
      quote: async (_env, { requestId: id, ...quote }, { actor }) => {
        quotes.push({ id, quote, actor });
        return { ok: true, orderId: "BIC-QUOTE2" };
      },
    },
  });
  await request(h, "REQ-ABC234", { name: "Hana", wantedDate: "2026-12-20" });
  const sent = await quoteRequest(
    h.ctx(),
    saidYes({
      id: "REQ-ABC234",
      amount: "420",
      pickupDate: addDays(todayInMalaysia(new Date()), 5),
      pickupSlot: "11-13",
      description: "Chocolate floral",
    }),
  );
  assert.deepEqual(sent, { to: "/admin/orders/BIC-QUOTE2?m=quoted" });
  const rejected = await quoteRequest(
    h.ctx(),
    form({
      id: "REQ-ABC234",
      amount: "lots",
      pickupDate: "2026-12-20",
      pickupSlot: "11-13",
      description: "Chocolate floral",
    }),
  );
  assert.deepEqual(rejected, { error: "Enter the price, like 380 or 380.50.", field: "amount" });
  assert.equal(quotes.length, 1);
  assert.equal(quotes[0].actor, ADMIN);
  assert.equal(quotes[0].quote.totalSen, 42000);
  await declineRequest(h.ctx(), form({ id: "REQ-ABC234" }));
  assert.equal((await getRequest(h.db, "REQ-ABC234"))?.status, "declined");
});

test("a command's complaint about the amount lands beside the price box", async () => {
  const h = adminHarness({
    orders: {
      quote: async () => ({ ok: false, code: "invalid", error: "Enter an amount of at least RM1.", field: "totalSen" }),
    },
  });
  await request(h, "REQ-AMT234");
  assert.deepEqual(
    await quoteRequest(h.ctx(), saidYes({ ...Object.fromEntries(quoteForm("REQ-AMT234")), amount: "0.5" })),
    {
      error: "Enter an amount of at least RM1.",
      field: "amount",
    },
  );
});

test("a quote asks before it goes: the price, the day, and whether the day has room", async () => {
  const h = adminHarness();
  await request(h, "REQ-ASK234");
  const typed = {
    id: "REQ-ASK234",
    amount: "38",
    pickupDate: collectDay(),
    pickupSlot: "11-13",
    description: "Floral",
  };
  const asked = await quoteRequest(h.ctx(), form(typed));
  assert.ok("error" in asked);
  assert.equal(asked.field, CONFIRM_FIELD);
  assert.match(asked.error, /^Send Hana Yusof a quote for RM38, collecting .+, 11am–1pm\?$/);
  assert.equal(await orderCount(h), 0, "nothing is sent yet");

  const yes = quoteKey(form(typed));
  const repriced = await quoteRequest(h.ctx(), form({ ...typed, amount: "380", [CONFIRM_FIELD]: yes }));
  assert.match("error" in repriced ? repriced.error : "", /RM380/, "her yes was to the other price");

  await setDayOverride(h.db, typed.pickupDate, 0, "Family wedding");
  const closed = await quoteRequest(h.ctx(), form(typed));
  assert.match(
    "error" in closed ? closed.error : "",
    /is closed \(Family wedding\)\. Quoting it adds 1 cake anyway\.$/,
  );
  landed(await quoteRequest(h.ctx(), saidYes(typed)));
  assert.equal(await orderCount(h), 1);
});

test("an unknown request is not found, and acting on one goes to its page", async () => {
  const h = adminHarness();
  assert.equal(await loadRequest(h.ctx(), "REQ-NOPE22"), null);
  assert.deepEqual(await quoteRequest(h.ctx(), quoteForm("REQ-NOPE22")), { to: "/admin/requests/REQ-NOPE22" });
  assert.deepEqual(await declineRequest(h.ctx(), form({ id: "REQ-NOPE22" })), { to: "/admin/requests/REQ-NOPE22" });
});

test("requests: a declined request can still be quoted", async () => {
  const h = adminHarness();
  await request(h, "REQ-DEC234");
  await declineRequest(h.ctx(), form({ id: "REQ-DEC234" }));
  const page = await loadRequest(h.ctx(), "REQ-DEC234");
  assert.equal(page?.state, "declined");
  assert.equal(page?.canQuote, true, "the page offers Send a quote");
  assert.equal(page?.again, false);
  printed = [];
  const sent = await quoteRequest(h.ctx(), quoteForm("REQ-DEC234"));
  await h.settled();
  assert.match(landed(sent).pathname + landed(sent).search, /^\/admin\/orders\/BIC-[A-Z0-9]{6}\?m=quoted$/);
  assert.equal((await getRequest(h.db, "REQ-DEC234"))?.status, "quoted");
  assert.ok(
    printed.some((p) => p.includes("[email] to hana@example.com")),
    "the customer has the quote",
  );
});

test("requests: a quote that lapsed unpaid says so and can be sent again as it was", async () => {
  const h = adminHarness();
  await request(h, "REQ-LAP234");
  const orderId = orderOf(await quoteRequest(h.ctx(), quoteForm("REQ-LAP234")));
  assert.ok(orderId);
  let list = await loadRequests(h.ctx());
  assert.equal(list.answered.find((r) => r.id === "REQ-LAP234")?.state, "waiting");
  let page = await loadRequest(h.ctx(), "REQ-LAP234");
  assert.equal(page?.canQuote, false, "no quote form while it waits for payment");
  assert.match(page?.quote?.what ?? "", /^Waiting for payment until /);

  await h.db.prepare("UPDATE orders SET status = 'expired' WHERE id = ?").bind(orderId).run();
  page = await loadRequest(h.ctx(), "REQ-LAP234");
  assert.equal(page?.state, "lapsed");
  assert.equal(page?.canQuote, true);
  assert.equal(page?.again, true, "the button says Send the quote again");
  assert.equal(page?.draft.amount, "420", "last time's price is filled in");
  assert.equal(page?.draft.pickupDate, collectDay());
  assert.equal(page?.draft.description, "Chocolate floral");
  list = await loadRequests(h.ctx());
  assert.equal(list.toQuote.find((r) => r.id === "REQ-LAP234")?.state, "lapsed");
  const second = orderOf(await quoteRequest(h.ctx(), quoteForm("REQ-LAP234")));
  assert.ok(second && second !== orderId, "a new order, a new payment link");
});

test("requests: the list and the page say when a quote was paid, with a link to the order", async () => {
  const h = adminHarness();
  await request(h, "REQ-PAY234");
  const askedOn = async (/** @type {number} */ days) => {
    const at = new Date(Date.now() - days * 24 * 60 * 60_000).toISOString();
    await h.db.prepare("UPDATE custom_requests SET created_at = ? WHERE id = 'REQ-PAY234'").bind(at).run();
    return (await loadRequests(h.ctx())).toQuote[0]?.asked;
  };
  assert.deepEqual([await askedOn(0), await askedOn(1), await askedOn(3)], ["today", "yesterday", "3 days ago"]);
  const orderId = orderOf(await quoteRequest(h.ctx(), quoteForm("REQ-PAY234")));
  await h.db
    .prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), orderId)
    .run();
  assert.equal((await loadRequests(h.ctx())).answered.find((r) => r.id === "REQ-PAY234")?.state, "paid");
  const page = await loadRequest(h.ctx(), "REQ-PAY234");
  assert.match(page?.quote?.text ?? "", /^RM420(\.00)? for Chocolate floral/);
  assert.equal(page?.quote?.orderId, orderId);
  assert.equal(page?.quote?.what, "Paid. The order is in your list.");
  assert.deepEqual(await quoteRequest(h.ctx(), quoteForm("REQ-PAY234")), { to: "/admin/requests/REQ-PAY234" });
  assert.equal(await orderCount(h), 1, "a paid quote can't be quoted twice");
});

test("requests: declining says so only when it declined, and offers a message to send", async () => {
  const h = adminHarness();
  await request(h, "REQ-NO2345");
  assert.deepEqual(await declineRequest(h.ctx(), form({ id: "REQ-NO2345" })), {
    to: "/admin/requests/REQ-NO2345?m=declined",
  });
  assert.deepEqual(await declineRequest(h.ctx(), form({ id: "REQ-NO2345" })), { to: "/admin/requests/REQ-NO2345" });
  const page = await loadRequest(h.ctx(), "REQ-NO2345");
  assert.equal(page?.canDecline, false);
  assert.match(page?.decline?.whatsapp ?? "", /^https:\/\/wa\.me\/60122223333\?text=Hi%20Hana[^%]*(?:%20[^%]+)*%2C/);
  assert.match(page?.decline?.email ?? "", /^mailto:hana@example\.com\?subject=Your%20cake%20request&body=Hi%20Hana/);
});

test("requests: to quote, soonest wanted date first, with a passed date flagged", async () => {
  const h = adminHarness();
  await request(h, "REQ-LATE22", { name: "Later", wantedDate: "2027-06-01" });
  await request(h, "REQ-SOON22", { name: "Sooner", wantedDate: "2027-01-10" });
  await request(h, "REQ-PAST22", { name: "Missed", wantedDate: "2026-01-02" });
  await request(h, "REQ-WORD22", { name: "Whenever", wantedDate: "sometime in spring" });
  const list = await loadRequests(h.ctx(new Date("2026-12-18T04:00:00.000Z")));
  assert.deepEqual(
    list.toQuote.map((r) => [r.name, r.passed]),
    [
      ["Missed", true],
      ["Sooner", false],
      ["Later", false],
      ["Whenever", false],
    ],
  );
  assert.equal(list.toQuote[1].wanted, "Sun 10 Jan");
  assert.equal(list.toQuote[3].wanted, "sometime in spring", "a date that isn't one is shown as written");
  assert.deepEqual(list.answered, []);
});

test("requests: however many arrive, every one waiting for a quote can be reached", async () => {
  const h = adminHarness();
  await request(h, "REQ-REAL22", { name: "Hana", wantedDate: "2027-05-01", createdAt: "2026-11-01T00:00:00.000Z" });
  await request(h, "REQ-GONE22", { name: "Declined" });
  await declineRequest(h.ctx(), form({ id: "REQ-GONE22" }));
  await h.db
    .prepare(
      `INSERT INTO custom_requests (id, status, name, email, phone, wanted_date, servings, flavour, design, budget, created_at)
       SELECT 'REQ-F' || n, 'new', 'Flood', 'f@example.com', '+60100000000', '2027-01-01', '', '', '', '', '2026-12-02T00:00:00.000Z'
       FROM generate_series(1, 120) n`,
    )
    .run();
  const first = await loadRequests(h.ctx());
  assert.deepEqual([first.toQuote.length, first.moreToQuote], [50, true]);
  assert.deepEqual([first.answered.map((r) => r.name), first.moreAnswered], [["Declined"], false], "listed apart");
  const last = await loadRequests(h.ctx(), { quote: "3" });
  assert.deepEqual([last.toQuote.length, last.moreToQuote], [21, false]);
  assert.equal(last.toQuote.at(-1)?.name, "Hana");
  assert.equal(last.answered.length, 1, "each list keeps its own page");
  assert.equal((await loadRequests(h.ctx(), { quote: "nonsense" })).at.quote, 1);
});

test("requests: the quote form shows what is booked on the collection day, and follows the date she picks", async () => {
  const h = adminHarness();
  await request(h, "REQ-DAY234", { wantedDate: collectDay() });
  for (const [i, cakes] of [2, 1].entries())
    await h.db
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes, total_sen, created_at, updated_at)
         VALUES (?, 'k', 'menu', 'paid', 'X', 'x@example.com', '', '', ?, '11-13', ?, 1000, ?, ?)`,
      )
      .bind(`BIC-DAY22${i + 2}`, collectDay(), cakes, new Date().toISOString(), new Date().toISOString())
      .run();
  assert.match((await loadRequest(h.ctx(), "REQ-DAY234"))?.dayHint ?? "", /^Booked that day: 3 cakes/);
  const other = new Date(Date.now() + 11 * DAY + 8 * HOUR).toISOString().slice(0, 10);
  const checked = await loadDayLoad(h.ctx(), other);
  assert.match(checked.hint ?? "", /^Booked that day: 0 cakes/);
  assert.equal(checked.load?.booked, 0);
  const yesterday = addDays(todayInMalaysia(new Date()), -1);
  assert.equal((await loadDayLoad(h.ctx(), yesterday)).hint, "That day has passed. Pick one from today.");
  assert.deepEqual(await loadDayLoad(h.ctx(), ""), { load: null, hint: undefined });
});

test("a blanked custom request still loads, and can't be quoted", async () => {
  const h = adminHarness();
  const now = new Date();
  await request(h, "REQ-OLD234", {
    wantedDate: "2025-01-20",
    createdAt: new Date(now.getTime() - 400 * DAY).toISOString(),
  });
  await removePersonalData(h.db, now);
  const blank = await getRequest(h.db, "REQ-OLD234");
  assert.equal(blank?.email, "", "the retention job blanked it");
  assert.ok((await loadRequests(h.ctx())).toQuote.some((r) => r.id === "REQ-OLD234"));
  const page = await loadRequest(h.ctx(), "REQ-OLD234");
  assert.ok(page);
  assert.equal(page.decline, null);
  const refused = await quoteRequest(h.ctx(), quoteForm("REQ-OLD234"));
  assert.ok("error" in refused, "the quote is refused on the form");
  assert.equal(await orderCount(h), 0);
});
