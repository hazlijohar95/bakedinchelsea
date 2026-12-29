// @ts-check
// Custom cake requests: read them, quote one as a payable order, or decline. The admin app draws them
// (app/routes/_shell/requests/).

import { bookedByDay, dayOverrides } from "../db/calendar.js";
import { getRequest, listRequests, setRequestStatus } from "../db/requests.js";
import { getSettings } from "../db/settings.js";
import { capacityOn } from "../domain/calendar.js";
import { dateTime, daysBetween, isDate, longDate, shortDate, todayInMalaysia } from "../domain/dates.js";
import { parseRm, rm } from "../domain/money.js";
import { field, mailto } from "../http.js";
import { CONFIRM_FIELD, dayLoad, dayLoadHint, overWarning } from "./orders.js";
import { whatsapp, withFlash } from "./ui.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("./app.js").AdminCtx} AdminCtx */
/** @typedef {import("./app.js").ActionResult} ActionResult */
/** @typedef {import("../db/requests.js").QuotedRequest} QuotedRequest */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {{ amount: string, pickupDate: string, pickupSlot: string, description: string }} QuoteDraft */
/** @typedef {{ totalSen: number, pickupDate: string, pickupSlot: string, description: string }} Quote */
/** @typedef {import("./orders.js").DayLoad} DayLoad */

/**
 * Where a request stands, from its own status and its latest quote's order. Only "new", "quoted" and "declined" are
 * stored; whether a quote was paid or lapsed comes from the order.
 * @typedef {"to_quote" | "waiting" | "paid" | "lapsed" | "declined" | "cancelled"} QuoteState
 */

/** @type {Record<QuoteState, { label: string, tone: string, canQuote: boolean, canDecline: boolean }>} */
export const QUOTE_STATE = {
  to_quote: { label: "To quote", tone: "go", canQuote: true, canDecline: true },
  waiting: { label: "Waiting for payment", tone: "wait", canQuote: false, canDecline: false },
  paid: { label: "Paid", tone: "done", canQuote: false, canDecline: false },
  lapsed: { label: "Quote lapsed", tone: "off", canQuote: true, canDecline: true },
  declined: { label: "Declined", tone: "off", canQuote: true, canDecline: false },
  cancelled: { label: "Order cancelled", tone: "off", canQuote: false, canDecline: false },
};

/** @param {QuotedRequest} r @param {Date} now @returns {QuoteState} */
export function quoteState(r, now) {
  const q = r.quote;
  if (r.status === "declined") return "declined";
  if (r.status === "new" || !q) return "to_quote";
  if (q.paidAt) return q.status === "cancelled" ? "cancelled" : "paid";
  if (q.status === "pending_payment" && q.holdUntil && Date.parse(q.holdUntil) > now.getTime()) return "waiting";
  return "lapsed";
}

/** @param {{ get: (key: string) => unknown }} source @returns {QuoteDraft} */
export const quoteDraftFromForm = (source) => {
  const get = (/** @type {string} */ key, /** @type {number} */ max) => {
    const v = source.get(key);
    return typeof v === "string" ? v.trim().slice(0, max) : "";
  };
  return {
    amount: get("amount", 20),
    pickupDate: get("pickupDate", 10),
    pickupSlot: get("pickupSlot", 20),
    description: get("description", 200),
  };
};

/**
 * @param {QuoteDraft} d @param {Settings} settings @param {string} today
 * @returns {{ ok: true, quote: Quote } | { ok: false, error: string, field: string }}
 */
export function quoteFromDraft(d, settings, today) {
  const totalSen = parseRm(d.amount);
  if (totalSen === null) return { ok: false, field: "amount", error: "Enter the price, like 380 or 380.50." };
  if (!isDate(d.pickupDate) || d.pickupDate < today)
    return { ok: false, field: "pickupDate", error: "Choose a collection date from today on." };
  if (!settings.slots.some((s) => s.id === d.pickupSlot))
    return { ok: false, field: "pickupSlot", error: "Choose a collection time." };
  if (!d.description)
    return { ok: false, field: "description", error: "Describe the cake in a line, as the customer will see it." };
  return {
    ok: true,
    quote: { totalSen, pickupDate: d.pickupDate, pickupSlot: d.pickupSlot, description: d.description },
  };
}

