// @ts-check
// The admin's front door: sign-in, the session gate, and dispatch to each section's routes.

import { field, isEmail, redirect, sameOrigin } from "../http.js";
import { adminEmails } from "../notify.js";
import { popupAdminRoutes } from "../popups/admin.js";
import { doorRoutes } from "../popups/door.js";
import {
  createSession,
  deleteSession,
  issueLoginToken,
  purgeExpired,
  redeemLoginToken,
  sessionCookie,
  sessionEmail,
} from "./auth.js";
import { calendarRoutes } from "./calendar.js";
import { menuRoutes } from "./menu.js";
import { orderRoutes } from "./orders.js";
import { requestRoutes } from "./requests.js";
import { settingsRoutes } from "./settings.js";
import { todayRoutes } from "./today.js";
import { checkEmailPage, confirmSigninPage, linkExpiredPage, loginPage, notFound, signinEmail } from "./ui.js";

/** @typedef {import("../env.js").Env} Env */

/**
 * What the admin needs from the rest of the Worker, passed in so tests can run the admin without CHIP or email.
 * @typedef {object} Deps
 * @property {typeof import("../orders.js").updateStatus} updateStatus
 * @property {typeof import("../orders.js").quoteRequest} quoteRequest
 * @property {typeof import("../notify.js").sendEmail} sendEmail
 */

/**
 * A signed-in request.
 * @typedef {object} Ctx
 * @property {Env} env
 * @property {URL} url
 * @property {string[]} params  The route's capture groups.
 * @property {FormData} form  The POSTed form; empty on GET.
 * @property {string} admin  Her email, recorded as the actor on order events.
 * @property {Deps} deps
 * @property {Date} now
 * @property {(work: Promise<unknown>) => void} waitUntil  Work to finish after the response, such as customer emails.
 */

/** @typedef {{ method: "GET" | "POST", path: RegExp, handle: (c: Ctx) => Promise<Response> }} Route */

const ROUTES = [
  ...todayRoutes,
  ...orderRoutes,
  ...calendarRoutes,
  ...menuRoutes,
  ...requestRoutes,
  ...popupAdminRoutes,
  ...doorRoutes,
  ...settingsRoutes,
];

/** @param {Request} request */
async function formOf(request) {
  if (request.method !== "POST") return new FormData();
  try {
    return await request.formData();
  } catch {
    return new FormData();
  }
}

/** @param {Env} env @param {string} email */
const allowed = (env, email) => adminEmails(env).includes(email);

/**
 * @param {Deps} deps
 * @returns {(request: Request, env: Env, ctx: ExecutionContext, url: URL) => Promise<Response | null>}
 */
export function createAdminRoutes(deps) {
  /** @param {Env} env @param {string} email @param {Date} now */
  async function sendLink(env, email, now) {
    const token = await issueLoginToken(env.DB, email, now);
    if (!token) return;
    await deps.sendEmail(env, { to: email, ...signinEmail(`${env.SITE_URL}/admin/auth?t=${token}`) });
  }

  return async function adminRoutes(request, env, ctx, url) {
    const path = url.pathname.replace(/\/+$/, "") || "/";
    // Exact segment match: "/admin.css" is a static file, not ours.
    if (path !== "/admin" && !path.startsWith("/admin/")) return null;
    const method = request.method;
    if (method === "POST" && !sameOrigin(request)) return new Response("Forbidden", { status: 403 });
    const now = new Date();
    const cookie = sessionCookie(env);
    const sessionId = cookie.read(request);
    const email = sessionId ? await sessionEmail(env.DB, sessionId, now) : null;
    const admin = email && allowed(env, email) ? email : null;
    const form = await formOf(request);

    if (path === "/admin/login") {
      if (method === "POST") {
        const address = field(form, "email", 254).toLowerCase();
        // Same reply and timing whoever asks, so the form can't be used to discover which emails can sign in.
        if (isEmail(address) && allowed(env, address)) ctx.waitUntil(sendLink(env, address, now));
        ctx.waitUntil(purgeExpired(env.DB, now));
        return redirect("/admin/login?sent=1");
      }
      if (admin) return redirect("/admin");
      return url.searchParams.has("sent") ? checkEmailPage() : loginPage();
    }

    if (path === "/admin/auth") {
      if (method === "POST") {
        const signedIn = await redeemLoginToken(env.DB, field(form, "t", 100), now);
        if (!signedIn || !allowed(env, signedIn)) return linkExpiredPage();
        const id = await createSession(env.DB, signedIn, now);
        return redirect("/admin", { "set-cookie": cookie.set(id) });
      }
      const token = url.searchParams.get("t") ?? "";
      return token ? confirmSigninPage(token.slice(0, 100)) : redirect("/admin/login");
    }

    if (path === "/admin/logout" && method === "POST") {
      if (sessionId) await deleteSession(env.DB, sessionId);
      return redirect("/admin/login", { "set-cookie": cookie.clear() });
    }

    if (!admin) return redirect("/admin/login");

    for (const route of ROUTES) {
      if (route.method !== method) continue;
      const match = path.match(route.path);
      if (match)
        return route.handle({
          env,
          url,
          params: match.slice(1),
          form,
          admin,
          deps,
          now,
          waitUntil: (work) => ctx.waitUntil(work),
        });
    }
    return notFound(url);
  };
}
