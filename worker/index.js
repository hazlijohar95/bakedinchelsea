// @ts-check
// Routes. Static files in site/ are served by the assets layer; only the paths below reach this Worker.
// Every request passes worker/guard.js first.

import { adminRoutes } from "./admin/routes.js";
import { guard } from "./guard.js";
import { notifyOps } from "./notify.js";
import { devPayRoutes, expireHolds, handleChipCallback, orderApi, reconcilePayments, runSchedules } from "./orders.js";
import { healthRoute } from "./security/health.js";
import { logEvent } from "./security/log.js";
import { shopRoutes } from "./shop/routes.js";

/** @typedef {import("./env.js").Env} Env */
/** @typedef {import("./guard.js").GuardEnv} GuardEnv */
/** @typedef {(request: Request, env: Env, ctx: ExecutionContext, url: URL) => Promise<Response | null>} Routes */

/** Each returns null when the path isn't theirs. @type {Routes[]} */
const ROUTES = [healthRoute, orderApi, handleChipCallback, devPayRoutes, adminRoutes, shopRoutes];

/** The guard turns a thrown error into a generic page and logs it; this tells Marina, once an hour per section. @param {Request} request @param {GuardEnv} env @param {ExecutionContext} ctx */
async function route(request, env, ctx) {
  const url = new URL(request.url);
  try {
    for (const routes of ROUTES) {
      const response = await routes(request, env, ctx, url);
      if (response) return response;
    }
    return await env.ASSETS.fetch(request);
  } catch (error) {
    const section = `/${url.pathname.split("/")[1] ?? ""}`;
    ctx.waitUntil(notifyOps(env, { kind: "site_error", section }, new Date()));
    throw error;
  }
}

export default {
  /** @param {Request} request @param {GuardEnv} env @param {ExecutionContext} ctx */
  fetch(request, env, ctx) {
    return guard(request, env, ctx, route);
  },

  /** Every 10 minutes. @param {ScheduledController} controller @param {Env} env @param {ExecutionContext} ctx */
  async scheduled(controller, env, ctx) {
    const now = new Date(controller.scheduledTime);
    // Payments are checked before holds expire, so a paid order is confirmed rather than expired first.
    const jobs = [reconcilePayments(env, now).then(() => expireHolds(env)), runSchedules(env, now)];
    ctx.waitUntil(
      Promise.all(
        jobs.map((job) =>
          job.catch(async (error) => {
            logEvent("cron_failed", { error: error instanceof Error ? error.name : typeof error });
            await notifyOps(env, { kind: "cron_failed" }, now);
          }),
        ),
      ),
    );
  },
};
