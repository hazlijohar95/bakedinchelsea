// Customers' accounts end to end against a real Postgres: joining the waitlist opens one, the emailed code signs in and
// nothing else does, and the page shows each person their own waitlist, invitation, passes and receipts.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { localDb } from "../tools/local-db.mjs";
import { codeRoom } from "../worker/account/notify.js";
import { accountRoutes } from "../worker/account/public.js";
import {
  BUSY_AFTER,
  CODE_TRIES,
  CODE_TTL_MS,
  CODES_KEPT,
  CODES_PER_ADDRESS,
  CODES_PER_ADDRESS_AGAIN,
  CODES_PER_NETWORK,
  codeWait,
  issueCode,
  purgeSignIns,
  SESSION_TTL_MS,
} from "../worker/account/session.js";
import { listProducts } from "../worker/db/menu.js";
import { settleRefund } from "../worker/db/orders.js";
import { insertPopup, setPopupStatus } from "../worker/db/popups.js";
import { insertPriorityEntry } from "../worker/db/priority.js";
import { getSettings, saveSettings } from "../worker/db/settings.js";
import { currentWaitlist } from "../worker/db/waitlist.js";
import { emailKey, mailbox } from "../worker/domain/popup.js";
import { FORM_LIMITS } from "../worker/notify.js";
import { reconcilePayments } from "../worker/orders/jobs.js";
import { popupRoutes } from "../worker/popups/public.js";
import { shopRoutes } from "../worker/shop/routes.js";
import { waitlistRoutes } from "../worker/waitlist/public.js";

const ORIGIN = "https://bakedinchelsea.com";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const realFetch = globalThis.fetch;
console.log = () => {};

let env;
/** @type {{ to: string, subject: string, text: string }[]} */
let emails;
/** @type {Map<string, string>} */
let chip;
/** @type {Promise<unknown>[]} */
const pending = [];
const ctx = { waitUntil: (/** @type {Promise<unknown>} */ p) => void pending.push(p), passThroughOnException() {} };
const sql = () => env.DB;

beforeEach(() => {
  emails = [];
  chip = new Map();
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://api.telegram.org/")) return Response.json({ ok: true });
    if (url.endsWith("/purchases/") && init?.method === "POST") {
      const id = `purchase-${chip.size + 1}`;
      chip.set(id, "created");
      return Response.json({ id, checkout_url: `https://gate.chip-in.asia/p/${id}/` });
    }
    const get = url.match(/\/purchases\/([^/]+)\/$/);
    if (get) return Response.json({ status: chip.get(get[1]) ?? "created" });
    throw new Error(`unexpected fetch ${url}`);
  };
  env = {
    DB: localDb(),
    DEV: "0",
    SITE_URL: ORIGIN,
    MAIL_FROM: "orders@bakedinchelsea.com",
    ADMIN_EMAILS: "marina@example.com",
    CHIP_BRAND_ID: "brand",
    CHIP_SECRET_KEY: "sk_test",
    REPLY_TO: "",
    EMAIL: {
      async send(/** @type {{ to: string, subject: string, text: string }} */ mail) {
        emails.push(mail);
      },
    },
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

// ---- Helpers ----

const myt = (/** @type {number} */ t) => `${new Date(t + 8 * HOUR).toISOString().slice(0, 16)}:00+08:00`;

/** A browser: it keeps its cookies between requests. */
function browser() {
  /** @type {Map<string, string>} */
  const jar = new Map();
  /** @param {typeof accountRoutes} routes @param {string} path @param {RequestInit} [init] */
  const send = async (routes, path, init = {}) => {
    const url = new URL(path, ORIGIN);
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const request = new Request(url, { ...init, headers: { ...init.headers, cookie, "cf-connecting-ip": "10.0.0.1" } });
    const response = await routes(request, env, ctx, url);
    assert.ok(response, path);
    await Promise.all(pending.splice(0));
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
      if (/Max-Age=0/.test(line)) jar.delete(name);
      else jar.set(name, value);
    }
    const type = response.headers.get("content-type") ?? "";
    return {
      status: response.status,
      location: response.headers.get("location"),
      cookies: response.headers.getSetCookie(),
      body: type.includes("json") ? await response.json() : await response.text(),
    };
  };
  const post = (/** @type {typeof accountRoutes} */ routes, /** @type {string} */ path, /** @type {object} */ body) =>
    send(routes, path, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { origin: ORIGIN, "content-type": "application/json", accept: "application/json" },
    });
  return {
    jar,
    get: (/** @type {string} */ path) => send(accountRoutes, path),
    shop: (/** @type {string} */ path) => send(/** @type {typeof accountRoutes} */ (shopRoutes), path),
    waitlist: (/** @type {string} */ path) => send(/** @type {typeof accountRoutes} */ (waitlistRoutes), path),
    post: (/** @type {string} */ path, /** @type {object} */ body) => post(accountRoutes, path, body),
    form: (/** @type {string} */ path, /** @type {Record<string, string>} */ body) =>
      send(accountRoutes, path, { method: "POST", body: new URLSearchParams(body), headers: { origin: ORIGIN } }),
    join: (over = {}) =>
      post(waitlistRoutes, "/waitlist", {
        been: "popup",
        flavours: ["Black Forest"],
        slices: "2",
        source: "instagram",
        name: "Aisha Rahman",
        email: "aisha@example.com",
        phone: "012-345 6789",
        website: "",
        ...over,
      }),
    buy: (over = {}) =>
      post(popupRoutes, "/api/popup-orders", {
        popupId: "popup-02",
        lines: [{ slug: "black-forest", qty: 2 }],
        windowId: "any",
        name: "Aisha Rahman",
        email: "aisha@example.com",
        phone: "012-345 6789",
        ...over,
      }),
  };
}

/** The code in the last email. */
const lastCode = () => /^(\d{6}) is your/.exec(emails.at(-1)?.subject ?? "")?.[1] ?? "";
const wrongCode = () => (lastCode() === "111111" ? "222222" : "111111");

