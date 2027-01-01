import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { immutablePaths, stamped } from "../tools/asset-version.mjs";
import { localDb } from "../tools/local-db.mjs";
import { createAdminRoutes, SERVER_FN_BASE } from "../worker/admin/app.js";
import { forgetSessions, SESSION_TTL_MS } from "../worker/admin/auth.js";
import { loadFrame, navBadges } from "../worker/admin/frame.js";
import { needsYou } from "../worker/admin/inbox.js";
import { timeline } from "../worker/admin/shared/orders.js";
import { NAV, navFor, returnPath } from "../worker/admin/shared/ui.js";
import { bakeNext, loadToday } from "../worker/admin/today.js";
import { addEvent, insertOrderIfRoom, moveOrder } from "../worker/db/orders.js";
import { insertRequest } from "../worker/db/requests.js";
import { addDays, shortDate, todayInMalaysia } from "../worker/domain/dates.js";
import { PAID_AFTER_CANCEL } from "../worker/domain/order.js";
import { DEFAULT_SETTINGS } from "../worker/domain/settings.js";
import { CSP, cspWithNonce, guard } from "../worker/guard.js";
import worker from "../worker/index.js";
import * as orders from "../worker/orders/commands.js";
import { ADMIN, ORIGIN } from "./support/admin.js";

// The admin's gate (worker/admin/app.js) in front of a stand-in for the React app, and Today's data. The React
// screens themselves aren't run here; each section's loaders and actions have their own tests/app-*.test.js.

const DAY = 24 * 60 * 60_000;
const site = new URL("../site/", import.meta.url);
const read = (path) => readFileSync(new URL(path, site), "utf8");
/** The document every admin page is drawn in: its head lists the stylesheets, fonts and icons. */
const documentRoute = readFileSync(new URL("../app/routes/__root.tsx", import.meta.url), "utf8");

const config = readFileSync(new URL("../cloudflare.config.ts", import.meta.url), "utf8");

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
  items: [
    {
      slug: "triple-chocolate",
      name: "Triple Chocolate",
      size: "8in",
      sizeLabel: '8"',
      qty: 1,
      message: "",
      unitPriceSen: 24800,
    },
  ],
  ...over,
});

/**
 * The gate with a stand-in app that records what it was handed. Requests go through the guard too, as in the
 * Worker, so the headers a response leaves with are the real ones.
 */
function harness() {
  const db = localDb();
  const env = { DB: db, ADMIN_EMAILS: ` ${ADMIN.toUpperCase()} ,other@example.com`, SITE_URL: ORIGIN, DEV: "1" };
  const mails = [];
  /** @type {{ url: string, admin: string | null, nonce: string, body: string, ahead?: import("../worker/admin/app.js").Ahead }[]} */
  const rendered = [];
  let warmUps = 0;
  const routes = createAdminRoutes(
    { sendEmail: async (_env, mail) => void mails.push(mail), orders },
    async (request, { context }) => {
      const { admin, nonce, ahead } = context;
      rendered.push({ url: request.url, admin, nonce, ahead, body: await request.text() });
      return new Response("<!doctype html><title>app</title>", { headers: { "content-type": "text/html" } });
    },
    async () => {
      warmUps++;
      throw new Error("a failed warm-up costs only its head start");
    },
  );
  let cookie = "";
  /** @param {string} path @param {{ form?: Record<string, string>, body?: string, origin?: string, cookie?: string, headers?: Record<string, string> }} [o] */
  async function call(path, { form, body, origin = ORIGIN, cookie: jar = cookie, headers: extra = {} } = {}) {
    const url = new URL(path, ORIGIN);
    const headers = new Headers({ ...extra, cookie: jar });
    const post = form !== undefined || body !== undefined;
    if (post) headers.set("origin", origin);
    const pending = [];
    const ctx = { waitUntil: (p) => pending.push(p), passThroughOnException() {} };
    const response = await guard(
      new Request(url, { method: post ? "POST" : "GET", headers, body: form ? new URLSearchParams(form) : body }),
      env,
      ctx,
      async (request, e, c) => (await routes(request, e, c, url)) ?? new Response("static", { status: 200 }),
    );
    await Promise.all(pending);
    return response;
  }
  async function signIn() {
    await call("/admin/login", { form: { email: ADMIN } });
    const token = new URL(mails.at(-1).text.match(/http\S+/)[0]).searchParams.get("t");
    const response = await call("/admin/auth", { form: { t: token } });
    cookie = (response.headers.get("set-cookie") ?? "").split(";")[0];
    return cookie;
  }
  return { db, env, mails, rendered, call, signIn, routes, warmUps: () => warmUps };
}

