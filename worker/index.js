// @ts-check
// Routes. Static files in site/ are served by the assets layer; only the paths below reach this Worker.

import { adminRoutes } from "./admin/routes.js";
import { json } from "./http.js";
import { devPayRoutes, expireHolds, handleChipCallback, orderApi, runSchedules } from "./orders.js";
import { shopRoutes } from "./shop/routes.js";

/** @typedef {import("./env.js").Env} Env */
/** @typedef {(request: Request, env: Env, ctx: ExecutionContext, url: URL) => Promise<Response | null>} Routes */

/** Each returns null when the path isn't theirs. @type {Routes[]} */
const ROUTES = [orderApi, handleChipCallback, devPayRoutes, adminRoutes, shopRoutes];

export default {
  /** @param {Request} request @param {Env} env @param {ExecutionContext} ctx */
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      for (const routes of ROUTES) {
        const response = await routes(request, env, ctx, url);
        if (response) return response;
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error(error);
      if (url.pathname.startsWith("/api/"))
        return json({ error: "Something went wrong. Please try again." }, { status: 500 });
      return new Response("Something went wrong. Please try again.", { status: 500 });
    }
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
