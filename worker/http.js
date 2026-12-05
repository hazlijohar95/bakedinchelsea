// @ts-check
// HTML templating that escapes by default, and small response helpers.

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

/** Trusted markup, such as the SVG strings in site/js/illustrations.js. @param {string} s */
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

/** @param {unknown} data @param {ResponseInit} [init] */
export function json(data, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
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

/** @param {FormData} form @param {string} key @param {number} [max] */
export function field(form, key, max = 500) {
  const v = form.get(key);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** @param {string} value */
export const isEmail = (value) => value.length <= 254 && EMAIL.test(value);

/** Malaysian numbers to "+60…"; anything else must already be international. Returns null if it isn't a phone number. @param {string} input */
export function normalisePhone(input) {
  const digits = input.replace(/[^\d+]/g, "");
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  if (/^60\d{8,11}$/.test(digits)) return `+${digits}`;
  if (/^0\d{8,10}$/.test(digits)) return `+6${digits}`;
  return null;
}
