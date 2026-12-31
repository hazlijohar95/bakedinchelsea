// @ts-check
// HTML templating that escapes by default, and small response helpers.

/**
 * A section of the site: answers its paths, and null for every other path so the next section can try.
 * @typedef {(request: Request, env: import("./env.js").Env, ctx: ExecutionContext, url: URL) => Promise<Response | null>} Routes
 */

/** Markup that is already safe to emit. Only `html` and `raw` create it. */
export class Html {
  /** @param {string} value */
  constructor(value) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

/** @typedef {Html | string | number | boolean | null | undefined | Interp[]} Interp */

/** @param {string} s */
export const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** @param {Interp} v @returns {string} */
function render(v) {
  if (v instanceof Html) return v.value;
  if (Array.isArray(v)) return v.map(render).join("");
  if (v === null || v === undefined || v === false || v === true) return "";
  return escapeHtml(String(v));
}

/**
 * Tagged template: interpolated strings are escaped, nested `html` is kept, arrays are joined, null/false render nothing.
 * @param {TemplateStringsArray} strings
 * @param {Interp[]} values
 */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return new Html(out);
}

/** Trusted markup, such as the SVG strings in site/js/icons.js. @param {string} s */
export const raw = (s) => new Html(s);

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
};

/** @param {Html} body @param {ResponseInit & { cache?: string }} [init] */
export function page(body, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", init.cache ?? "no-store");
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!headers.has(k)) headers.set(k, v);
  return new Response(`<!doctype html>${body.value}`, { ...init, headers });
}

/**
 * A page that only says what went wrong, for a visitor whose request never reached its route, so it needs no database
 * and no header or footer to fit. site/404.html is its static twin, and both use `.offline` in site/app.css.
 * @param {string} message @param {ResponseInit & { title?: string, to?: string, link?: string }} [init]
 *   `to` and `link`: where its button leads, and what the button says.
 */
export const errorPage = (
  message,
  { title = "Sorry about that", to = "/", link = "Back to the home page", ...init } = {},
) =>
  page(
    html`<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} · Baked in Chelsea</title>
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/fonts.css">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/dark.css" media="(prefers-color-scheme: dark)">
<link rel="stylesheet" href="/app.css">
</head>
<body>
<main class="offline">
  <a class="offline__logo" href="/"><img class="nav__logo" src="/assets/brand/logo.svg" width="163" height="39" alt="Baked in Chelsea, home"></a>
  <h1 class="h1">${title}</h1>
  <p>${message}</p>
  <a class="btn btn--ink btn--lg" href="${to}">${link}</a>
</main>
</body>
</html>`,
    init,
  );

/** Never stored, unless the caller says how long it may be. @param {unknown} data @param {ResponseInit} [init] */
export function json(data, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}

/** @typedef {{ CF_VERSION_METADATA?: { id: string } }} ReleaseEnv */

/** When a kept copy was rendered, in ms. Only the stored copy carries it; visitors never see it. */
const RENDERED_AT = "x-rendered-at";

/** Keys being re-rendered by this isolate, so a burst of visitors to a stale page starts one render, not one each. */
const refreshing = new Set();

/** This data centre's cache, or none outside the Workers runtime. */
function edgeCache() {
  // The admin app's type check reads this file with the browser's CacheStorage, which has no `default`.
  return typeof caches === "undefined" ? undefined : /** @type {CacheStorage & { default?: Cache }} */ (caches).default;
}

/** A kept copy's address: the response's own, plus the deployed version. @param {ReleaseEnv} env @param {string} key */
function edgeKey(env, key) {
  const url = new URL(key);
  url.searchParams.set("release", env.CF_VERSION_METADATA?.id ?? "");
  return url;
}

/**
 * Answer from this Cloudflare data centre's cache, or render and keep a copy there. Visitors in one city then share a
 * copy that costs no database reads.
 * - For `edgeSeconds` the copy is served as it is.
 * - For `staleSeconds` after that it is still served at once, while a fresh one renders behind it for the next visitor.
 * - Older than that, the visitor waits for a fresh render.
 * The key carries the deployed version, so a deploy never serves pages from the release before. Only 200s are kept,
 * and a page that stops rendering one is dropped. The browser gets `cache` either way. Outside the Workers runtime
 * there is no edge cache, and every request renders.
 * @param {ReleaseEnv} env @param {ExecutionContext} ctx
 * @param {{ key: string, edgeSeconds: number, staleSeconds?: number, cache: string }} keep  key: a URL naming the
 *   response, its path plus any query that changes it. cache: the Cache-Control the browser gets.
 * @param {() => Promise<Response>} render
 */
