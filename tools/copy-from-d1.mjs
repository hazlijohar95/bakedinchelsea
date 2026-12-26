// The one-time move from D1 to Neon. Copies every table into an empty, migrated Postgres in one transaction, then reads
// both back and compares every row.
//   npx cf d1 query <D1 id> --sql "$(node tools/copy-from-d1.mjs --sql)" > d1.json    all tables at one moment
//   DATABASE_URL=postgres://... node tools/copy-from-d1.mjs d1.json
// d1.json holds customers' details: keep it private and delete it afterwards.
import { readFileSync } from "node:fs";
import { Client } from "@neondatabase/serverless";

/** Each table after the ones it points at, with what makes a row its own. */
const TABLES = {
  products: "slug",
  product_prices: "slug, size",
  settings: "key",
  day_overrides: "date",
  popups: "id",
  popup_flavours: "popup_id, slug",
  custom_requests: "id",
  orders: "id",
  order_items: "order_id, line",
  // No key of its own: rowid is the order things happened in, which Postgres keeps as `seq`.
  order_events: "rowid",
  popup_tally: "id",
  popup_door_taps: "id",
  priority_list: "id",
  waitlists: "id",
  waitlist_entries: "id",
  notifications: "kind, ref, recipient",
  login_tokens: "token_hash",
  sessions: "id_hash",
};
const names = Object.keys(TABLES);

/** A row as text, without the number only Postgres has. @param {Record<string, unknown>} row */
const plain = ({ seq: _, ...row }) => JSON.stringify(Object.entries(row).sort());

/** @param {string} file */
async function copy(file) {
  const answer = JSON.parse(readFileSync(file, "utf8"));
  const results = Array.isArray(answer) ? answer : answer.result;
  if (results?.length !== names.length || results.some((r) => r.success === false || !Array.isArray(r.results)))
    throw new Error(`Expected ${names.length} lists of rows, one per table.`);

  const db = new Client(process.env.DATABASE_URL);
  await db.connect();
  try {
    await db.query("BEGIN");
    for (const table of names) {
      const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM ${table}`);
      if (rows[0].n) throw new Error(`${table} already has ${rows[0].n} rows. Copy into an empty database.`);
    }
    for (const [i, table] of names.entries()) {
      for (const row of results[i].results) {
        const columns = Object.keys(row);
        await db.query(
          `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, n) => `$${n + 1}`).join(", ")})`,
          Object.values(row),
        );
      }
    }
    let different = 0;
    for (const [i, table] of names.entries()) {
      const { rows } = await db.query(`SELECT * FROM ${table} ORDER BY ${TABLES[table].replace("rowid", "seq")}`);
      let [from, to] = [results[i].results.map(plain), rows.map(plain)];
      // Only a history has an order worth checking; the rest are compared as sets.
      if (table !== "order_events") [from, to] = [from.sort(), to.sort()];
      const wrong = Array.from({ length: Math.max(from.length, to.length) }, (_, n) => from[n] !== to[n]);
      const count = wrong.filter(Boolean).length;
      different += count;
      console.log(
        `${table.padEnd(18)} ${String(from.length).padStart(5)} rows  ${count ? `${count} DIFFERENT` : "same"}`,
      );
    }
    if (different) throw new Error(`${different} rows differ. Nothing was kept.`);
    await db.query("COMMIT");
    console.log("Copied. Every row matches.");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    await db.end();
  }
}

const [input] = process.argv.slice(2);
if (input === "--sql") console.log(names.map((t) => `SELECT * FROM ${t} ORDER BY ${TABLES[t]}`).join("; "));
else await copy(input);
