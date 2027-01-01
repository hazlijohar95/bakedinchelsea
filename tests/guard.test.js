import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { localDb } from "../tools/local-db.mjs";
import { migrationFiles } from "../tools/migrate.mjs";
import { clientKeyOf, guard, limitKey, readCapped, SECURITY_HEADERS, verifyTurnstile } from "../worker/guard.js";
import { healthRoute } from "../worker/security/health.js";
import { sha256Hex } from "../worker/security/secrets.js";

const ORIGIN = "https://bakedinchelsea.com";
const ctx = { waitUntil() {}, passThroughOnException() {} };
const realFetch = globalThis.fetch;

/** @type {string[]} */
let logs = [];
console.log = (...args) => logs.push(args.join(" "));
const events = () => logs.map((line) => JSON.parse(line));

/** A limiter that allows `limit` calls per key, like the Workers binding within one window. */
function limiter(limit) {
  const counts = new Map();
  return {
    keys: counts,
    async limit({ key }) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return { success: counts.get(key) <= limit };
    },
  };
}

let env;
/** @type {{ method: string, path: string, body: string }[]} */
let seen;
/** @type {(request: Request) => Promise<Response>} */
let respond;

const next = async (request) => {
  seen.push({ method: request.method, path: new URL(request.url).pathname, body: await request.clone().text() });
  return respond(request);
};

