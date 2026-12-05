// A D1Database stand-in over node:sqlite, loaded from migrations/, so shop tests and the preview run the real queries.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migrations = new URL("../migrations/", import.meta.url);
const READS = /^\s*(select|with)\b/i;
const RETURNING = /\breturning\b/i;

export function localD1() {
  const sqlite = new DatabaseSync(":memory:");
  const files = readdirSync(migrations).filter((f) => f.endsWith(".sql"));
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