/** A browser signed in with this address. */
async function signedIn(email = "aisha@example.com") {
  const b = browser();
  await b.form("/account/sign-in", { email });
  assert.equal((await b.form("/account/code", { code: lastCode() })).location, "/account");
  return b;
}

/** Say on the account's page that the waitlist signup there is theirs. @param {ReturnType<typeof browser>} b */
async function itWasThem(b) {
  const page = (await b.get("/account")).body;
  const [, id] = /Confirm your signup[\s\S]*name="id" value="([^"]+)"/.exec(page) ?? [];
  assert.ok(id, "asks first");
  assert.equal((await b.form("/account/signup", { id })).status, 303);
}

const openWaitlist = (popupId = /** @type {string | null} */ (null), closesIn = 5 * DAY) =>
  sql()
    .prepare("UPDATE waitlists SET opens_at = ?, closes_at = ?, popup_id = ?, flavours = '[\"Black Forest\"]'")
    .bind(myt(Date.now() - 6 * DAY), myt(Date.now() + closesIn), popupId)
    .run();

/** A published pop-up, in early access unless `opensIn` says it has opened to everyone. */
async function popup({ opensIn = DAY, listReserve = 0, walkinReserve = 0, id = "popup-02" } = {}) {
  const start = Math.ceil(Date.now() / HOUR) * HOUR + 3 * DAY;
  const now = new Date(Date.now() - MIN);
  const fields = {
    title: "The secret pop-up",
    venue: "Paolo Paolo",
    area: "Kuala Lumpur",
    mapsQuery: "",
    startsAt: myt(start),
    endsAt: myt(start + 3 * HOUR),
    notes: [],
    partners: [],
    cover: "",
    priceSen: 3000,
    perPersonMax: 4,
    walkinReserve,
    listReserve,
    opensAt: myt(Date.now() + opensIn),
    cutoffAt: null,
    earlyHours: 48,
    windowMinutes: /** @type {0} */ (0),
    windowCapacity: 0,
    flavours: [{ slug: "black-forest", name: "Black Forest", stock: 6 }],
  };
  assert.ok(await insertPopup(env.DB, id, fields, now));
  assert.ok(await setPopupStatus(env.DB, id, ["draft"], "published", now));
}

const invite = async () => {
  const entry = await sql().prepare("SELECT * FROM waitlist_entries").first();
  await sql()
    .prepare(
      "INSERT INTO priority_list (id, position, name, phone, email, email_key, note, created_at, popup_id, waitlist_entry_id) VALUES ('invite-1', 0, ?, ?, ?, ?, '', ?, 'popup-02', ?)",
    )
    .bind(entry.name, entry.phone, entry.email, entry.email_key, new Date().toISOString(), entry.id)
    .run();
  return entry;
};

async function payAll() {
  for (const id of chip.keys()) chip.set(id, "paid");
  await reconcilePayments(env, new Date());
}

// ---- Signing in ----

test("joining the waitlist, then the emailed code, opens the account signed in and confirms the email", async () => {
  await openWaitlist();
  const b = browser();
  const joined = await b.join();
  assert.equal(joined.status, 200);
  assert.match(joined.body.html, /action="\/account\/code"/);
  assert.match((await b.get("/account")).body, /Check your email/, "the form's answer alone opens nothing");
  assert.equal((await sql().prepare("SELECT confirmed_at FROM waitlist_entries").first()).confirmed_at, null);

  const wrong = await b.post("/account/code", { code: wrongCode() });
  assert.deepEqual([wrong.status, wrong.body.over], [400, false]);
  const right = await b.post("/account/code", { code: ` ${lastCode().slice(0, 3)} ${lastCode().slice(3)}` });
  assert.deepEqual(right.body, { ok: true, url: "/account" });
  const page = await b.get("/account");
  assert.match(page.body, /Aisha Rahman[\s\S]*You’re on the waitlist[\s\S]*\?ref=/);
  assert.ok((await sql().prepare("SELECT confirmed_at FROM waitlist_entries").first()).confirmed_at);
  assert.match(right.cookies[0], /^__Host-bic_account=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Secure; Max-Age=/);

  const sent = emails.length;
  const again = await b.join({ name: "Aisha R." });
  assert.deepEqual(again.body, { ok: true, url: "/account" }, "signed in, so straight to the account");
  assert.equal(emails.length, sent);
  assert.match((await b.get("/account")).body, />Aisha R\.</, "and the new answers count");

  await b.form("/account/sign-out", {});
  assert.match((await b.get("/account")).body, /Send code/);
});

test("a code works once, only in the browser that asked, for a few tries and fifteen minutes", async () => {
  const b = browser();
  const asked = await b.form("/account/sign-in", { email: "aisha@example.com" });
  assert.deepEqual([asked.status, asked.location], [303, "/account"]);
  const code = lastCode();
  assert.equal((await browser().post("/account/code", { code })).body.over, true, "another browser has no use for it");
  for (let i = 1; i < CODE_TRIES; i++)
    assert.equal((await b.post("/account/code", { code: wrongCode() })).body.over, false);
  assert.equal((await b.post("/account/code", { code: "12" })).body.over, false, "not a code, so not a try");
  assert.equal((await b.post("/account/code", { code: wrongCode() })).body.over, true, "the last try");
  assert.equal((await b.post("/account/code", { code })).status, 400, "even the right one is too late");

  const old = browser();
  await old.form("/account/sign-in", { email: "ben@example.com" });
  await sql()
    .prepare("UPDATE account_codes SET expires_at = ?")
    .bind(new Date(Date.now() - 1).toISOString())
    .run();
  assert.equal((await old.post("/account/code", { code: lastCode() })).body.over, true);

  const used = await signedIn("cara@example.com");
  const session = used.jar.get("__Host-bic_account");
  used.jar.delete("__Host-bic_account");
  assert.equal((await used.post("/account/code", { code: lastCode() })).status, 400);
  assert.ok(session);
  const stored = await sql().prepare("SELECT id_hash FROM account_sessions").first();
  assert.notEqual(stored.id_hash, session, "only a hash is kept");
});

