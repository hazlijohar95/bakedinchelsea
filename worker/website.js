// @ts-check
// What the website shows: the whole shop, or just the current pop-up. Marina switches it in the admin's Settings.
//
// With just the pop-up, the home page is the pop-up's page, and the menu, cake pages, custom cakes, checkout and
// questions lead there. Every other page keeps working with the shop's links and box taken out of its frame. Nothing
// is deleted or changed, so switching back brings the shop back as it was. docs/just-the-pop-up.md explains it.

import { websiteNow } from "./db/website.js";
import { edgeCached, edgeForget, html, json, page, redirect } from "./http.js";
import { HOME_CACHE, popupHome } from "./popups/public.js";
import { errorName, logEvent } from "./security/log.js";
import { withoutShop } from "./shop/layout.js";

/** @typedef {import("./env.js").Env} Env */
/** @typedef {import("./db/website.js").Website} Website */

/** Never the website: answers for scripts, the admin and its files, and the payment page used in development. */
const NOT_PAGES = /^\/(?:api|admin|admin-assets|dev)(?:\/|$)/;
/** The shop's own pages, which lead home while it's put away. */
const SHOP_PAGES = /^\/(?:shop(?:\/.*)?|checkout|custom)$/;
/** What the shop's pages post to. */
const SHOP_POSTS = new Set(["/api/orders", "/custom"]);
const PUT_AWAY = "We’re only selling slices at our pop-up right now. Whole cakes are coming soon.";

/** @type {Website} */
const WHOLE_SHOP = { popup: null, popupOnly: false };

// Kept at the edge, so knowing which website to show costs a visitor no trip to the database. The admin's changes drop
// both copies where Marina is; elsewhere the next visit after ten seconds brings the new one in.
const SWITCH = { edgeSeconds: 10, staleSeconds: 300, cache: "no-store" };
// Never more than 15 seconds old, so pre-orders show as open when they open: the page reloads itself as its phase
// changes (site/js/shop/popup.js), and must find the new one.
const HOME = { edgeSeconds: 5, staleSeconds: 10, cache: HOME_CACHE };
/** @param {Env} env @param {"switch" | "home"} what */
const keyOf = (env, what) => `${new URL(env.SITE_URL).origin}/website/${what}`;

/** @param {Env} env @param {ExecutionContext} ctx @returns {Promise<Website>} */
async function showing(env, ctx) {
  try {
    const kept = await edgeCached(env, ctx, { key: keyOf(env, "switch"), ...SWITCH }, async () =>
      json(await websiteNow(env.DB, new Date())),
    );
    return /** @type {Website} */ (await kept.json());
  } catch (error) {
    // The static pages need no database, so they stay up without it, as the whole website.
    logEvent("website_unknown", { error: errorName(error) });
    return WHOLE_SHOP;
  }
}

/** Show a change to the switch or the pop-up at once. @param {Env} env */
export const forgetWebsite = (env) => edgeForget(env, [keyOf(env, "switch"), keyOf(env, "home")]);

/** Someone still had a shop page open when the shop was put away. @param {string} path */
function refused(path) {
  if (path.startsWith("/api/")) return json({ error: PUT_AWAY }, { status: 403 });
  return page(
    html`<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Baked in Chelsea</title></head><body><main><h1>Baked in Chelsea</h1><p>${PUT_AWAY}</p><p><a href="/">See the pop-up</a></p></main></body></html>`,
    { status: 403 },
  );
}

/** A static page's stored copy may be the whole shop's, so never answer "you have the latest". @param {Request} request */
function unconditional(request) {
  const headers = new Headers(request.headers);
  headers.delete("if-none-match");
  headers.delete("if-modified-since");
  return new Request(request, { headers });
}

/** @param {Response} response @param {string} path */
async function inPopupFrame(response, path) {
  if (!response.headers.get("content-type")?.startsWith("text/html")) return response;
  const out = new Response(withoutShop(await response.text(), path), response);
  for (const name of ["etag", "last-modified", "content-length"]) out.headers.delete(name);
  return out;
}

/**
 * Answer a request as the website stands now. `next` answers it as the whole shop would.
 * @param {Request} request @param {Env} env @param {ExecutionContext} ctx @param {URL} url
 * @param {(request: Request) => Promise<Response>} next
 */
export async function website(request, env, ctx, url, next) {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (request.method === "POST" && SHOP_POSTS.has(path)) {
    // Asked afresh, so the shop takes nothing from the moment it's put away.
    const { popupOnly } = await websiteNow(env.DB, new Date());
    return popupOnly ? refused(path) : next(request);
  }
  if (NOT_PAGES.test(path) || env.DATABASE_CLOSED) return next(request);

  const { popup, popupOnly } = await showing(env, ctx);
  if (!popupOnly || !popup) return next(request);
  if (path === "/") {
    const home = await edgeCached(env, ctx, { key: keyOf(env, "home"), ...HOME }, async () => {
      const rendered = await popupHome(env, url, popup.id);
      return rendered ? inPopupFrame(rendered, path) : new Response(null, { status: 404 });
    });
    // The pop-up was taken off the website a moment ago.
    return home.status === 404 ? next(request) : home;
  }
  if (SHOP_PAGES.test(path)) return redirect("/");
  if (path === "/faq") return redirect("/#questions");
  return inPopupFrame(await next(unconditional(request)), url.pathname);
}
