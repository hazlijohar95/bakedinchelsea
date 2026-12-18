import { isNotFound, isRedirect } from "@tanstack/react-router";
import { createMiddleware, createStart } from "@tanstack/react-start";
import type { AdminRequestContext } from "../worker/admin/app.js";
import { notifyOps } from "../worker/notify.js";
import { errorFrames, errorName, logEvent } from "../worker/security/log.js";

declare module "@tanstack/react-start" {
  interface Register {
    // worker/admin/app.js hands every request this; server functions read it as `context`.
    server: { requestContext: AdminRequestContext };
  }
}

/**
 * A server function that throws is logged and reported to Marina, as worker/index.js does for every other route.
 * Start turns the error into an error page or a rejected call, so it would never reach the Worker's own handler.
 */
const reportErrors = createMiddleware({ type: "function" }).server(async ({ next, context }) => {
  try {
    return await next();
  } catch (error) {
    if (!isRedirect(error) && !isNotFound(error)) {
      logEvent("request_failed", { path: "/admin", error: errorName(error), where: errorFrames(error) });
      context.waitUntil(notifyOps(context.env, { kind: "site_error", section: "/admin" }, new Date()));
    }
    throw error;
  }
});

export const startInstance = createStart(() => ({ functionMiddleware: [reportErrors] }));
