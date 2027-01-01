// @ts-check
// Routes. Static files in site/ are served by the assets layer; only the paths below reach this Worker.
// Every request passes worker/guard.js first.

import { accountRoutes } from "./account/public.js";
import { sendOccasionReminders } from "./account/reminders.js";
import { adminApi, adminRoutes } from "./admin/routes.js";
import { database } from "./database.js";
import { guard } from "./guard.js";
import { notifyOps } from "./notify.js";
import {
  expireHolds,
  reconcilePayments,
  runOutPoints,
  runSchedules,
  sendHeldEmails,
  sendMissedConfirmations,
} from "./orders/jobs.js";
import { devPayRoutes, handleChipCallback, orderApi } from "./orders/routes.js";
import { recordBounces } from "./popups/bounces.js";
import { sendPopupNews } from "./popups/news.js";
import { popupRoutes } from "./popups/public.js";
import { runPopupSchedules } from "./popups/schedule.js";
import { enforceRetention } from "./retention.js";
import { healthRoute } from "./security/health.js";
import { errorFrames, errorName, logEvent } from "./security/log.js";
import { sha256Hex } from "./security/secrets.js";
import { shopRoutes } from "./shop/routes.js";
import { runWaitlistSchedules } from "./waitlist/notify.js";
import { waitlistRoutes } from "./waitlist/public.js";
import { website } from "./website.js";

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
  accountRoutes,
  shopRoutes,
];

/**
 * Whether a file asked for by the hash of its content (/admin.css?v=, from tools/asset-version.mjs) is another release's.
 * @param {Request} request @param {Response} file
 */
async function isAnotherRelease(request, file) {
  const version = new URL(request.url).searchParams.get("v");
  if (!version || file.status !== 200) return false;
  return !(await sha256Hex(await file.clone().arrayBuffer())).startsWith(version);
}

/**
 * A file from site/ or the admin's bundles. While a release spreads, a page from the new one can ask for a file a moment
 * before it is there, and get a 404 or the last release's. `_headers` would have the browser keep that for a year, so it
 * is never kept.
 * @param {Request} request @param {GuardEnv} env
 */
async function staticFile(request, env) {
  const file = await env.ASSETS.fetch(request);
  if (file.status !== 404 && !(await isAnotherRelease(request, file))) return file;
  const passing = new Response(file.body, file);
  passing.headers.set("cache-control", "no-store");
  return passing;
}

/** The guard turns a thrown error into a generic page and logs it; this tells Marina, once an hour per section. @param {Request} request @param {GuardEnv} env @param {ExecutionContext} ctx */
async function route(request, env, ctx) {
  const url = new URL(request.url);
  try {
    return await website(request, env, ctx, url, async (asked) => {
      for (const routes of ROUTES) {
        const response = await routes(asked, env, ctx, url);
        if (response) return response;
      }
      return staticFile(asked, env);
    });
  } catch (error) {
    const section = `/${url.pathname.split("/")[1] ?? ""}`;
    ctx.waitUntil(notifyOps(env, { kind: "site_error", section }, new Date()));
    throw error;
  }
}

/** What the Worker is given, with its database opened. Tests bring their own. @template {Env} E @param {E} env @returns {E} */
const withDatabase = (env) => (env.DB ? env : { ...env, DB: database(env.DATABASE_URL) });

export default {
  /** @param {Request} request @param {GuardEnv} env @param {ExecutionContext} ctx */
  fetch(request, env, ctx) {
    return guard(request, withDatabase(env), ctx, route);
  },

  /** Every 10 minutes. @param {ScheduledController} controller @param {Env} given @param {ExecutionContext} ctx */
  async scheduled(controller, given, ctx) {
    if (given.DATABASE_CLOSED) return;
    const env = withDatabase(given);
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
        sendHeldEmails(env, now).catch(report("held emails")),
        sendMissedConfirmations(env, now).catch(report("missed confirmations")),
        runSchedules(env, now).catch(report("digest and reminders")),
        runPopupSchedules(env, now).catch(report("pop-ups")),
        sendPopupNews(env, now).catch(report("pop-up news")),
        runWaitlistSchedules(env, now).catch(report("waitlist")),
        sendOccasionReminders(env, now).catch(report("occasions")),
        runOutPoints(env, now).catch(report("points")),
        enforceRetention(env, now).catch(report("data retention")),
      ]),
    );
  },

  /** Emails that bounced, as Cloudflare hears of them. @param {MessageBatch<unknown>} batch @param {Env} given */
  async queue(batch, given) {
    if (given.DATABASE_CLOSED) return batch.retryAll();
    const events = batch.messages.map((m) => m.body);
    await recordBounces(withDatabase(given), events, new Date());
  },
};