test("admin routes leave every non-admin path alone", async () => {
  const { routes, env } = harness();
  for (const path of ["/", "/admin.css", "/administrator", "/admin-assets/index.js"]) {
    const url = new URL(path, ORIGIN);
    assert.equal(await routes(new Request(url), env, { waitUntil() {} }, url), null, path);
  }
});

test("signed out, a page goes to the login page and a server function is sent there too; the app never runs", async () => {
  const { call, rendered } = harness();
  for (const path of ["/admin", "/admin/", "/admin/menu", "/admin/orders/BIC-ABC234"]) {
    const response = await call(path);
    assert.equal(response.status, 303, path);
    assert.equal(response.headers.get("location"), "/admin/login");
  }
  const fn = await call(`${SERVER_FN_BASE}/abc123`, {
    body: "{}",
    headers: { referer: `${ORIGIN}/admin/orders?view=past` },
  });
  assert.equal(fn.status, 401);
  // Start's client reads this as a redirect and loads the sign-in page; plain JSON would become the screen's data.
  assert.deepEqual(await fn.json(), {
    isSerializedRedirect: true,
    href: "/admin/login",
    reloadDocument: true,
    statusCode: 307,
  });
  assert.match(
    fn.headers.get("set-cookie") ?? "",
    /bic_admin_return=\/admin\/orders\?view=past;/,
    "back where she was",
  );
  const get = await call(`${SERVER_FN_BASE}/abc123?payload=1`);
  assert.equal(get.status, 401);
  assert.equal(rendered.length, 0);
});

test("the sign-in pages are drawn by the app without a session", async () => {
  const { call, rendered } = harness();
  assert.equal((await call("/admin/login")).status, 200);
  assert.equal((await call("/admin/auth?t=abc")).status, 200);
  assert.deepEqual(
    rendered.map((r) => [new URL(r.url).pathname, r.admin]),
    [
      ["/admin/login", null],
      ["/admin/auth", null],
    ],
  );
  const bare = await call("/admin/auth");
  assert.equal(bare.headers.get("location"), "/admin/login", "no token, nothing to confirm");
});

test("cross-site posts are refused", async () => {
  const { call, mails } = harness();
  const response = await call("/admin/login", { form: { email: ADMIN }, origin: "https://evil.example" });
  assert.equal(response.status, 403);
  assert.equal(mails.length, 0);
  const fn = await call(`${SERVER_FN_BASE}/abc123`, { body: "{}", origin: "https://evil.example" });
  assert.equal(fn.status, 403);
});

test("login replies the same for allowed and unknown emails, and only emails the allowed one", async () => {
  const { call, mails } = harness();
  const allowed = await call("/admin/login", { form: { email: "Marina@Example.com " } });
  const unknown = await call("/admin/login", { form: { email: "stranger@example.com" } });
  assert.equal(allowed.status, 303);
  assert.equal(allowed.headers.get("location"), "/admin/login?sent=1");
  assert.equal(allowed.headers.get("location"), unknown.headers.get("location"));
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, ADMIN);
  assert.match(mails[0].text, new RegExp(`^${ORIGIN}/admin/auth\\?t=[\\w-]{43}$`, "m"));
  await call("/admin/login", { form: { email: ADMIN } });
  assert.equal(mails.length, 1, "no second email within a minute");
});

test("opening the emailed link doesn't use it up; the Sign in button does, once", async () => {
  const { call, mails, rendered } = harness();
  await call("/admin/login", { form: { email: ADMIN } });
  const link = new URL(mails[0].text.match(/http\S+/)[0]);
  const token = link.searchParams.get("t");
  const landing = await call(`${link.pathname}${link.search}`);
  assert.equal(landing.status, 200);
  assert.equal(new URL(rendered.at(-1).url).searchParams.get("t"), token);
  const signedIn = await call("/admin/auth", { form: { t: token } });
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.get("location"), "/admin");
  assert.match(
    signedIn.headers.get("set-cookie"),
    /^bic_admin=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/,
  );
  const again = await call("/admin/auth", { form: { t: token } });
  assert.equal(again.headers.get("location"), "/admin/login?expired=1");
  assert.equal(again.headers.get("set-cookie"), null);
});

