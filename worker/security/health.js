// @ts-check
// GET /api/health: proves the Worker runs, D1 answers, and says which deployed version is serving.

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
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM settings").first("n");
    if (typeof row !== "number") throw new Error("unexpected D1 result");
    return json({ ok: true, db: "ok", version });
  } catch (error) {
    logEvent("health_failed", { error: error instanceof Error ? error.name : typeof error });
    return json({ ok: false, db: "error", version }, { status: 503 });
  }
}
