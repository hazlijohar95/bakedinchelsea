// @ts-check
// The database: Postgres on Neon, in Singapore, spoken to over HTTPS so a request needs no connection of its own.
//
// Statements are prepared, bound and run one at a time or as a batch, which is one transaction and one trip. Two rules
// hold for every query in worker/db/:
//
// - Writes run one at a time. A statement such as "insert this pass if a slice is left" checks and writes in one go,
//   but Postgres would let two of them check at the same moment, both see the last slice, and both take it. So each
//   writing batch first takes a lock that the next one waits for. The shop makes a few writes a minute at most.
// - A batch that only reads sees one moment: nothing it reads changes between its first statement and its last.

import { neon, neonConfig } from "@neondatabase/serverless";

/**
 * @typedef {Record<string, unknown>} Row
 * @typedef {{ results: Row[], meta: { changes: number } }} Result  `changes`: rows the statement wrote.
 *
 * @typedef {object} Statement
 * @property {string} text  With Postgres's own `$1`, `$2`...
 * @property {unknown[]} values
 * @property {(...values: unknown[]) => Statement} bind  Values for `?` in order, or for `?1`, `?2`... by number.
 * @property {{ (): Promise<Row | null>, (column: string): Promise<unknown> }} first
 * @property {() => Promise<Result>} all
 * @property {() => Promise<Result>} run
 *
 * @typedef {object} Database
 * @property {(sql: string) => Statement} prepare
 * @property {(statements: Statement[]) => Promise<Result[]>} batch
 */

const WRITES = /\b(insert|update|delete)\b/i;
/**
 * Held until the transaction ends. Any number would do, as long as every write uses the same one. Every other write
 * waits behind this one, so it may neither wait for a lock nor run for long: past the limit Postgres stops it and
 * undoes it, and the rest carry on.
 */
const TAKE_TURNS = `SELECT set_config('lock_timeout', '10s', true), set_config('statement_timeout', '15s', true),
  pg_advisory_xact_lock(1)`;

// Postgres sends every value as text, with its type's number. Counts and sums arrive as numbers, and a true or false
// as 1 or 0, like the columns that store one.
const BOOLEAN = 16;
const NUMBERS = new Set([20, 21, 23, 700, 701, 1700]);
const types = {
  /** @param {number} type @returns {(value: string) => string | number} */
  getTypeParser: (type) => (type === BOOLEAN ? (v) => (v === "t" ? 1 : 0) : NUMBERS.has(type) ? Number : (v) => v),
};

// The driver takes `types` with each query and ignores it anywhere else.
const OPTIONS = { fullResults: /** @type {const} */ (true), types };

// `npm run dev` runs a local Postgres that answers the way Neon does; see tools/local-db.mjs.
const neonEndpoint = neonConfig.fetchEndpoint;
neonConfig.fetchEndpoint = (host, port, options) => {
  if (host === "localhost") return `http://localhost:${port}/sql`;
  return typeof neonEndpoint === "string" ? neonEndpoint : neonEndpoint(host, port, options);
};

/** `?` and `?2` as `$1` and `$2`. @param {string} sql */
function numbered(sql) {
  let last = 0;
  return sql.replace(/\?(\d*)/g, (_, n) => `$${n || ++last}`);
}

/** Postgres refuses a NUL in text, and nobody types one on purpose. @param {unknown} v */
const clean = (v) => (typeof v === "string" ? v.replaceAll("\0", "") : v);

/** @param {{ command: string, rowCount: number | null, rows: Row[] }} r @returns {Result} */
const toResult = (r) => ({ results: r.rows, meta: { changes: r.command === "SELECT" ? 0 : (r.rowCount ?? 0) } });

/** @type {Map<string, Database>} */
const open = new Map();

/** The database at a connection string, made once for as long as the Worker stays warm. @param {string} url */
export function database(url) {
  const known = open.get(url);
  if (known) return known;
  const sql = neon(url, { fullResults: true });

  /** @param {Statement[]} statements @returns {Promise<Result[]>} */
  async function send(statements) {
    if (!statements.length) return [];
    const queries = statements.map((s) => sql.query(s.text, s.values, OPTIONS));
    if (statements.some((s) => WRITES.test(s.text))) {
      const [, ...done] = await sql.transaction([sql.query(TAKE_TURNS, [], OPTIONS), ...queries], {
        isolationLevel: "ReadCommitted",
      });
      return done.map(toResult);
    }
    if (queries.length === 1) return [toResult(await queries[0])];
    const read = await sql.transaction(queries, { isolationLevel: "RepeatableRead", readOnly: true });
    return read.map(toResult);
  }

  /** @param {string} text @param {unknown[]} values @returns {Statement} */
  const statement = (text, values) => {
    const run = async () => (await send([one]))[0];
    /** @param {string} [column] */
    const first = async (column) => {
      const row = (await run()).results[0];
      if (!row) return null;
      return column ? (row[column] ?? null) : row;
    };
    /** @type {Statement} */
    const one = {
      text,
      values,
      bind: (...given) => statement(text, given.map(clean)),
      first: /** @type {Statement["first"]} */ (first),
      all: run,
      run,
    };
    return one;
  };

  /** @type {Database} */
  const db = { prepare: (text) => statement(numbered(text), []), batch: send };
  open.set(url, db);
  return db;
}
