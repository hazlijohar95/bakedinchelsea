// @ts-check
// GET /api/health: proves the Worker runs and the database answers, and says which version is serving and the last
// migration the database has had. tools/deploy.mjs reads both.

import { lastMigration, ping } from "../db/settings.js";
import { json } from "../http.js";
import { logEvent } from "./log.js";

/** @typedef {import("../guard.js").GuardEnv} GuardEnv */

/** @param {Request} request @param {GuardEnv} env @param {ExecutionContext} _ctx @param {URL} url */
export async function healthRoute(request, env, _ctx, url) {
  if (url.pathname.replace(/\/+$/, "") !== "/api/health" || request.method !== "GET") return null;
  const version = env.CF_VERSION_METADATA
    ? { id: env.CF_VERSION_METADATA.id, tag: env.CF_VERSION_METADATA.tag, timestamp: env.CF_VERSION_METADATA.timestamp }
    : null;
  try {
    // A database that can't say is still a database that answers.
    const [, migration] = await Promise.all([ping(env.DB), lastMigration(env.DB).catch(() => null)]);
    return json({ ok: true, db: "ok", migration, version });
  } catch (error) {
    logEvent("health_failed", { error: error instanceof Error ? error.name : typeof error });
    return json({ ok: false, db: "error", version }, { status: 503 });
  }
}
