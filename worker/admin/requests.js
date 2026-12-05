// @ts-check
// Custom cake requests: read them, quote one as a payable order, or decline.

import { getRequest, getSettings, listRequests, setRequestStatus } from "../db.js";
import { isDate, todayInMalaysia } from "../domain/calendar.js";
import { parseRm } from "../domain/money.js";
import { field, html, redirect } from "../http.js";
import { longDate } from "../notify.js";
import { adminPage, contact, dateTime, notFound, shortDate, withFlash } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../db.js").CustomRequest} CustomRequest */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {{ amount: string, pickupDate: string, pickupSlot: string, description: string }} QuoteDraft */
/** @typedef {{ totalSen: number, pickupDate: string, pickupSlot: string, description: string }} Quote */

/** @type {Record<CustomRequest["status"], { label: string, tone: string }>} */
const REQUEST_STATUS = {
  new: { label: "New", tone: "go" },
  quoted: { label: "Quoted", tone: "done" },
  declined: { label: "Declined", tone: "off" },
};

/** @param {CustomRequest["status"]} status */
const requestPill = (status) =>
  html`<span class="pill ${REQUEST_STATUS[status].tone}">${REQUEST_STATUS[status].label}</span>`;

/** @param {FormData} form @returns {QuoteDraft} */
export const quoteDraftFromForm = (form) => ({
  amount: field(form, "amount", 20),
  pickupDate: field(form, "pickupDate", 10),
  pickupSlot: field(form, "pickupSlot", 20),
  description: field(form, "description", 200),
});

/**
 * @param {QuoteDraft} d @param {Settings} settings @param {string} today
 * @returns {{ ok: true, quote: Quote } | { ok: false, error: string }}
 */
export function quoteFromDraft(d, settings, today) {
  const totalSen = parseRm(d.amount);
  if (totalSen === null) return { ok: false, error: "Enter the price, like 380 or 380.50." };
  if (!isDate(d.pickupDate) || d.pickupDate < today)
    return { ok: false, error: "Choose a collection date from today on." };
  if (!settings.slots.some((s) => s.id === d.pickupSlot)) return { ok: false, error: "Choose a collection time." };
  if (!d.description) return { ok: false, error: "Describe the cake in a line, as the customer will see it." };
  return {
    ok: true,
    quote: { totalSen, pickupDate: d.pickupDate, pickupSlot: d.pickupSlot, description: d.description },
  };
}

/** @param {CustomRequest[]} requests */
export function requestsBody(requests) {
  return html`<h1>Custom requests</h1>
${
  requests.length
    ? html`<ul class="request-list">${requests.map(
        (r) => html`<li><a class="card request-row" href="/admin/requests/${r.id}">
    <span class="row spread"><strong>${r.name}</strong>${requestPill(r.status)}</span>
    <span>${r.flavour || "No flavour given"} · ${r.servings}</span>
    <span class="muted">Wants ${isDate(r.wantedDate) ? shortDate(r.wantedDate) : r.wantedDate} · sent ${dateTime(r.createdAt)}</span>
  </a></li>`,
      )}</ul>`
    : html`<p class="empty">No requests yet.</p>`
}`;
}

/** @param {string} label @param {string} value */
const fact = (label, value) => html`<div><dt>${label}</dt><dd>${value || "—"}</dd></div>`;

