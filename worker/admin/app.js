// @ts-check
// The admin's front door: sign-in, the session gate, and the hand-over to the React app (app/, TanStack Start).
// Every /admin request passes here first, so a page, a server function and a raw endpoint are all refused alike
// without a session. Server functions only ever run for a signed-in admin.

import { adminEmails } from "../env.js";
import { CSP_NONCE_BYTES, cspWithNonce } from "../guard.js";
import { field, isEmail, json, redirect, sameOrigin } from "../http.js";
import { popupPreviewRoutes } from "../popups/admin.js";
import { doorApiRoutes } from "../popups/door.js";
import { newSecret } from "../security/secrets.js";
import { waitlistRawRoutes } from "../waitlist/admin.js";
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
import { signinEmail } from "./ui.js";

/** @typedef {import("../env.js").Env} Env */

/**
 * What the admin needs from the rest of the Worker, passed in so tests can run the admin without CHIP or email.
 * @typedef {object} Deps
 * @property {typeof import("../orders/commands.js")} orders  Every command that changes an order.
 * @property {typeof import("../notify.js").sendEmail} sendEmail
 */

/**
 * What every admin request hands the React app. It lives only on the server: server functions read it as their
 * `context`, and none of it is sent to the browser.
 * @typedef {object} AdminRequestContext
 * @property {string} nonce  This response's CSP nonce, put on every script Start writes into the page.
 * @property {string | null} admin  Her email; null only on the sign-in pages.
 * @property {Env} env
 * @property {Deps} deps
 * @property {(work: Promise<unknown>) => void} waitUntil  Work to finish after the response, such as customer emails.
 */

/** Hands a request to the React app. In production it is Start's server entry; tests pass their own. @typedef {(request: Request, opts: { context: AdminRequestContext }) => Response | Promise<Response>} AdminApp */

/**
 * A signed-in request to one of the raw endpoints below.
 * @typedef {object} Ctx
 * @property {Env} env
 * @property {URL} url
 * @property {string[]} params  The route's capture groups.
 * @property {FormData} form  The POSTed form; empty on GET.
 * @property {string} admin  Her email, recorded as the actor on order events.
 * @property {Deps} deps
 * @property {Date} now
 * @property {(work: Promise<unknown>) => void} waitUntil
 * @property {import("../result.js").Act} act  Her, now, and waitUntil, as the order commands take them.
 */

/** A signed-in admin, as server functions and the section modules' loaders and actions take her. @typedef {Omit<Ctx, "url" | "params" | "form">} AdminCtx */

/** A form field's complaint. @typedef {import("./ui.js").FormError} FormError */

/**
 * What an action answers: where to go next (a redirect, with any `?m=` message on it), or what was wrong with the
 * form, which stays on screen as she typed it.
 * @typedef {{ to: string } | FormError} ActionResult
 */

/** Where Start serves server functions; vite.config.js sets the same. */
export const SERVER_FN_BASE = "/admin/_fn";

/** @typedef {{ method: "GET" | "POST", path: RegExp, handle: (c: Ctx) => Promise<Response> }} Route */

/** Endpoints that answer with JSON or a whole non-admin page, so they stay outside the React app. */
const RAW = [...doorApiRoutes, ...popupPreviewRoutes, ...waitlistRawRoutes];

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
 * The admin page a server function was called from, by its Referer, so signing in again lands back on it.
 * @param {Request} request @param {URL} url
 */
function sameOriginPage(request, url) {
  const from = URL.canParse(request.headers.get("referer") ?? "")
    ? new URL(request.headers.get("referer") ?? "")
    : null;
  return from?.origin === url.origin ? from : null;
}

/**
 * @param {Deps} deps @param {AdminApp} app
 * @returns {(request: Request, env: Env, ctx: ExecutionContext, url: URL) => Promise<Response | null>}
 */
