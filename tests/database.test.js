// worker/database.js against a local Postgres: what every query module relies on.
import assert from "node:assert/strict";
import { test } from "node:test";
import { neonConfig } from "@neondatabase/serverless";
import { localDb } from "../tools/local-db.mjs";
import { listOrders } from "../worker/db/orders.js";
import { deleteDraft, getPopup, insertPopup, savedBy, updatePopup } from "../worker/db/popups.js";
import { withEvent } from "../worker/db/rows.js";

/** What reaches Neon while `work` runs. @param {() => Promise<unknown>} work */
async function sent(work) {
  const calls = [];
  const through = neonConfig.fetchFunction;
  neonConfig.fetchFunction = (url, init) => {
    calls.push({ body: JSON.parse(init.body), headers: new Headers(init.headers) });
    return through(url, init);
  };
  await work().finally(() => {
    neonConfig.fetchFunction = through;
  });
  return calls;
}

test("numbers and yes-or-no answers read as numbers, and text stays text", async () => {
  const row = await localDb()
    .prepare(
      "SELECT COUNT(*) AS n, SUM(sort) AS total, 1.5 AS part, true AS yes, false AS no, '007' AS word, NULL AS none FROM products",
    )
    .first();
  assert.deepEqual(row, { n: 10, total: 550, part: 1.5, yes: 1, no: 0, word: "007", none: null });
});

test("every write waits its turn first, in one transaction; reads take no lock and can't write", async () => {
  const db = localDb();
  const writes = await sent(async () => {
    await db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").bind("a", "1").run();
    await db.batch([
      db.prepare("SELECT 1"),
      db.prepare("UPDATE settings SET value = ?1 WHERE key = ?2 OR value = ?1").bind("2", "a"),
    ]);
    await db.prepare("DELETE FROM settings WHERE key = ? RETURNING value").bind("a").first("value");
    await db.prepare(withEvent("UPDATE orders SET note = '' WHERE id = ?")).bind("none", "t", "paid", "x").run();
  });
  assert.equal(writes.length, 4, "one trip each");
  for (const { body, headers } of writes) {
    assert.match(body.queries[0].query, /pg_advisory_xact_lock/);
    assert.equal(
      headers.get("neon-batch-isolation-level"),
      "ReadCommitted",
      "so each statement sees the write before it",
    );
  }
  const reads = await sent(() => db.batch([db.prepare("SELECT 1"), db.prepare("SELECT updated_at FROM orders")]));
  assert.equal(reads[0].body.queries.length, 2);
  assert.equal(reads[0].headers.get("neon-batch-read-only"), "true");
  assert.equal(reads[0].headers.get("neon-batch-isolation-level"), "RepeatableRead", "so both see the same moment");
});

test("a batch that fails leaves nothing behind", async () => {
  const db = localDb();
  const insert = (/** @type {string} */ key) =>
    db.prepare("INSERT INTO settings (key, value) VALUES (?, '')").bind(key);
  await assert.rejects(db.batch([insert("a"), insert("b"), insert("a")]), { code: "23505" });
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM settings").first("n"), 0);
});

test("a NUL in what someone typed is dropped, since Postgres refuses it", async () => {
  assert.equal(await localDb().prepare("SELECT ?::text AS v").bind("a\0b").first("v"), "ab");
});

test("an update's history line is written only when the update happened", async () => {
  const db = localDb();
  await db
    .prepare(
      `INSERT INTO orders (id, access_key, status, name, email, phone, pickup_date, pickup_slot, cakes, total_sen, paid_at,
         created_at, updated_at) VALUES ('BIC-AAAAAA', 'k', 'paid', '', '', '', '2026-12-30', '11-13', 1, 100, '2026-12-02', '', '')`,
    )
    .run();
  const bake = () =>
    db
      .prepare(withEvent("UPDATE orders SET status = 'baking' WHERE id = ? AND status = 'paid'"))
      .bind("BIC-AAAAAA", "2026-12-03", "baking", "marina")
      .run();
  assert.equal((await bake()).meta.changes, 1);
  assert.equal((await bake()).meta.changes, 0);
  const { results } = await db.prepare("SELECT order_id, at, status, actor FROM order_events").all();
  assert.deepEqual(results, [{ order_id: "BIC-AAAAAA", at: "2026-12-03", status: "baking", actor: "marina" }]);

  assert.equal((await listOrders(db, { paidSince: "2026-12-01" })).length, 1);
  assert.equal((await listOrders(db, { paidSince: "2026-12-02" })).length, 0);
});

test("a pop-up remembers which open editor saved it last", async () => {
  const db = localDb();
  const popup = await getPopup(db, "popup-01");
  assert.ok(popup);
  assert.equal(await savedBy(db, "popup-01", "tab-1"), false);
  assert.equal(await updatePopup(db, "popup-01", popup, { notify: false, editor: "tab-1" }, new Date()), true);
  assert.equal(await savedBy(db, "popup-01", "tab-1"), true);
  assert.equal(await savedBy(db, "popup-01", "tab-2"), false);
});

test("deleting a draft takes its flavours with it, and only a draft goes", async () => {
  const db = localDb();
  const popup = await getPopup(db, "popup-01");
  assert.ok(popup);
  const flavours = [{ slug: "mango", name: "Mango", stock: 3 }];
  assert.equal(await insertPopup(db, "draft-1", { ...popup, flavours }, new Date()), true);
  const place = (/** @type {string} */ id, /** @type {string | null} */ popupId, /** @type {number} */ position) =>
    db
      .prepare(
        `INSERT INTO priority_list (id, position, name, phone, email, email_key, note, popup_id, created_at)
         VALUES (?, ?, 'Mia', '+60123456789', '', '', '', ?, '2026-12-01T00:00:00.000Z')`,
      )
      .bind(id, position, popupId)
      .run();
  await place("kept", "popup-01", 1001);
  await place("anywhere", null, 1002);
  await place("draft", "draft-1", 1003);
  assert.equal(await deleteDraft(db, "popup-01"), false, "published");
  assert.equal(await deleteDraft(db, "draft-1"), true);
  const { results } = await db.prepare("SELECT id FROM priority_list WHERE position > 1000 ORDER BY position").all();
  assert.deepEqual(
    results.map((r) => r.id),
    ["kept", "anywhere"],
    "a later pop-up with the same id finds nobody waiting",
  );
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM popup_flavours").first("n"), 0);
});
