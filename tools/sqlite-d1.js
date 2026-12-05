// A D1-shaped database over node:sqlite, loaded from migrations/, so tests and the admin preview run the real SQL.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = new URL("../migrations/", import.meta.url);

class Statement {
  /** @param {DatabaseSync} db @param {string} sql @param {unknown[]} [params] */
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  /** @param {unknown[]} params */
  bind(...params) {
    return new Statement(this.db, this.sql, params);
  }

  execute() {
    const stmt = this.db.prepare(this.sql);
    const params = /** @type {import("node:sqlite").SQLInputValue[]} */ (this.params);
    if (stmt.columns().length > 0) {
      const results = stmt.all(...params).map((row) => ({ ...row }));
      const changes = Number(this.db.prepare("SELECT changes() AS n").get()?.n ?? 0);
      return { results, success: true, meta: { changes } };
    }
    const { changes } = stmt.run(...params);
    return { results: [], success: true, meta: { changes: Number(changes) } };
  }

  async all() {
    return this.execute();
  }

  async run() {
    return this.execute();
  }

  /** @param {string} [column] */
  async first(column) {
    const row = this.execute().results[0];
    if (!row) return null;
    return column ? row[column] : row;
  }
}

/** @param {{ migrations?: boolean }} [options] */
export function sqliteD1({ migrations = true } = {}) {
  const db = new DatabaseSync(":memory:");
  if (migrations) {
    for (const file of readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      db.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
    }
  }
  return {
    /** @param {string} sql */
    prepare: (sql) => new Statement(db, sql),
    /** @param {Statement[]} statements */
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map((s) => s.execute());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
