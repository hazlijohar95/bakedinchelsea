import assert from "node:assert/strict";
import { test } from "node:test";
import { localD1 } from "../tools/d1-local.mjs";
import {
  checkSession,
  createSession,
  deleteSession,
  issueLoginToken,
  newSecret,
  parseCookies,
  purgeExpired,
  redeemLoginToken,
  sessionCookie,
  sha256Hex,
} from "../worker/admin/auth.js";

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
  const db = localD1();
  const token = await issueLoginToken(db, "marina@example.com", at(0));
  assert.ok(token);
  const stored = await db.prepare("SELECT token_hash FROM login_tokens").first("token_hash");
  assert.equal(stored, await sha256Hex(token));
  assert.equal(await redeemLoginToken(db, token, at(MIN)), "marina@example.com");
  assert.equal(await redeemLoginToken(db, token, at(MIN)), null, "second use is refused");
  assert.equal(await redeemLoginToken(db, "not-a-token", at(MIN)), null);
});

test("a sign-in token expires after 15 minutes", async () => {
  const db = localD1();
  const token = await issueLoginToken(db, "marina@example.com", at(0));
  assert.equal(await redeemLoginToken(db, token, at(15 * MIN)), null);
});

test("only one sign-in email per minute per address", async () => {
  const db = localD1();
  assert.ok(await issueLoginToken(db, "marina@example.com", at(0)));
  assert.equal(await issueLoginToken(db, "marina@example.com", at(59_000)), null);
  assert.ok(await issueLoginToken(db, "other@example.com", at(59_000)), "other addresses are not throttled");
  assert.ok(await issueLoginToken(db, "marina@example.com", at(61_000)));
});

test("sessions last 30 days and end on sign-out", async () => {
  const db = localD1();
  const id = await createSession(db, "marina@example.com", at(0));
  assert.equal(await sessionEmail(db, id, at(30 * 24 * 60 * MIN)), null);
  assert.equal(await sessionEmail(db, id, at(14 * 24 * 60 * MIN)), "marina@example.com");
  const stored = await db.prepare("SELECT id_hash FROM sessions").first("id_hash");
  assert.equal(stored, await sha256Hex(id), "only the hash is stored");
  await deleteSession(db, id);
  assert.equal(await sessionEmail(db, id, at(0)), null);
});

test("purgeExpired removes only expired tokens and sessions", async () => {
  const db = localD1();
  await issueLoginToken(db, "old@example.com", at(0));
  await createSession(db, "old@example.com", at(0));
  const fresh = await createSession(db, "new@example.com", at(29 * 24 * 60 * MIN));
  await purgeExpired(db, at(30 * 24 * 60 * MIN));
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM login_tokens").first("n"), 0);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM sessions").first("n"), 1);
  assert.equal(await sessionEmail(db, fresh, at(30 * 24 * 60 * MIN)), "new@example.com");
});
