// @ts-check
// The customer's details at checkout: checks that mirror the server's, an email typo hint, the details remembered
// from the last order on this device, and the half-filled checkout kept while the tab stays open.

import { read, write } from "./box.js";

/** @typedef {{ name: string, email: string, phone: string }} Details */
/** `placed`: the order this checkout last became, "" before Pay. @typedef {Details & { date: string, slot: string, note: string, placed: string }} Draft */
/** What an unpaid checkout holds, and until when, as an ISO time. @typedef {{ date: string, cakes: number, until: string }} Hold */
/** @typedef {Details & { popupId: string, lines: { slug: string, qty: number }[], windowId: string }} PreorderDraft */

/** Mirror of worker/http.js isEmail. */
const EMAIL = /^[^\s@?&%]+@[^\s@?&%]+\.[^\s@?&%]+$/;
/** @param {string} value */
export const isEmail = (value) => value.length <= 254 && EMAIL.test(value);

/** Mirror of what worker/http.js normalisePhone accepts. @param {string} value */
export const isPhone = (value) => /^(?:\+\d{8,15}|60\d{8,11}|0\d{8,10})$/.test(value.replace(/[^\d+]/g, ""));

/** What's wrong with one details field, or "" when it's fine. @param {keyof Details} id @param {string} raw */
export function detailsError(id, raw) {
  const value = raw.trim();
  if (id === "name") return value ? "" : "Add your name.";
  if (id === "email") {
    if (!value) return "Add your email address.";
    return isEmail(value) ? "" : "Check your email address, for example name@example.com.";
  }
  if (!value) return "Add your phone number.";
  return isPhone(value) ? "" : "Check your phone number, for example 012 345 6789.";
}

const DOMAINS = [
  "gmail.com",
  "yahoo.com",
  "yahoo.com.my",
  "hotmail.com",
  "outlook.com",
  "icloud.com",
  "live.com",
  "me.com",
  "ymail.com",
];

/** Edit distance where swapping two neighbouring letters counts once. @param {string} a @param {string} b */
function distance(a, b) {
  /** @type {number[][]} */
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/**
 * The address the customer probably meant when its domain is a slip away from a common mail provider, else null.
 * One slip for short domains, two for longer ones, so a real domain that merely looks similar is left alone.
 * @param {string} email
 */
export function suggestEmail(email) {
  const address = email.trim();
  const at = address.lastIndexOf("@");
  if (at < 1) return null;
  const local = address.slice(0, at);
  const domain = address.slice(at + 1).toLowerCase();
  if (!domain || DOMAINS.includes(domain)) return null;
  let best = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const known of DOMAINS) {
    const d = distance(domain, known);
    if (d < bestDistance) {
      best = known;
      bestDistance = d;
    }
  }
  if (!best || bestDistance > (best.length >= 9 ? 2 : 1)) return null;
  return `${local}@${best}`;
}

const DETAILS_KEY = "bic.details";
const DRAFT_KEY = "bic.checkout";
const PREORDER_KEY = "bic.preorder";
const PAYING_KEY = "bic.paying";
/** Written by waitlist.js. */
const WAITLIST_KEY = "bic.waitlist";

/** @param {unknown} value */
const str = (value) => (typeof value === "string" ? value.slice(0, 500) : "");

