// The days customers save: the yearly dates, saving and removing them, the reminder's timing, and birthday points.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { pointsFor } from "../site/js/shop/points.js";
import { accountRoutes } from "../worker/account/public.js";
import { sendOccasionReminders } from "../worker/account/reminders.js";
import { addOccasion, birthdayOf, occasionsOf, removeOccasion } from "../worker/db/occasions.js";
import { getOrder, insertOrderIfRoom } from "../worker/db/orders.js";
import { getSettings, saveSettings } from "../worker/db/settings.js";
import { addDays, todayInMalaysia } from "../worker/domain/dates.js";
import { isYearDay, nextOn, reminderDays } from "../worker/domain/occasions.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { orderApi } from "../worker/orders/routes.js";
import { removePersonalData } from "../worker/retention.js";
import { sha256Hex } from "../worker/security/secrets.js";
import { shopRoutes } from "../worker/shop/routes.js";
import { adminHarness, ORIGIN } from "./support/admin.js";

const WHO = "aisha@example.com";
const DAY = 24 * 60 * 60_000;
console.log = () => {};
/** 11am in Malaysia. @param {string} date */
const morning = (date) => new Date(`${date}T11:00:00+08:00`);

/** @type {ReturnType<typeof adminHarness>} */
let h;
/** @type {{ to: string, subject: string, text: string }[]} */
let emails;
beforeEach(async () => {
  h = adminHarness();
  emails = [];
  Object.assign(h.env, {
    DEV: "0",
    MAIL_FROM: "orders@bakedinchelsea.com",
    EMAIL: { send: async (/** @type {(typeof emails)[number]} */ mail) => void emails.push(mail) },
  });
  await saveSettings(h.db, {
    ...DEFAULT_SETTINGS,
    cakeOrders: "open",
    points: { ...DEFAULT_SETTINGS.points, on: true },
  });
});

const save = (over = {}, on = "2027-01-01") =>
  addOccasion(
    h.db,
    { label: "Mum's birthday", month: 3, day: 12, own: false, email: WHO, emailKey: WHO, ...over },
    morning(on),
  );
const remind = (/** @type {string} */ date) => sendOccasionReminders(h.env, morning(date));

test("a day comes round every year, and 29 February is kept on the 28th in the years without one", () => {
  const leap = { month: 2, day: 29 };
  assert.equal(nextOn({ month: 3, day: 12 }, "2027-03-12"), "2027-03-12");
  assert.equal(nextOn({ month: 3, day: 12 }, "2027-03-13"), "2028-03-12");
  assert.equal(nextOn(leap, "2027-01-01"), "2027-02-28");
  assert.equal(nextOn(leap, "2027-03-01"), "2028-02-29");
  assert.equal(isYearDay(leap), true);
  for (const bad of [
    { month: 2, day: 30 },
    { month: 4, day: 31 },
    { month: 13, day: 1 },
    { month: Number.NaN, day: 1 },
  ])
    assert.equal(isYearDay(bad), false, JSON.stringify(bad));
  const on = (/** @type {string} */ today) =>
    reminderDays(today, 3)
      .filter((d) => d.month === 2 && d.day === 29)
      .map((d) => d.date);
  assert.deepEqual(on("2027-02-20"), ["2027-02-28"]);
  assert.deepEqual(on("2028-02-20"), ["2028-02-29"]);
});

test("the reminder goes two weeks before, once a year, in the daytime, with a way to stop it", async () => {
  await save();
  await remind("2027-02-25");
  assert.equal(emails.length, 0, "fifteen days before is too soon");
  await sendOccasionReminders(h.env, new Date("2027-02-26T03:00:00+08:00"));
  assert.equal(emails.length, 0, "not at night");
  await remind("2027-02-26");
  await remind("2027-02-26");
  await remind("2027-03-01");
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, WHO);
  assert.equal(emails[0].subject, "Mum's birthday: Friday 12 March");
  assert.match(emails[0].text, /3 days' notice/);
  assert.match(emails[0].text, /\/account\/dates\/stop\/[\w-]{43}/);
  await remind("2028-02-27");
  assert.equal(emails.length, 2, "and again the next year");
});

