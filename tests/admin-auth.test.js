import assert from "node:assert/strict";
import { test } from "node:test";
import { localDb } from "../tools/local-db.mjs";
import {
  adminSession,
  checkSession,
  createSession,
  deleteSession,
  issueLoginToken,
  purgeExpired,
  redeemLoginToken,
  renewSession,
  SESSION_RECHECK_MS,
  sessionCookie,
} from "../worker/admin/auth.js";
import { parseCookies } from "../worker/http.js";
import { newSecret, sha256Hex } from "../worker/security/secrets.js";

const MIN = 60_000;
const at = (ms) => new Date(Date.UTC(2026, 11, 5, 3) + ms);
/** @param {D1Database} db @param {string} id @param {Date} now */
const sessionEmail = async (db, id, now) => (await checkSession(db, id, now))?.email ?? null;

test("sha256Hex matches the standard test vector", async () => {
  assert.equal(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("secrets are 32 random bytes in base64url", () => {
  const a = newSecret();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, newSecret());
});

test("parseCookies keeps the first value of a name and values containing =", () => {
  const cookies = parseCookies("theme=dark; bic_admin=abc=; bic_admin=second; junk");
  assert.equal(cookies.get("theme"), "dark");
  assert.equal(cookies.get("bic_admin"), "abc=");
  assert.equal(parseCookies(null).size, 0);
});

test("the session cookie is __Host- and Secure in production, plain over local http", () => {
  const prod = sessionCookie({});
  assert.equal(prod.set("ID"), "__Host-bic_admin=ID; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=2592000");
  assert.equal(prod.clear(), "__Host-bic_admin=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0");
  const dev = sessionCookie({ DEV: "1" });
  assert.equal(dev.set("ID"), "bic_admin=ID; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000");
  const request = new Request("http://localhost/admin", { headers: { cookie: "__Host-bic_admin=P; bic_admin=D" } });
  assert.equal(prod.read(request), "P");
  assert.equal(dev.read(request), "D");
});

test("a sign-in token is stored hashed and works once", async () => {
  const db = localDb();
  const token = await issueLoginToken(db, "marina@example.com", at(0));
  assert.ok(token);
  const stored = await db.prepare("SELECT token_hash FROM login_tokens").first("token_hash");
  assert.equal(stored, await sha256Hex(token));
  assert.equal(await redeemLoginToken(db, token, at(MIN)), "marina@example.com");
  assert.equal(await redeemLoginToken(db, token, at(MIN)), null, "second use is refused");
  assert.equal(await redeemLoginToken(db, "not-a-token", at(MIN)), null);
});

test("a sign-in token expires after 15 minutes", async () => {
  const db = localDb();
  const token = await issueLoginToken(db, "marina@example.com", at(0));
  assert.equal(await redeemLoginToken(db, token, at(15 * MIN)), null);
});

test("only one sign-in email per minute per address", async () => {
  const db = localDb();
  assert.ok(await issueLoginToken(db, "marina@example.com", at(0)));
  assert.equal(await issueLoginToken(db, "marina@example.com", at(59_000)), null);
  assert.ok(await issueLoginToken(db, "other@example.com", at(59_000)), "other addresses are not throttled");
  assert.ok(await issueLoginToken(db, "marina@example.com", at(61_000)));
});

test("asking all day for someone else's sign-in link sends her about 60 emails, not hundreds", async () => {
  const db = localDb();
  let sent = 0;
  for (let m = 0; m < 24 * 60; m += 5) if (await issueLoginToken(db, "marina@example.com", at(m * MIN + m))) sent++;
  assert.ok(sent > 40 && sent <= 62, String(sent));
});

test("a session signed out elsewhere can't change anything, nor be renewed", async () => {
  const db = localDb();
  const id = await createSession(db, "marina@example.com", at(0));
  assert.equal(await sessionEmail(db, id, at(MIN)), "marina@example.com");
  await db.prepare("DELETE FROM sessions").run(); // from another isolate, so this one still remembers it
  assert.equal(await sessionEmail(db, id, at(MIN + 1)), "marina@example.com");
  assert.equal(await checkSession(db, id, at(MIN + 1), { fresh: true }), null);
  assert.equal(await renewSession(db, id, at(MIN + 2)), false);
  assert.equal(await sessionEmail(db, id, at(MIN + 3)), null, "and it is forgotten here");
});

test("sessions last 30 days and end on sign-out", async () => {
  const db = localDb();
  const id = await createSession(db, "marina@example.com", at(0));
  assert.equal(await sessionEmail(db, id, at(30 * 24 * 60 * MIN)), null);
  assert.equal(await sessionEmail(db, id, at(14 * 24 * 60 * MIN)), "marina@example.com");
  const stored = await db.prepare("SELECT id_hash FROM sessions").first("id_hash");
  assert.equal(stored, await sha256Hex(id), "only the hash is stored");
  await deleteSession(db, id);
  assert.equal(await sessionEmail(db, id, at(0)), null);
});

test("a session read in the last minute is trusted without asking the database again", async () => {
  const db = localDb();
  const id = await createSession(db, "marina@example.com", at(0));
  /** @type {string[]} */
  const reads = [];
  const D1 = {
    ...db,
    prepare: (/** @type {string} */ sql) => {
      reads.push(sql);
      return db.prepare(sql);
    },
  };
  assert.equal(await sessionEmail(D1, id, at(MIN)), "marina@example.com");
  assert.equal(await sessionEmail(D1, id, at(MIN + SESSION_RECHECK_MS - 1)), "marina@example.com");
  assert.equal(reads.length, 1, "the second check came from memory");
  await db.prepare("DELETE FROM sessions").run();
  assert.equal(await sessionEmail(D1, id, at(MIN + SESSION_RECHECK_MS)), null, "after a minute it reads again");
  assert.equal(reads.length, 2);

  const out = await createSession(db, "marina@example.com", at(0));
  assert.equal(await sessionEmail(db, out, at(MIN)), "marina@example.com");
  await deleteSession(db, out);
  assert.equal(await sessionEmail(db, out, at(MIN + 1)), null, "signing out forgets it at once");
});

test("a session read that was under way when she signed out isn't remembered", async () => {
  const db = localDb();
  const id = await createSession(db, "marina@example.com", at(0));
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  // The session read finds the row, then waits, as one in flight would, until the sign-out has gone through.
  const D1 = {
    ...db,
    prepare: (/** @type {string} */ sql) => {
      const statement = db.prepare(sql);
      if (!sql.startsWith("SELECT email")) return statement;
      return {
        bind: (/** @type {unknown[]} */ ...values) => {
          const bound = statement.bind(...values);
          return {
            first: async () => {
              const row = await bound.first();
              await held;
              return row;
            },
          };
        },
      };
    },
  };
  const reading = sessionEmail(D1, id, at(MIN));
  await deleteSession(db, id);
  release();
  assert.equal(await reading, null, "the read that raced the sign-out doesn't let her in");
  assert.equal(await sessionEmail(db, id, at(MIN + 1)), null, "nor does a later check in the same minute");
});

test("on a busy day the links to one address slow down, even once the old ones are cleared", async () => {
  const db = localDb();
  const day = 24 * 60 * MIN;
  const ask = async (/** @type {number} */ ms) => Boolean(await issueLoginToken(db, "marina@example.com", at(ms)));
  for (let i = 0; i < 10; i++) assert.ok(await ask(i * 2 * MIN), `link ${i + 1}`);
  await purgeExpired(db, at(18 * MIN + 1));
  assert.equal(await ask(20 * MIN), false, "the eleventh waits ten minutes, not one");
  assert.ok(await ask(28 * MIN), "but she is never locked out");
  await purgeExpired(db, at(2 * day));
  assert.ok(await ask(2 * day));
  assert.ok(await ask(2 * day + 2 * MIN), "and the next day starts again");
});

test("an address taken off the list loses its sessions for good", async () => {
  const db = localDb();
  const env = { DB: db, DEV: "1", ADMIN_EMAILS: "marina@example.com, hazli@example.com" };
  const id = await createSession(db, "hazli@example.com", at(0));
  const request = new Request("http://localhost/admin", { headers: { cookie: `bic_admin=${id}` } });
  assert.equal((await adminSession(request, env, at(1000))).admin, "hazli@example.com");
  assert.equal((await adminSession(request, { ...env, ADMIN_EMAILS: "marina@example.com" }, at(2000))).admin, null);
  assert.equal((await adminSession(request, env, at(3000))).admin, null, "putting it back doesn't bring them back");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM sessions").first())?.n, 0);
});

test("purgeExpired removes only expired tokens and sessions", async () => {
  const db = localDb();
  await issueLoginToken(db, "old@example.com", at(0));
  await createSession(db, "old@example.com", at(0));
  const fresh = await createSession(db, "new@example.com", at(29 * 24 * 60 * MIN));
  await purgeExpired(db, at(30 * 24 * 60 * MIN));
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM login_tokens").first("n"), 0);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM sessions").first("n"), 1);
  assert.equal(await sessionEmail(db, fresh, at(30 * 24 * 60 * MIN)), "new@example.com");
});