test("signing in from a deep link goes back to it; an old link while signed in goes to the dashboard", async () => {
  const h = harness();
  const sent = await h.call("/admin/menu/black-forest?x=1");
  assert.equal(sent.headers.get("location"), "/admin/login");
  const remembered = /** @type {string} */ (sent.headers.get("set-cookie")).split(";")[0];
  assert.equal(remembered, "bic_admin_return=/admin/menu/black-forest?x=1");
  await h.call("/admin/login", { form: { email: ADMIN } });
  const token = new URL(h.mails.at(-1).text.match(/http\S+/)[0]).searchParams.get("t");
  const back = await h.call("/admin/auth", { form: { t: token }, cookie: remembered });
  assert.equal(back.headers.get("location"), "/admin/menu/black-forest?x=1");
  assert.match(back.headers.get("set-cookie") ?? "", /bic_admin_return=; .*Max-Age=0/);
  const session = (back.headers.get("set-cookie") ?? "").split(";")[0];
  const reused = await h.call("/admin/auth", { form: { t: token }, cookie: session });
  assert.equal(reused.status, 303);
  assert.equal(reused.headers.get("location"), "/admin");
  const outside = await h.call("/admin/auth", {
    form: { t: token },
    cookie: `${session}; bic_admin_return=//evil.example`,
  });
  assert.equal(outside.headers.get("location"), "/admin", "only an /admin path is followed");
});

test("a session opens the app as her until sign-out", async () => {
  const h = harness();
  await h.signIn();
  const home = await h.call("/admin");
  assert.equal(home.status, 200);
  assert.equal(h.rendered.at(-1).admin, ADMIN);
  assert.equal(new URL(h.rendered.at(-1).url).pathname, "/admin/", "the app's own address for the home page");
  assert.equal(home.headers.get("cache-control"), "no-store");
  assert.equal((await h.call("/admin/login")).headers.get("location"), "/admin", "signed in, login sends her on");
  const out = await h.call("/admin/logout", { form: {} });
  assert.match(out.headers.get("set-cookie"), /^bic_admin=; .*Max-Age=0$/);
  assert.equal((await h.call("/admin")).headers.get("location"), "/admin/login");
});

test("a page's reads start with the session check: Today's on the home page, the nav's counts on every page", async () => {
  const h = harness();
  await h.signIn();
  await h.call("/admin");
  const home = h.rendered.at(-1).ahead;
  assert.deepEqual(await home.today, await loadToday(h.db, new Date()));
  assert.deepEqual(await home.frame, { badges: { requests: 0 }, popupOnly: false });
  await h.call("/admin/orders");
  assert.equal(h.rendered.at(-1).ahead.today, undefined);
  assert.deepEqual((await h.rendered.at(-1).ahead.frame).badges, { requests: 0 });
  await h.call(`${SERVER_FN_BASE}/abc123`);
  assert.equal(h.rendered.at(-1).ahead, undefined, "a server function reads for itself, so it is never stale");
});

test("a made-up session cookie never reaches the app, and costs only the look for its session", async () => {
  const h = harness();
  /** @type {string[]} */
  const asked = [];
  const prepare = h.db.prepare.bind(h.db);
  h.env.DB = {
    ...h.db,
    prepare: (sql) => {
      asked.push(sql);
      return prepare(sql);
    },
  };
  const response = await h.call("/admin", { cookie: "bic_admin=made-up" });
  assert.equal(response.headers.get("location"), "/admin/login");
  assert.deepEqual(h.rendered, []);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /FROM sessions/);
});