test("guesses sent together can't get past the tries", async () => {
  const b = browser();
  await b.form("/account/sign-in", { email: "aisha@example.com" });
  await Promise.all(Array.from({ length: 20 }, () => b.post("/account/code", { code: wrongCode() })));
  assert.equal((await sql().prepare("SELECT tries FROM account_codes").first()).tries, CODE_TRIES);
});

test("codes to one address keep their distance, a failed email doesn't count, and nothing says who is a customer", async () => {
  const known = browser();
  await openWaitlist();
  await known.join();
  emails = [];
  const a = await browser().form("/account/sign-in", { email: "nobody@example.com" });
  assert.deepEqual(
    [a.status, a.location, emails.length],
    [303, "/account", 1],
    "the same for an address we don't know",
  );
  const soon = await browser().form("/account/sign-in", { email: "aisha@example.com" });
  assert.equal(soon.status, 429);
  assert.equal(emails.length, 1);

  const age = (/** @type {number} */ ms) =>
    sql()
      .prepare("UPDATE account_codes SET sent_at = ? WHERE email = 'nobody@example.com'")
      .bind(new Date(Date.now() - ms).toISOString())
      .run();
  for (let i = 1; i < BUSY_AFTER; i++) {
    await age(2 * MIN);
    assert.equal((await browser().form("/account/sign-in", { email: "nobody@example.com" })).status, 303);
  }
  await age(2 * MIN);
  assert.equal((await browser().form("/account/sign-in", { email: "nobody@example.com" })).status, 429, "a busy day");
  await age(31 * MIN);
  assert.equal((await browser().form("/account/sign-in", { email: "nobody@example.com" })).status, 303);

  const send = env.EMAIL.send;
  env.EMAIL.send = async () => {
    throw new Error("rejected");
  };
  assert.equal((await browser().form("/account/sign-in", { email: "ben@example.com" })).status, 503);
  env.EMAIL.send = send;
  assert.equal((await browser().form("/account/sign-in", { email: "ben@example.com" })).status, 303);
  assert.equal((await browser().form("/account/sign-in", { email: "not an email" })).status, 400);
});

test("asking again too soon keeps the code box where the code works, and says how long to wait where it doesn't", async () => {
  const b = browser();
  await b.form("/account/sign-in", { email: "aisha@example.com" });
  const again = await b.form("/account/sign-in", { email: "aisha+cake@example.com" });
  assert.deepEqual([again.status, again.location, emails.length], [303, "/account?recent", 1]);
  assert.match(
    (await b.get("/account?recent")).body,
    /current code is still valid\. You can request another in a minute\.[\s\S]*name="code"/,
  );
  assert.deepEqual((await b.post("/account/sign-in", { email: "aisha@example.com" })).body, {
    ok: true,
    url: "/account?recent",
  });
  assert.match((await b.get("/account?new")).body, /name="email"[^>]*value="aisha@example\.com"/, "nothing to retype");

  const other = await browser().post("/account/sign-in", { email: "aisha@example.com" });
  assert.equal(other.status, 429);
  assert.match(
    other.body.error,
    /only works in the browser that requested it\. You can request a new one in a minute\./,
  );
  await sql()
    .prepare(
      "INSERT INTO account_codes (id_hash, code_hash, email, email_key, sent_at, expires_at, client_key) SELECT 'x' || n, 'x', email, email_key, sent_at, expires_at, client_key FROM account_codes, generate_series(1, 4) AS n",
    )
    .run();
  const busy = await browser().post("/account/sign-in", { email: "aisha@example.com" });
  assert.match(busy.body.error, /You can request a new one in 30 minutes\./);
});

test("a stranger asking for codes to an address makes only their own network wait, and never uses up the last ones", async () => {
  const t0 = Date.now();
  const ask = (/** @type {string} */ clientKey, /** @type {number} */ minute) =>
    issueCode(env.DB, "aisha@example.com", new Date(t0 + minute * MIN), { clientKey });
  let stranger = 0;
  for (let m = 0; m < 20 * 60; m += 10) if (await ask("stranger", m)) stranger++;
  assert.equal(stranger, CODES_PER_ADDRESS_AGAIN);
  assert.ok(await ask("hers", 20 * 60), "she needn't wait for any of that");
  assert.equal(await codeWait(env.DB, "aisha@example.com", "stranger", new Date(t0 + 20 * 60 * MIN)), Infinity);
  let others = 1;
  for (let n = 0; n < 20; n++) if (await ask(`other-${n}`, 20 * 60 + n)) others++;
  assert.equal(stranger + others, CODES_PER_ADDRESS);
});

test("the last of the day's codes are kept for people we know, and one busy network can't have them all", async () => {
  const now = new Date();
  const sent = (/** @type {number} */ from, /** @type {number} */ to) =>
    sql()
      .prepare(
        "INSERT INTO notifications SELECT 'account_code', 'r' || n, 'x' || n || '@example.com', ? FROM generate_series(?::int, ?::int) AS n",
      )
      .bind(now.toISOString(), from, to)
      .run();
  const { total } = FORM_LIMITS.account_code;
  await sent(1, total / 2);
  for (let i = 0; i < CODES_PER_NETWORK; i++) await issueCode(env.DB, `n${i}@example.com`, now, { clientKey: "busy" });
  assert.deepEqual([await codeRoom(env.DB, "busy", now), await codeRoom(env.DB, "quiet", now)], ["full", "open"]);
  await sent(total / 2 + 1, total - CODES_KEPT);
  assert.equal(await codeRoom(env.DB, "quiet", now), "kept");

  await sql()
    .prepare(
      "INSERT INTO accounts (email_key, email, created_at, seen_at) VALUES ('ben@example.com', 'ben@example.com', ?1, ?1)",
    )
    .bind(now.toISOString())
    .run();
  const stranger = await browser().form("/account/sign-in", { email: "nobody@example.com" });
  const known = await browser().form("/account/sign-in", { email: "ben@example.com" });
  assert.deepEqual([stranger.status, stranger.location], [known.status, known.location], "the same answer");
  assert.deepEqual(
    emails.map((m) => m.to),
    ["ben@example.com"],
  );
  await sent(total + 1 - CODES_KEPT, total);
  assert.equal(await codeRoom(env.DB, "quiet", now), "full");
});