/** "today", "yesterday" or "3 days ago", by the day in Malaysia. @param {string} iso @param {string} today */
function agoOf(iso, today) {
  const days = daysBetween(todayInMalaysia(new Date(iso)), today);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

/** Requests on a page of either list. */
const PAGE = 50;
/** @param {string | undefined} page */
const pageOf = (page) => Math.min(Math.max(1, Math.trunc(Number(page)) || 1), 1000);

/** @param {QuoteState} state */
const quotable = (state) => state === "to_quote" || state === "lapsed";

/**
 * A request as a row on the list. `asked` is how long ago it came in. `passed`: it still needs an answer and the day it was wanted for has gone.
 * @typedef {{ id: string, name: string, wanted: string, servings: string, flavour: string, asked: string, state: QuoteState, passed: boolean }} RequestRow
 */

/**
 * The requests to quote, soonest wanted first, and those answered, each a page at a time.
 * @param {AdminCtx} c @param {{ quote?: string, page?: string }} [search]  The page of each list.
 */
export async function loadRequests(c, { quote, page } = {}) {
  const at = { quote: pageOf(quote), page: pageOf(page) };
  const { toQuote, answered } = await listRequests(c.env.DB, c.now, {
    limit: PAGE,
    toQuoteFrom: (at.quote - 1) * PAGE,
    answeredFrom: (at.page - 1) * PAGE,
  });
  const today = todayInMalaysia(c.now);
  /** @param {QuotedRequest} r @returns {RequestRow} */
  const row = (r) => {
    const state = quoteState(r, c.now);
    return {
      id: r.id,
      name: r.name,
      wanted: isDate(r.wantedDate) ? shortDate(r.wantedDate) : r.wantedDate,
      servings: r.servings,
      flavour: r.flavour,
      asked: agoOf(r.createdAt, today),
      state,
      passed: quotable(state) && isDate(r.wantedDate) && r.wantedDate < today,
    };
  };
  return {
    at,
    toQuote: toQuote.requests.map(row),
    moreToQuote: toQuote.more,
    answered: answered.requests.map(row),
    moreAnswered: answered.more,
  };
}

/** The latest quote and what became of it. @param {QuotedRequest} r @param {QuoteState} state @param {Settings} settings */
function quoteSummary(r, state, settings) {
  const q = r.quote;
  if (!q) return null;
  const slot = settings.slots.find((s) => s.id === q.pickupSlot)?.label ?? q.pickupSlot;
  const what = {
    to_quote: "",
    waiting: `Waiting for payment${q.holdUntil ? ` until ${dateTime(q.holdUntil)}` : ""}.`,
    paid: "Paid. The order is in your list.",
    lapsed: "Not paid in time, so the quote lapsed. You can send it again below.",
    declined: "",
    cancelled: "The order was cancelled.",
  }[state];
  const day = isDate(q.pickupDate) ? shortDate(q.pickupDate) : q.pickupDate;
  return {
    orderId: q.orderId,
    text: `${rm(q.totalSen)} for ${q.description || "the cake"}, collected ${day}${slot ? `, ${slot}` : ""}.`,
    what,
  };
}

/**
 * A declined request: a message Marina can send in one tap, since declining emails nothing.
 * @param {QuotedRequest} r @returns {{ text: string, whatsapp: string | null, email: string | null } | null}
 */
function declineMessage(r) {
  if (!r.phone && !r.email) return null;
  const when = isDate(r.wantedDate) ? longDate(r.wantedDate) : r.wantedDate;
  const text = `Hi ${r.name}, thank you for asking Baked in Chelsea about a cake${when ? ` for ${when}` : ""}. I'm sorry, I can't take it on this time. I hope I can bake for you another day. Marina`;
  return {
    text,
    whatsapp: r.phone ? whatsapp(r.phone, text) : null,
    email: r.email ? mailto(r.email, { subject: "Your cake request", body: text }) : null,
  };
}

/** A fresh quote, or the lapsed one again with what Marina sent last time. @param {QuotedRequest} r @param {string} today @returns {QuoteDraft} */
function initialDraft(r, today) {
  const q = r.quote;
  if (q && r.status !== "new")
    return {
      amount: String(q.totalSen / 100),
      pickupDate: isDate(q.pickupDate) && q.pickupDate >= today ? q.pickupDate : "",
      pickupSlot: q.pickupSlot,
      description: q.description,
    };
  return {
    amount: "",
    pickupDate: isDate(r.wantedDate) && r.wantedDate >= today ? r.wantedDate : "",
    pickupSlot: "",
    description: r.flavour ? `${r.flavour} custom cake` : "Custom cake",
  };
}

/**
 * @param {Database} db @param {Settings | Promise<Settings>} settings  A promise lets them be read in the same trip.
 * @param {string} date @param {Date} now @returns {Promise<DayLoad | null>}
 */
async function loadOn(db, settings, date, now) {
  if (!isDate(date)) return null;
  const [shop, booked, overrides] = await Promise.all([
    settings,
    bookedByDay(db, date, date, now),
    dayOverrides(db, date, date),
  ]);
  return { date, booked: booked.get(date) ?? 0, capacity: capacityOn(shop, date, overrides[0]?.capacity) };
}

/**
 * What a collection day already holds, as the quote form's date hint says it while she picks a date.
 * @param {AdminCtx} c @param {string} date
 */
export async function loadDayLoad(c, date) {
  const load = await loadOn(c.env.DB, getSettings(c.env.DB), date, c.now);
  return { load, hint: dayLoadHint(load, todayInMalaysia(c.now)) };
}

/**
 * One request: what they asked for, its latest quote, and the quote form filled in. Null for an unknown id.
 * @param {AdminCtx} c @param {string} id
 */
export async function loadRequest(c, id) {
  const [request, settings] = await Promise.all([getRequest(c.env.DB, id), getSettings(c.env.DB)]);
  if (!request) return null;
  const today = todayInMalaysia(c.now);
  const state = quoteState(request, c.now);
  const draft = initialDraft(request, today);
  const load = await loadOn(c.env.DB, settings, draft.pickupDate, c.now);
  return {
    request,
    settings,
    today,
    state,
    canQuote: QUOTE_STATE[state].canQuote,
    canDecline: QUOTE_STATE[state].canDecline,
    /** The form sends a quote that lapsed, or one sent before declining, again. */
    again: state === "lapsed" || (state === "declined" && request.quote !== null),
    wanted: isDate(request.wantedDate) ? longDate(request.wantedDate) : request.wantedDate,
    passed: isDate(request.wantedDate) && request.wantedDate < today,
    sent: dateTime(request.createdAt),
    quote: quoteSummary(request, state, settings),
    decline: state === "declined" ? declineMessage(request) : null,
    draft,
    dayHint: dayLoadHint(load, today),
  };
}

/**
 * What her yes to a quote covers: the price, day and time as typed. Changing one asks again.
 * @param {{ get: (key: string) => unknown }} source
 */
export const quoteKey = (source) => {
  const d = quoteDraftFromForm(source);
  return `${d.amount} ${d.pickupDate} ${d.pickupSlot}`;
};

/**
 * Send a quote: a payable order and an email with its link. The request comes from the form's hidden `id`. The first
 * try answers with what the customer will be sent, on CONFIRM_FIELD, because an email with a wrong price can't be
 * taken back; the form sends her yes back in that field.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function quoteRequest(c, form) {
  const id = field(form, "id", 40);
  const [request, settings] = await Promise.all([getRequest(c.env.DB, id), getSettings(c.env.DB)]);
  // Gone, or no longer quotable: its page says how it stands now.
  if (!request) return { to: `/admin/requests/${encodeURIComponent(id)}` };
  if (!QUOTE_STATE[quoteState(request, c.now)].canQuote) return { to: `/admin/requests/${request.id}` };
  const parsed = quoteFromDraft(quoteDraftFromForm(form), settings, todayInMalaysia(c.now));
  if (!parsed.ok) return { error: parsed.error, field: parsed.field };
  if (field(form, CONFIRM_FIELD, 60) !== quoteKey(form)) {
    const { totalSen, pickupDate, pickupSlot } = parsed.quote;
    const slot = settings.slots.find((s) => s.id === pickupSlot)?.label ?? pickupSlot;
    const warning = overWarning(await dayLoad(c, pickupDate, settings), 1, "Quoting it");
    const question = `Send ${request.name} a quote for ${rm(totalSen)}, collecting ${longDate(pickupDate)}, ${slot}?`;
    return { error: warning ? `${question} ${warning}` : question, field: CONFIRM_FIELD };
  }
  const result = await c.deps.orders.quote(c.env, { requestId: request.id, ...parsed.quote }, c.act);
  // The form asks for an amount in ringgit; the command names it in sen.
  if (!result.ok) return { error: result.error, field: result.field === "totalSen" ? "amount" : result.field };
  return { to: withFlash(`/admin/orders/${result.orderId}`, "quoted") };
}

/**
 * Decline a request. Nothing is emailed; the page then offers a message to send. The request comes from the hidden `id`.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function declineRequest(c, form) {
  const id = field(form, "id", 40);
  const request = await getRequest(c.env.DB, id);
  if (!request) return { to: `/admin/requests/${encodeURIComponent(id)}` };
  if (!QUOTE_STATE[quoteState(request, c.now)].canDecline) return { to: `/admin/requests/${request.id}` };
  await setRequestStatus(c.env.DB, request.id, "declined");
  return { to: withFlash(`/admin/requests/${request.id}`, "declined") };
}
