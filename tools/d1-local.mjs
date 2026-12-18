// A D1Database stand-in over node:sqlite, loaded from migrations/, so shop tests and the preview run the real queries.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migrations = new URL("../migrations/", import.meta.url);
const devState = new URL("../.cloudflare/state/v3/d1/miniflare-D1DatabaseObject/", import.meta.url);

/** The file of the local database `npm run dev` uses: the one that isn't miniflare's metadata. */
export function devDatabasePath() {
  const names = readdirSync(devState).filter((n) => n.endsWith(".sqlite") && n !== "metadata.sqlite");
  if (names.length !== 1) throw new Error(`Expected one local database in ${devState.pathname}; run npm run db:local.`);
  return new URL(names[0], devState).pathname;
}
const READS = /^\s*(select|with)\b/i;
const RETURNING = /\breturning\b/i;

/** @param {string} [path]  An existing database file to open as it is; without one, a fresh in-memory database. */
export function localD1(path) {
  const sqlite = new DatabaseSync(path ?? ":memory:");
  const files = path ? [] : readdirSync(migrations).filter((f) => f.endsWith(".sql"));
  for (const file of files.sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }

  const statement = (sql, params = []) => ({
    sql,
    params,
    bind: (...values) => statement(sql, values),
    exec() {
      const stmt = sqlite.prepare(sql);
      if (READS.test(sql)) return { results: stmt.all(...params).map((r) => ({ ...r })), meta: { changes: 0 } };
      if (RETURNING.test(sql)) {
        const results = stmt.all(...params).map((r) => ({ ...r }));
        return { results, meta: { changes: results.length } };
      }
      const { changes } = stmt.run(...params);
      return { results: [], meta: { changes: Number(changes) } };
    },
    async first(column) {
      const row = this.exec().results[0];
      if (!row) return null;
      return column ? (row[column] ?? null) : row;
    },
    async all() {
      return this.exec();
    },
    async run() {
      return this.exec();
    },
  });

  return {
    sqlite,
    prepare: (sql) => statement(sql),
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((s) => s.exec());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
