import assert from "node:assert/strict";
import { test } from "node:test";
import { localD1 } from "../tools/d1-local.mjs";
import { createAdminRoutes } from "../worker/admin/app.js";
import { SESSION_TTL_MS } from "../worker/admin/auth.js";

const ORIGIN = "http://localhost:8787";
const ADMIN = "marina@example.com";
const DAY = 24 * 60 * 60_000;

function harness() {
  const db = localD1();
  const env = { DB: db, ADMIN_EMAILS: `${ADMIN},other@example.com`, SITE_URL: ORIGIN, DEV: "1" };
  /** @type {{ to: string, text: string }[]} */
  const mails = [];
  const routes = createAdminRoutes({
    sendEmail: async (_env, mail) => void mails.push(mail),
    updateStatus: async () => true,
    quoteRequest: async () => ({ ok: true, orderId: "BIC-QUOTE2" }),
  });
  let session = "";
  /** @param {string} path @param {{ form?: Record<string, string>, cookie?: string }} [o] */
  async function call(path, { form, cookie = session } = {}) {
    const url = new URL(path, ORIGIN);
    const headers = new Headers({ cookie });
    if (form) headers.set("origin", ORIGIN);
    /** @type {Promise<unknown>[]} */
    const pending = [];
    const response = await routes(
      new Request(url, { method: form ? "POST" : "GET", headers, body: form ? new URLSearchParams(form) : undefined }),
      /** @type {never} */ (env),
      /** @type {never} */ ({ waitUntil: (/** @type {Promise<unknown>} */ p) => pending.push(p) }),
      url,
    );
    await Promise.all(pending);
    if (!response) throw new Error(`${path} is not an admin route`);
    return response;
  }
  async function signIn() {
    await call("/admin/login", { form: { email: ADMIN } });
    const token = new URL(mails.at(-1)?.text.match(/http\S+/)?.[0] ?? "").searchParams.get("t") ?? "";
    const response = await call("/admin/auth", { form: { t: token } });
    session = (response.headers.get("set-cookie") ?? "").split(";")[0];
    return session;
  }
  return { db, mails, call, signIn };
}

test("a session she keeps using doesn't end 30 days after sign-in", async () => {
  const { db, call, signIn } = harness();
  const cookie = await signIn();
  const setExpiry = (/** @type {number} */ ms) =>
    db
      .prepare("UPDATE sessions SET expires_at = ?")
      .bind(new Date(Date.now() + ms).toISOString())
      .run();
  const expiry = async () =>
    Date.parse(String(await db.prepare("SELECT expires_at FROM sessions").first("expires_at")));

  await setExpiry(20 * DAY);
  const before = await expiry();
  const fresh = await call("/admin");
  assert.equal(fresh.status, 200);
  assert.equal(fresh.headers.get("set-cookie"), null, "more than half left: no write, no cookie");
  assert.equal(await expiry(), before);

  await setExpiry(10 * DAY);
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
  const page = await (await call("/admin/login?sent=again", { cookie: "" })).text();
  assert.match(page, /We sent a link a moment ago\. Use that one, or try again in a minute\./);
});
