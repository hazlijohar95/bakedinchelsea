// The email to everyone who asked to hear about later pop-ups: who gets it, once each, by Resend, and how they stop it.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { accountRoutes } from "../worker/account/public.js";
import { startUpdates } from "../worker/db/accounts.js";
import { insertPassIfRoom } from "../worker/db/passes.js";
import { deleteDraft, insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { insertPriorityEntry } from "../worker/db/priority.js";
import { getSettings, saveSettings } from "../worker/db/settings.js";
import { insertWaitlist } from "../worker/db/waitlist.js";
import { emailKey } from "../worker/domain/popup.js";
import { email } from "../worker/notify.js";
import { loadPopupEmails, saveNote, sendNews, sendTest } from "../worker/popups/emails.js";
import { sendPopupNews } from "../worker/popups/news.js";
import { removePersonalData } from "../worker/retention.js";
import { ADMIN, adminHarness, form, ORIGIN } from "./support/admin.js";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const realFetch = globalThis.fetch;
console.log = () => {};
console.error = () => {};

/** @type {ReturnType<typeof adminHarness>} */
let h;
/**
 * What Resend was asked to send.
 * @type {{ key: string | null, auth: string | null, mail: { from: string, to: string[], reply_to: string, subject: string,
 *   html: string, text: string, headers: Record<string, string> } }[]}
 */
let sent;
/** How Resend answers for an address: a status, or "down" for no answer. @type {(to: string) => number | "down"} */
let answer;

beforeEach(async () => {
  sent = [];
  answer = () => 200;
  h = adminHarness({
    env: { DEV: "0", NEWS_FROM: "hello@bakedinchelsea.com", RESEND_API_KEY: "re_test", REPLY_TO: "marina@example.com" },
  });
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "https://api.resend.com/emails");
    const mail = JSON.parse(String(init?.body));
    const status = answer(mail.to[0]);
    if (status === "down") throw new TypeError("fetch failed");
    const headers = new Headers(init?.headers);
    if (status === 200) sent.push({ key: headers.get("idempotency-key"), auth: headers.get("authorization"), mail });
    return Response.json({ id: "x" }, { status });
  };
  await saveSettings(h.db, {
    ...(await getSettings(h.db)),
    receiptDetails: "Chelsea Sdn Bhd (123)\n1 Test Street, KL",
  });
  await popup("popup-02");
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const myt = (/** @type {number} */ t) => `${new Date(t + 8 * HOUR).toISOString().slice(0, 16)}:00+08:00`;

/** A pop-up in three days. @param {string} id */
async function popup(id, over = {}, publish = true) {
  const start = Date.now() + 3 * DAY;
  const fields = {
    title: "Pop-up №2",
    venue: "Paolo Paolo",
    area: "Kuala Lumpur",
    mapsQuery: "",
    startsAt: myt(start),
    endsAt: myt(start + 3 * HOUR),
    notes: [],
    partners: [],
    cover: "",
    priceSen: 3000,
    perPersonMax: 2,
    walkinReserve: 0,
    listReserve: 0,
    opensAt: null,
    cutoffAt: null,
    earlyHours: 0,
    windowMinutes: /** @type {const} */ (0),
    windowCapacity: 0,
    flavours: [{ slug: "mango", name: "Mango", stock: 6 }],
    ...over,
  };
  assert.ok(await insertPopup(h.db, id, fields, new Date()));
  if (publish) assert.ok(await setPopupStatus(h.db, id, ["draft"], "published", new Date()));
}

/** Someone with an account who ticked the box, or didn't. @param {string} email */
const profile = (email, updates = 1) =>
  h.db
    .prepare(
      "INSERT INTO account_profiles (email_key, email, name, phone, updates, updated_at) VALUES (?, ?, 'Aisha', '1', ?, ?)",
    )
    .bind(emailKey(email), email, updates, new Date().toISOString())
    .run();

/** A waitlist signup that ticked it. @param {string} email @param {string} waitlistId @param {boolean} confirmed */
const signup = (email, waitlistId, confirmed) =>
  h.db
    .prepare(
      `INSERT INTO waitlist_entries (id, waitlist_id, code, access_key, name, email, email_key, phone, been, slices,
         updates, confirmed_at, created_at, updated_at) VALUES (?1, ?2, ?1, 'k', 'Mei', ?3, ?4, '1', 'new', 1, 1, ?5, ?6, ?6)`,
    )
    .bind(
      crypto.randomUUID(),
      waitlistId,
      email,
      emailKey(email),
      confirmed ? "2026-01-01" : null,
      new Date().toISOString(),
    )
    .run();

/** @param {string} id @param {string | null} popupId */
const waitlist = (id, popupId) =>
  insertWaitlist(
    h.db,
    id,
    { title: id, opensAt: myt(Date.now() - DAY), closesAt: myt(Date.now() + DAY), popupId, flavours: [] },
    new Date(),
  );

const start = (id = "popup-02") => sendNews(h.ctx(), form({ id }));
const cron = (after = 0) => sendPopupNews(h.env, new Date(Date.now() + after));
const reached = () => sent.map((s) => s.mail.to[0]).sort();
const view = async (id = "popup-02") => {
  const v = await loadPopupEmails(h.ctx(), id);
  assert.ok(v);
  return v.news;
};

/** @param {string} url @param {RequestInit} [init] */
async function visit(url, init) {
  const at = new URL(url, ORIGIN);
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const response = await accountRoutes(new Request(at, init), h.env, ctx, at);
  assert.ok(response);
  return { status: response.status, body: await response.text() };
}

test("goes to everyone who agreed and won't hear another way, once each, and only after Marina says so", async () => {
  await waitlist("waitlist-01", null);
  await waitlist("waitlist-02", "popup-02");
  await profile("agreed@example.com");
  await profile("no@example.com", 0);
  await signup("confirmed@example.com", "waitlist-01", true);
  await signup("typed@example.com", "waitlist-01", false);
  await signup("onthisone@example.com", "waitlist-02", true);
  await profile("both.ways@gmail.com");
  await signup("bothways+cake@gmail.com", "waitlist-01", true);
  await profile("haspass@example.com");
  const now = new Date();
  const pass = {
    id: "BIC-AAAAAA",
    accessKey: "k",
    popupId: "popup-02",
    name: "P",
    email: "haspass@example.com",
    emailKey: "haspass@example.com",
    phone: "+60123456701",
    pickupDate: "2027-01-01",
    windowId: "any",
    lines: [{ slug: "mango", name: "Mango", qty: 1 }],
    slices: 1,
    unitPriceSen: 3000,
    holdUntil: new Date(now.getTime() + HOUR).toISOString(),
    clientKey: null,
  };
  assert.ok(await insertPassIfRoom(h.db, pass, now));

  await cron();
  assert.deepEqual(sent, [], "nothing goes before she presses");
  assert.deepEqual(await view(), { started: false, sent: 0, waiting: 3, failed: 0, blocked: null });
  assert.match(/** @type {{ to: string }} */ (await start()).to, /m=news_started/);
  await cron();
  await cron();
  assert.deepEqual(reached(), ["agreed@example.com", "both.ways@gmail.com", "confirmed@example.com"]);
  assert.equal((await view()).sent, 3);

  await profile("later@example.com");
  await cron();
  assert.equal(sent.at(-1)?.mail.to[0], "later@example.com", "someone who asks later hears too");
});

test("a place on the priority list counts as hearing only while the pop-up has early access", async () => {
  await profile("list@example.com");
  await insertPriorityEntry(h.db, { name: "L", phone: "", email: "list@example.com", note: "" }, new Date());
  assert.equal((await view()).waiting, 1);
  await popup("popup-03", { opensAt: myt(Date.now() + DAY), earlyHours: 24, title: "Pop-up №3" });
  assert.equal((await view("popup-03")).waiting, 0);
});

test("says who it's from, why they get it and who we are, with her words and a one-tap way to stop", async () => {
  await profile("agreed@example.com");
  await saveNote(h.ctx(), form({ id: "popup-02", audience: "news", note_news: "Six new cakes!" }));
  await start();
  await cron();
  const [{ mail, key, auth }] = sent;
  assert.equal(auth, "Bearer re_test");
  assert.match(key ?? "", /^popup_news\/[\w-]{36}~popup-02$/);
  assert.equal(mail.from, "Marina at Baked in Chelsea <hello@bakedinchelsea.com>");
  assert.equal(mail.reply_to, "marina@example.com");
  for (const words of [mail.html, mail.text])
    for (const part of ["Six new cakes!", "Chelsea Sdn Bhd (123)", "1 Test Street, KL", "You asked us to email you"])
      assert.ok(words.includes(part), part);
  const link = /<(.+)>/.exec(mail.headers["List-Unsubscribe"])?.[1] ?? "";
  assert.equal(mail.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.ok(mail.html.includes(link) && mail.text.includes(link));

  assert.match((await visit(link)).body, /Unsubscribe from pop-up emails\?/);
  await popup("popup-03");
  assert.equal((await view("popup-03")).waiting, 1, "opening the link changes nothing");
  assert.equal((await visit(link, { method: "POST", headers: { origin: "https://evil.example" } })).status, 403);
  // As a mail app's own button sends it: no origin, no cookie.
  const body = new URLSearchParams({ "List-Unsubscribe": "One-Click" });
  assert.equal((await visit(link, { method: "POST", body })).status, 200);
  assert.equal((await view("popup-03")).waiting, 0);
  assert.match((await visit(link)).body, /Unsubscribed from pop-up emails/);
});

test("an address Resend refuses waits; Resend being down stops the run and loses nobody", async () => {
  await profile("a@example.com");
  await profile("bad@example.com");
  await profile("c@example.com");
  await start();
  answer = (to) => (to.startsWith("bad") ? 422 : 200);
  await cron();
  assert.deepEqual(reached(), ["a@example.com", "c@example.com"]);
  assert.deepEqual(await view(), { started: true, sent: 2, waiting: 1, failed: 1, blocked: null });
  answer = () => 200;
  await cron();
  assert.equal(sent.length, 2, "not straight away");
  await cron(11 * 60_000);
  assert.equal(sent.length, 3);

  await profile("d@example.com");
  for (const down of /** @type {const} */ (["down", 429, 500, 401])) {
    answer = () => down;
    await assert.rejects(cron());
  }
  assert.equal((await view()).failed, 0, "it isn't the address's fault");
  answer = () => 200;
  await cron();
  assert.equal(sent.at(-1)?.mail.to[0], "d@example.com");
});

test("what stops it is said on the page, and refused by the button", async () => {
  assert.match((await view()).blocked?.why ?? "", /No subscribers to email/);
  await profile("agreed@example.com");
  await popup("popup-04", {}, false);
  assert.match((await view("popup-04")).blocked?.why ?? "", /Publish/);
  await saveSettings(h.db, { ...(await getSettings(h.db)), receiptDetails: "" });
  assert.equal((await view()).blocked?.settings, true);
  assert.match(/** @type {{ error: string }} */ (await start()).error, /registered name and address/);
  await cron();
  assert.deepEqual(sent, []);
});

test("a test goes to her alone, the way the real one goes", async () => {
  await profile("agreed@example.com");
  await sendTest(h.ctx(), form({ id: "popup-02", kind: "popup_news" }));
  assert.deepEqual(reached(), [ADMIN]);
  assert.match(sent[0].mail.subject, /^Test: /);
  assert.equal((await view()).sent, 0);
});

test("if it's cancelled, those told hear so once, but not whoever has stopped the emails", async () => {
  await profile("a@example.com");
  await profile("b@example.com");
  await start();
  await cron();
  await profile("untold@example.com");
  await h.db.prepare("UPDATE account_profiles SET updates = 0 WHERE email = 'b@example.com'").run();
  await setPopupStatus(h.db, "popup-02", ["published"], "cancelled", new Date());
  sent = [];
  await cron();
  await cron();
  assert.deepEqual(reached(), ["a@example.com"]);
  assert.match(sent[0].mail.subject, /is cancelled/);
});

test("a deleted draft's id starts afresh, and the record of these emails goes with the person's details", async () => {
  await profile("a@example.com");
  await start();
  await cron();
  await setPopupStatus(h.db, "popup-02", ["published"], "draft", new Date());
  assert.ok(await deleteDraft(h.db, "popup-02"));
  await popup("popup-02");
  assert.equal((await view()).started, false);

  await start();
  await cron();
  await removePersonalData(h.db, new Date());
  const rows = () =>
    h.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE recipient = 'a@example.com'").first("n");
  assert.equal(await rows(), 1, "kept while we hold their details");
  await h.db.prepare("DELETE FROM account_profiles").run();
  await removePersonalData(h.db, new Date());
  assert.equal(await rows(), 0);
  assert.equal(await h.db.prepare("SELECT COUNT(*) AS n FROM news_links").first("n"), 0);
});

test("the waitlist's emails and sign-in codes go by Resend too, an order's don't, and a busy Resend is asked again", async () => {
  const mail = { subject: "Your code", html: "<p>1</p>", text: "1" };
  /** @type {string[]} */
  const byCloudflare = [];
  const env = {
    ...h.env,
    MAIL_FROM: "orders@bakedinchelsea.com",
    EMAIL: { send: async (/** @type {{ to: string }} */ m) => void byCloudflare.push(m.to) },
  };
  let busy = 1;
  answer = () => (busy-- > 0 ? 429 : 200);
  assert.ok(await email(env, "waitlist_joined", "w1", "aisha@example.com", mail));
  assert.ok(await email(env, "account_code", "c1", "ben@example.com", mail));
  assert.ok(await email(env, "confirmed", "BIC-1", "cara@example.com", mail));
  assert.deepEqual(
    sent.map((m) => [m.mail.to[0], m.mail.from, m.mail.headers]),
    [
      ["aisha@example.com", "Baked in Chelsea <orders@bakedinchelsea.com>", undefined],
      ["ben@example.com", "Baked in Chelsea <orders@bakedinchelsea.com>", undefined],
    ],
  );
  assert.deepEqual(byCloudflare, ["cara@example.com"]);

  answer = () => 500;
  await assert.rejects(email(env, "account_code", "c2", "dina@example.com", mail));
  answer = () => 200;
  assert.ok(await email(env, "account_code", "c2", "dina@example.com", mail), "one that failed can go again");
});

test("someone who gave no name is greeted by the one on their signup, or by none", async () => {
  await waitlist("waitlist-01", null);
  const at = new Date().toISOString();
  await signup("mei@example.com", "waitlist-01", true);
  await startUpdates(h.db, { email: "mei@example.com", emailKey: "mei@example.com" }, at);
  await startUpdates(h.db, { email: "new@example.com", emailKey: "new@example.com" }, at);
  await start();
  await cron();
  const heading = Object.fromEntries(sent.map((s) => [s.mail.to[0], /another pop-up[^.]*\./i.exec(s.mail.text)?.[0]]));
  assert.match(heading["mei@example.com"] ?? "", /another pop-up, Mei\.$/i);
  assert.match(heading["new@example.com"] ?? "", /another pop-up\.$/i);
});