test("a run that was missed catches up, until it is too late to order", async () => {
  await save();
  await save({ label: "Anniversary", day: 20 });
  await remind("2027-03-08");
  assert.deepEqual(
    emails.map((m) => m.subject),
    ["Mum's birthday: Friday 12 March", "Anniversary: Saturday 20 March"],
  );
  await save({ label: "Late", day: 12 });
  emails.length = 0;
  await remind("2027-03-09");
  assert.equal(emails.length, 0, "three days' notice has gone");
});

test("nobody is reminded of a day they've just saved, or already have a cake for, or while there are no cakes", async () => {
  await save({}, "2027-03-01");
  await remind("2027-03-02");
  assert.equal(emails.length, 0, "just saved");
  await save({ email: "b@example.com", emailKey: "b@example.com" });
  const ordered = {
    id: "BIC-AAAAAA",
    accessKey: "key",
    kind: /** @type {const} */ ("menu"),
    name: "B",
    email: "b@example.com",
    phone: "+60123456789",
    note: "",
    pickupDate: "2027-03-11",
    pickupSlot: "11-13",
    pickupSlotLabel: "",
    cakes: 1,
    totalSen: 30000,
    holdUntil: "2027-03-02T00:00:00.000Z",
    requestId: null,
    clientKey: null,
    lines: [],
  };
  assert.ok(await insertOrderIfRoom(h.db, ordered, 5, morning("2027-02-01"), "customer"));
  await h.db.prepare("UPDATE orders SET status = 'paid'").run();
  await remind("2027-03-02");
  assert.equal(emails.length, 0, "has a cake");
  await h.db.prepare("UPDATE orders SET status = 'cancelled'").run();
  const settings = await getSettings(h.db);
  await saveSettings(h.db, { ...settings, cakeOrders: "soon" });
  await remind("2027-03-02");
  assert.equal(emails.length, 0, "not open for orders");
  await saveSettings(h.db, settings);
  await remind("2027-03-02");
  assert.equal(emails.length, 1);
});

test("a reminder that fails is tried again later, not every run", async () => {
  await save();
  const { send } = h.env.EMAIL;
  h.env.EMAIL.send = async () => {
    throw new Error("down");
  };
  await remind("2027-02-26");
  h.env.EMAIL.send = send;
  await sendOccasionReminders(h.env, new Date(morning("2027-02-26").getTime() + 60 * 60_000));
  assert.equal(emails.length, 1);
});

// ---- The page ----