test("signing out leaves other devices signed in, unless she signs out on every one", async () => {
  const h = harness();
  const phone = await h.signIn();
  await h.db.prepare("DELETE FROM notifications").run();
  await h.db.prepare("DELETE FROM login_tokens").run();
  const laptop = await h.signIn();
  assert.notEqual(phone, laptop);
  const status = async (/** @type {string} */ cookie) => (await h.call("/admin/orders", { cookie })).status;
  assert.deepEqual([await status(phone), await status(laptop)], [200, 200]);
  await h.call("/admin/logout", { form: { all: "1" }, cookie: "bic_admin=made-up" });
  assert.deepEqual([await status(phone), await status(laptop)], [200, 200], "only a signed-in device can ask");
  await h.call("/admin/logout", { form: { all: "1" }, cookie: phone });
  assert.deepEqual([await status(phone), await status(laptop)], [303, 303]);
  assert.equal(await h.db.prepare("SELECT COUNT(*) AS n FROM sessions").first("n"), 0);
});

test("the app warms up once, on the first page asked for with a session cookie", async () => {
  const h = harness();
  await h.call("/admin");
  await h.call("/admin/login");
  assert.equal(h.warmUps(), 0, "nothing to wait for without a cookie");
  await h.signIn();
  assert.equal((await h.call("/admin")).status, 200, "a failed warm-up doesn't fail the page");
  await h.call("/admin/orders");
  assert.equal(h.warmUps(), 1);
});

test("a session stops working once its email leaves ADMIN_EMAILS", async () => {
  const h = harness();
  await h.signIn();
  h.env.ADMIN_EMAILS = "other@example.com";
  assert.equal((await h.call("/admin")).status, 303);
});

test("a server function's request reaches the app with its body unread", async () => {
  const h = harness();
  await h.signIn();
  const response = await h.call(`${SERVER_FN_BASE}/abc123`, { body: '{"data":1}' });
  assert.equal(response.status, 200);
  assert.equal(h.rendered.at(-1).body, '{"data":1}');
});

test("every app response carries a fresh nonce in its CSP, and the guard keeps it", async () => {
  const h = harness();
  await h.signIn();
  const first = await h.call("/admin/orders");
  const second = await h.call("/admin/orders");
  const [a, b] = h.rendered.slice(-2).map((r) => r.nonce);
  assert.match(a, /^[\w-]{22}$/);
  assert.notEqual(a, b);
  assert.equal(first.headers.get("content-security-policy"), cspWithNonce(a));
  assert.equal(second.headers.get("content-security-policy"), cspWithNonce(b));
  assert.match(cspWithNonce(a), new RegExp(`script-src 'self' 'nonce-${a}' https://challenges`));
  const login = await h.call("/admin/login", { form: { email: ADMIN } });
  assert.equal(login.headers.get("content-security-policy"), CSP, "anything else gets the plain policy");
});

test("the guard replaces a CSP a route loosened, keeping only one built with cspWithNonce", async () => {
  const env = { SITE_URL: ORIGIN, DEV: "1" };
  const answer = (csp) =>
    guard(
      new Request(`${ORIGIN}/admin`),
      env,
      { waitUntil() {} },
      async () => new Response("x", { headers: { "content-security-policy": csp } }),
    );
  const loose = await answer("script-src *");
  assert.equal(loose.headers.get("content-security-policy"), CSP);
  const forged = await answer(`${cspWithNonce("a".repeat(22))}; script-src 'unsafe-inline'`);
  assert.equal(forged.headers.get("content-security-policy"), CSP);
  const short = await answer(cspWithNonce("abc"));
  assert.equal(short.headers.get("content-security-policy"), CSP, "a nonce too short to be ours");
});

test("a session she keeps using doesn't end 30 days after sign-in", async () => {
  const { db, call, signIn } = harness();
  const cookie = await signIn();
  // Time passing in the database: the isolate re-reads a session after SESSION_RECHECK_MS, as if that long went by.
  const setExpiry = async (ms) => {
    await db
      .prepare("UPDATE sessions SET expires_at = ?")
      .bind(new Date(Date.now() + ms).toISOString())
      .run();
    forgetSessions();
  };
  const expiry = async () =>
    Date.parse(String(await db.prepare("SELECT expires_at FROM sessions").first("expires_at")));

  await setExpiry(20 * DAY);
  const before = await expiry();
  const fresh = await call("/admin");
  assert.equal(fresh.status, 200);
  assert.equal(fresh.headers.get("set-cookie"), null, "more than half left: no write, no cookie");
  assert.equal(await expiry(), before);

  await setExpiry(10 * DAY);
  const due = await expiry();
  const login = await call("/admin/login");
  assert.equal(login.status, 303, "signed in, the login page sends her on");
  assert.equal(login.headers.get("set-cookie"), null);
  assert.equal(await expiry(), due, "no renewal on a response that can't carry the cookie");
  const renewed = await call("/admin");
  assert.equal(renewed.status, 200);
  assert.equal(
    renewed.headers.get("set-cookie"),
    `${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}`,
  );
  assert.ok(Math.abs((await expiry()) - (Date.now() + SESSION_TTL_MS)) < 60_000, "extended to 30 days from now");
});

