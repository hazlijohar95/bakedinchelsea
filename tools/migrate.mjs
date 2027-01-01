// Brings a database up to date: runs each file in postgres/ that it hasn't had, in order, and remembers it.
//   DATABASE_URL=postgres://... node tools/migrate.mjs
// `npm run dev` does the same to the local one when it starts.
import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Client } from "@neondatabase/serverless";

const folder = new URL("../postgres/", import.meta.url);
/** Every migration, in order. */
export const migrationFiles = () =>
  readdirSync(folder)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, sql: readFileSync(new URL(name, folder), "utf8") }));

/** Where a database keeps which files it has had. */
export const APPLIED_SQL =
  "CREATE TABLE IF NOT EXISTS applied_migrations (name TEXT PRIMARY KEY, at TIMESTAMPTZ DEFAULT now());";

/**
 * @param {{ script: (sql: string) => Promise<unknown>, query: (sql: string, values: unknown[]) => Promise<{ rows: { name: string }[] }> }} db
 *   `script` runs several statements as one transaction, as Postgres does with a script sent whole.
 * @returns {Promise<string[]>} The files it ran.
 */
export async function migrate(db) {
  await db.script(APPLIED_SQL);
  const { rows } = await db.query("SELECT name FROM applied_migrations", []);
  const done = new Set(rows.map((r) => r.name));
  const due = migrationFiles().filter((m) => !done.has(m.name));
  for (const { name, sql } of due) {
    // A change to a table waits for whoever is using it, and everyone after waits behind the change. On the live
    // database it gives up instead, changing nothing; run it again.
    await db.script(
      `BEGIN;\nSET LOCAL lock_timeout = '5s';\n${sql}\nINSERT INTO applied_migrations (name) VALUES ('${name}');\nCOMMIT;`,
    );
  }
  return due.map((m) => m.name);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const client = new Client(process.env.DATABASE_URL);
  await client.connect();
  try {
    const ran = await migrate({
      script: (sql) => client.query(sql),
      query: (sql, values) => client.query(sql, values),
    });
    console.log(ran.length ? `Applied ${ran.join(", ")}.` : "Already up to date.");
  } finally {
    await client.end();
  }
}
