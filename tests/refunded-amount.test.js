// 0004_refunded_amount.sql fills in refunds made before it: passes in full, cakes from their history, and nothing where
// the amount was never recorded.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const file = (/** @type {string} */ name) => readFileSync(new URL(`../postgres/${name}`, import.meta.url), "utf8");

test("refunds from before the amount was kept are filled in where it's known", async () => {
  const pg = await PGlite.create();
  await pg.exec(file("0001_schema.sql"));
  const order = (/** @type {string} */ id, /** @type {string} */ kind, /** @type {string | null} */ refundedBy) =>
    pg.exec(`INSERT INTO orders (id, access_key, kind, status, name, email, phone, pickup_date, pickup_slot, cakes, total_sen,
        created_at, updated_at, refunded_at) VALUES ('${id}', 'k', '${kind}', 'cancelled', '', '', '', '2027-01-01', '', 1,
        250000, 'x', 'x', ${refundedBy ? "'x'" : "NULL"});
      ${refundedBy ? `INSERT INTO order_events (order_id, at, status, actor) VALUES ('${id}', 'x', 'refunded', '${refundedBy}')` : ""}`);
  await order("part", "menu", "marina@example.com, RM1,240.50 through CHIP");
  await order("marked", "menu", "marina@example.com");
  await order("pass", "popup", "marina@example.com through CHIP");
  await order("owed", "menu", null);
  await pg.exec(file("0004_refunded_amount.sql"));
  const { rows } = await pg.query("SELECT id, refunded_sen FROM orders ORDER BY id");
  assert.deepEqual(rows, [
    { id: "marked", refunded_sen: null },
    { id: "owed", refunded_sen: null },
    { id: "part", refunded_sen: 124050 },
    { id: "pass", refunded_sen: 250000 },
  ]);
});