test("a second link request within a minute says one was just sent, the same whoever asks", async () => {
  const { call, mails } = harness();
  for (const email of [ADMIN, "stranger@example.com"]) {
    const first = await call("/admin/login", { form: { email } });
    assert.equal(first.headers.get("location"), "/admin/login?sent=1");
    const remembered = (first.headers.get("set-cookie") ?? "").split(";")[0];
    const again = await call("/admin/login", { form: { email }, cookie: remembered });
    assert.equal(again.headers.get("location"), "/admin/login?sent=again", email);
    assert.equal(again.headers.get("set-cookie"), null, "the minute isn't restarted");
    const other = await call("/admin/login", { form: { email: "other@example.com" }, cookie: remembered });
    assert.equal(other.headers.get("location"), "/admin/login?sent=1", "another address is a new request");
  }
  assert.deepEqual(
    mails.map((m) => m.to),
    [ADMIN, "other@example.com"],
  );
});

test("redirect targets stay inside the admin", () => {
  assert.equal(returnPath("/admin?show=new#o-1", "/x"), "/admin?show=new#o-1");
  assert.equal(returnPath("/admin", "/x"), "/admin");
  assert.equal(returnPath("//evil.example/admin", "/x"), "/x");
  assert.equal(returnPath("/administrator", "/x"), "/x");
  assert.equal(returnPath("https://evil.example/admin", "/x"), "/x");
});

test("the nav counts the requests waiting for a quote", async () => {
  const db = localDb();
  assert.deepEqual(await navBadges(db), { requests: 0 });
  await insertRequest(db, {
    id: "REQ-WAIT01",
    name: "Nadia",
    email: "n@example.com",
    phone: "+60122223333",
    wantedDate: addDays(todayInMalaysia(new Date()), 10),
    servings: "10",
    flavour: "Chocolate",
    design: "Flowers",
    budget: "",
    createdAt: new Date().toISOString(),
  });
  assert.deepEqual(await navBadges(db), { requests: 1 });
});

test("with just the pop-up showing, a phone's bottom bar has the pop-up's jobs and More keeps the cakes'", async () => {
  /** @param {boolean} popupOnly @param {string} place */
  const at = (popupOnly, place) =>
    navFor(popupOnly)
      .filter((n) => n.place === place)
      .map((n) => n.id);
  assert.deepEqual(at(false, "main"), ["today", "orders", "calendar"]);
  assert.deepEqual(at(true, "main").sort(), ["popups", "today", "waitlist"]);
  assert.ok(["orders", "calendar", "requests"].every((id) => at(true, "rare").includes(id)));
  assert.deepEqual(at(true, "more"), ["more"]);
  assert.deepEqual(
    navFor(true).map((n) => n.id),
    NAV.map((n) => n.id),
    "the sidebar keeps its order",
  );
  assert.equal((await loadFrame(localDb(), new Date())).popupOnly, false);
});

