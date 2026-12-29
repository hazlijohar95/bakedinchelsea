import assert from "node:assert/strict";
import { test } from "node:test";
import { localDb } from "../tools/local-db.mjs";
import { createAdminApi } from "../worker/admin/api.js";
import { createAdminRoutes } from "../worker/admin/app.js";
import { getOrder, insertOrderIfRoom, moveOrder } from "../worker/db/orders.js";
import { getRequest, insertRequest } from "../worker/db/requests.js";
import { addDays, todayInMalaysia } from "../worker/domain/dates.js";
import * as orders from "../worker/orders/commands.js";

console.log = () => {};
console.error = () => {};

const ORIGIN = "http://localhost:8787";
const ADMIN = "marina@example.com";

/** @param {Partial<typeof orders>} [fakes] */
function harness(fakes = {}) {
  const db = localDb();
  const sent = [];
  const env = {
    DB: db,
    DEV: "0",
    ADMIN_EMAILS: ADMIN,
    SITE_URL: ORIGIN,
    MAIL_FROM: "orders@example.com",
    REPLY_TO: "",
    EMAIL: { send: async (mail) => void sent.push(mail) },
  };
  const links = [];
  const deps = {
    orders: { ...orders, ...fakes },
    sendEmail: async (_env, mail) => void links.push(mail),
    wait: async () => {},
  };
  const admin = createAdminRoutes(deps);
  const api = createAdminApi(deps);
  let cookie = "";

  /** @param {(request: Request, env: object, ctx: object, url: URL) => Promise<Response | null>} routes */
  async function run(routes, request) {
    const pending = [];
    const response = await routes(request, env, { waitUntil: (p) => pending.push(p) }, new URL(request.url));
    await Promise.all(pending);
    return response;
  }
  async function signIn() {
    const form = (body) => ({ method: "POST", headers: { origin: ORIGIN }, body: new URLSearchParams(body) });
    await run(admin, new Request(`${ORIGIN}/admin/login`, form({ email: ADMIN })));
    const token = new URL(links.at(-1).text.match(/http\S+/)[0]).searchParams.get("t");
    const signedIn = await run(admin, new Request(`${ORIGIN}/admin/auth`, form({ t: token })));
    cookie = signedIn.headers.get("set-cookie").split(";")[0];
  }
  /**
   * @param {string} path
   * @param {{ body?: unknown, origin?: string, type?: string, method?: string, jar?: string }} [o]
   */
  async function call(path, { body, origin = ORIGIN, type = "application/json", method, jar = cookie } = {}) {
    const headers = new Headers({ cookie: jar });
    if (body !== undefined) {
      headers.set("origin", origin);
      headers.set("content-type", type);
    }
    const response = await run(
      api,
      new Request(`${ORIGIN}/api/v1/admin${path}`, {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers,
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
    assert.ok(response, `${path} is the API's`);
    return { status: response.status, headers: response.headers, json: await response.json() };
  }

  const now = new Date();
  const today = todayInMalaysia(now);
  let n = 0;
  /** A customer's order, moved along `path` as payment and Marina would. */
  async function place(path = ["paid"], { day = 0, message = "" } = {}) {
    n += 1;
    const id = `BIC-A${String(n).padStart(5, "0")}`;
    await insertOrderIfRoom(
      db,
      {
        id,
        accessKey: "k".repeat(24),
        kind: "menu",
        name: "Aisyah Rahman",
        email: "aisyah@example.com",
        phone: "+60123456789",
        note: "",
        pickupDate: addDays(today, day),
        pickupSlot: "11-13",
        pickupSlotLabel: "11am–1pm",
        cakes: 1,
        totalSen: 25800,
        holdUntil: new Date(now.getTime() + 60_000).toISOString(),
        requestId: null,
        clientKey: null,
        lines: [
          {
            slug: "black-forest",
            name: "Black Forest",
            size: "9in",
            sizeLabel: '9"',
            qty: 1,
            message,
            unitPriceSen: 25800,
          },
        ],
      },
      1000,
      now,
      "customer",
    );
    let from = "pending_payment";
    for (const to of path) {
      await moveOrder(db, id, [from], to, to === "paid" ? "payment" : ADMIN, now);
      from = to;
    }
    return id;
  }
  return { env, db, sent, signIn, call, place, today };
}

test("the API answers only signed-in admins, and leaves other paths alone", async () => {
  const h = harness();
  assert.deepEqual((await h.call("/me")).status, 401);
  assert.equal((await h.call("/me", { jar: "__Host-bic_admin=forged" })).status, 401);
  await h.signIn();
  assert.deepEqual((await h.call("/me")).json, { email: ADMIN });
  const api = createAdminApi({ orders, sendEmail: async () => {} });
  for (const path of ["/api/v1/administer", "/api/orders", "/admin/orders"]) {
    const url = new URL(path, ORIGIN);
    assert.equal(await api(new Request(url), h.env, { waitUntil() {} }, url), null, path);
  }
});

test("an order reads back with its next moves, and never with its access key or payment link", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place(["paid", "baking"], { message: "Happy 30th" });
  const { status, json } = await h.call(`/orders/${id}`);
  assert.equal(status, 200);
  assert.equal(json.order.standing, "baking");
  assert.deepEqual(json.order.moves, ["ready", "paid", "cancelled"]);
  assert.equal(json.order.items[0].message, "Happy 30th");
  assert.deepEqual(
    json.order.events.map((e) => e.status),
    ["pending_payment", "paid", "baking"],
  );
  const raw = JSON.stringify(json);
  assert.doesNotMatch(raw, /accessKey|kkkkkkkk|paymentUrl|paymentId/);
  assert.equal((await h.call("/orders/BIC-ZZZZZZ")).status, 404);
});

test("a move needs the standing the caller saw, and a stale one is a conflict", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place(["paid", "baking"]);
  const missing = await h.call(`/orders/${id}/move`, { body: { to: "ready" } });
  assert.equal(missing.status, 422);
  assert.equal(missing.json.field, "from");

  const moved = await h.call(`/orders/${id}/move`, { body: { from: "baking", to: "ready" } });
  assert.deepEqual([moved.status, moved.json], [200, { ok: true }]);
  assert.equal((await getOrder(h.db, id)).status, "ready");
  assert.equal(h.sent.length, 1, "the customer hears it is ready");

  const stale = await h.call(`/orders/${id}/move`, { body: { from: "baking", to: "ready" } });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.code, "conflict");
  const skipped = await h.call(`/orders/${id}/move`, { body: { from: "ready", to: "paid" } });
  assert.equal(skipped.status, 409, "ready can't jump back to paid");
});