beforeEach(() => {
  env = {
    SITE_URL: ORIGIN,
    ORDER_LIMITER: limiter(8),
    CUSTOM_LIMITER: limiter(3),
    LOGIN_LIMITER: limiter(5),
    CHIP_LIMITER: limiter(300),
    POPUP_LIMITER: limiter(60),
    ACCOUNT_LIMITER: limiter(30),
  };
  seen = [];
  logs = [];
  respond = async () => new Response("ok");
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** @param {string} path @param {RequestInit & { ip?: string }} [init] */
function call(path, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", init.ip ?? "203.0.113.7");
  const url = path.startsWith("http") ? path : `${ORIGIN}${path}`;
  return guard(new Request(url, { ...init, headers }), env, ctx, next);
}

const json = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const form = (fields) => ({ method: "POST", body: new URLSearchParams(fields) });

test("every response carries the security headers, including refusals and errors", async () => {
  respond = async () => {
    throw new Error("boom");
  };
  const responses = [await call("/shop"), await call("/api/orders", { method: "DELETE" }), await call("/api/days")];
  respond = async () => new Response("ok");
  responses.push(await call("/shop"));
  for (const response of responses) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(response.headers.get(name), value, name);
  }
});

test("headers are set on immutable responses such as those from the assets binding", async () => {
  respond = async () => Response.redirect(`${ORIGIN}/shop`, 302);
  const response = await call("/shop/");
  assert.equal(response.status, 302);
  assert.ok(response.headers.get("content-security-policy"));
});

test("site/_headers gives static files exactly the headers the Worker sends", () => {
  const lines = readFileSync(new URL("../site/_headers", import.meta.url), "utf8").split("\n");
  const rule = lines.indexOf("/*");
  assert.notEqual(rule, -1);
  const parsed = Object.fromEntries(
    lines
      .slice(rule + 1)
      .filter((l) => /^\s+\S/.test(l))
      .map((l) => {
        const [name, ...value] = l.trim().split(": ");
        return [name.toLowerCase(), value.join(": ")];
      }),
  );
  assert.deepEqual(parsed, SECURITY_HEADERS);
});

test("the CSP allows what the site loads and forbids inline script", () => {
  const csp = SECURITY_HEADERS["content-security-policy"];
  const scripts = csp.match(/script-src ([^;]+)/)?.[1] ?? "";
  assert.ok(!scripts.includes("unsafe-inline") && !scripts.includes("unsafe-eval"));
  assert.ok(csp.includes("https://challenges.cloudflare.com"));
  assert.ok(!csp.includes("fonts.g"), "fonts are served from the site itself");
  assert.match(csp, /frame-ancestors 'none'/);
});

test("unexpected methods get a 405 with an Allow header and never reach the routes", async () => {
  const cases = [
    ["/api/orders", "GET", "POST", "application/json"],
    ["/api/chip/callback", "PUT", "POST", "application/json"],
    ["/api/days", "POST", "GET, HEAD", "application/json"],
    ["/shop", "DELETE", "GET, HEAD, POST", "text/html"],
    ["/admin/orders", "OPTIONS", "GET, HEAD, POST", "text/html"],
  ];
  for (const [path, method, allow, type] of cases) {
    const response = await call(path, { method });
    assert.equal(response.status, 405, `${method} ${path}`);
    assert.equal(response.headers.get("allow"), allow);
    assert.ok(response.headers.get("content-type")?.startsWith(type));
  }
  assert.deepEqual(seen, []);
});

test("HEAD is answered by the GET route, without a body", async () => {
  respond = async (request) => new Response(`page for ${request.method}`, { headers: { "x-route": "yes" } });
  const response = await call("/api/days", { method: "HEAD" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-route"), "yes");
  assert.equal(await response.text(), "");
  assert.equal(seen[0].method, "GET");
});

test("order placement is limited per client IP with a friendly JSON 429", async () => {
  for (let i = 0; i < 8; i++) assert.equal((await call("/api/orders", json({}))).status, 200);
  const limited = await call("/api/orders", json({}));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  assert.match((await limited.json()).error, /Wait a minute/);
  assert.equal((await call("/api/orders", { ...json({}), ip: "198.51.100.1" })).status, 200, "other IPs unaffected");
  assert.equal(seen.length, 9);
  assert.deepEqual(
    events().find((e) => e.event === "rate_limited"),
    {
      event: "rate_limited",
      limiter: "ORDER_LIMITER",
      path: "/api/orders",
    },
  );
});

test("custom requests and admin sign-in get an HTML 429 page", async () => {
  for (let i = 0; i < 3; i++) await call("/custom", form({ name: "A" }));
  const custom = await call("/custom", form({ name: "A" }));
  assert.equal(custom.status, 429);
  assert.match(custom.headers.get("content-type") ?? "", /text\/html/);
  assert.match(await custom.text(), /Wait a minute/);

  for (let i = 0; i < 5; i++) await call("/admin/login", form({ email: "x@example.com" }));
  assert.equal((await call("/admin/login/", form({ email: "x@example.com" }))).status, 429, "trailing slash");
  assert.equal((await call("/admin/auth", form({ t: "x" }))).status, 429, "token redemption shares the sign-in limit");
});

test("page views are never rate limited, only the posts", async () => {
  for (let i = 0; i < 20; i++) assert.equal((await call("/custom")).status, 200);
  assert.equal(env.CUSTOM_LIMITER.keys.size, 0);
});

test("the CHIP callback limit is generous enough for retries", async () => {
  for (let i = 0; i < 300; i++) assert.equal((await call("/api/chip/callback", json({ id: `p${i}` }))).status, 200);
  assert.equal((await call("/api/chip/callback", json({ id: "p" }))).status, 429);
});

test("a missing or failing rate limiter lets orders through", async () => {
  env.ORDER_LIMITER = undefined;
  assert.equal((await call("/api/orders", json({}))).status, 200);
  env.ORDER_LIMITER = {
    async limit() {
      throw new Error("limiter down");
    },
  };
  assert.equal((await call("/api/orders", json({}))).status, 200);
  assert.deepEqual(
    events().map((e) => e.event),
    ["rate_limit_unavailable", "rate_limit_unavailable"],
  );
});

test("oversized bodies get a 413, whether or not they declare a length", async () => {
  const big = "x".repeat(17 * 1024);
  const declared = await call("/api/orders", { method: "POST", body: big });
  assert.equal(declared.status, 413);
  assert.match((await declared.json()).error, /submission is too large/);

  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < 40; i++) controller.enqueue(new TextEncoder().encode("y".repeat(1024)));
      controller.close();
    },
  });
  const chunked = await call("/custom", { method: "POST", body: stream, duplex: "half" });
  assert.equal(chunked.status, 413);
  assert.deepEqual(seen, []);
});

test("bodies within the cap reach the route intact", async () => {
  const body = { name: "Aisyah", lines: [{ slug: "chocolate", size: "6" }] };
  respond = async (request) => Response.json(await request.json());
  const response = await call("/api/orders", json(body));
  assert.deepEqual(await response.json(), body);
});

test("readCapped stops at the cap", async () => {
  assert.equal(await readCapped(new Request(ORIGIN, { method: "POST", body: "12345" }), 4), null);
  assert.deepEqual(
    await readCapped(new Request(ORIGIN, { method: "POST", body: "1234" }), 4),
    new TextEncoder().encode("1234"),
  );
});

test("www redirects to the apex for reads, keeping path and query", async () => {
  const response = await call("https://www.bakedinchelsea.com/shop/cake?x=1");
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), "https://bakedinchelsea.com/shop/cake?x=1");
  assert.equal((await call("https://www.bakedinchelsea.com/custom", form({}))).status, 200, "posts are served");
  assert.equal((await call("https://evil.example/shop")).status, 200, "other hosts are never redirected");
});

