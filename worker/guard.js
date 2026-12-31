// @ts-check
// Runs in front of every route: canonical host, the testing password, allowed methods, rate limits, body caps,
// Turnstile on the public forms and both checkouts, security headers, and a generic error page. Route handlers never
// see a request that fails these.

import { errorPage, json } from "./http.js";
import { errorFrames, errorName, logEvent } from "./security/log.js";
import { hmacHex } from "./security/secrets.js";

/** @typedef {import("./env.js").Env} Env */

/** @typedef {import("./env.js").RateLimiter} RateLimiter */
/** @typedef {"ORDER_LIMITER" | "CUSTOM_LIMITER" | "LOGIN_LIMITER" | "CHIP_LIMITER" | "WAITLIST_LIMITER"
 *   | "POPUP_LIMITER" | "ACCOUNT_LIMITER"} LimiterName */
/** @typedef {Env} GuardEnv */

/** @typedef {(request: Request, env: GuardEnv, ctx: ExecutionContext) => Promise<Response>} Handler */

/**
 * What a POST to a path may do. Limits are per client IP, and the limit itself lives on the binding. `turnstile` says
 * what happens when Cloudflare can't check the answer: "open" lets the post through, for the forms that take money;
 * "closed" asks them to try again, for the forms that email whatever address is typed.
 * @typedef {{ limiter?: LimiterName, maxBytes: number, turnstile?: "open" | "closed" }} PostPolicy
 * @typedef {{ methods: readonly string[], post?: PostPolicy }} Policy
 */

const KB = 1024;
const READ = /** @type {const} */ (["GET", "HEAD"]);
const FORM = /** @type {const} */ (["GET", "HEAD", "POST"]);

/** Exact paths first; anything else the Worker serves falls back to DEFAULT. @type {Record<string, Policy>} */
const POLICIES = {
  "/api/days": { methods: READ },
  "/api/health": { methods: READ },
  "/api/orders": { methods: ["POST"], post: { limiter: "ORDER_LIMITER", maxBytes: 16 * KB, turnstile: "open" } },
  // A sale brings many people on one mobile network's shared address in the same minute, so the limit is far above the
  // cakes'. The bot check, the stock and the per-person limit are what stop someone taking more than their share.
  "/api/popup-orders": { methods: ["POST"], post: { limiter: "POPUP_LIMITER", maxBytes: 16 * KB, turnstile: "open" } },
  // Says yes only to whoever opened their own link or is signed in, the same as a checkout would, so it shares its limiter.
  "/api/popup-early": { methods: ["POST"], post: { limiter: "POPUP_LIMITER", maxBytes: 4 * KB } },
  // CHIP retries failed callbacks and sends them all from a few addresses, so this limit is effectively global.
  "/api/chip/callback": { methods: ["POST"], post: { limiter: "CHIP_LIMITER", maxBytes: 256 * KB } },
  "/custom": { methods: FORM, post: { limiter: "CUSTOM_LIMITER", maxBytes: 32 * KB, turnstile: "closed" } },
  // Joining emails a confirmation to the address typed, so it is limited like the custom request form, but higher:
  // a launch brings many people on one mobile network's shared address at once.
  "/waitlist": { methods: FORM, post: { limiter: "WAITLIST_LIMITER", maxBytes: 8 * KB, turnstile: "closed" } },
  "/waitlist/confirm": { methods: READ },
  "/api/waitlist": { methods: READ },
  // Asking for a sign-in code emails the address typed. Typing one only reads: five tries end it (account/session.js).
  "/account/sign-in": { methods: FORM, post: { limiter: "ACCOUNT_LIMITER", maxBytes: 4 * KB, turnstile: "closed" } },
  "/account/code": { methods: FORM, post: { limiter: "ACCOUNT_LIMITER", maxBytes: 4 * KB } },
  "/admin/login": { methods: FORM, post: { limiter: "LOGIN_LIMITER", maxBytes: 4 * KB } },
  "/admin/auth": { methods: FORM, post: { limiter: "LOGIN_LIMITER", maxBytes: 4 * KB } },
};
const DEFAULT = /** @type {Policy} */ ({ methods: FORM, post: { maxBytes: 64 * KB } });

/** The routes ignore trailing slashes, so a policy must too. @param {string} pathname */
const normalisePath = (pathname) => pathname.replace(/\/+$/, "") || "/";