test("writes refuse other sites, and bodies that aren't a JSON object", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place(["paid"]);
  const cross = await h.call(`/orders/${id}/note`, { body: { note: "x" }, origin: "https://evil.example" });
  assert.equal(cross.status, 403);
  // A cross-site form can post JSON-looking text as text/plain without a preflight; only the content type tells.
  const plain = await h.call(`/orders/${id}/note`, { body: '{"note":"x"}', type: "text/plain" });
  assert.equal(plain.status, 415);
  assert.equal((await h.call(`/orders/${id}/note`, { body: "[1]" })).status, 415);
  assert.equal((await h.call(`/orders/${id}/note`, { body: "{" })).status, 415);
  assert.equal((await getOrder(h.db, id)).adminNote, "");
});

test("notes, bookings and refunds go through the same commands as the admin pages", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place(["paid"], { message: "Hi" });
  assert.equal((await h.call(`/orders/${id}/note`, { body: { note: "  Collects late  " } })).status, 200);
  assert.equal((await getOrder(h.db, id)).adminNote, "Collects late");
  assert.equal((await h.call(`/orders/${id}/note`, { body: { note: "x".repeat(301) } })).status, 422);
  assert.equal((await h.call(`/orders/${id}/note`, { body: { note: `${"x".repeat(300)}  ` } })).status, 200);
  assert.equal((await h.call(`/orders/${id}/note`, { body: {} })).json.field, "note");

  const tomorrow = addDays(h.today, 1);
  const changed = await h.call(`/orders/${id}/booking`, {
    body: { pickupDate: tomorrow, pickupSlot: "11-13", messages: ["Happy birthday"] },
  });
  assert.deepEqual(changed.json, { ok: true, changed: true });
  const saved = await getOrder(h.db, id);
  assert.equal(saved.pickupDate, tomorrow);
  assert.equal(saved.items[0].message, "Happy birthday");
  const past = await h.call(`/orders/${id}/booking`, { body: { pickupDate: "2020-01-01", pickupSlot: "11-13" } });
  assert.deepEqual([past.status, past.json.field], [422, "pickupDate"]);
  const long = await h.call(`/orders/${id}/booking`, {
    body: { pickupDate: tomorrow, pickupSlot: "11-13", messages: ["x".repeat(200)] },
  });
  assert.deepEqual([long.status, long.json.field], [422, "messages.0"]);

  assert.equal((await h.call(`/orders/${id}/refunded`, { body: {} })).status, 409, "only a cancelled order");
  await h.call(`/orders/${id}/move`, { body: { from: "paid", to: "cancelled" } });
  assert.equal((await h.call(`/orders/${id}/refunded`, { body: {} })).status, 200);
  assert.ok((await getOrder(h.db, id)).refundedAt);
});