test("http moves to https for reads, and nothing sent over http is accepted", async () => {
  const response = await call("http://bakedinchelsea.com/admin/login?x=1");
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), "https://bakedinchelsea.com/admin/login?x=1");
  const www = await call("http://www.bakedinchelsea.com/");
  assert.equal(www.headers.get("location"), "https://bakedinchelsea.com/", "in one step");
  const posted = await call("http://bakedinchelsea.com/waitlist", form({ email: "a@example.com" }));
  assert.equal(posted.status, 403);
  assert.deepEqual(seen, [], "no route saw any of them");
  env.SITE_URL = "http://localhost:4173";
  assert.equal((await call("http://localhost:4173/")).status, 200, "development stays on http");
});

test("a sale's crowd on one shared address isn't turned away, and cakes keep their own limit", async () => {
  const statuses = [];
  for (let i = 0; i < 30; i++) {
    statuses.push(
      (await call("/api/popup-early", json({}))).status,
      (await call("/api/popup-orders", json({}))).status,
    );
  }
  assert.deepEqual([...new Set(statuses)], [200], "30 people asking, then paying, in one minute");
  assert.equal((await call("/api/popup-orders", json({}))).status, 429);
  assert.equal((await call("/api/orders", json({}))).status, 200);
});

test("errors show a generic page and log only the error name and location", async () => {
  respond = async () => {
    throw new Error("CHIP said: customer aisyah@example.com is invalid");
  };
  const api = await call("/api/days");
  assert.equal(api.status, 500);
  assert.deepEqual(await api.json(), { error: "Something went wrong. Try again." });
  const html = await call("/shop");
  assert.equal(html.status, 500);
  const text = await html.text();
  assert.doesNotMatch(text, /aisyah|CHIP|\.js:\d/, "no stack or message in the page");
  assert.match(text, /href="\/styles\.css"[\s\S]*logo\.svg[\s\S]*href="\/">Go to home page/, "in the shop's own look");
  respond = async () => {
    throw new Error('CHIP said:\n{"client":{"email":"aisyah@example.com"}}');
  };
  await call("/shop");
  for (const line of logs) assert.ok(!line.includes("aisyah"), "no message in the logs, even a multi-line one");
  assert.equal(events()[0].event, "request_failed");
  assert.equal(events()[0].error, "Error");
});

