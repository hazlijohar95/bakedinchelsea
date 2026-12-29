// @ts-check
// The admin, HTML and JSON, bound to the real order commands and email. Tests build their own with createAdminRoutes
// and createAdminApi.

import start from "@tanstack/react-start/server-entry";
import { sendEmail } from "../notify.js";
import * as orders from "../orders/commands.js";
import { wait } from "../result.js";
import { createAdminApi } from "./api.js";
import { createAdminRoutes } from "./app.js";

const deps = { orders, sendEmail, wait };

/**
 * Loads and runs the app's code by drawing the sign-in page, which reads nothing, and throwing it away.
 * @param {import("../env.js").Env} env
 */
async function warmUp(env) {
  const context = { nonce: "", admin: null, env, deps, waitUntil: () => {} };
  const drawn = await start.fetch(new Request(new URL("/admin/login", env.SITE_URL)), { context });
  await drawn.text();
}

export const adminRoutes = createAdminRoutes(deps, (request, opts) => start.fetch(request, opts), warmUp);
export const adminApi = createAdminApi(deps);
