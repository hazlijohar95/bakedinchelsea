// @ts-check
// The priority list in the admin: people who signed up at a pop-up table to be served first. Each may pre-order once in
// the next pop-up's early window, before everyone else. See docs/popups.md, "The priority list".

import { adminPage, dateTime, formField, ICONS, notFound, withFlash } from "../admin/ui.js";
import { earlyFrom } from "../domain/popup.js";
import { field, html, isEmail, normalisePhone, redirect } from "../http.js";
import {
  deletePriorityEntry,
  getPriorityEntry,
  insertPriorityEntry,
  listPriority,
  popupsForList,
  updatePriorityEntry,
} from "./store.js";

/** @typedef {import("../admin/app.js").Route} Route */
/** @typedef {import("../admin/app.js").Ctx} Ctx */
/** @typedef {import("../admin/ui.js").FormError} FormError */
/** @typedef {import("./store.js").PriorityEntry} PriorityEntry */
/** @typedef {import("./store.js").PriorityFields} PriorityFields */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** Form values as typed, so a refused save keeps them. @typedef {PriorityFields} Draft */

/** @param {FormData} form @returns {Draft} */
const draftFromForm = (form) => ({
  name: field(form, "name", 100),
  phone: field(form, "phone", 30),
  email: field(form, "email", 254).toLowerCase(),
  note: field(form, "note", 200),
});

/**
 * An entry as it will be stored, or why it can't be. Either a phone or an email is enough to match a buyer, so one
 * may be left empty, but not both.
 * @param {Draft} d @returns {{ ok: true, fields: PriorityFields } | { ok: false, error: FormError }}
 */
export function priorityFields(d) {
  if (!d.name) return { ok: false, error: { error: "Add their name.", field: "name" } };
  const phone = d.phone ? normalisePhone(d.phone) : "";
  if (phone === null)
    return { ok: false, error: { error: "Check the phone number, for example 012 345 6789.", field: "phone" } };
  if (d.email && !isEmail(d.email)) return { ok: false, error: { error: "Check the email address.", field: "email" } };
  if (!phone && !d.email)
    return {
      ok: false,
      error: { error: "Add a phone number or an email, so their pre-order can be matched.", field: "phone" },
    };
  return { ok: true, fields: { name: d.name, phone, email: d.email, note: d.note } };
}

/** @param {PriorityEntry} e */
const usedPill = (e) =>
  !e.usedBy
    ? ""
    : e.usedBy.status === "pending_payment"
      ? html`<span class="pill wait">Paying now</span>`
      : html`<span class="pill done">Pre-ordered</span>`;

/** @param {Draft} d @param {FormError | undefined} error @param {string} submit */
const entryFields = (d, error, submit) => html`${formField({
  label: "Name",
  name: "name",
  error,
  control: (a) => html`<input type="text" maxlength="100" required autocomplete="off"${a} value="${d.name}">`,
})}
<div class="popup-pair">
  ${formField({
    label: "Phone",
    name: "phone",
    error,
    control: (a) => html`<input type="tel" maxlength="30" autocomplete="off"${a} value="${d.phone}">`,
  })}
  ${formField({
    label: "Email",
    name: "email",
    error,
    control: (a) => html`<input type="email" maxlength="254" autocomplete="off"${a} value="${d.email}">`,
  })}
</div>
${formField({
  label: "Note",
  name: "note",
  hint: "Only you see this. Clear it once you've checked the details.",
  error,
  control: (a) => html`<input type="text" maxlength="200" autocomplete="off"${a} value="${d.note}">`,
})}
<div><button class="btn primary">${submit}</button></div>`;

/**
 * Whether the list can do anything at the next pop-up: it only matters in an early window, which needs an opening
 * time and early access hours.
 * @param {Popup | undefined} next
 */
function earlyNotice(next) {
  if (!next)
    return html`<p class="notice" role="note">No pop-up is coming up. When you make the next one, set when pre-orders open and an early access time, and everyone here can pre-order first.</p>`;
  const link = html`<a href="/admin/popups/${next.id}">${next.title}</a>`;
  const from = earlyFrom(next);
  if (!from)
    return html`<p class="alert" role="note">${link} has no early access, so nobody on this list can order before everyone else. In the pop-up, set when pre-orders open and the early access hours.</p>`;
  return html`<p class="notice" role="note">For ${link}, everyone here can pre-order from ${dateTime(from)}. Everyone else from ${dateTime(next.opensAt ?? from)}.</p>`;
}