test("the refund routes check the amount, and can close an order without one", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place(["paid", "cancelled"]);
  assert.deepEqual((await h.call(`/orders/${id}/refund`, { body: {} })).json.field, "amountSen");
  const unpaid = await h.call(`/orders/${id}/refund`, { body: { amountSen: 100 } });
  assert.equal(unpaid.status, 409, "it has no CHIP payment to refund");
  assert.equal((await h.call(`/orders/${id}/keep-payment`, { body: {} })).status, 200);
  assert.equal((await h.call(`/orders/${id}/keep-payment`, { body: {} })).status, 409);
});

test("lists filter by day and status, search finds by name, and bad filters say which", async () => {
  const h = harness();
  await h.signIn();
  const a = await h.place(["paid"]);
  const b = await h.place(["paid", "baking"], { day: 1 });
  const all = await h.call("/orders");
  assert.deepEqual(
    all.json.orders.map((o) => o.id),
    [a, b],
  );
  const baking = await h.call("/orders?status=baking");
  assert.deepEqual(
    baking.json.orders.map((o) => o.id),
    [b],
  );
  const day = await h.call(`/orders?from=${h.today}&to=${h.today}`);
  assert.deepEqual(
    day.json.orders.map((o) => o.id),
    [a],
  );
  assert.equal((await h.call("/orders?q=aisyah")).json.orders.length, 2);
  assert.equal((await h.call("/orders?status=lost")).json.field, "status");
  assert.equal((await h.call("/orders?from=tomorrow")).json.field, "from");
  for (const bad of ["limit=1.5", "limit=0", "limit=500", "offset=2.5", "offset=Infinity", "offset=-1"]) {
    const r = await h.call(`/orders?${bad}`);
    assert.deepEqual([r.status, r.json.field], [422, bad.split("=")[0]], bad);
  }
});

test("today has the collections, what to bake, and what needs Marina", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place(["paid"]);
  await h.place(["paid"], { day: 1 });
  const { json } = await h.call("/today");
  assert.equal(json.today, h.today);
  assert.deepEqual(
    json.collecting.map((o) => o.id),
    [id],
  );
  assert.equal(json.bake.length, 2);
  assert.ok(Array.isArray(json.inbox));
  assert.equal(json.newRequests, 0);
});

test("a quote returns its order, and the command's failure keeps its code", async () => {
  const seen = [];
  const h = harness({
    quote: async (_env, input, act) => {
      seen.push({ input, actor: act.actor });
      return input.totalSen > 0
        ? { ok: true, orderId: "BIC-QUOTE2" }
        : { ok: false, code: "invalid", error: "Enter an amount of at least RM1.", field: "totalSen" };
    },
  });
  await h.signIn();
  const body = { totalSen: 48000, pickupDate: "2027-01-20", pickupSlot: "14-16", description: "Two tiers" };
  const made = await h.call("/requests/REQ-ABC234/quote", { body });
  assert.deepEqual([made.status, made.json], [201, { ok: true, orderId: "BIC-QUOTE2" }]);
  assert.deepEqual(seen[0], { input: { requestId: "REQ-ABC234", ...body }, actor: ADMIN });
  assert.equal((await h.call("/requests/REQ-ABC234/quote", { body: { ...body, totalSen: "480" } })).status, 422);
  const zero = await h.call("/requests/REQ-ABC234/quote", { body: { ...body, totalSen: 0 } });
  assert.deepEqual([zero.status, zero.json.field], [422, "totalSen"]);
});