/** Shared with site/_headers, which applies the same policy to static files; a test keeps the two equal. */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' https://challenges.cloudflare.com",
  "style-src 'self'",
  "style-src-attr 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  // Google is for the map a visitor opens on a pop-up's page.
  "frame-src https://challenges.cloudflare.com https://www.google.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "worker-src 'self'",
  "manifest-src 'self'",
].join("; ");

/** Characters of a CSP nonce: 22 base64url characters carry 132 random bits. */
export const CSP_NONCE_BYTES = 22;

/**
 * The CSP for an admin page: the same policy, with the page's own inline scripts allowed by nonce. TanStack Start
 * writes its hydration data as inline scripts and marks each with this nonce; nothing else inline can run.
 * @param {string} nonce
 */
export const cspWithNonce = (nonce) => CSP.replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`);

/** A CSP a route set with cspWithNonce, and nothing looser. @param {string | null} value */
function isNonceCsp(value) {
  const nonce = value?.match(/'nonce-([\w-]+)'/)?.[1];
  return nonce !== undefined && nonce.length === CSP_NONCE_BYTES && value === cspWithNonce(nonce);
}

export const SECURITY_HEADERS = {
  "content-security-policy": CSP,
  "strict-transport-security": "max-age=31536000",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(self), microphone=(), geolocation=(), payment=(), usb=()",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

/** @param {Response} response */
function withSecurityHeaders(response) {
  const out = new Response(response.body, response);
  const nonced = isNonceCsp(out.headers.get("content-security-policy"));
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (name === "content-security-policy" && nonced) continue;
    out.headers.set(name, value);
  }
  return out;
}

/**
 * A page for a browser, or JSON for a script to show beside its form. The waitlist's script posts to the page's own
 * address, so what it asks for counts as well as the path.
 * @param {Request} request @param {number} status @param {string} message @param {HeadersInit} [headers]
 */
function refuse(request, status, message, headers) {
  const script = request.headers.get("accept")?.includes("application/json");
  if (script || new URL(request.url).pathname.startsWith("/api/")) return json({ error: message }, { status, headers });
  const form = request.method === "POST" ? cameFrom(request) : null;
  return errorPage(message, { status, headers, ...(form && { to: form, link: "Go back" }) });
}

/** The page of ours a form was sent from, so whoever sent it can get back to it. @param {Request} request */
function cameFrom(request) {
  const from = URL.parse(request.headers.get("referer") ?? "");
  return from?.origin === new URL(request.url).origin ? from.href : null;
}

/**
 * www and the apex both reach this Worker, over http as well as https. Send readers to the apex over https, built from
 * SITE_URL rather than the Host header so the redirect can never point anywhere else. Only GET and HEAD move: a
 * redirected POST would fail sameOrigin. One sent over http is refused, because anyone on its way could read it.
 * @param {Request} request @param {URL} url @param {GuardEnv} env
 */
function canonicalRedirect(request, url, env) {
  const canonical = new URL(env.SITE_URL);
  const www = url.hostname === `www.${canonical.hostname}`;
  if (!www && url.hostname !== canonical.hostname) return null;
  const insecure = canonical.protocol === "https:" && url.protocol === "http:";
  if (request.method === "GET" || request.method === "HEAD") {
    if (!www && !insecure) return null;
    const location = `${canonical.origin}${url.pathname}${url.search}`;
    return new Response(null, { status: 301, headers: { location } });
  }
  return insecure ? refuse(request, 403, `Please use ${canonical.origin}, which keeps what you send private.`) : null;
}

// CHIP's servers post payment results and uptime checks call health; neither can answer a password prompt.
const UNLOCKED = new Set(["/api/chip/callback", "/api/health"]);

/**
 * While PREVIEW_LOCK holds "username:password", every other path asks for it with the browser's own sign-in prompt.
 * Returns the 401 to send, or null when the request may go on.
 * @param {Request} request @param {string} path @param {GuardEnv} env
 */
function previewLock(request, path, env) {
  if (!env.PREVIEW_LOCK || UNLOCKED.has(path)) return null;
  const [scheme, encoded] = (request.headers.get("authorization") ?? "").split(" ");
  if (scheme?.toLowerCase() === "basic" && encoded) {
    try {
      if (atob(encoded) === env.PREVIEW_LOCK) return null;
    } catch {}
  }
  return new Response("This site is being tested and isn’t open yet.", {
    status: 401,
    headers: {
      "www-authenticate": 'Basic realm="Baked in Chelsea", charset="UTF-8"',
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/** Files that need no database. The Worker sees them only so the shop can be put away (worker/website.js). */
const STATIC_PAGES = /^\/(?:|orders|(?:faq|contact|terms|refunds|privacy|allergens|brands)(?:\/.*)?)$/;

/**
 * While the database is closed, everything but the health check and the static pages waits, reads included: some of
 * them write, such as confirming a waitlist email. 503 has CHIP send a payment's result again.
 * @param {Request} request @param {string} path @param {GuardEnv} env
 */
function databaseClosed(request, path, env) {
  if (!env.DATABASE_CLOSED || path === "/api/health" || STATIC_PAGES.test(path)) return null;
  return refuse(request, 503, "We’re doing a quick bit of upkeep. Please try again in a few minutes.", {
    "retry-after": "120",
    "cache-control": "no-store",
  });
}

/** @param {Request} request */
const clientIp = (request) => request.headers.get("cf-connecting-ip") ?? "unknown";

/**
 * One IPv6 client usually owns a whole /64, so counting each address separately would let it rotate past any limit.
 * @param {string} ip
 */
export function limitKey(ip) {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const groups = tail === undefined ? front : [...front, ...Array(8 - front.length - back.length).fill("0"), ...back];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

/**
 * The network a request came from, as a code that can be stored on an order without keeping the address. There are few
 * enough addresses to try them all against a plain hash, so this one is made with a secret that a copy of the database
 * doesn't hold: Turnstile's, which every deploy must have. Null when Cloudflare didn't say.
 * @param {Request} request @param {Pick<Env, "TURNSTILE_SECRET">} env
 */
export async function clientKeyOf(request, env) {
  const ip = request.headers.get("cf-connecting-ip");
  return ip ? hmacHex(`client-key:${env.TURNSTILE_SECRET ?? ""}`, limitKey(ip)) : null;
}

/**
 * Over the limit returns false. A missing binding or a failing limiter lets the request through: an outage in rate
 * limiting must not stop people paying.
 * @param {GuardEnv} env @param {LimiterName} name @param {string} key
 */
export async function withinLimit(env, name, key) {
  const limiter = env[name];
  if (!limiter) {
    logEvent("rate_limit_unavailable", { limiter: name, error: "binding missing" });
    return true;
  }
  try {
    return (await limiter.limit({ key })).success;
  } catch (error) {
    logEvent("rate_limit_unavailable", { limiter: name, error: errorName(error) });
    return true;
  }
}

/**
 * Read at most `maxBytes` of the body. A content-length can lie or be absent (chunked), so the cap is enforced on
 * the bytes actually read. Returns null when the body is too big.
 * @param {Request} request @param {number} maxBytes
 */
export async function readCapped(request, maxBytes) {
  const declared = Number(request.headers.get("content-length"));
  if (declared > maxBytes) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  /** @type {Uint8Array[]} */
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** A token as Cloudflare makes them: up to 2,048 characters, with no spaces. */
const TOKEN = /^[\x21-\x7e]{1,2048}$/;
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Check a Turnstile token with Cloudflare. "unavailable" means Cloudflare didn't answer properly; the caller decides
 * whether to let the request through.
 * @param {string} secret @param {string} token @param {string} ip
 * @returns {Promise<"pass" | "fail" | "unavailable">}
 */
export async function verifyTurnstile(secret, token, ip) {
  if (!TOKEN.test(token)) return "fail";
  const body = new FormData();
  body.set("secret", secret);
  body.set("response", token);
  if (ip !== "unknown") body.set("remoteip", ip);
  try {
    const response = await fetch(SITEVERIFY, { method: "POST", body, signal: AbortSignal.timeout(5000) });
    if (response.status >= 500) return "unavailable";
    if (!response.ok) return "fail";
    const result = /** @type {{ success?: unknown }} */ (await response.json());
    return result.success === true ? "pass" : "fail";
  } catch {
    return "unavailable";
  }
}

/**
 * The widget names its hidden input `cf-turnstile-response`. Forms post it as is; checkout sends JSON, so it carries
 * the token under the same key.
 * @param {Uint8Array<ArrayBuffer>} body @param {string} contentType
 */
async function turnstileToken(body, contentType) {
  try {
    if (contentType.includes("application/json")) {
      const parsed = JSON.parse(new TextDecoder().decode(body));
      const token = parsed !== null && typeof parsed === "object" ? parsed["cf-turnstile-response"] : undefined;
      return typeof token === "string" ? token : "";
    }
    const form = await new Response(body, { headers: { "content-type": contentType } }).formData();
    const token = form.get("cf-turnstile-response");
    return typeof token === "string" ? token : "";
  } catch {
    return "";
  }
}

/** @param {Uint8Array} body */
function purchaseIdIn(body) {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body));
    return parsed !== null && typeof parsed === "object" && typeof parsed.id === "string"
      ? parsed.id.slice(0, 64)
      : undefined;
  } catch {
    return undefined;
  }
}

/** An order that reached CHIP is the one key event visible from the router. @param {string} path @param {Response} response */
async function logOrderPlaced(path, response) {
  if ((path !== "/api/orders" && path !== "/api/popup-orders") || !response.ok) return;
  const placed = /** @type {{ orderId?: unknown }} */ (
    await response
      .clone()
      .json()
      .catch(() => ({}))
  );
  if (typeof placed.orderId === "string") logEvent("order_placed", { orderId: placed.orderId });
}

/** @param {Request} request @param {GuardEnv} env @param {ExecutionContext} ctx @param {Handler} next */
async function screen(request, env, ctx, next) {
  const url = new URL(request.url);
  const method = request.method;

  const redirect = canonicalRedirect(request, url, env);
  if (redirect) return redirect;

  const path = normalisePath(url.pathname);
  const locked = previewLock(request, path, env);
  if (locked) return locked;
  const closed = databaseClosed(request, path, env);
  if (closed) return closed;

  const policy = POLICIES[path] ?? DEFAULT;
  if (!policy.methods.includes(method)) {
    return refuse(request, 405, "That isn’t something this page can do.", { allow: policy.methods.join(", ") });
  }

  if (method === "HEAD") {
    const response = await next(new Request(request, { method: "GET" }), env, ctx);
    return new Response(null, response);
  }
  if (method !== "POST" || !policy.post) return next(request, env, ctx);

  const post = policy.post;
  const ip = clientIp(request);
  if (post.limiter && !(await withinLimit(env, post.limiter, limitKey(ip)))) {
    logEvent("rate_limited", { limiter: post.limiter, path });
    return refuse(request, 429, "Too many attempts in a short time. Please wait a minute and try again.", {
      "retry-after": "60",
    });
  }

  const body = await readCapped(request, post.maxBytes);
  if (!body) return refuse(request, 413, "That’s more than we can accept in one go. Please shorten it and try again.");

  // The site key is the switch: the form renders the widget only when it is set, so enforcing without it would
  // refuse every request. The secret alone can't be the switch because deploy requires it to exist.
  if (post.turnstile && env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY) {
    const token = await turnstileToken(body, request.headers.get("content-type") ?? "");
    const verdict = await verifyTurnstile(env.TURNSTILE_SECRET, token, ip);
    if (verdict === "unavailable") {
      logEvent("turnstile_unavailable", { path });
      if (post.turnstile === "closed")
        return refuse(request, 503, "We couldn’t check your form just now. Please try again in a minute.", {
          "retry-after": "60",
        });
    }
    if (verdict === "fail") {
      logEvent("turnstile_rejected", { path });
      return refuse(
        request,
        403,
        "We couldn’t confirm you’re not a robot. If there’s a box to tick, tick it, then try again.",
      );
    }
  }

  const callback = path === "/api/chip/callback";
  try {
    const response = await next(new Request(request, { body }), env, ctx);
    if (callback && !response.ok)
      logEvent("payment_callback_failed", { status: response.status, purchaseId: purchaseIdIn(body) });
    await logOrderPlaced(path, response);
    return response;
  } catch (error) {
    if (callback)
      logEvent("payment_callback_failed", { status: 500, purchaseId: purchaseIdIn(body), error: errorName(error) });
    throw error;
  }
}

/**
 * The Worker's fetch handler: screen the request, run the routes, and put security headers on whatever comes back.
 * No error detail reaches the visitor.
 * @param {Request} request @param {GuardEnv} env @param {ExecutionContext} ctx @param {Handler} next
 */
export async function guard(request, env, ctx, next) {
  const url = new URL(request.url);
  try {
    return withSecurityHeaders(await screen(request, env, ctx, next));
  } catch (error) {
    logEvent("request_failed", { path: url.pathname, error: errorName(error), where: errorFrames(error) });
    return withSecurityHeaders(refuse(request, 500, "Something went wrong. Please try again."));
  }
}