/** @param {Ctx} c @param {{ draft?: Draft, error?: FormError }} [v] */
async function listPage(c, { draft = { name: "", phone: "", email: "", note: "" }, error } = {}) {
  const [entries, { current }] = await Promise.all([listPriority(c.env.DB, c.now), popupsForList(c.env.DB, c.now, 0)]);
  const next = current.map((x) => x.popup).find((p) => p.status !== "cancelled");
  const waiting = entries.filter((e) => !e.usedBy).length;
  const toCheck = entries.filter((e) => e.note).length;
  const row = (/** @type {PriorityEntry} */ e) => html`<li><a class="row-link" href="/admin/priority/${e.id}">
  <span class="row-text">
    <strong>${e.position}. ${e.name}</strong>
    <span class="muted break">${[e.phone, e.email].filter(Boolean).join(" · ")}</span>
    ${e.note ? html`<span class="date-passed">${e.note}</span>` : ""}
  </span>
  ${usedPill(e)}${ICONS.chevron}
</a></li>`;
  return adminPage(
    {
      title: "Priority list",
      section: "popups",
      url: c.url,
      badges: c.badges,
      error,
      body: html`<p class="crumb"><a href="/admin/popups">Pop-ups</a></p>
<h1>Priority list${entries.length ? html` <span class="count">${entries.length}</span>` : ""}</h1>
<p class="lede">People who asked to be served first. Each can pre-order once in the next pop-up's early access, with the phone number or email here, before pre-orders open to everyone.</p>
${earlyNotice(next)}
${
  entries.length
    ? html`<p class="muted">${waiting} still to use their early access${toCheck ? `, ${toCheck} with a note to check` : ""}.</p>
<ul class="rows card">${entries.map(row)}</ul>`
    : html`<p class="muted">Nobody on the list yet.</p>`
}
<h2 class="section-head" id="add">Add someone</h2>
<form method="post" action="/admin/priority" class="card stack">${entryFields(draft, error, "Add to the list")}</form>`,
    },
    error ? { status: 400 } : undefined,
  );
}

/** @param {Ctx} c */
const list = (c) => listPage(c);

/** @param {Ctx} c */
async function add(c) {
  const draft = draftFromForm(c.form);
  const parsed = priorityFields(draft);
  if (!parsed.ok) return listPage(c, { draft, error: parsed.error });
  await insertPriorityEntry(c.env.DB, parsed.fields, c.now);
  return redirect(withFlash("/admin/priority", "priority_added", "add"));
}

/** @param {Ctx} c @param {PriorityEntry} e @param {{ draft?: Draft, error?: FormError }} [v] */
function editPage(c, e, { draft = e, error } = {}) {
  const used = e.usedBy;
  return adminPage(
    {
      title: e.name,
      section: "popups",
      url: c.url,
      badges: c.badges,
      error,
      body: html`<p class="crumb"><a href="/admin/priority">Priority list</a></p>
<h1>${e.position}. ${e.name}</h1>
<p class="lede">${
        used
          ? html`Their early access is used by pass <a href="/admin/orders/${used.orderId}">${used.orderId}</a> for <a href="/admin/popups/${used.popupId}">${used.popupTitle}</a>${used.status === "pending_payment" ? ", which is still being paid" : ""}.`
          : "Hasn't used their early access yet."
      } Added ${dateTime(e.createdAt)}.</p>
<form method="post" action="/admin/priority/${e.id}" class="card stack">${entryFields(draft, error, "Save")}</form>
<form method="post" action="/admin/priority/${e.id}/delete" class="card stack no-print">
  <h2>Remove</h2>
  <p class="hint">${used ? "Their pass stays as it is." : "They lose their early access."} This can't be undone.</p>
  <div><button class="btn danger" data-confirm="Remove ${e.name} from the priority list?">Remove from the list</button></div>
</form>`,
    },
    error ? { status: 400 } : undefined,
  );
}

/** @param {Ctx} c */
async function edit(c) {
  const e = await getPriorityEntry(c.env.DB, c.params[0], c.now);
  return e ? editPage(c, e) : notFound(c.url);
}

/** @param {Ctx} c */
async function save(c) {
  const e = await getPriorityEntry(c.env.DB, c.params[0], c.now);
  if (!e) return notFound(c.url);
  const draft = draftFromForm(c.form);
  const parsed = priorityFields(draft);
  if (!parsed.ok) return editPage(c, e, { draft, error: parsed.error });
  await updatePriorityEntry(c.env.DB, e.id, parsed.fields);
  return redirect(withFlash("/admin/priority", "saved"));
}

/** @param {Ctx} c */
async function remove(c) {
  await deletePriorityEntry(c.env.DB, c.params[0]);
  return redirect(withFlash("/admin/priority", "priority_removed"));
}

const ENTRY = "([0-9a-f-]{36})";

/** @type {Route[]} */
export const priorityRoutes = [
  { method: "GET", path: /^\/admin\/priority$/, handle: list },
  { method: "POST", path: /^\/admin\/priority$/, handle: add },
  { method: "GET", path: new RegExp(`^/admin/priority/${ENTRY}$`), handle: edit },
  { method: "POST", path: new RegExp(`^/admin/priority/${ENTRY}$`), handle: save },
  { method: "POST", path: new RegExp(`^/admin/priority/${ENTRY}/delete$`), handle: remove },
];