test("a refused form leads back to the page it was sent from, and only to one of ours", async () => {
  respond = async () => {
    throw new Error("down");
  };
  const back = async (/** @type {string | null} */ referer, method = "POST") => {
    const response = await call("/account/sign-in", { method, headers: referer ? { referer } : {} });
    return (await response.text()).match(/<a class="btn[^>]* href="([^"]*)">([^<]*)/)?.slice(1);
  };
  const home = ["/", "Go to home page"];
  assert.deepEqual(await back("https://bakedinchelsea.com/account?new"), [
    "https://bakedinchelsea.com/account?new",
    "Go back",
  ]);
  assert.deepEqual(await back("https://elsewhere.example/account"), home);
  assert.deepEqual(await back("not an address"), home);
  assert.deepEqual(await back(null), home);
  assert.deepEqual(await back("https://bakedinchelsea.com/account", "GET"), home, "a page is only opened again");
});

test("a placed order and a failed CHIP callback are logged with ids only", async () => {
  respond = async () => Response.json({ url: "https://gate.chip-in.asia/p/1", orderId: "BIC-ABC123" });
  await call("/api/orders", json({ name: "Aisyah", email: "aisyah@example.com" }));
  respond = async () => {
    throw new TypeError("fetch failed");
  };
  await call("/api/chip/callback", json({ id: "purchase-1", client: { email: "aisyah@example.com" } }));
  assert.deepEqual(events().slice(0, 2), [
    { event: "order_placed", orderId: "BIC-ABC123" },
    { event: "payment_callback_failed", status: 500, purchaseId: "purchase-1", error: "TypeError" },
  ]);
  for (const line of logs) assert.ok(!line.includes("aisyah"));
});

test("Turnstile is not enforced until both the secret and the site key are set", async () => {
  globalThis.fetch = async () => assert.fail("siteverify must not be called");
  assert.equal((await call("/custom", form({ name: "A" }))).status, 200);
  env.TURNSTILE_SECRET = "secret";
  env.TURNSTILE_SITE_KEY = "";
  assert.equal((await call("/custom", form({ name: "A" }))).status, 200, "deploy needs the secret before the widget");
});

test("with Turnstile on, custom requests need a valid token", async () => {
  env.TURNSTILE_SECRET = "secret";
  env.TURNSTILE_SITE_KEY = "site-key";
  /** @type {FormData[]} */
  const verified = [];
  globalThis.fetch = async (_url, init) => {
    const body = /** @type {FormData} */ (init.body);
    verified.push(body);
    return Response.json({ success: body.get("response") === "good" });
  };
  const blocked = await call("/custom", form({ name: "A" }));
  assert.equal(blocked.status, 403);
  assert.match(await blocked.text(), /Verification failed/);
  assert.equal((await call("/custom", form({ name: "A", "cf-turnstile-response": "bad" }))).status, 403);
  const ok = await call("/custom", form({ name: "A", "cf-turnstile-response": "good" }));
  assert.equal(ok.status, 200);
  assert.equal(verified.at(-1)?.get("remoteip"), "203.0.113.7");
  assert.equal(seen.length, 1);
  assert.match(seen[0].body, /cf-turnstile-response=good/, "the route still gets the whole form");
});

test("with Turnstile on, checkout needs a valid token in its JSON body", async () => {
  env.TURNSTILE_SECRET = "secret";
  env.TURNSTILE_SITE_KEY = "site-key";
  globalThis.fetch = async (_url, init) =>
    Response.json({ success: /** @type {FormData} */ (init.body).get("response") === "good" });
  const order = { name: "Aisyah", lines: [] };
  const blocked = await call("/api/orders", json(order));
  assert.equal(blocked.status, 403);
  assert.match((await blocked.json()).error, /Verification failed/);
  assert.equal((await call("/api/orders", json({ ...order, "cf-turnstile-response": "bad" }))).status, 403);
  assert.equal((await call("/api/orders", json({ ...order, "cf-turnstile-response": "good" }))).status, 200);
  assert.equal(seen.length, 1);
  assert.deepEqual(JSON.parse(seen[0].body), { ...order, "cf-turnstile-response": "good" });
});

test("a script that posts to a page's own address is refused in JSON it can show", async () => {
  env.TURNSTILE_SECRET = "secret";
  env.TURNSTILE_SITE_KEY = "site-key";
  const post = json({ name: "A" });
  const blocked = await call("/waitlist", { ...post, headers: { ...post.headers, accept: "application/json" } });
  assert.equal(blocked.status, 403);
  assert.match((await blocked.json()).error, /Verification failed/);
});

test("if Turnstile itself is down, checkouts go through, forms that send email wait, and the outage is logged", async () => {
  env.TURNSTILE_SECRET = "secret";
  env.TURNSTILE_SITE_KEY = "site-key";
  globalThis.fetch = async () => new Response("bad gateway", { status: 502 });
  assert.equal((await call("/api/orders", json({ "cf-turnstile-response": "x" }))).status, 200);
  assert.equal((await call("/api/popup-orders", json({ "cf-turnstile-response": "x" }))).status, 200);
  assert.equal(seen.length, 2);
  for (const path of ["/custom", "/waitlist"]) {
    const refused = await call(path, form({ "cf-turnstile-response": "x" }));
    assert.equal(refused.status, 503, path);
    assert.match(await refused.text(), /Try again in a minute/);
  }
  assert.equal(seen.length, 2);
  assert.equal(await verifyTurnstile("secret", "", "1.2.3.4"), "fail", "an empty token never passes");
  assert.equal(events()[0].event, "turnstile_unavailable");
});

test("a siteverify refusal of the request itself counts as a failed check", async () => {
  globalThis.fetch = async () => new Response("bad request", { status: 400 });
  assert.equal(await verifyTurnstile("secret", "x".repeat(2048), "1.2.3.4"), "fail");
  globalThis.fetch = async () => {
    throw new DOMException("timed out", "TimeoutError");
  };
  assert.equal(await verifyTurnstile("secret", "token", "1.2.3.4"), "unavailable");
});

test("a token Cloudflare can't have made is refused without asking", async () => {
  let asked = 0;
  globalThis.fetch = async () => {
    asked += 1;
    return new Response("", { status: 502 });
  };
  for (const token of ["", "x".repeat(2049), "two words", "naïve", "line\nbreak"])
    assert.equal(await verifyTurnstile("secret", token, "1.2.3.4"), "fail");
  assert.equal(asked, 0);
});

test("the stored network code needs the Worker's secret, so trying every address doesn't find it", async () => {
  const from = (/** @type {string} */ ip) => new Request(ORIGIN, { headers: { "cf-connecting-ip": ip } });
  const key = await clientKeyOf(from("203.0.113.7"), { TURNSTILE_SECRET: "secret" });
  assert.match(key ?? "", /^[0-9a-f]{64}$/);
  assert.equal(await clientKeyOf(from("203.0.113.7"), { TURNSTILE_SECRET: "secret" }), key);
  assert.notEqual(await clientKeyOf(from("203.0.113.8"), { TURNSTILE_SECRET: "secret" }), key);
  assert.notEqual(await clientKeyOf(from("203.0.113.7"), { TURNSTILE_SECRET: "other" }), key);
  assert.notEqual(await sha256Hex("203.0.113.7"), key);
  assert.equal(await clientKeyOf(new Request(ORIGIN), { TURNSTILE_SECRET: "secret" }), null);
});

test("IPv6 clients are limited per /64, so rotating addresses doesn't help", async () => {
  assert.equal(limitKey("2001:db8:0:1:aaaa::1"), "2001:db8:0:1::/64");
  assert.equal(limitKey("2001:DB8:0000:0001:ffff:ffff:ffff:ffff"), "2001:db8:0:1::/64");
  assert.equal(limitKey("2001:db8::7"), "2001:db8:0:0::/64");
  assert.equal(limitKey("203.0.113.7"), "203.0.113.7");
  for (let i = 0; i < 3; i++) await call("/custom", { ...form({}), ip: `2001:db8:0:1::${i + 1}` });
  assert.equal((await call("/custom", { ...form({}), ip: "2001:db8:0:1::99" })).status, 429);
});

test("GET /api/health checks the database and reports the deployed version", async () => {
  const healthEnv = {
    DB: localDb(),
    CF_VERSION_METADATA: { id: "v-1", tag: "abc123", timestamp: "2026-12-05T00:00:00Z" },
  };
  const url = new URL(`${ORIGIN}/api/health`);
  const ok = await healthRoute(new Request(url), healthEnv, ctx, url);
  assert.ok(ok);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), {
    ok: true,
    db: "ok",
    migration: migrationFiles().at(-1)?.name,
    version: { id: "v-1", tag: "abc123", timestamp: "2026-12-05T00:00:00Z" },
  });

  healthEnv.DB = {
    prepare() {
      throw new Error("D1 unavailable");
    },
  };
  const down = await healthRoute(new Request(url), healthEnv, ctx, url);
  assert.ok(down);
  assert.equal(down.status, 503);
  assert.equal((await down.json()).db, "error");
  assert.equal(
    await healthRoute(new Request(`${ORIGIN}/api/days`), healthEnv, ctx, new URL(`${ORIGIN}/api/days`)),
    null,
  );
});