test("signing in leads back to a pop-up, for the early access it proves", async () => {
  const b = browser();
  await b.form("/account/sign-in?next=popups/popup-02", { email: "aisha@example.com" });
  const done = await b.form("/account/code?next=popups/popup-02", { code: lastCode() });
  assert.equal(done.location, "/popups/popup-02?early");
  assert.equal((await b.get("/account?next=popups/popup-02")).location, "/popups/popup-02?early");
  assert.equal((await b.get("/account?next=popups/../admin")).status, 200, "nowhere else");
});

test("an unpaid order says whose details it carries, so a stranger's isn't paid for", async () => {
  await popup({ opensIn: -HOUR });
  await browser().buy({ name: "Not Aisha", phone: "019 999 9999" });
  const b = await signedIn();
  assert.match(
    (await b.get("/account")).body,
    /Placed as <strong>Not Aisha<\/strong>, \+60199999999\. If this wasn’t you/,
  );
});

test("a code that has run out is never still asked for", async () => {
  const b = browser();
  await b.form("/account/sign-in", { email: "aisha@example.com" });
  for (let i = 0; i < CODE_TRIES; i++) await b.post("/account/code", { code: wrongCode() });
  const page = (await b.get("/account")).body;
  assert.doesNotMatch(page, /Check your email/);
  assert.match(page, /value="aisha@example\.com"[\s\S]*Code expired\. Request a new one\./);
  assert.match((await b.form("/account/code", { code: "12" })).body, /Code expired\./);
  assert.doesNotMatch((await b.get("/account?new")).body, /Code expired/, "they are already asking for one");
});

test("signing in leads back to the page they wanted, and only ever to one of ours", async () => {
  for (const page of ["dates", "details", "receipt/BIC-AB2CD3"]) {
    await sql().prepare("DELETE FROM account_codes").run();
    const b = browser();
    assert.match((await b.get(`/account/${page}`)).body, new RegExp(`action="/account/sign-in\\?next=${page}"`));
    const sent = await b.post(`/account/sign-in?next=${page}`, { email: "aisha@example.com" });
    assert.equal(sent.body.url, `/account?next=${page}`);
    assert.match(
      (await b.get(sent.body.url)).body,
      new RegExp(
        `/account/code\\?next=${page}"[\\s\\S]*new&amp;next=${page}"|/account/code\\?next=${page}"[\\s\\S]*new&next=${page}"`,
      ),
    );
    assert.equal((await b.post(`/account/code?next=${page}`, { code: lastCode() })).body.url, `/account/${page}`);
  }
  for (const away of [
    "https://evil.example",
    "//evil.example",
    "/evil",
    "dates/../../evil",
    "receipt/BIC-AB2CD3/x",
    "sign-out",
  ]) {
    await sql().prepare("DELETE FROM account_codes").run();
    const b = browser();
    const next = `?next=${encodeURIComponent(away)}`;
    assert.equal((await b.post(`/account/sign-in${next}`, { email: "aisha@example.com" })).body.url, "/account", away);
    assert.equal((await b.post(`/account/code${next}`, { code: lastCode() })).body.url, "/account", away);
  }
});

test("when the day's codes have run out it says so, not to try again in a few minutes", async () => {
  await sql()
    .prepare(
      "INSERT INTO notifications (kind, ref, recipient, sent_at) SELECT 'account_code', 'x' || n, 'x' || n, ? FROM generate_series(1, ?::int) AS n",
    )
    .bind(new Date().toISOString(), FORM_LIMITS.account_code.total)
    .run();
  const refused = await browser().post("/account/sign-in", { email: "aisha@example.com" });
  assert.equal(refused.status, 503);
  assert.match(refused.body.error, /Daily code limit reached/);
  assert.equal(
    (await sql().prepare("SELECT COUNT(*) AS n FROM account_codes").first()).n,
    0,
    "asking later needn't wait",
  );
});

test("the waitlist knows someone signed in who has joined, and still lets a second person join", async () => {
  await openWaitlist();
  const b = browser();
  await b.join();
  assert.match((await b.waitlist("/waitlist")).body, /id="wl-form"/, "not from the form's answer alone");
  await b.post("/account/code", { code: lastCode() });
  const page = (await b.waitlist("/waitlist")).body;
  assert.match(page, /You’re already on the waitlist[\s\S]*aisha@example\.com/);
  assert.doesNotMatch(page, /id="wl-form"|>Join the waitlist</);
  const change = /href="(\/waitlist\?w=[^"]+)"/.exec(page)?.[1].replaceAll("&amp;", "&") ?? "";
  assert.match((await b.waitlist(change)).body, /id="wl-form"/);
  assert.match((await b.waitlist("/waitlist?new")).body, /id="wl-form"/);
  await sql().prepare("DELETE FROM account_codes").run();
  assert.match(
    (await (await signedIn("ben@example.com")).waitlist("/waitlist")).body,
    /id="wl-form"/,
    "Ben hasn't joined",
  );
  await openWaitlist(null, -DAY);
  assert.match((await b.waitlist("/waitlist")).body, /The waitlist is closed[\s\S]*href="\/account">View my entry/);
});

test("the pop-up's form can ask who is signed in, and nobody else is told", async () => {
  const out = await browser().get("/account/me");
  assert.deepEqual([out.status, out.body], [200, { member: null }]);
  await openWaitlist();
  const b = browser();
  await b.join();
  assert.deepEqual((await b.get("/account/me")).body, { member: null }, "not from the form's answer alone");
  await b.post("/account/code", { code: lastCode() });
  const { member } = (await b.get("/account/me")).body;
  assert.equal(member.email, "aisha@example.com");
  assert.deepEqual(Object.keys(member).sort(), ["email", "name", "phone", "waitlist"]);
  assert.equal(member.waitlist, (await currentWaitlist(env.DB, new Date()))?.id);
  const page = (await b.waitlist("/waitlist")).body;
  assert.doesNotMatch(page, /id="join"/, "a link to the questions doesn't scroll past their button");
  const ben = await signedIn("ben@example.com");
  assert.equal((await ben.get("/account/me")).body.member.waitlist, null, "signed in, but not on it");
});

