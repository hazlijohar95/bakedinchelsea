// What stops `npm run deploy` (tools/deploy.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { migrationsDue, notMain } from "../tools/deploy.mjs";

test("only the latest main, with nothing uncommitted, can be deployed", () => {
  assert.equal(notMain({ changed: "", head: "a1", main: "a1" }), null);
  assert.match(notMain({ changed: "", head: "a1", main: "b2" }) ?? "", /isn't the latest main/);
  assert.match(notMain({ changed: " M site/index.html", head: "a1", main: "a1" }) ?? "", /site\/index\.html/);
});

test("a migration the live database hasn't had stops a deploy; a live site that can't say doesn't", () => {
  const files = ["0001_schema.sql", "0002_points.sql", "0003_news.sql"];
  assert.deepEqual(migrationsDue({ migration: "0003_news.sql" }, files), []);
  assert.deepEqual(migrationsDue({ migration: "0001_schema.sql" }, files), ["0002_points.sql", "0003_news.sql"]);
  for (const silent of [null, {}, { migration: null }]) assert.equal(migrationsDue(silent, files), null);
});
