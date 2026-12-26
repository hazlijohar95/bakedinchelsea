// Migration 0012 against a menu and an order that exist before it, as production's will.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { localDb } from "../tools/local-db.mjs";
import { getOrder } from "../worker/db/orders.js";
import { cakeName } from "../worker/emails/digest.js";

const dir = new URL("../migrations/", import.meta.url);
const run = (/** @type {DatabaseSync} */ db, /** @type {string} */ file) =>
  db.exec(readFileSync(new URL(file, dir), "utf8"));

const ORDER = `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot,
    cakes, total_sen, created_at, updated_at)
  VALUES ('BIC-AAAAAA', 'k', 'menu', 'paid', 'A', 'a@example.com', '', '', '2026-12-12', '11-13', 1, 27000,
    '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
  INSERT INTO order_items (order_id, line, slug, name, size, size_label, qty, message, unit_price_sen)
  VALUES ('BIC-AAAAAA', 0, 'black-forest', 'Black Forest', '6in', '6"', 1, '', 27000);`;

test("8 inch prices move to 9 inch, 6 inch goes, and cakes and orders are untouched", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql") && f < "0012");
  for (const file of files.sort()) run(db, file);
  db.exec("DELETE FROM product_prices WHERE size = '6in'");
  db.exec("UPDATE product_prices SET price_sen = 32000 WHERE slug = 'black-forest'");
  db.exec(ORDER);
  const products = db.prepare("SELECT * FROM products ORDER BY slug").all();

  run(db, "0012_nine_inch.sql");

  assert.deepEqual(db.prepare("SELECT * FROM products ORDER BY slug").all(), products);
  const prices = db.prepare("SELECT slug, size, price_sen FROM product_prices").all();
  assert.equal(prices.length, products.length);
  assert.ok(prices.every((p) => p.size === "9in"));
  assert.equal(prices.find((p) => p.slug === "black-forest")?.price_sen, 32000);
  assert.equal(db.prepare("SELECT size FROM order_items").get()?.size, "6in");
  const add = db.prepare("INSERT INTO product_prices (slug, size, price_sen) VALUES ('black-forest', ?, 100)");
  add.run("8in");
  assert.throws(() => add.run("6in"), /CHECK/);
});

test("an order for the retired 6 inch still says so", async () => {
  const db = localDb();
  await db.batch(
    ORDER.split(";")
      .filter(Boolean)
      .map((sql) => db.prepare(sql)),
  );
  const order = await getOrder(db, "BIC-AAAAAA");
  assert.equal(order.items[0].size, "6in");
  assert.equal(cakeName(order.items[0]), 'Black Forest 6"');
});
