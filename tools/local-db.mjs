// A local Postgres that answers Neon's HTTP protocol, so tests, previews and `npm run dev` run the real queries through
// the real driver (worker/database.js). It is PGlite: Postgres itself, compiled to run inside Node.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { PGlite } from "@electric-sql/pglite";
import { neonConfig } from "@neondatabase/serverless";
import { database } from "../worker/database.js";
import { APPLIED_SQL, migrate, migrationFiles } from "./migrate.mjs";

const starter = () => readFileSync(new URL("./local-data.sql", import.meta.url), "utf8");

/** Starts a Postgres, in memory or kept in a folder. @param {string} [folder] */
async function start(folder) {
  // Postgres sets a start-up timer it never clears, which would hold Node open for ten seconds after the last test.
  const { setTimeout } = globalThis;
  globalThis.setTimeout = Object.assign((...given) => setTimeout(...given).unref(), setTimeout);
  try {
    return await PGlite.create(folder);
  } finally {
    globalThis.setTimeout = setTimeout;
  }
}

/** Neon sends values as Postgres wrote them, and the driver reads them by type. */
const AS_TEXT = new Proxy({}, { get: () => (/** @type {string} */ v) => v });

/**
 * One HTTP call to Neon: a query, or `queries` to run as a transaction. `schema` picks one of several databases kept
 * side by side in the same Postgres.
 */
async function answer(pg, body, headers, schema = "public") {
  const isolation = headers.get("neon-batch-isolation-level")?.replace(/(?<=[a-z])(?=[A-Z])/g, " ");
  const readOnly = headers.get("neon-batch-read-only") === "true";
  try {
    const results = await pg.transaction(async (tx) => {
      if (isolation) await tx.exec(`SET TRANSACTION ISOLATION LEVEL ${isolation} ${readOnly ? "READ ONLY" : ""}`);
      await tx.exec(`SET LOCAL search_path TO "${schema}"`);
      const done = [];
      for (const { query, params } of body.queries ?? [body]) {
        const r = await tx.query(query, params, { rowMode: "array", parsers: AS_TEXT });
        done.push({ command: r.command, rowCount: r.rowCount ?? null, rows: r.rows, fields: r.fields });
      }
      return done;
    });
    return Response.json(body.queries ? { results } : results[0]);
  } catch (error) {
    const { message, code, detail, constraint, severity } = error;
    return Response.json({ message, code, detail, constraint, severity }, { status: 400 });
  }
}

/** @type {Promise<PGlite> | undefined} */
let shared;
/** @type {Map<string, Promise<unknown>>} */
const schemas = new Map();
let made = 0;

/** A fresh database in memory, with the starter data. Each is a schema in one Postgres, which takes a while to start. */
export function localDb() {
  neonConfig.fetchFunction = inMemory;
  made += 1;
  return database(`postgres://local:local@memory.local/test_${made}`);
}

async function inMemory(_url, { body, headers }) {
  shared ??= start();
  const pg = await shared;
  const schema = new URL(new Headers(headers).get("neon-connection-string")).pathname.slice(1);
  if (!schemas.has(schema)) {
    const setUp = `CREATE SCHEMA "${schema}"; SET LOCAL search_path TO "${schema}";`;
    const files = migrationFiles();
    const applied = `${APPLIED_SQL} INSERT INTO applied_migrations (name) VALUES ${files.map((m) => `('${m.name}')`)};`;
    const all = [setUp, ...files.map((m) => m.sql), applied, starter()].join("\n");
    schemas.set(
      schema,
      pg.transaction((tx) => tx.exec(all)),
    );
  }
  await schemas.get(schema);
  return answer(pg, JSON.parse(body), new Headers(headers), schema);
}

export const DEV_URL = "postgres://local:local@localhost:4175/dev";

/** The database `npm run dev` uses, kept in .cloudflare/postgres and served on localhost. */
export async function serveDevDatabase() {
  const pg = await start(new URL("../.cloudflare/postgres", import.meta.url).pathname);
  const applied = await migrate({ script: (sql) => pg.exec(sql), query: (sql, values) => pg.query(sql, values) });
  if (applied.includes("0001_schema.sql")) await pg.exec(starter());

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const reply = await answer(pg, JSON.parse(Buffer.concat(chunks).toString()), new Headers(req.headers));
    res.writeHead(reply.status, { "content-type": "application/json" }).end(await reply.text());
  });
  await new Promise((done, failed) => server.once("error", failed).listen(new URL(DEV_URL).port, "localhost", done));
  return server;
}
