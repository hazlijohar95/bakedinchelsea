// @ts-check
// Routes. Static files in site/ are served by the assets layer; only the paths below reach this Worker.
// Every request passes worker/guard.js first.

import { adminRoutes } from "./admin/routes.js";
import { guard } from "./guard.js";
import { devPayRoutes, expireHolds, handleChipCallback, orderApi, runSchedules } from "./orders.js";
import { healthRoute } from "./security/health.js";
import { shopRoutes } from "./shop/routes.js";

/** @typedef {import("./env.js").Env} Env */
/** @typedef {import("./guard.js").GuardEnv} GuardEnv */
/** @typedef {(request: Request, env: Env, ctx: ExecutionContext, url: URL) => Promise<Response | null>} Routes */

/** Each returns null when the path isn't theirs. @type {Routes[]} */
const ROUTES = [healthRoute, orderApi, handleChipCallback, devPayRoutes, adminRoutes, shopRoutes];

/** @param {Request} request @param {GuardEnv} env @param {ExecutionContext} ctx */
async function route(request, env, ctx) {
  const url = new URL(request.url);
  for (const routes of ROUTES) {
    const response = await routes(request, env, ctx, url);
    if (response) return response;
  }
  return env.ASSETS.fetch(request);
}

export default {
  /** @param {Request} request @param {GuardEnv} env @param {ExecutionContext} ctx */
  fetch(request, env, ctx) {
    return guard(request, env, ctx, route);
  },

  /** Every 10 minutes. @param {ScheduledController} controller @param {Env} env @param {ExecutionContext} ctx */
  async scheduled(controller, env, ctx) {
    const now = new Date(controller.scheduledTime);
    ctx.waitUntil(
      Promise.all(
        [expireHolds(env), runSchedules(env, now)].map((job) => job.catch((error) => console.error("cron", error))),
      ),
    );
  },
};