test("today's timeline follows the day's slots, and Bake next leaves out cakes already made", () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    slots: [
      { id: "pm", label: "Afternoon" },
      { id: "am", label: "Morning" },
    ],
  };
  const slots = timeline(
    [
      order({ id: "A", pickupSlot: "am" }),
      order({ id: "B", pickupSlot: "pm" }),
      order({ id: "C", pickupSlot: "gone" }),
    ],
    settings,
  );
  assert.deepEqual(
    slots.map((s) => [s.label, s.orders.map((o) => o.id)]),
    [
      ["Afternoon", ["B"]],
      ["Morning", ["A"]],
      ["Another time", ["C"]],
    ],
  );
  const bake = bakeNext([
    order({ pickupDate: "2026-12-05", status: "ready" }),
    order({ pickupDate: "2026-12-06", status: "paid" }),
    order({ pickupDate: "2026-12-06", status: "baking" }),
    order({ pickupDate: "2026-12-07", status: "collected" }),
    order({ pickupDate: "2026-12-08" }),
    order({ pickupDate: "2026-12-09" }),
    order({ pickupDate: "2026-12-10" }),
    order({ pickupDate: "2026-12-11" }),
  ]);
  assert.deepEqual(
    bake.map((d) => [d.date, d.list.cakes]),
    [
      ["2026-12-06", 2],
      ["2026-12-08", 1],
      ["2026-12-09", 1],
      ["2026-12-10", 1],
    ],
  );
});

test("To sort out lists problems first and folds a long queue of requests into one row", () => {
  const request = (id) => ({ id, name: `R${id}`, wantedDate: "2026-12-20", servings: "", flavour: "" });
  const items = needsYou({
    refunds: [
      { id: "BIC-AAAAAA", name: "Ravi", totalSen: 27000, late: true, bakeable: true, popupId: null, popupTitle: null },
    ],
    failedEmails: [{ id: "BIC-BBBBBB", name: "Priya", what: "quote" }],
    uncollected: [order({ id: "BIC-CCCCCC", pickupDate: "2026-12-04" })],
    requests: [1, 2, 3].map(request),
    requestCount: 5,
  });
  assert.deepEqual(
    items.map((i) => [i.tone, i.title, i.href]),
    [
      ["problem", "Refund or reinstate order for Ravi", "/admin/orders/BIC-AAAAAA"],
      ["problem", "Send payment link to Priya", "/admin/orders/BIC-BBBBBB"],
      ["problem", "Confirm collection: Aisyah", "/admin/orders/BIC-CCCCCC"],
      ["todo", "Send custom cake quote to R1", "/admin/requests/1"],
      ["todo", "Send custom cake quote to R2", "/admin/requests/2"],
      ["todo", "Send custom cake quote to R3", "/admin/requests/3"],
      ["todo", "2 more requests awaiting a quote", "/admin/requests"],
    ],
  );
  assert.deepEqual(needsYou({ refunds: [], failedEmails: [], uncollected: [], requests: [], requestCount: 0 }), []);
});

test("To sort out folds a pop-up's refunds into one row that leads to its refund list", () => {
  /** @param {string} id @param {string} popupId */
  const pass = (id, popupId) => ({
    id,
    name: `Holder ${id}`,
    totalSen: 6000,
    late: false,
    bakeable: false,
    popupId,
    popupTitle: popupId === "telawi" ? "Slice night" : "Sunday slices",
  });
  const items = needsYou({
    refunds: [pass("BIC-P1", "telawi"), pass("BIC-P2", "telawi"), pass("BIC-P3", "telawi"), pass("BIC-P4", "row")],
    failedEmails: [],
    uncollected: [],
    requests: [],
    requestCount: 0,
  });
  assert.deepEqual(
    items.map((i) => [i.title, i.href, i.detail]),
    [
      ["Refund 3 passes, RM180", "/admin/popups/telawi#refunds", "Slice night"],
      ["Refund RM60 to Holder BIC-P4", "/admin/popups/row#refunds", "Sunday slices pass. Cancelled after payment."],
    ],
  );
});

