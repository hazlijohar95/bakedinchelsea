// @ts-check
// Custom cake requests: read them, quote one as a payable order, or decline.

import { bookedByDay, dayOverrides, getRequest, getSettings, listRequests, setRequestStatus } from "../db.js";
import { capacityOn, isDate, todayInMalaysia } from "../domain/calendar.js";
import { parseRm, rm } from "../domain/money.js";
import { html, redirect } from "../http.js";
import { longDate } from "../notify.js";
import {
  adminPage,
  contact,
  count,
  dateTime,
  fieldError,
  formField,
  ICONS,
  moneyInput,
  notFound,
  shortDate,
  whatsapp,
  withFlash,
} from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../db.js").QuotedRequest} QuotedRequest */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {{ amount: string, pickupDate: string, pickupSlot: string, description: string }} QuoteDraft */
/** @typedef {{ totalSen: number, pickupDate: string, pickupSlot: string, description: string }} Quote */
/** @typedef {import("./ui.js").FormError} FormError */
/** Cakes already booked on a day, against what Marina bakes that day. @typedef {{ date: string, booked: number, capacity: number }} DayLoad */

/**
 * Where a request stands, from its own status and its latest quote's order. Only "new", "quoted" and "declined" are
 * stored; whether a quote was paid or lapsed comes from the order.
 * @typedef {"to_quote" | "waiting" | "paid" | "lapsed" | "declined" | "cancelled"} QuoteState
 */