test("unknown endpoints are 404 and wrong methods are 405 with Allow", async () => {
  const h = harness();
  await h.signIn();
  assert.equal((await h.call("/nothing")).status, 404);
  const wrong = await h.call("/orders/BIC-AAAAAA/move");
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.get("allow"), "POST");
  const readOnly = await h.call("/me", { body: {} });
  assert.deepEqual([readOnly.status, readOnly.headers.get("allow")], [405, "GET, HEAD"]);
});

test("reinstating and resending answer conflicts and failures with their own codes", async () => {
  const h = harness();
  await h.signIn();
  const id = await h.place(["paid"]);
  const notLate = await h.call(`/orders/${id}/reinstate`, { body: {} });
  assert.deepEqual([notLate.status, notLate.json.code], [409, "conflict"], "only an order paid after cancelling");
  assert.equal((await h.call("/orders/BIC-ZZZZZZ/reinstate", { body: {} })).status, 404);

  const bogus = await h.call(`/orders/${id}/resend`, { body: { what: "bogus" } });
  assert.deepEqual([bogus.status, bogus.json.field], [422, "what"]);
  const notFailed = await h.call(`/orders/${id}/resend`, { body: { what: "confirmation" } });
  assert.deepEqual([notFailed.status, notFailed.json.code], [409, "conflict"], "nothing failed, so nothing to resend");
  assert.equal((await h.call("/orders/BIC-ZZZZZZ/resend", { body: { what: "confirmation" } })).status, 404);

  const down = harness({
    resend: async () => ({ ok: false, code: "upstream", error: "The email failed again. Try again in a minute." }),
  });
  await down.signIn();
  const failed = await down.call(`/orders/${await down.place(["paid"])}/resend`, { body: { what: "confirmation" } });
  assert.deepEqual([failed.status, failed.json.code], [502, "upstream"]);
});

test("a search pages like a list, and an unknown sort order is refused", async () => {
  const h = harness();
  await h.signIn();
  await h.place(["paid"]);
  const found = await h.call("/orders?q=aisyah");
  assert.deepEqual([found.json.orders.length, found.json.limit, found.json.offset], [1, 50, 0]);
  const sorted = await h.call("/orders?order=DESC");
  assert.deepEqual([sorted.status, sorted.json.field], [422, "order"]);
  assert.equal((await h.call("/orders?order=desc")).status, 200);
});

test("a real quote refuses a day that has passed and an empty description, before CHIP or email", async () => {
  const h = harness();
  await h.signIn();
  await insertRequest(h.db, {
    id: "REQ-PAST23",
    name: "Lee Mei",
    email: "mei@example.com",
    phone: "0198765432",
    wantedDate: "2027-01-20",
    servings: "30",
    flavour: "Chocolate",
    design: "Two tiers",
    budget: "RM500",
    createdAt: new Date().toISOString(),
  });
  const body = { totalSen: 48000, pickupDate: addDays(h.today, -1), pickupSlot: "14-16", description: "Two tiers" };
  const past = await h.call("/requests/REQ-PAST23/quote", { body });
  assert.deepEqual([past.status, past.json.field], [422, "pickupDate"]);
  const blank = await h.call("/requests/REQ-PAST23/quote", {
    body: { ...body, pickupDate: h.today, description: " " },
  });
  assert.deepEqual([blank.status, blank.json.field], [422, "description"]);
  const huge = await h.call("/requests/REQ-PAST23/quote", { body: { ...body, pickupDate: h.today, totalSen: 1e20 } });
  assert.deepEqual([huge.status, huge.json.field], [422, "totalSen"], "never reaches CHIP");
  assert.equal(h.sent.length, 0, "nobody was emailed a payment link");
  assert.equal((await getRequest(h.db, "REQ-PAST23")).status, "new");
});