test("Today finds its problems in the database, and each one clears when the order moves on", async () => {
  const db = localDb();
  const now = new Date();
  const today = todayInMalaysia(now);
  const place = async (id, name, day) => {
    await insertOrderIfRoom(
      db,
      {
        ...order({ id, name, pickupDate: addDays(today, day) }),
        holdUntil: new Date(now.getTime() + 60_000).toISOString(),
        lines: order().items,
      },
      20,
      now,
      "customer",
    );
    await moveOrder(db, id, ["pending_payment"], "paid", "payment", now);
  };
  await place("BIC-LATE22", "Jason", -1);
  await place("BIC-MAIL22", "Priya", 2);
  await place("BIC-GONE22", "Ravi", 3);
  await moveOrder(db, "BIC-GONE22", ["paid"], "cancelled", ADMIN, now);
  await addEvent(db, "BIC-GONE22", "cancelled", PAID_AFTER_CANCEL, now);
  await db
    .prepare("INSERT INTO notifications (kind, ref, recipient, sent_at) VALUES ('ops', ?, 'telegram', ?)")
    .bind("email_failed:confirmation:BIC-MAIL22", now.toISOString())
    .run();
  const before = await loadToday(db, now);
  assert.deepEqual(
    before.inbox.map((i) => [i.title, i.detail.split(".")[0]]),
    [
      ["Refund or reinstate order for Ravi", "RM258"],
      ["Notify Priya: order confirmed", "Confirmation email failed"],
      ["Confirm collection: Jason", `Due ${shortDate(addDays(today, -1))}`],
    ],
  );
  assert.equal(before.news?.title, "1 new order since yesterday");
  for (const id of ["BIC-LATE22", "BIC-MAIL22"]) {
    await moveOrder(db, id, ["paid"], "baking", ADMIN, now);
    await moveOrder(db, id, ["baking"], "ready", ADMIN, now);
    await moveOrder(db, id, ["ready"], "collected", ADMIN, now);
  }
  const after = await loadToday(db, now);
  assert.deepEqual(
    after.inbox.map((i) => i.title),
    ["Refund or reinstate order for Ravi"],
    "money for a cancelled order stays until its window passes",
  );
});