export function createAdminRoutes(deps, app) {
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
    // Only the sign-in posts and the raw endpoints read a form here; a server function's body is Start's to read.
    const ours = path === "/admin/login" || path === "/admin/auth" || RAW.some((r) => r.path.test(path));
    const form = ours ? await formOf(request) : new FormData();

    if (path === "/admin/login" && method === "POST") {
      const address = field(form, "email", 254).toLowerCase();
      // Same reply and timing whoever asks, so the form can't be used to discover which emails can sign in.
      const sent = linkSentCookie(env);
      if (await sent.sentTo(request, address)) return redirect("/admin/login?sent=again");
      if (isEmail(address) && allowed(env, address)) ctx.waitUntil(sendLink(env, address, now));
      ctx.waitUntil(purgeExpired(env.DB, now));
      return redirect("/admin/login?sent=1", { "set-cookie": await sent.set(address) });
    }

    if (path === "/admin/auth" && method === "POST") {
      const signedIn = await redeemLoginToken(env.DB, field(form, "t", 100), now);
      const remembered = back.read(request);
      const destination = remembered ?? "/admin";
      // An old link opened while she's already signed in has nothing left to do.
      if (!signedIn || !allowed(env, signedIn)) return redirect(admin ? destination : "/admin/login?expired=1");
      const id = await createSession(env.DB, signedIn, now);
      /** @type {[string, string][]} */
      const cookies = [["set-cookie", cookie.set(id)]];
      if (remembered) cookies.push(["set-cookie", back.clear()]);
      return redirect(destination, cookies);
    }

    if (path === "/admin/logout" && method === "POST") {
      if (sessionId) await deleteSession(env.DB, sessionId);
      return redirect("/admin/login", { "set-cookie": cookie.clear() });
    }

    /** @param {Promise<unknown>} work */
    const waitUntil = (work) => ctx.waitUntil(work);

    /** The React app's answer, with a CSP that lets only its own scripts run. @param {string | null} who */
    const render = async (who) => {
      const nonce = newSecret().slice(0, CSP_NONCE_BYTES);
      // Start's router takes /admin/ as the home page's address and would redirect /admin there; the admin has always
      // been /admin, and every route here already ignores a trailing slash.
      const home = url.pathname === "/admin" ? new Request(new URL(`/admin/${url.search}`, url), request) : request;
      const response = await app(home, { context: { nonce, admin: who, env, deps, waitUntil } });
      const out = new Response(response.body, response);
      out.headers.set("content-security-policy", cspWithNonce(nonce));
      if (!out.headers.has("cache-control")) out.headers.set("cache-control", "no-store");
      return out;
    };

    // The sign-in pages are the only ones drawn without a session.
    if (method === "GET" && path === "/admin/login") return admin ? redirect("/admin") : render(null);
    if (method === "GET" && path === "/admin/auth") {
      return url.searchParams.get("t") ? render(null) : redirect("/admin/login");
    }

    if (!admin) {
      // A server function called after the session ended answers with a redirect in Start's own format, which the
      // app follows with a full page load to the sign-in page. Plain JSON would reach the screen as its data.
      if (path.startsWith(SERVER_FN_BASE)) {
        const signIn = { isSerializedRedirect: true, href: "/admin/login", reloadDocument: true, statusCode: 307 };
        const page = sameOriginPage(request, url);
        const remember = page ? back.set(page) : null;
        return json(signIn, { status: 401, headers: remember ? { "set-cookie": remember } : undefined });
      }
      const remember = method === "GET" ? back.set(url) : null;
      return redirect("/admin/login", remember ? { "set-cookie": remember } : undefined);
    }

    const raw = RAW.find((r) => r.method === method && r.path.test(path));
    const response = raw
      ? await raw.handle({
          env,
          url,
          params: path.match(raw.path)?.slice(1) ?? [],
          form,
          admin,
          deps,
          now,
          waitUntil,
          act: { actor: admin, now, later: waitUntil },
        })
      : await render(admin);
    return withRenewal(response, env, session, now);
  };
}