test("a tagged address signs in to the same account, so the code goes to the mailbox itself", async () => {
  assert.equal(mailbox(" Aisha+cake@Example.com "), "aisha@example.com");
  assert.equal(emailKey(mailbox("aisha+cake@example.com")), emailKey("aisha+cake@example.com"));
  await browser().form("/account/sign-in", { email: "aisha+someoneelse@example.com" });
  assert.equal(emails[0].to, "aisha@example.com");
});

test("another site can't sign anyone in or out", async () => {
  const url = new URL("/account/sign-out", ORIGIN);
  const request = new Request(url, { method: "POST", headers: { origin: "https://evil.example" } });
  assert.equal((await accountRoutes(request, env, ctx, url))?.status, 403);
});

test("a device in use stays signed in, one that isn't is signed out, and old sign-ins are cleared", async () => {
  const b = await signedIn();
  assert.deepEqual((await b.get("/account")).cookies, [], "nothing to renew yet");
  const expires = (/** @type {number} */ ms) =>
    sql()
      .prepare("UPDATE account_sessions SET expires_at = ?")
      .bind(new Date(Date.now() + ms).toISOString())
      .run();
  await expires(SESSION_TTL_MS - DAY + MIN);
  assert.deepEqual((await b.get("/account")).cookies, [], "one write a day is enough");
  await expires(SESSION_TTL_MS - DAY - MIN);
  assert.equal((await b.get("/account")).cookies.length, 1);
  const row = await sql().prepare("SELECT expires_at FROM account_sessions").first();
  assert.ok(Date.parse(row.expires_at) > Date.now() + SESSION_TTL_MS - MIN);
  await expires(-1);
  assert.match((await b.get("/account")).body, /Send code/);
  await purgeSignIns(env.DB, new Date(Date.now() + DAY + CODE_TTL_MS));
  for (const table of ["account_codes", "account_sessions"])
    assert.equal((await sql().prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n, 0, table);
  assert.equal(
    (await sql().prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'account_code'").first()).n,
    0,
    "the ledger lets the address go too",
  );
});

// ---- What it shows ----

test("invited: the account has the counts and the invitation's own link; then the pass, its QR and a receipt", async () => {
  await popup({ listReserve: 2 });
  await openWaitlist("popup-02");
  await browser().join();
  await sql().prepare("DELETE FROM account_codes").run();
  const b = await signedIn();
  await itWasThem(b);
  assert.match((await b.get("/account")).body, /You’re on the waitlist/);

  const entry = await invite();
  const invited = (await b.get("/account")).body;
  assert.match(invited, /You’re invited[\s\S]*The secret pop-up[\s\S]*4 left/, "without the slices kept for the list");
  assert.ok(invited.includes(`href="/popups/popup-02?w=${entry.id}&amp;k=${entry.access_key}"`), "and uses it");
  assert.doesNotMatch(invited, /You’re on the waitlist/);

  const bought = await b.buy({ invite: { w: entry.id, k: entry.access_key } });
  assert.equal(bought.status, 200, JSON.stringify(bought.body));
  assert.match((await b.get("/account")).body, /Payment pending[\s\S]*2 × Black Forest, RM60/);
  await payAll();
  const order = await sql().prepare("SELECT * FROM orders WHERE kind = 'popup'").first();
  const paid = (await b.get("/account")).body;
  assert.match(paid, /acct-pass__qr"><svg[\s\S]*Your pass[\s\S]*View pass/);
  assert.ok(paid.includes(`/pass/${order.id}?k=${order.access_key}`));
  assert.doesNotMatch(paid, /You’re invited|Payment pending/);

  await saveSettings(env.DB, { ...(await getSettings(env.DB)), receiptDetails: "A registered name\n<b>12345</b>" });
  const receipt = await b.get(`/account/receipt/${order.id}`);
  assert.equal(receipt.status, 200);
  assert.match(receipt.body, /A registered name[\s\S]*&lt;b&gt;12345[\s\S]*2 × Black Forest[\s\S]*RM30[\s\S]*RM60/);
  assert.match(receipt.body, /Paid<\/dt><dd>\d+ \w+ 20\d\d, /, "with the year");
  assert.doesNotMatch(receipt.body, new RegExp(order.access_key), "safe to send to anyone");

  const other = await signedIn("ben@example.com");
  assert.equal((await other.get(`/account/receipt/${order.id}`)).status, 404, "nobody else's");
  assert.doesNotMatch((await other.get("/account")).body, /BIC-|Aisha/);
  assert.match((await browser().get(`/account/receipt/${order.id}`)).body, /Send code/);

  await sql()
    .prepare("UPDATE orders SET status = 'cancelled', refunded_at = ?, refunded_sen = total_sen")
    .bind(new Date().toISOString())
    .run();
  await sql()
    .prepare("INSERT INTO order_events (order_id, at, status, actor) VALUES (?, ?, 'refunded', 'marina')")
    .bind(order.id, new Date().toISOString())
    .run();
  const refunded = (await b.get("/account")).body;
  assert.match(refunded, /Refunded/);
  assert.doesNotMatch(refunded, /View pass/);
  assert.match((await b.get(`/account/receipt/${order.id}`)).body, /Refunded[\s\S]*−RM60/);
});

test("an invitation stays unsaid until early access opens, so it can be taken back", async () => {
  await popup({ opensIn: 4 * DAY });
  await openWaitlist("popup-02", -HOUR);
  await sql()
    .prepare("UPDATE popups SET starts_at = ?, ends_at = ?")
    .bind(myt(Date.now() + 6 * DAY), myt(Date.now() + 6 * DAY + 3 * HOUR))
    .run();
  await openWaitlist("popup-02");
  await browser().join();
  await sql().prepare("DELETE FROM account_codes").run();
  const b = await signedIn();
  await itWasThem(b);
  await invite();
  const before = (await b.get("/account")).body;
  assert.match(before, /You’re on the waitlist/);
  assert.doesNotMatch(before, /You’re invited/);
  await sql().prepare("UPDATE popups SET early_hours = 120").run();
  assert.match((await b.get("/account")).body, /You’re invited[\s\S]*Early access is open/);
});

test("once pre-orders have opened, someone not invited sees the pop-up, not that answers are being read", async () => {
  await popup({ opensIn: 5 * HOUR, walkinReserve: 1 });
  await openWaitlist("popup-02");
  await browser().join();
  await openWaitlist("popup-02", -HOUR);
  await sql().prepare("DELETE FROM account_codes").run();
  const b = await signedIn();
  await itWasThem(b);
  assert.match((await b.get("/account")).body, /The waitlist is closed and entries are under review/);
  const at = async (/** @type {Record<string, number>} */ times) => {
    for (const [column, t] of Object.entries(times))
      await sql()
        .prepare(`UPDATE popups SET ${column} = ?`)
        .bind(myt(Date.now() + t))
        .run();
    return (await b.get("/account")).body;
  };
  const closed = await at({ opens_at: -2 * HOUR, cutoff_at: -HOUR });
  assert.match(closed, /Walk-ins welcome<[\s\S]*The secret pop-up[\s\S]*Pre-orders are closed[\s\S]*View pop-up/);
  const live = await at({ starts_at: -HOUR });
  assert.match(live, /On now<[\s\S]*Walk-ins are welcome/);
  for (const page of [closed, live]) assert.doesNotMatch(page, /under review|You’re on the waitlist/);
  await sql().prepare("UPDATE popups SET walkin_reserve = 0").run();
  const finished = (await b.get("/account")).body;
  assert.match(finished, /Pre-orders finished<[\s\S]*The secret pop-up[\s\S]*href="\/account\/news"/);
  assert.doesNotMatch(finished, /walk-ins/i);
  assert.match(
    (await (await signedIn("ben@example.com")).get("/account")).body,
    /No activity found/,
    "only for its waitlist",
  );
});

test("five stamps under an older number: the account says which one to order with", async () => {
  const at = new Date(Date.now() - 30 * DAY).toISOString();
  for (let i = 1; i <= 5; i++) {
    await popup({ id: `past-${i}` });
    await sql()
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes,
           total_sen, created_at, updated_at, paid_at, popup_id)
         SELECT ?1, 'KEY', 'popup', 'collected', 'Aisha', 'aisha@example.com', '+60123456789', '', '2026-01-01', 'any', 1,
           3000, ?2, ?2, ?2, ?3`,
      )
      .bind(`BIC-AAAAA${i}`, at, `past-${i}`)
      .run();
  }
  await sql().prepare("UPDATE popups SET ends_at = ?, opens_at = NULL").bind(at).run();
  await popup();
  const b = await signedIn();
  const same = (await b.get("/account")).body;
  assert.match(same, /Five stamps/);
  assert.doesNotMatch(same, /Stamps are linked to/);
  await b.form("/account/details", { name: "Aisha", phone: "019 999 9999" });
  assert.match(
    (await b.get("/account")).body,
    /Five stamps[\s\S]*Stamps are linked to <strong>\+60123456789<\/strong>/,
  );
});

test("a place on the priority list and pre-orders open to everyone each lead to the right page", async () => {
  await popup({ listReserve: 2 });
  const b = await signedIn();
  assert.match((await b.get("/account")).body, /aisha@example\.com[\s\S]*No activity found/);
  const place = await insertPriorityEntry(
    env.DB,
    { name: "Aisha", phone: "", email: "aisha@example.com", note: "" },
    new Date(),
  );
  const listed = (await b.get("/account")).body;
  assert.match(listed, /Priority list[\s\S]*6 left/, "the kept slices are theirs");
  assert.ok(listed.includes(`href="/popups/popup-02?p=${place}"`));

  await sql().prepare("DELETE FROM priority_list").run();
  await sql()
    .prepare("UPDATE popups SET opens_at = ?")
    .bind(myt(Date.now() - HOUR))
    .run();
  const open = (await b.get("/account")).body;
  assert.match(open, /Open now[\s\S]*href="\/popups\/popup-02">Choose slice/);
});

test("“not this time” shows once its email has gone, and a cancelled pop-up's waitlist says nothing more", async () => {
  await popup();
  await openWaitlist("popup-02", -HOUR);
  await sql()
    .prepare(
      `INSERT INTO waitlist_entries (id, waitlist_id, code, access_key, name, email, email_key, phone, been, flavours,
         slices, why, source, updates, landing, created_at, updated_at, declined_at)
       VALUES ('e1', 'waitlist-01', 'ABC234', 'KEY', 'Aisha', 'aisha@example.com', ?1, '+60123456789', 'new', '[]', 1, '', '', 0, '', ?2, ?2, ?2)`,
    )
    .bind(emailKey("aisha@example.com"), new Date().toISOString())
    .run();
  const b = await signedIn();
  await itWasThem(b);
  assert.match((await b.get("/account")).body, /The waitlist is closed and entries are under review/);
  await sql()
    .prepare("INSERT INTO notifications VALUES ('waitlist_regret', 'e1', 'aisha@example.com', ?)")
    .bind(new Date().toISOString())
    .run();
  assert.match((await b.get("/account")).body, /Not selected[\s\S]*go on sale to everyone <strong>/);
  await sql().prepare("UPDATE popups SET status = 'cancelled'").run();
  assert.match((await b.get("/account")).body, /No upcoming orders/);
});

test("a receipt shows what was really given back: some of it, or no amount when it isn't known", async () => {
  const at = new Date().toISOString();
  const cancelled = async (/** @type {string} */ id) => {
    await sql()
      .prepare(
        `INSERT INTO orders (id, access_key, kind, status, name, email, phone, pickup_date, pickup_slot, cakes, total_sen, paid_at, created_at, updated_at)
         VALUES (?1, 'KEY', 'menu', 'cancelled', 'Aisha', 'aisha@example.com', '+60123456789', '2027-02-10', '11-13', 1, 32000, ?2, ?2, ?2)`,
      )
      .bind(id, at)
      .run();
    await sql()
      .prepare("INSERT INTO order_items VALUES (?, 0, 'black-forest', 'Black Forest', '9in', '9\"', 1, '', 32000)")
      .bind(id)
      .run();
  };
  await cancelled("BIC-PART22");
  await cancelled("BIC-MARK22");
  await cancelled("BIC-KEPT22");
  assert.ok(await settleRefund(env.DB, "BIC-PART22", "marina, RM160 through CHIP", new Date(), { sen: 16000 }));
  assert.ok(await settleRefund(env.DB, "BIC-MARK22", "marina", new Date()));
  assert.ok(await settleRefund(env.DB, "BIC-KEPT22", "marina", new Date(), { how: "kept" }));
  const b = await signedIn();
  assert.match((await b.get("/account")).body, /RM160 refunded/);
  assert.match((await b.get("/account/receipt/BIC-PART22")).body, /Total paid[\s\S]*RM320[\s\S]*Refunded[\s\S]*−RM160/);
  const marked = (await b.get("/account/receipt/BIC-MARK22")).body;
  assert.match(marked, /<dt>Refunded<\/dt>/);
  assert.doesNotMatch(marked, /−RM/, "it doesn't guess");
  assert.doesNotMatch((await b.get("/account/receipt/BIC-KEPT22")).body, /Refunded|−RM/);
});

// ---- Whole cakes, their details, and other devices ----

/** A cake order of this person's, straight into the database. */
async function cake(over = {}) {
  const o = {
    id: "BIC-CAKE01",
    kind: "menu",
    status: "paid",
    email: "aisha@example.com",
    day: "2099-01-16",
    paidAt: /** @type {string | null} */ (new Date().toISOString()),
    holdUntil: /** @type {string | null} */ (null),
    requestId: /** @type {string | null} */ (null),
    slug: "black-forest",
    size: "9in",
    message: "",
    ...over,
  };
  const at = new Date().toISOString();
  await sql()
    .prepare(
      `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot,
         pickup_slot_label, cakes, total_sen, paid_at, hold_until, request_id, created_at, updated_at)
       VALUES (?, 'key', ?, ?, 'Aisha Rahman', ?, '+60123456789', '', ?, '11-13', '11am to 1pm', 2, 64000, ?, ?, ?, ?, ?)`,
    )
    .bind(o.id, o.kind, o.status, o.email, o.day, o.paidAt, o.holdUntil, o.requestId, at, at)
    .run();
  await sql()
    .prepare(
      `INSERT INTO order_items (order_id, line, slug, name, size, size_label, qty, message, unit_price_sen)
       VALUES (?, 0, ?, 'Black Forest', ?, '9"', 2, ?, 32000)`,
    )
    .bind(o.id, o.slug, o.size, o.message)
    .run();
}

/** @param {string} status @param {string} wanted */
const request = (status, wanted) =>
  sql()
    .prepare(
      `INSERT INTO custom_requests (id, status, name, email, phone, wanted_date, servings, flavour, design, budget, created_at)
       VALUES ('REQ-AAAAAA', ?, 'Aisha', 'Aisha@example.com', '+60123456789', ?, '20', 'TYPED TEXT', '', '', ?)`,
    )
    .bind(status, wanted, new Date().toISOString())
    .run();

test("a booked cake shows until it's collected, and can be ordered again at today's price without its plaque", async () => {
  await saveSettings(env.DB, { ...(await getSettings(env.DB)), website: "shop" });
  await cake({ message: "Happy birthday" });
  const b = await signedIn();
  const booked = (await b.get("/account")).body;
  assert.match(booked, /Order confirmed[\s\S]*16 January[\s\S]*11am to 1pm[\s\S]*2 × Black Forest/);

  const product = (await listProducts(env.DB)).find((p) => p.slug === "black-forest");
  const price = product?.prices["9in"] ?? 0;
  assert.ok(price > 0 && price !== 32001);
  const again = /data-again="([^"]*)" data-note="([^"]*)"/.exec(booked);
  const [line, ...rest] = JSON.parse((again?.[1] ?? "").replaceAll("&quot;", '"').replaceAll("&#39;", "'"));
  assert.deepEqual(
    [line.slug, line.size, line.qty, line.message, line.unitPriceSen, rest.length],
    ["black-forest", "9in", 2, "", price, 0],
  );
  assert.match(again?.[2] ?? "", /Plaque messages aren’t copied/);

  await sql().prepare("UPDATE orders SET status = 'collected'").run();
  assert.doesNotMatch((await b.get("/account")).body, /Order confirmed/);
  await sql().prepare("UPDATE products SET active = 0 WHERE slug = 'black-forest'").run();
  assert.doesNotMatch((await b.get("/account")).body, /data-again/, "no longer sold");
});

test("a custom request shows from the moment it's sent, then its quote to pay, a lapsed quote or a no", async () => {
  await request("new", "2099-02-01");
  const b = await signedIn();
  const see = async () => (await b.get("/account")).body;
  const sent = await see();
  assert.match(sent, /Custom cake for [^<]*1 February[\s\S]*Request received/);
  assert.doesNotMatch(sent, /TYPED TEXT/, "anyone can type someone else's email");
  assert.doesNotMatch((await (await signedIn("ben@example.com")).get("/account")).body, /Request received/);

  await sql().prepare("UPDATE custom_requests SET status = 'quoted'").run();
  const held = new Date(Date.now() + DAY).toISOString();
  await cake({ kind: "custom", status: "pending_payment", paidAt: null, holdUntil: held, requestId: "REQ-AAAAAA" });
  const quoted = await see();
  assert.match(quoted, /Payment pending/);
  assert.doesNotMatch(quoted, /Custom cake for|run out/);
  await sql().prepare("UPDATE orders SET status = 'expired'").run();
  assert.match(await see(), /Quote expired/);
  await sql().prepare("UPDATE custom_requests SET status = 'declined'").run();
  assert.match(await see(), /Request declined/);
  await sql().prepare("UPDATE custom_requests SET wanted_date = '2020-01-01'").run();
  assert.doesNotMatch(await see(), /Request declined/, "its day has passed");
});

test("saved details fill in checkout and the custom form, and the email choice covers every signup", async () => {
  await openWaitlist();
  await browser().join({ updates: "1" });
  await sql().prepare("DELETE FROM account_codes").run();
  const b = await signedIn();
  assert.doesNotMatch((await b.get("/account/details")).body, /value="1" checked/, "anyone could have ticked it");
  await itWasThem(b);
  const first = (await b.get("/account/details")).body;
  assert.match(first, /value="Aisha Rahman"[\s\S]*value="\+60123456789"[\s\S]*name="updates" value="1" checked/);

  const bad = await b.form("/account/details", { name: "Aisha <b>", phone: "12" });
  assert.equal(bad.status, 400);
  assert.match(bad.body, /value="Aisha &lt;b&gt;"[\s\S]*Enter a valid phone number/);
  const saved = await b.form("/account/details", { name: "Aisha R", phone: "019 876 5432" });
  assert.equal(saved.location, "/account/details?saved");
  assert.doesNotMatch((await b.get("/account/details")).body, /value="1" checked/);
  assert.equal((await sql().prepare("SELECT updates FROM waitlist_entries").first()).updates, 0);
  assert.match((await b.get("/account")).body, />Aisha R</);

  const checkout = (await b.shop("/checkout")).body;
  assert.match(checkout, /id="member-data">\{"name":"Aisha R","email":"aisha@example.com","phone":"\+60198765432"\}/);
  assert.match((await b.shop("/custom")).body, /value="Aisha R"[\s\S]*value="aisha@example.com"/);
  assert.doesNotMatch((await browser().shop("/checkout")).body, /member-data/, "nobody signed in, nobody's details");
  assert.equal(
    (await browser().form("/account/details", { name: "X", phone: "0123456789" })).location,
    "/account?next=details",
  );
  assert.equal((await sql().prepare("SELECT COUNT(*) AS n FROM account_profiles").first()).n, 1);
});

test("signing out everywhere ends every device of this account, and nobody else's", async () => {
  const phone = await signedIn();
  await sql().prepare("DELETE FROM account_codes").run();
  const laptop = await signedIn();
  const ben = await signedIn("ben@example.com");
  assert.equal((await phone.form("/account/sign-out-everywhere", {})).location, "/account?out");
  assert.match((await phone.get("/account?out")).body, /You’ve been signed out\./);
  for (const b of [phone, laptop]) assert.match((await b.get("/account")).body, /Send code/);
  assert.match((await ben.get("/account")).body, /ben@example\.com/);
});

// ---- Hearing about the next pop-up ----

const profileOf = (email = "aisha@example.com") =>
  sql().prepare("SELECT * FROM account_profiles WHERE email_key = ?").bind(email).first();

test("anyone can ask to hear about the next pop-up, and entering the code is what signs them up", async () => {
  const b = browser();
  const asked = (await b.get("/account/news")).body;
  assert.match(asked, /<h1 class="h1">Hear about the next pop-up<[\s\S]*action="\/account\/sign-in\?next=news"/);
  await b.form("/account/sign-in?next=news", { email: "aisha@example.com" });
  assert.match((await b.get("/account/news")).body, /Entering it signs you up for emails about future pop-ups/);
  assert.equal(await profileOf(), null, "typing an address signs nobody up");
  await b.form("/account/code?next=news", { code: wrongCode() });
  assert.equal(await profileOf(), null);
  assert.equal((await b.form("/account/code?next=news", { code: lastCode() })).location, "/account/news");
  assert.equal((await profileOf())?.updates, 1);
  assert.match((await b.get("/account/news")).body, /You’re on the list<[\s\S]*aisha@example\.com/);
});

test("signing in for anything else asks for nothing, and someone signed in signs up with one button", async () => {
  const b = await signedIn();
  assert.equal(await profileOf(), null);
  assert.match((await b.get("/account/news")).body, /action="\/account\/news"[\s\S]*>Email me</);
  assert.equal(await profileOf(), null, "opening the page changes nothing");
  assert.equal((await b.form("/account/news", {})).location, "/account/news");
  assert.equal((await profileOf())?.updates, 1);
  assert.equal((await browser().form("/account/news", {})).location, "/account/news", "signed out: asks for the email");
});

test("the link in a “not this time” email signs up its owner without a code, and no one else's does", async () => {
  await openWaitlist();
  await browser().join();
  const { id, access_key: key } = await sql().prepare("SELECT * FROM waitlist_entries").first();
  const b = browser();
  assert.match((await b.get(`/account/news?w=${id}&k=${"x".repeat(key.length)}`)).body, /action="\/account\/sign-in/);
  await b.form("/account/news", { w: id, k: "wrong" });
  assert.equal(await profileOf(), null);

  const page = (await b.get(`/account/news?w=${id}&k=${key}`)).body;
  assert.match(page, /aisha@example\.com[\s\S]*>Email me</);
  assert.equal(await profileOf(), null, "mail apps open links too");
  const { location } = await b.form("/account/news", { w: id, k: key });
  assert.equal(location, `/account/news?w=${id}&k=${key}`);
  assert.match((await b.get(location ?? "")).body, /You’re on the list/);
  assert.match((await b.get("/account")).body, /Sign in/, "it opens nothing else of theirs");
});

test("signing up without a name leaves what they gave elsewhere to fill in their details", async () => {
  await openWaitlist();
  const b = browser();
  await b.join();
  await b.form("/account/code", { code: lastCode() });
  await b.form("/account/news", {});
  const page = (await b.get("/account/details")).body;
  assert.match(page, /value="Aisha Rahman"[\s\S]*name="updates" value="1" checked/);
});