test("the preview lock asks every page for the password, except CHIP's callback and the health check", async () => {
  env.PREVIEW_LOCK = "baked:baked";
  const basic = (pair) => ({ headers: { authorization: `Basic ${btoa(pair)}` } });

  for (const path of ["/", "/shop", "/styles.css", "/admin"]) {
    const refused = await call(path);
    assert.equal(refused.status, 401, path);
    assert.match(refused.headers.get("www-authenticate") ?? "", /^Basic realm=/);
    assert.equal(refused.headers.get("x-frame-options"), "DENY");
  }
  assert.equal((await call("/", basic("baked:wrong"))).status, 401);
  assert.equal((await call("/", { headers: { authorization: "Basic %%%" } })).status, 401);
  assert.equal((await call("/", { headers: { authorization: "Bearer baked:baked" } })).status, 401);
  assert.equal(seen.length, 0);

  assert.equal((await call("/shop", basic("baked:baked"))).status, 200);
  assert.equal((await call("/api/health")).status, 200);
  assert.equal((await call("/api/chip/callback", json({ id: "p1" }))).status, 200);
  assert.deepEqual(
    seen.map((r) => r.path),
    ["/shop", "/api/health", "/api/chip/callback"],
  );

  // www still moves to the apex first, so the prompt appears once, on the apex.
  const moved = await call("https://www.bakedinchelsea.com/shop");
  assert.equal(moved.status, 301);
});

test("while the database is closed, only the health check gets through", async () => {
  env.DATABASE_CLOSED = "1";
  for (const path of ["/shop", "/admin", "/waitlist/confirm?id=x"]) {
    const refused = await call(path);
    assert.equal(refused.status, 503, path);
    assert.equal(refused.headers.get("retry-after"), "120");
    assert.match(await refused.text(), /Try again in a few minutes/);
  }
  assert.equal((await call("/api/chip/callback", json({ id: "p1" }))).status, 503, "CHIP sends it again");
  assert.equal(seen.length, 0);
  assert.equal((await call("/api/health")).status, 200);
});

test("with no preview lock, pages need no password", async () => {
  env.PREVIEW_LOCK = "";
  assert.equal((await call("/")).status, 200);
});