export async function edgeCached(env, ctx, { key, edgeSeconds, staleSeconds = 0, cache: browser }, render) {
  const cache = edgeCache();
  if (!cache) return render();
  const url = edgeKey(env, key);
  /** @param {Response} response @returns {Promise<unknown>} */
  const store = (response) => {
    if (response.status !== 200) return cache.delete(url);
    const copy = new Response(response.clone().body, response);
    copy.headers.set("cache-control", `public, max-age=${edgeSeconds + staleSeconds}`);
    copy.headers.set(RENDERED_AT, String(Date.now()));
    return cache.put(url, copy);
  };

  const hit = await cache.match(url);
  const age = hit ? (Date.now() - Number(hit.headers.get(RENDERED_AT))) / 1000 : Number.POSITIVE_INFINITY;
  if (hit && age < edgeSeconds + staleSeconds) {
    if (age >= edgeSeconds && !refreshing.has(url.href)) {
      refreshing.add(url.href);
      ctx.waitUntil(
        render()
          .then(store)
          .catch(() => {})
          .finally(() => refreshing.delete(url.href)),
      );
    }
    const response = new Response(hit.body, hit);
    response.headers.delete(RENDERED_AT);
    response.headers.set("cache-control", browser);
    return response;
  }
  const response = await render();
  ctx.waitUntil(store(response));
  return response;
}

/**
 * Drop kept copies in this data centre, so a change shows on the next visit here. Other data centres catch up as
 * their copies go stale. @param {ReleaseEnv} env @param {string[]} keys  As given to edgeCached.
 */
export async function edgeForget(env, keys) {
  const cache = edgeCache();
  if (cache) await Promise.all(keys.map((key) => cache.delete(edgeKey(env, key))));
}

/** 303 so a POSTed form lands on a GET. @param {string} location @param {HeadersInit} [headers] */
export function redirect(location, headers) {
  const h = new Headers(headers);
  h.set("location", location);
  return new Response(null, { status: 303, headers: h });
}

/**
 * Reject cross-site form posts. Cookies are SameSite=Lax, and this closes the remaining gap for older browsers.
 * @param {Request} request
 */
export function sameOrigin(request) {
  const origin = request.headers.get("origin");
  return origin === null || origin === new URL(request.url).origin;
}

/** A request's cookies, by name. @param {string | null} header */
export function parseCookies(header) {
  /** @type {Map<string, string>} */
  const cookies = new Map();
  for (const part of (header ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    const name = part.slice(0, eq).trim();
    if (!cookies.has(name)) cookies.set(name, part.slice(eq + 1).trim());
  }
  return cookies;
}

/** @param {FormData} form @param {string} key @param {number} [max] */
export function field(form, key, max = 500) {
  const v = form.get(key);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** One value of a JSON body, as `field` reads one of a form's. @param {unknown} v @param {number} max */
export const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** A JSON body as an object: empty when it's anything else, null when it isn't JSON. @param {Request} request @returns {Promise<Record<string, unknown> | null>} */
export async function jsonBody(request) {
  try {
    const parsed = await request.json();
    return parsed !== null && typeof parsed === "object" ? /** @type {Record<string, unknown>} */ (parsed) : {};
  } catch {
    return null;
  }
}

// `?`, `&` and `%` mean something in a mailto: link, and real addresses don't use them.
const EMAIL = /^[^\s@?&%]+@[^\s@?&%]+\.[^\s@?&%]+$/;
/** @param {string} value */
export const isEmail = (value) => value.length <= 254 && EMAIL.test(value);

/**
 * A mailto: link. The address is encoded, so nothing in one can add recipients, a subject or a message.
 * @param {string} email @param {{ subject: string, body: string }} [message]
 */
export function mailto(email, message) {
  const to = encodeURIComponent(email).replaceAll("%40", "@");
  if (!message) return `mailto:${to}`;
  return `mailto:${to}?subject=${encodeURIComponent(message.subject)}&body=${encodeURIComponent(message.body)}`;
}

/** Malaysian numbers to "+60…"; anything else must already be international. Returns null if it isn't a phone number. @param {string} input */
export function normalisePhone(input) {
  const digits = input.replace(/[^\d+]/g, "");
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  if (/^60\d{8,11}$/.test(digits)) return `+${digits}`;
  if (/^0\d{8,10}$/.test(digits)) return `+6${digits}`;
  return null;
}
