// @ts-check
// The admin's front door: sign-in, the session gate, and dispatch to each section's routes.

import { field, isEmail, redirect, sameOrigin } from "../http.js";
import { adminEmails } from "../notify.js";
import { popupAdminRoutes } from "../popups/admin.js";
import { doorRoutes } from "../popups/door.js";
import { priorityRoutes } from "../popups/priority.js";
import {
  adminSession,
  createSession,
  deleteSession,
  issueLoginToken,
  linkSentCookie,
  purgeExpired,
  redeemLoginToken,
  returnCookie,
  sessionCookie,
  withRenewal,
} from "./auth.js";
import { calendarRoutes } from "./calendar.js";
import { menuRoutes } from "./menu.js";
import { orderRoutes } from "./orders.js";
import { requestRoutes } from "./requests.js";
import { settingsRoutes } from "./settings.js";
import { todayRoutes } from "./today.js";
import {
  checkEmailPage,
  confirmSigninPage,
  linkExpiredPage,
  loginPage,
  navBadges,
  notFound,
  sentRecentlyPage,
  signinEmail,
} from "./ui.js";

/** @typedef {import("../env.js").Env} Env */

/**
 * What the admin needs from the rest of the Worker, passed in so tests can run the admin without CHIP or email.
 * @typedef {object} Deps
 * @property {typeof import("../orders/commands.js")} orders  Every command that changes an order.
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
 * @property {import("../result.js").Act} act  Her, now, and waitUntil, as the order commands take them.
 * @property {Promise<import("./ui.js").Badges>} badges  What needs her in each section, for every page's nav.
 */

/** @typedef {{ method: "GET" | "POST", path: RegExp, handle: (c: Ctx) => Promise<Response> }} Route */

const ROUTES = [
  ...todayRoutes,
  ...orderRoutes,
  ...calendarRoutes,
  ...menuRoutes,
  ...requestRoutes,
  ...popupAdminRoutes,
  ...priorityRoutes,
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
    const back = returnCookie(env);
    const session = await adminSession(request, env, now);
    const { sessionId, admin } = session;
    const form = await formOf(request);

    if (path === "/admin/login") {
      if (method === "POST") {
        const address = field(form, "email", 254).toLowerCase();
        // Same reply and timing whoever asks, so the form can't be used to discover which emails can sign in.
        const sent = linkSentCookie(env);
        if (await sent.sentTo(request, address)) return redirect("/admin/login?sent=again");
        if (isEmail(address) && allowed(env, address)) ctx.waitUntil(sendLink(env, address, now));
        ctx.waitUntil(purgeExpired(env.DB, now));
        return redirect("/admin/login?sent=1", { "set-cookie": await sent.set(address) });
      }
      if (admin) return redirect("/admin");
      const sent = url.searchParams.get("sent");
      return sent === "again" ? sentRecentlyPage() : sent ? checkEmailPage() : loginPage();
    }

    if (path === "/admin/auth") {
      if (method === "POST") {
        const signedIn = await redeemLoginToken(env.DB, field(form, "t", 100), now);
        const remembered = back.read(request);
        const destination = remembered ?? "/admin";
        // An old link opened while she's already signed in has nothing left to do.
        if (!signedIn || !allowed(env, signedIn)) return admin ? redirect(destination) : linkExpiredPage();
        const id = await createSession(env.DB, signedIn, now);
        /** @type {[string, string][]} */
        const cookies = [["set-cookie", cookie.set(id)]];
        if (remembered) cookies.push(["set-cookie", back.clear()]);
        return redirect(destination, cookies);
      }
      const token = url.searchParams.get("t") ?? "";
      return token ? confirmSigninPage(token.slice(0, 100)) : redirect("/admin/login");
    }

    if (path === "/admin/logout" && method === "POST") {
      if (sessionId) await deleteSession(env.DB, sessionId);
      return redirect("/admin/login", { "set-cookie": cookie.clear() });
    }

    if (!admin) {
      const remember = method === "GET" ? back.set(url) : null;
      return redirect("/admin/login", remember ? { "set-cookie": remember } : undefined);
    }

    const route = ROUTES.find((r) => r.method === method && r.path.test(path));
    /** @param {Promise<unknown>} work */
    const waitUntil = (work) => ctx.waitUntil(work);
    /** @type {Promise<import("./ui.js").Badges> | undefined} */
    let badges;
    const response = route
      ? await route.handle({
          env,
          url,
          params: path.match(route.path)?.slice(1) ?? [],
          form,
          admin,
          deps,
          now,
          waitUntil,
          act: { actor: admin, now, later: waitUntil },
          // Counted only when a page is drawn, so redirects and door mode's JSON don't wait on it or fail with it.
          get badges() {
            badges ??= navBadges(env.DB).catch(() => ({}));
            return badges;
          },
        })
      : await notFound(url);
    return withRenewal(response, env, session, now);
  };
}