/** @param {{ request: CustomRequest, settings: Settings, draft: QuoteDraft, today: string }} v */
export function requestBody({ request: r, settings, draft, today }) {
  return html`<p class="crumb"><a href="/admin/requests">Requests</a></p>
<header class="page-head"><h1>${r.name}</h1>${requestPill(r.status)}</header>
<section class="card">
  <dl class="facts">
    ${fact("Wanted for", isDate(r.wantedDate) ? longDate(r.wantedDate) : r.wantedDate)}
    ${fact("Servings", r.servings)}
    ${fact("Flavour", r.flavour)}
    ${fact("Budget", r.budget)}
  </dl>
  <h2>Design</h2>
  <p class="prewrap">${r.design || "—"}</p>
  <p class="muted">Sent ${dateTime(r.createdAt)}</p>
</section>
<section class="card">
  <h2>Customer</h2>
  <p>${contact(r.phone)}</p>
  <p><a class="tap break" href="mailto:${r.email}">${r.email}</a></p>
</section>
${r.orderId ? html`<p class="card">Quoted as order <a class="tap" href="/admin/orders/${r.orderId}">${r.orderId}</a>.</p>` : ""}
${
  r.status === "quoted"
    ? ""
    : html`<section class="card">
  <h2>Send a quote</h2>
  <p class="muted">The customer gets an email with a payment link. Paying confirms the order.</p>
  <form method="post" action="/admin/requests/${r.id}/quote" class="stack">
    <label class="field narrow"><span>Price in RM</span>
      <input type="text" name="amount" inputmode="decimal" required value="${draft.amount}"></label>
    <label class="field narrow"><span>Collection date</span>
      <input type="date" name="pickupDate" min="${today}" required value="${draft.pickupDate}"></label>
    <fieldset class="field"><legend>Collection time</legend>
      <div class="choices">${settings.slots.map(
        (s) =>
          html`<label class="choice"><input type="radio" name="pickupSlot" value="${s.id}" required${s.id === draft.pickupSlot ? html` checked` : ""}> <span>${s.label}</span></label>`,
      )}</div>
    </fieldset>
    <label class="field"><span>Description <span class="muted">(the customer sees this)</span></span>
      <input type="text" name="description" maxlength="200" required value="${draft.description}"></label>
    <button class="btn primary big">Send quote</button>
  </form>
  ${
    r.status === "new"
      ? html`<form method="post" action="/admin/requests/${r.id}/decline" class="row end">
    <button class="btn danger" data-confirm="Decline this request? The customer isn't emailed.">Decline</button>
  </form>`
      : ""
  }
</section>`
}`;
}

/** @param {CustomRequest} r @param {string} today @returns {QuoteDraft} */
const initialDraft = (r, today) => ({
  amount: "",
  pickupDate: isDate(r.wantedDate) && r.wantedDate >= today ? r.wantedDate : "",
  pickupSlot: "",
  description: r.flavour ? `${r.flavour} custom cake` : "Custom cake",
});

/** @param {Ctx} c */
async function list(c) {
  const requests = await listRequests(c.env.DB);
  return adminPage({ title: "Requests", section: "requests", url: c.url, body: requestsBody(requests) });
}

/** @param {Ctx} c @param {CustomRequest} request @param {Settings} settings @param {QuoteDraft} draft @param {string} [error] */
const detailPage = (c, request, settings, draft, error) =>
  adminPage(
    {
      title: request.name,
      section: "requests",
      url: c.url,
      error,
      body: requestBody({ request, settings, draft, today: todayInMalaysia(c.now) }),
    },
    error ? { status: 400 } : undefined,
  );

/** @param {Ctx} c */
async function detail(c) {
  const [request, settings] = await Promise.all([getRequest(c.env.DB, c.params[0]), getSettings(c.env.DB)]);
  if (!request) return notFound(c.url);
  return detailPage(c, request, settings, initialDraft(request, todayInMalaysia(c.now)));
}

/** @param {Ctx} c */
async function quote(c) {
  const [request, settings] = await Promise.all([getRequest(c.env.DB, c.params[0]), getSettings(c.env.DB)]);
  if (!request) return notFound(c.url);
  if (request.status === "quoted") return redirect(`/admin/requests/${request.id}`);
  const draft = quoteDraftFromForm(c.form);
  const parsed = quoteFromDraft(draft, settings, todayInMalaysia(c.now));
  if (!parsed.ok) return detailPage(c, request, settings, draft, parsed.error);
  const result = await c.deps.quoteRequest(c.env, request.id, parsed.quote, c.admin);
  if (!result.ok) return detailPage(c, request, settings, draft, result.error);
  return redirect(withFlash(`/admin/orders/${result.orderId}`, "quoted"));
}

/** @param {Ctx} c */
async function decline(c) {
  const request = await getRequest(c.env.DB, c.params[0]);
  if (!request) return notFound(c.url);
  if (request.status === "new") await setRequestStatus(c.env.DB, request.id, "declined");
  return redirect(withFlash(`/admin/requests/${request.id}`, "declined"));
}

/** @type {Route[]} */
export const requestRoutes = [
  { method: "GET", path: /^\/admin\/requests$/, handle: list },
  { method: "GET", path: /^\/admin\/requests\/([\w-]{1,40})$/, handle: detail },
  { method: "POST", path: /^\/admin\/requests\/([\w-]{1,40})\/quote$/, handle: quote },
  { method: "POST", path: /^\/admin\/requests\/([\w-]{1,40})\/decline$/, handle: decline },
];
