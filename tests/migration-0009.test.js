// Migration 0009 against rows that exist before it, as production's will.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const dir = new URL("../migrations/", import.meta.url);
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const run = (/** @type {DatabaseSync} */ db, /** @type {string} */ file) =>
  db.exec(readFileSync(new URL(file, dir), "utf8"));

/** A database migrated up to, not including, 0009, with foreign keys on as in D1. */
function before0009() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of files.filter((f) => f < "0009")) run(db, file);
  return db;
}

/** @param {DatabaseSync} db @param {string} id @param {string} slot @param {string} [kind] */
function order(db, id, slot, kind = "menu") {
  db.prepare(
    `INSERT INTO orders (id, access_key, kind, status, name, email, phone, note, pickup_date, pickup_slot, cakes,
       total_sen, created_at, updated_at) VALUES (?, 'k', ?, 'paid', 'A', 'a@example.com', '', '', '2026-12-12', ?, 1,
       1000, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
  ).run(id, kind, slot);
  db.prepare(
    `INSERT INTO order_items (order_id, line, slug, name, size, size_label, qty, message, unit_price_sen)
     VALUES (?, 0, 'black-forest', 'Black Forest', '6in', '6"', 1, '', 1000)`,
  ).run(id);
}

const labels = (/** @type {DatabaseSync} */ db) =>
  Object.fromEntries(
    db
      .prepare("SELECT id, pickup_slot_label AS label FROM orders ORDER BY id")
      .all()
      .map((r) => [r.id, r.label]),
  );

test("existing orders get the label their time had, and keep their items and day notes", () => {
  const db = before0009();
  db.prepare("INSERT INTO settings (key, value) VALUES ('shop', ?)").run(
    JSON.stringify({
      slots: [
        { id: "11-13", label: "11am–1:30pm" },
        { id: "eve", label: "6–8pm" },
      ],
    }),
  );
  order(db, "BIC-AAAAAA", "11-13");
  order(db, "BIC-BBBBBB", "eve");
  order(db, "BIC-CCCCCC", "14-16");
  order(db, "BIC-DDDDDD", "gone");
  db.prepare("INSERT INTO day_overrides (date, capacity, note) VALUES ('2026-12-24', 0, 'Closed for Christmas')").run();
  run(db, "0009_admin.sql");
  assert.deepEqual(labels(db), {
    "BIC-AAAAAA": "11am–1:30pm",
    "BIC-BBBBBB": "6–8pm",
    "BIC-CCCCCC": "2–4pm",
    "BIC-DDDDDD": null,
  });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM order_items").get()?.n, 4);
  assert.deepEqual(
    { ...db.prepare("SELECT * FROM day_overrides").get() },
    {
      date: "2026-12-24",
      capacity: 0,
      note: "Closed for Christmas",
    },
  );
});

test("orders get the default labels when settings were never saved, and broken settings don't stop the migration", () => {
  const plain = before0009();
  order(plain, "BIC-AAAAAA", "16-18");
  run(plain, "0009_admin.sql");
  assert.deepEqual(labels(plain), { "BIC-AAAAAA": "4–6pm" });

  const broken = before0009();
  broken.prepare("INSERT INTO settings (key, value) VALUES ('shop', '{not json')").run();
  order(broken, "BIC-AAAAAA", "11-13");
  run(broken, "0009_admin.sql");
  assert.deepEqual(labels(broken), { "BIC-AAAAAA": "11am–1pm" });
});