const ctx = { waitUntil() {}, passThroughOnException() {} };
async function signedIn(email = WHO) {
  await h.db
    .prepare("INSERT INTO account_sessions (id_hash, email, email_key, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(`secret-${email}`), email, email, new Date(Date.now() + 179 * DAY).toISOString())
    .run();
  return `${h.env.DEV === "1" ? "" : "__Host-"}bic_account=secret-${email}`;
}
/** @param {string} path @param {{ cookie?: string, form?: Record<string, string>, origin?: string }} [o] */
async function visit(path, { cookie = "", form, origin = ORIGIN } = {}) {
  const url = new URL(path, ORIGIN);
  const init = form
    ? { method: "POST", body: new URLSearchParams(form), headers: { cookie, origin } }
    : { headers: { cookie } };
  const response = await accountRoutes(new Request(url, init), h.env, ctx, url);
  assert.ok(response, path);
  return { status: response.status, location: response.headers.get("location"), body: await response.text() };
}

test("someone signed in saves days and removes them, and nobody else can", async () => {
  const cookie = await signedIn();
  const add = (/** @type {Record<string, string>} */ form) => visit("/account/dates", { cookie, form });
  assert.equal((await add({ label: "Mum’s <b>birthday</b>", day: "12", month: "3" })).location, "/account/dates?saved");
  const page = (await visit("/account/dates", { cookie })).body;
  assert.match(page, /Mum’s &lt;b&gt;birthday/);
  assert.match(page, /12 March/);
  assert.match((await visit("/account", { cookie })).body, /Dates to remember/);

  for (const form of [
    { label: "", day: "1", month: "1" },
    { label: "x", day: "31", month: "4" },
    { label: "x", day: "", month: "" },
  ])
    assert.equal((await add(form)).status, 400, JSON.stringify(form));
  assert.equal((await add({ own: "1", label: "", day: "5", month: "6" })).status, 303);
  const twice = await add({ own: "1", label: "", day: "6", month: "7" });
  assert.match(twice.body, /already saved/);
  for (let day = 1; day <= 8; day++)
    assert.equal((await add({ label: `Day ${day}`, day: `${day}`, month: "1" })).status, 303);
  assert.match((await add({ label: "Eleventh", day: "9", month: "1" })).body, /up to 10 dates/);
  assert.equal((await add({ label: "Day 8", day: "8", month: "1" })).status, 303, "already saved, so not one too many");

  const [first] = (await occasionsOf(h.db, WHO)).filter((o) => o.month === 3);
  const eve = await signedIn("eve@example.com");
  await visit("/account/dates/remove", { cookie: eve, form: { id: first.id } });
  await visit("/account/dates/remove", { form: { id: first.id } });
  assert.equal((await occasionsOf(h.db, WHO)).length, 10);
  await visit("/account/dates/remove", { cookie, form: { id: first.id } });
  assert.equal((await occasionsOf(h.db, WHO)).length, 9);
});

test("a day sent twice, by a double tap, is saved once and says it's saved", async () => {
  const cookie = await signedIn();
  const mum = { label: "Mum’s birthday", day: "12", month: "3" };
  const own = { own: "1", label: "", day: "5", month: "6" };
  for (const form of [mum, own]) {
    const taps = await Promise.all([1, 2].map(() => visit("/account/dates", { cookie, form })));
    assert.deepEqual(
      taps.map((t) => t.location),
      ["/account/dates?saved", "/account/dates?saved"],
    );
  }
  await visit("/account/dates", { cookie, form: { ...mum, day: "13" } });
  assert.deepEqual(
    (await occasionsOf(h.db, WHO)).map((o) => [o.label, o.day]),
    [
      ["Mum’s birthday", 12],
      ["Mum’s birthday", 13],
      ["My birthday", 5],
    ],
  );
});

test("the link in a reminder stops it without signing in, but only once its button is pressed", async () => {
  await save();
  await remind("2027-02-26");
  const link = /https?:\/\/\S+(\/account\/dates\/stop\/[\w-]+)/.exec(emails[0].text)?.[1] ?? "";
  assert.match((await visit(link)).body, /Stop this reminder\?/);
  assert.equal((await occasionsOf(h.db, WHO)).length, 1, "a mail app opening the link changes nothing");
  assert.equal((await visit(link, { form: {}, origin: "https://evil.example" })).status, 403);
  assert.match((await visit(link, { form: {} })).body, /We won’t remind you again/);
  assert.equal((await occasionsOf(h.db, WHO)).length, 0);
  assert.equal(await h.db.prepare("SELECT COUNT(*) AS n FROM notifications").first("n"), 0);
  assert.match((await visit(link)).body, /We won’t remind you again/);
});

// ---- Birthday points ----

test("a cake collected in the birthday month earns double, once the birthday has been saved for 30 days", async () => {
  const rules = { ...DEFAULT_SETTINGS.points, on: true };
  await save({ own: true, label: "My birthday", month: 2, day: 20 }, "2027-01-10");
  const birthday = await birthdayOf(h.db, WHO);
  assert.deepEqual(birthday, { month: 2, from: "2027-02-09" });
  const earn = (/** @type {string} */ date, over = {}) =>
    pointsFor(
      { lines: [{ slug: "mango", qty: 1, unitPriceSen: 30000 }], paidSen: 30000, date, birthday },
      { ...rules, ...over },
    );
  assert.deepEqual(
    ["2027-02-08", "2027-02-09", "2027-02-28", "2027-03-01", "2028-02-01", ""].map((d) => earn(d)),
    [300, 600, 600, 300, 600, 300],
  );
  assert.equal(earn("2027-02-20", { doubleBirthday: false }), 300);
  assert.equal(earn("2027-02-20", { doubleCakes: ["mango"], doubleDays: [6] }), 600, "never more than double");
  assert.equal(await birthdayOf(h.db, "b@example.com"), null);
});

test("removing a birthday and saving another month doesn't move the double points for a year", async () => {
  const own = (/** @type {number} */ month, /** @type {string} */ on) =>
    save({ own: true, label: "My birthday", month, day: 1 }, on);
  const remove = async (/** @type {string} */ on) => {
    const [one] = await occasionsOf(h.db, WHO);
    await removeOccasion(h.db, one.id, morning(on));
  };
  await own(2, "2027-01-01");
  assert.deepEqual(await birthdayOf(h.db, WHO), { month: 2, from: "2027-01-31" });
  await remove("2027-03-01");
  assert.equal(await birthdayOf(h.db, WHO), null);
  await own(6, "2027-03-02");
  assert.deepEqual(await birthdayOf(h.db, WHO), { month: 6, from: "2028-02-29" });
  await remove("2027-03-03");
  await own(2, "2027-03-04");
  assert.deepEqual(await birthdayOf(h.db, WHO), { month: 2, from: "2027-01-31" }, "the same month loses nothing");
  await remove("2028-04-01");
  await removePersonalData(h.db, morning("2028-04-02"));
  assert.equal(await h.db.prepare("SELECT COUNT(*) AS n FROM removed_birthdays").first("n"), 1);
  await removePersonalData(h.db, morning("2029-04-10"));
  assert.equal(await h.db.prepare("SELECT COUNT(*) AS n FROM removed_birthdays").first("n"), 0, "kept for a year");
});

test("checkout gives the birthday's double points only to whoever is signed in as that person", async () => {
  h.env.DEV = "1"; // A stand-in for CHIP.
  const today = todayInMalaysia(new Date());
  const month = Number(addDays(today, 10).slice(5, 7));
  await save({ own: true, label: "My birthday", month, day: 1 }, addDays(today, -60));
  const url = new URL("/api/days", ORIGIN);
  const { days } = await (await orderApi(new Request(url), h.env, ctx, url)).json();
  const pickupDate = days.find(
    (/** @type {{ status: string, date: string }} */ d) => d.status === "open" && Number(d.date.slice(5, 7)) === month,
  ).date;
  /** @param {string} cookie @param {string} email @param {string} ip */
  const earned = async (cookie, email, ip) => {
    const to = new URL("/api/orders", ORIGIN);
    const body = JSON.stringify({
      lines: [{ slug: "black-forest", size: "9in", qty: 1 }],
      pickupDate,
      pickupSlot: "11-13",
      name: "Aisha",
      email,
      phone: "012-345 6789",
      note: "",
    });
    const init = { method: "POST", body, headers: { origin: ORIGIN, cookie, "cf-connecting-ip": ip } };
    const answer = await (await orderApi(new Request(to, init), h.env, ctx, to)).json();
    return (await getOrder(h.db, answer.orderId))?.pointsEarn;
  };
  const cookie = await signedIn();
  assert.equal(await earned(cookie, WHO, "10.0.0.1"), 960);
  assert.equal(await earned("", WHO, "10.0.0.2"), 480, "typing someone's email doesn't show their birthday");
  assert.equal(await earned(cookie, "b@example.com", "10.0.0.3"), 480);
  const at = new URL("/checkout", ORIGIN);
  const page = await (await shopRoutes(new Request(at, { headers: { cookie } }), h.env, ctx, at))?.text();
  assert.match(page ?? "", /your birthday month/);
  await h.db
    .prepare("UPDATE occasions SET created_at = ?")
    .bind(new Date(Date.now() + 300 * DAY).toISOString())
    .run();
  const early = await (await shopRoutes(new Request(at, { headers: { cookie } }), h.env, ctx, at))?.text();
  assert.doesNotMatch(early ?? "", /your birthday month/, "no day that counts can be booked yet");
});

test("saved days go with the last of a person's records, not while they're signed in", async () => {
  await save();
  await remind("2027-02-26");
  const later = new Date("2028-06-01T00:00:00Z");
  await h.db
    .prepare(
      "INSERT INTO account_sessions (id_hash, email, email_key, expires_at) VALUES ('h', ?1, ?1, '2028-07-01T00:00:00.000Z')",
    )
    .bind(WHO)
    .run();
  assert.equal((await removePersonalData(h.db, later)).details, 0);
  await h.db.prepare("DELETE FROM account_sessions").run();
  assert.equal((await removePersonalData(h.db, later)).details, 1);
  assert.equal(await h.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'occasion'").first("n"), 0);
});