/** @type {Record<QuoteState, { label: string, tone: string, canQuote: boolean, canDecline: boolean }>} */
const QUOTE_STATE = {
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

/** @param {QuoteState} state */
const statePill = (state) => html`<span class="pill ${QUOTE_STATE[state].tone}">${QUOTE_STATE[state].label}</span>`;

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

/** @param {QuotedRequest} r */
const wanted = (r) => (isDate(r.wantedDate) ? shortDate(r.wantedDate) : r.wantedDate);

/** @param {QuotedRequest[]} requests @param {Date} now @param {string} today */
const requestRows = (requests, now, today) =>
  html`<ul class="rows card">${requests.map((r) => {
    const state = quoteState(r, now);
    const passed = state === "to_quote" || state === "lapsed" ? isDate(r.wantedDate) && r.wantedDate < today : false;
    return html`<li><a class="row-link" href="/admin/requests/${r.id}">
  <span class="row-text">
    <strong>${r.name}</strong>
    <span class="muted">For ${wanted(r)}${r.servings ? ` · ${r.servings}` : ""}${passed ? html` · <span class="date-passed">date passed</span>` : ""}</span>
    ${r.flavour ? html`<span class="muted">${r.flavour}</span>` : ""}
  </span>
  ${state === "to_quote" ? "" : statePill(state)}${ICONS.chevron}
</a></li>`;
  })}</ul>`;

/** Requests that need a quote, soonest wanted date first; a date that isn't one goes last. @param {QuotedRequest} a @param {QuotedRequest} b */
const byWanted = (a, b) => {
  const da = isDate(a.wantedDate) ? a.wantedDate : "9999";
  const db = isDate(b.wantedDate) ? b.wantedDate : "9999";
  return da < db ? -1 : da > db ? 1 : a.createdAt.localeCompare(b.createdAt);
};

/** @param {QuotedRequest[]} requests @param {Date} [now] */
export function requestsBody(requests, now = new Date()) {
  const today = todayInMalaysia(now);
  const quotable = (/** @type {QuotedRequest} */ r) => {
    const state = quoteState(r, now);
    return state === "to_quote" || state === "lapsed";
  };
  const waiting = requests.filter(quotable).sort(byWanted);
  const answered = requests.filter((r) => !quotable(r));
  return html`<h1>Custom requests</h1>
<h2 class="section-head">To quote${waiting.length ? html` <span class="count">${waiting.length}</span>` : ""}</h2>
${
  waiting.length
    ? requestRows(waiting, now, today)
    : html`<p class="calm">${ICONS.check}${requests.length ? "Every request has an answer." : "No requests yet. They arrive here when someone fills in the custom cake form."}</p>`
}
${answered.length ? html`<h2 class="section-head">Answered</h2>${requestRows(answered, now, today)}` : ""}`;
}

/** @param {string} label @param {string} value */
const fact = (label, value) => (value ? html`<div><dt>${label}</dt><dd>${value}</dd></div>` : "");

/** The latest quote and what became of it. @param {QuotedRequest} r @param {QuoteState} state @param {Settings} settings */
function quoteCard(r, state, settings) {
  const q = r.quote;
  if (!q) return "";
  const slot = settings.slots.find((s) => s.id === q.pickupSlot)?.label ?? q.pickupSlot;
  const what = {
    to_quote: "",
    waiting: `Waiting for payment${q.holdUntil ? ` until ${dateTime(q.holdUntil)}` : ""}.`,
    paid: "Paid. The order is in your list.",
    lapsed: "Not paid in time, so the quote lapsed. You can send it again below.",
    declined: "",
    cancelled: "The order was cancelled.",
  }[state];
  return html`<section class="card stack">
  <div class="row spread"><h2>Quote</h2>${statePill(state)}</div>
  <p>${rm(q.totalSen)} for ${q.description || "the cake"}, collected ${isDate(q.pickupDate) ? shortDate(q.pickupDate) : q.pickupDate}${slot ? `, ${slot}` : ""}.</p>
  ${what ? html`<p class="muted">${what}</p>` : ""}
  <p><a class="tap" href="/admin/orders/${q.orderId}">Open the order</a></p>
</section>`;
}

/** A declined request: a message Marina can send in one tap, since declining emails nothing. @param {QuotedRequest} r */
function declineMessage(r) {
  if (!r.phone && !r.email) return "";
  const first = r.name.split(/\s+/)[0] || r.name;
  const when = isDate(r.wantedDate) ? longDate(r.wantedDate) : r.wantedDate;
  const text = `Hi ${first}, thank you for asking Baked in Chelsea about a cake${when ? ` for ${when}` : ""}. I'm sorry, I can't take it on this time. I hope I can bake for you another day. Marina`;
  const subject = "Your cake request";
  return html`<section class="card stack">
  <h2>Let them know</h2>
  <p class="hint">Declining doesn't email them. Send this, or change it first.</p>
  <p class="quote-text">${text}</p>
  <div class="contact">
    ${r.phone ? html`<a class="btn wa" href="${whatsapp(r.phone)}?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">${ICONS.whatsapp}WhatsApp</a>` : ""}
    ${r.email ? html`<a class="btn soft" href="mailto:${r.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}">${ICONS.mail}Email</a>` : ""}
  </div>
</section>`;
}

/** How full the chosen day is, as the date field's hint. @param {DayLoad | null} load @param {string} today */
const dayLoad = (load, today) =>
  !load
    ? undefined
    : load.date < today
      ? "That day has passed. Pick one from today."
      : `Booked that day: ${count(load.booked, "cake")}${load.capacity ? ` of ${load.capacity}` : ", and it's closed"}.`;

/**
 * @param {{ request: QuotedRequest, settings: Settings, draft: QuoteDraft, today: string, error?: FormError,
 *   now?: Date, load?: DayLoad | null }} v
 */
export function requestBody({ request: r, settings, draft, today, error, now = new Date(), load = null }) {
  const slotError = error?.field === "pickupSlot";
  const state = quoteState(r, now);
  const again = state === "lapsed" || (state === "declined" && r.quote !== null);
  return html`<p class="crumb"><a href="/admin/requests">Custom requests</a></p>
<header class="page-head"><h1>${r.name}</h1>${statePill(state)}</header>
<p class="lede">Wants a cake for <strong>${isDate(r.wantedDate) ? longDate(r.wantedDate) : r.wantedDate}</strong>${isDate(r.wantedDate) && r.wantedDate < today ? html` <span class="date-passed">That date has passed.</span>` : ""}</p>
${contact(r)}
<section class="card">
  <h2>What they asked for</h2>
  <p class="prewrap">${r.design || "No design notes."}</p>
  <dl class="facts">
    ${fact("Servings", r.servings)}
    ${fact("Flavour", r.flavour)}
    ${fact("Budget", r.budget)}
    ${fact("Sent", dateTime(r.createdAt))}
  </dl>
</section>
${quoteCard(r, state, settings)}
${state === "declined" ? declineMessage(r) : ""}
${
  QUOTE_STATE[state].canQuote
    ? html`<section class="card">
  <h2>${again ? "Send the quote again" : "Send a quote"}</h2>
  <p class="hint">The customer gets an email with a payment link. Paying confirms the order.</p>
  <form method="post" action="/admin/requests/${r.id}/quote" class="stack">
    ${formField({
      label: "Price",
      name: "amount",
      cls: "narrow",
      error,
      control: (a) => moneyInput(html`${a} required`, draft.amount),
    })}
    ${formField({
      label: "Collection date",
      name: "pickupDate",
      cls: "narrow",
      hint: dayLoad(load, today),
      error,
      control: (a) =>
        html`<span class="row"><input type="date" min="${today}" required${a} value="${draft.pickupDate}"><button class="btn small quiet" formmethod="get" formaction="/admin/requests/${r.id}#f-pickupDate" formnovalidate>Check day</button></span>`,
    })}
    <fieldset class="field" id="f-pickupSlot"${slotError ? html` aria-describedby="e-pickupSlot"` : ""}><legend>Collection time</legend>
      <div class="choices">${settings.slots.map(
        (s) =>
          html`<label class="choice"><input type="radio" name="pickupSlot" value="${s.id}" required${s.id === draft.pickupSlot ? html` checked` : ""}> <span>${s.label}</span></label>`,
      )}</div>
      ${fieldError(error, "pickupSlot")}
    </fieldset>
    ${formField({
      label: "What you're making",
      name: "description",
      hint: "One line. The customer sees it on the quote.",
      error,
      control: (a) => html`<input type="text" maxlength="200" required${a} value="${draft.description}">`,
    })}
    <button class="btn primary big">${again ? "Send the quote again" : "Send quote"}</button>
  </form>
</section>`
    : ""
}
${
  QUOTE_STATE[state].canDecline
    ? html`<form method="post" action="/admin/requests/${r.id}/decline" class="other-actions">
  <button class="btn danger" data-confirm="Decline ${r.name}'s request? You'll get a message to send them next.">Decline request</button>
</form>`
    : ""
}`;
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

/** @param {D1Database} db @param {Settings} settings @param {string} date @param {Date} now @returns {Promise<DayLoad | null>} */
async function loadOn(db, settings, date, now) {
  if (!isDate(date)) return null;
  const [booked, overrides] = await Promise.all([bookedByDay(db, date, date, now), dayOverrides(db, date, date)]);
  return { date, booked: booked.get(date) ?? 0, capacity: capacityOn(settings, date, overrides[0]?.capacity) };
}

/** @param {Ctx} c */
async function list(c) {
  const requests = await listRequests(c.env.DB);
  return adminPage({
    title: "Custom requests",
    section: "requests",
    url: c.url,
    badges: c.badges,
    body: requestsBody(requests, c.now),
  });
}

/** @param {Ctx} c @param {QuotedRequest} request @param {Settings} settings @param {QuoteDraft} draft @param {FormError} [error] */
async function detailPage(c, request, settings, draft, error) {
  const load = await loadOn(c.env.DB, settings, draft.pickupDate, c.now);
  return adminPage(
    {
      title: request.name,
      section: "requests",
      url: c.url,
      badges: c.badges,
      error,
      body: requestBody({ request, settings, draft, today: todayInMalaysia(c.now), error, now: c.now, load }),
    },
    error ? { status: 400 } : undefined,
  );
}

/** @param {Ctx} c */
async function detail(c) {
  const [request, settings] = await Promise.all([getRequest(c.env.DB, c.params[0]), getSettings(c.env.DB)]);
  if (!request) return notFound(c.url);
  // "Check day" sends the form here as a GET, so what Marina typed comes back with that day's bookings.
  const checking = c.url.searchParams.has("pickupDate");
  const draft = checking ? quoteDraftFromForm(c.url.searchParams) : initialDraft(request, todayInMalaysia(c.now));
  return detailPage(c, request, settings, draft);
}

/** @param {Ctx} c */
async function quote(c) {
  const [request, settings] = await Promise.all([getRequest(c.env.DB, c.params[0]), getSettings(c.env.DB)]);
  if (!request) return notFound(c.url);
  if (!QUOTE_STATE[quoteState(request, c.now)].canQuote) return redirect(`/admin/requests/${request.id}`);
  const draft = quoteDraftFromForm(c.form);
  const parsed = quoteFromDraft(draft, settings, todayInMalaysia(c.now));
  if (!parsed.ok) return detailPage(c, request, settings, draft, parsed);
  const result = await c.deps.orders.quote(c.env, { requestId: request.id, ...parsed.quote }, c.act);
  // The form asks for an amount in ringgit; the command names it in sen.
  if (!result.ok)
    return detailPage(c, request, settings, draft, {
      ...result,
      field: result.field === "totalSen" ? "amount" : result.field,
    });
  return redirect(withFlash(`/admin/orders/${result.orderId}`, "quoted"));
}

/** @param {Ctx} c */
async function decline(c) {
  const request = await getRequest(c.env.DB, c.params[0]);
  if (!request) return notFound(c.url);
  if (!QUOTE_STATE[quoteState(request, c.now)].canDecline) return redirect(`/admin/requests/${request.id}`);
  await setRequestStatus(c.env.DB, request.id, "declined");
  return redirect(withFlash(`/admin/requests/${request.id}`, "declined"));
}

/** @type {Route[]} */
export const requestRoutes = [
  { method: "GET", path: /^\/admin\/requests$/, handle: list },
  { method: "GET", path: /^\/admin\/requests\/([\w-]{1,40})$/, handle: detail },
  { method: "POST", path: /^\/admin\/requests\/([\w-]{1,40})\/quote$/, handle: quote },
  { method: "POST", path: /^\/admin\/requests\/([\w-]{1,40})\/decline$/, handle: decline },
];