test("admin pages load their fonts from the site, preloaded at the URL the stylesheet asks for", () => {
  assert.doesNotMatch(documentRoute, /fonts\.googleapis|fonts\.gstatic/);
  const preloads = [...documentRoute.matchAll(/rel: "preload",\s+href: "([^"]+)",\s+as: "font"/g)].map((m) => m[1]);
  const faces = [...read("admin.css").matchAll(/url\("(\/assets\/fonts\/[^"]+)"\)/g)].map((m) => m[1]);
  assert.equal(preloads.length, 2);
  assert.deepEqual(preloads, faces, "a preload that differs from the url() downloads the font twice");
  const fonts = readdirSync(new URL("assets/fonts/", site));
  for (const url of faces) assert.ok(fonts.includes(url.split("?")[0].split("/").pop() ?? ""), url);
  assert.ok(
    fonts.includes("dm-sans-OFL.txt") && fonts.includes("instrument-serif-OFL.txt"),
    "the licences travel with them",
  );
  // Nothing loads fonts from another server, and static files and Worker pages share one policy.
  assert.match(CSP, /font-src 'self';/);
});

test("shop and info pages load their fonts from the site, preloading faces fonts.css serves", () => {
  const faces = [...read("fonts.css").matchAll(/url\("(\/assets\/fonts\/[^"]+)"\)/g)].map((m) => m[1]);
  const fonts = readdirSync(new URL("assets/fonts/", site));
  for (const url of faces) assert.ok(fonts.includes(url.split("?")[0].split("/").pop() ?? ""), url);
  for (const family of ["caveat", "dm-mono", "dm-sans", "instrument-serif"])
    assert.ok(fonts.includes(`${family}-OFL.txt`), family);
  const layout = readFileSync(new URL("../worker/shop/layout.js", import.meta.url), "utf8");
  const pages = ["index.html", "offline.html", "orders.html", "faq/index.html", "contact/index.html"];
  for (const [name, text] of [["layout.js", layout], ...pages.map((page) => [page, read(page)])]) {
    assert.doesNotMatch(text, /fonts\.googleapis|fonts\.gstatic/, name);
    assert.match(text, /<link rel="stylesheet" href="\/fonts\.css">/, name);
    const preloads = [...text.matchAll(/<link rel="preload" href="([^"]+)" as="font"/g)].map((m) => m[1]);
    assert.equal(preloads.length, 2, name);
    for (const url of preloads) assert.ok(faces.includes(url), `${name}: ${url} must be a url() in fonts.css`);
  }
});

test("admin files are kept for a year and asked for by their content hash", () => {
  assert.deepEqual(
    stamped().map((s) => s.file),
    [],
    "Admin CSS or fonts changed. Run: node tools/asset-version.mjs",
  );
  const lines = read("_headers").split("\n");
  for (const path of ["/admin.css", "/assets/fonts/*", "/admin-assets/*"]) {
    const at = lines.indexOf(path);
    assert.ok(at >= 0 && at < lines.indexOf("/*"), `${path} has a rule before /*`);
    assert.equal(lines[at + 1], "  Cache-Control: public, max-age=31536000, immutable", path);
  }
  for (const path of immutablePaths()) {
    if (!documentRoute.includes(`"${path}`)) continue;
    assert.match(documentRoute, new RegExp(`${path.replaceAll(".", "\\.")}\\?v=[0-9a-f]{10}"`), path);
  }
  const nested = immutablePaths("/assets/*\n  Cache-Control: immutable");
  assert.ok(!nested.includes("/assets/fonts"), "a folder inside one of these is not a file to stamp");
  // The shop's pages load the logo unversioned, so it may not be immutable.
  assert.ok(!immutablePaths().some((p) => p.startsWith("/assets/brand/")));
  assert.equal(lines[lines.indexOf("/assets/brand/*") + 1], "  Cache-Control: public, max-age=86400");
});

test("the last release's stylesheet is never kept under the next one's address", async () => {
  const year = "public, max-age=31536000, immutable";
  const css = read("admin.css");
  const env = {
    SITE_URL: ORIGIN,
    PREVIEW_LOCK: "",
    ASSETS: {
      fetch: async (/** @type {Request} */ request) =>
        request.headers.has("if-none-match")
          ? new Response(null, { status: 304, headers: { "cache-control": year } })
          : new Response(css, { headers: { "cache-control": year, "content-type": "text/css" } }),
    },
  };
  const get = (/** @type {string} */ href, headers = {}) =>
    worker.fetch(new Request(`${ORIGIN}${href}`, { headers }), env, { waitUntil() {} });
  const stamped = /\/admin\.css\?v=[0-9a-f]{10}/.exec(documentRoute)?.[0] ?? "";
  const right = await get(stamped);
  assert.equal(right.headers.get("cache-control"), year);
  assert.equal(await right.text(), css);
  const early = await get("/admin.css?v=0123456789");
  assert.deepEqual([early.status, early.headers.get("cache-control")], [200, "no-store"]);
  assert.equal(await early.text(), css, "it still draws the page, until the next load");
  assert.equal((await get(stamped, { "if-none-match": '"x"' })).status, 304);
  assert.match(config, /WORKER_PATHS = \[[^\]]*"\/admin\.css"/);
});

test("a bundle that isn't there yet is never kept, though the ones that are last a year", async () => {
  const year = "public, max-age=31536000, immutable";
  const env = {
    SITE_URL: ORIGIN,
    PREVIEW_LOCK: "",
    ASSETS: {
      fetch: async (/** @type {Request} */ request) =>
        new Response("", {
          status: request.url.endsWith("/here.js") ? 200 : 404,
          headers: { "cache-control": year, "content-type": "text/javascript" },
        }),
    },
  };
  const get = (/** @type {string} */ name) =>
    worker.fetch(new Request(`${ORIGIN}/admin-assets/${name}`), env, { waitUntil() {} });
  assert.equal((await get("here.js")).headers.get("cache-control"), year);
  const missing = await get("not-yet.js");
  assert.deepEqual([missing.status, missing.headers.get("cache-control")], [404, "no-store"]);
  assert.match(
    config,
    /WORKER_PATHS = \[[^\]]*"\/admin-assets\/\*"/,
    "the Worker answers them once the site is open too",
  );
});

test("the admin can't be installed as the shop app", () => {
  assert.doesNotMatch(documentRoute, /rel: "manifest"|manifest\.webmanifest|apple-mobile-web-app-capable/);
});

test("admin.css uses the type scale", () => {
  const css = read("admin.css");
  const SCALE = ["0.875rem", "0.9375rem", "1rem", "1.0625rem", "1.125rem", "1.25rem", "1.5rem", "1.75rem", "2rem"];
  const sizes = [...css.matchAll(/font(?:-size)?:[^;]*?(\d*\.?\d+rem)/g)].map((m) => m[1]);
  assert.deepEqual(
    sizes.filter((size) => !SCALE.includes(size)),
    [],
    `font sizes come from ${SCALE.join(", ")}`,
  );
});