/** @param {string | null} text @returns {Record<string, unknown>} */
function parse(text) {
  try {
    const value = JSON.parse(text ?? "null");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

/** The details saved after the last order on this device, or null. @param {Storage | undefined} storage @returns {Details | null} */
export function loadDetails(storage) {
  const raw = parse(read(storage, DETAILS_KEY));
  const details = { name: str(raw.name), email: str(raw.email), phone: str(raw.phone) };
  return details.name || details.email || details.phone ? details : null;
}

/** @param {Storage | undefined} storage @param {Details} details */
export const saveDetails = (storage, { name, email, phone }) =>
  write(storage, DETAILS_KEY, JSON.stringify({ name, email, phone }));

/** @param {Storage | undefined} storage */
export const forgetDetails = (storage) => write(storage, DETAILS_KEY, null);

/** The checkout as it was left in this tab. @param {Storage | undefined} storage @returns {Draft} */
export function loadDraft(storage) {
  const raw = parse(read(storage, DRAFT_KEY));
  return {
    date: /^\d{4}-\d{2}-\d{2}$/.test(str(raw.date)) ? str(raw.date) : "",
    slot: str(raw.slot),
    name: str(raw.name),
    email: str(raw.email),
    phone: str(raw.phone),
    note: str(raw.note),
    placed: str(raw.placed),
  };
}

/** @param {Storage | undefined} storage @param {Draft | null} draft  null clears it. */
export const saveDraft = (storage, draft) => write(storage, DRAFT_KEY, draft ? JSON.stringify(draft) : null);

/**
 * The pop-up pre-order as it was left in this tab. The page reloads when a pop-up changes phase, as slices go to
 * checkouts and come back, so this is what keeps a buyer's choice across it. Null when there is none for this pop-up.
 * @param {Storage | undefined} storage @param {string} popupId @returns {PreorderDraft | null}
 */
export function loadPreorder(storage, popupId) {
  const raw = parse(read(storage, PREORDER_KEY));
  if (raw.popupId !== popupId) return null;
  const lines = (Array.isArray(raw.lines) ? raw.lines : []).flatMap((/** @type {unknown} */ line) => {
    const l = line && typeof line === "object" ? /** @type {Record<string, unknown>} */ (line) : {};
    return typeof l.slug === "string" && typeof l.qty === "number" && Number.isInteger(l.qty) && l.qty > 0
      ? [{ slug: l.slug.slice(0, 64), qty: Math.min(l.qty, 20) }]
      : [];
  });
  return {
    popupId,
    lines,
    windowId: str(raw.windowId),
    name: str(raw.name),
    email: str(raw.email),
    phone: str(raw.phone),
  };
}

/** @param {Storage | undefined} storage @param {PreorderDraft | null} draft  null clears it. */
export const savePreorder = (storage, draft) => write(storage, PREORDER_KEY, draft ? JSON.stringify(draft) : null);

/**
 * Take the contact details out of what this tab keeps half-filled, on every page, and leave the cakes, slices and
 * times chosen. The waitlist's answers go whole.
 * @param {Storage | undefined} storage
 */
export function forgetTyped(storage) {
  for (const key of [DRAFT_KEY, PREORDER_KEY]) {
    const text = read(storage, key);
    if (text !== null) write(storage, key, JSON.stringify({ ...parse(text), name: "", email: "", phone: "" }));
  }
  write(storage, WAITLIST_KEY, null);
}

/**
 * The unpaid checkout this tab opened last, for the cakes or for one pop-up. Sent with the next one, its secret shows
 * the shop that this buyer is changing their own checkout, so the earlier one is replaced.
 * @param {Storage | undefined} storage @param {string} sale  "cakes", or the pop-up's id.
 * @returns {{ id: string, key: string } | null}
 */
export function loadPaying(storage, sale) {
  const raw = parse(read(storage, PAYING_KEY));
  return raw.sale === sale && str(raw.id) && str(raw.key) ? { id: str(raw.id), key: str(raw.key) } : null;
}

/** @param {Storage | undefined} storage @param {string} sale @param {{ id: string, key: string, hold?: Hold }} checkout */
export const savePaying = (storage, sale, { id, key, hold }) =>
  write(storage, PAYING_KEY, JSON.stringify({ sale, id, key, hold }));

/** Forget the unpaid checkout, once it's paid. @param {Storage | undefined} storage */
export const forgetPaying = (storage) => write(storage, PAYING_KEY, null);

/**
 * The day and cakes this tab's unpaid checkout still holds, which are the buyer's own to choose again.
 * @param {Storage | undefined} storage @param {string} sale @param {Date} now @returns {Hold | null}
 */
export function loadHold(storage, sale, now) {
  const raw = parse(read(storage, PAYING_KEY));
  const { date, cakes, until } = /** @type {Record<string, unknown>} */ (raw.hold ?? {});
  if (raw.sale !== sale || typeof cakes !== "number" || !(Date.parse(str(until)) > now.getTime())) return null;
  return { date: str(date), cakes, until: str(until) };
}

/** sessionStorage, which throws in some private modes, guarded the same way as localStorage. */
export function sessionStore() {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}
