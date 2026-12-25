// @ts-check
// Routes. Static files in site/ are served by the assets layer; only the paths below reach this Worker.
// Every request passes worker/guard.js first.

import { adminApi, adminRoutes } from "./admin/routes.js";
import { guard } from "./guard.js";
import { notifyOps } from "./notify.js";
import { expireHolds, reconcilePayments, runSchedules } from "./orders/jobs.js";
import { devPayRoutes, handleChipCallback, orderApi } from "./orders/routes.js";
import { popupRoutes } from "./popups/public.js";
import { runPopupSchedules } from "./popups/schedule.js";
import { enforceRetention } from "./retention.js";
import { healthRoute } from "./security/health.js";
import { errorFrames, errorName, logEvent } from "./security/log.js";
import { shopRoutes } from "./shop/routes.js";
import { runWaitlistSchedules } from "./waitlist/notify.js";
import { waitlistRoutes } from "./waitlist/public.js";

/** @typedef {import("./env.js").Env} Env */
/** @typedef {import("./guard.js").GuardEnv} GuardEnv */
/** @typedef {import("./http.js").Routes} Routes */

/** Each returns null when the path isn't theirs. @type {Routes[]} */
const ROUTES = [
  healthRoute,
  orderApi,
  handleChipCallback,
  devPayRoutes,
  adminApi,
  adminRoutes,
  popupRoutes,
  waitlistRoutes,
  shopRoutes,
];

/**
 * A file from site/ or the admin's bundles. One that isn't there is never kept: while a release spreads, a page from the
 * new one can ask for a file a moment before it is there, and `_headers` would have the browser keep that 404 for a year.
 * @param {Request} request @param {GuardEnv} env
 */
async function staticFile(request, env) {
  const file = await env.ASSETS.fetch(request);
  if (file.status !== 404) return file;
  const missing = new Response(file.body, file);
  missing.headers.set("cache-control", "no-store");
  return missing;
}

/** The guard turns a thrown error into a generic page and logs it; this tells Marina, once an hour per section. @param {Request} request @param {GuardEnv} env @param {ExecutionContext} ctx */
async function route(request, env, ctx) {
  const url = new URL(request.url);
  try {
    for (const routes of ROUTES) {
      const response = await routes(request, env, ctx, url);
      if (response) return response;
    }
    return await staticFile(request, env);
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
    /** @param {string} job */
    const report = (job) => async (/** @type {unknown} */ error) => {
      logEvent("cron_failed", { job, error: errorName(error), where: errorFrames(error) });
      await notifyOps(env, { kind: "cron_failed" }, now);
    };
    // Payments are checked first, so a paid order found this run is confirmed rather than expired. Hold expiry runs
    // whether or not the check succeeded.
    ctx.waitUntil(
      Promise.all([
        reconcilePayments(env, now)
          .catch(report("payment check"))
          .then(() => expireHolds(env).catch(report("hold expiry"))),
        runSchedules(env, now).catch(report("digest and reminders")),
        runPopupSchedules(env, now).catch(report("pop-ups")),
        runWaitlistSchedules(env, now).catch(report("waitlist")),
        enforceRetention(env, now).catch(report("data retention")),
      ]),
    );
  },
};
