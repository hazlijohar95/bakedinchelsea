// @ts-check
// Custom cake requests: read them, quote one as a payable order, or decline.

import { getRequest, getSettings, listRequests, setRequestStatus } from "../db.js";
import { isDate, todayInMalaysia } from "../domain/calendar.js";
import { parseRm } from "../domain/money.js";
import { field, html, redirect } from "../http.js";
import { longDate } from "../notify.js";
import {
  adminPage,
  contact,
  dateTime,
  fieldError,
  formField,
  ICONS,
  moneyInput,
  notFound,
  shortDate,
  withFlash,
} from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../db.js").CustomRequest} CustomRequest */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {{ amount: string, pickupDate: string, pickupSlot: string, description: string }} QuoteDraft */
/** @typedef {{ totalSen: number, pickupDate: string, pickupSlot: string, description: string }} Quote */
/** @typedef {import("./ui.js").FormError} FormError */

/** @type {Record<CustomRequest["status"], { label: string, tone: string }>} */
const REQUEST_STATUS = {
  new: { label: "To quote", tone: "go" },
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

/** @param {CustomRequest} r */
const wanted = (r) => (isDate(r.wantedDate) ? shortDate(r.wantedDate) : r.wantedDate);

/** @param {CustomRequest[]} requests */
const requestRows = (requests) =>
  html`<ul class="rows card">${requests.map(
    (r) => html`<li><a class="row-link" href="/admin/requests/${r.id}">
  <span class="row-text">
    <strong>${r.name}</strong>
    <span class="muted">For ${wanted(r)}${r.servings ? ` · ${r.servings}` : ""}</span>
    ${r.flavour ? html`<span class="muted">${r.flavour}</span>` : ""}
  </span>
  ${r.status === "new" ? "" : requestPill(r.status)}${ICONS.chevron}
</a></li>`,
  )}</ul>`;

/** @param {CustomRequest[]} requests */
export function requestsBody(requests) {
  const waiting = requests.filter((r) => r.status === "new");
  const answered = requests.filter((r) => r.status !== "new");
  return html`<h1>Custom requests</h1>
<h2 class="section-head">To quote${waiting.length ? html` <span class="count">${waiting.length}</span>` : ""}</h2>
${
  waiting.length
    ? requestRows(waiting)
    : html`<p class="calm">${ICONS.check}${requests.length ? "Every request has an answer." : "No requests yet. They arrive here when someone fills in the custom cake form."}</p>`
}
${answered.length ? html`<h2 class="section-head">Answered</h2>${requestRows(answered)}` : ""}`;
}

/** @param {string} label @param {string} value */
const fact = (label, value) => (value ? html`<div><dt>${label}</dt><dd>${value}</dd></div>` : "");

/** @param {{ request: CustomRequest, settings: Settings, draft: QuoteDraft, today: string, error?: FormError }} v */
export function requestBody({ request: r, settings, draft, today, error }) {
  const slotError = error?.field === "pickupSlot";
  return html`<p class="crumb"><a href="/admin/requests">Custom requests</a></p>
<header class="page-head"><h1>${r.name}</h1>${requestPill(r.status)}</header>
<p class="lede">Wants a cake for <strong>${isDate(r.wantedDate) ? longDate(r.wantedDate) : r.wantedDate}</strong></p>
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
${r.orderId ? html`<p class="card">Quoted as an order. <a class="tap" href="/admin/orders/${r.orderId}">Open the order</a></p>` : ""}
${
  r.status === "quoted"
    ? ""
    : html`<section class="card">
  <h2>Send a quote</h2>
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
      error,
      control: (a) => html`<input type="date" min="${today}" required${a} value="${draft.pickupDate}">`,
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
    <button class="btn primary big">Send quote</button>
  </form>
</section>
${
  r.status === "new"
    ? html`<form method="post" action="/admin/requests/${r.id}/decline" class="other-actions">
  <button class="btn danger" data-confirm="Decline ${r.name}'s request? They aren't emailed, so tell them yourself.">Decline request</button>
</form>`
    : ""
}`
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

/** @param {Ctx} c @param {CustomRequest} request @param {Settings} settings @param {QuoteDraft} draft @param {FormError} [error] */
const detailPage = (c, request, settings, draft, error) =>
  adminPage(
    {
      title: request.name,
      section: "requests",
      url: c.url,
      error,
      body: requestBody({ request, settings, draft, today: todayInMalaysia(c.now), error }),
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
  if (!parsed.ok) return detailPage(c, request, settings, draft, parsed);
  const result = await c.deps.quoteRequest(c.env, request.id, parsed.quote, c.admin);
  if (!result.ok) return detailPage(c, request, settings, draft, result);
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
