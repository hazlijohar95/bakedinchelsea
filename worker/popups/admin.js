// @ts-check
// Pop-ups in the admin: create, edit, preview, publish, unpublish, cancel, and see what's sold.

import { CAKES } from "../../site/content.js";
import { timeRange } from "../../site/js/schedule.js";
import { ICONS as ADMIN_ICONS, adminPage, contact, dateTime, notFound, withFlash } from "../admin/ui.js";
import { listProducts, moveOrder } from "../db.js";
import { rm } from "../domain/money.js";
import {
  DOOR_GRACE_MS,
  editProblem,
  ICONS,
  ID,
  mytParts,
  parsePopupForm,
  scheduleChanged,
  slugify,
  windowsOf,
} from "../domain/popup.js";
import { whenText, windowText } from "../emails/popups.js";
import { html, page, raw, redirect } from "../http.js";
import { cancelUnpaid } from "../orders.js";
import { shell } from "../shop/layout.js";
import { liveState, publicView } from "./live.js";
import { sendCancellations } from "./notify.js";
import { popupPage } from "./pages.js";
import {
  deleteDraft,
  getPopup,
  insertPopup,
  listPopups,
  passesOf,
  setPopupStatus,
  updatePopup,
  usageOf,
} from "./store.js";

/** @typedef {import("../admin/app.js").Route} Route */
/** @typedef {import("../admin/app.js").Ctx} Ctx */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").Phase} Phase */
/** @typedef {import("./store.js").Pass} Pass */
/** @typedef {import("./live.js").Live} Live */
/** @typedef {import("../http.js").Html} Html */

/** @type {Record<Phase, { label: string, tone: string }>} */
const PHASES = {
  draft: { label: "Draft", tone: "wait" },
  upcoming: { label: "Published, pre-orders not open", tone: "go" },
  early: { label: "Passport holders ordering", tone: "go" },
  open: { label: "Pre-orders open", tone: "go" },
  sold_out: { label: "Sold out", tone: "ready" },
  closed: { label: "Pre-orders closed", tone: "ready" },
  live: { label: "On now", tone: "warm" },
  done: { label: "Done", tone: "done" },
  cancelled: { label: "Cancelled", tone: "off" },
};

/** @param {Phase} phase */
const phasePill = (phase) => html`<span class="pill ${PHASES[phase].tone}">${PHASES[phase].label}</span>`;

/** @param {Pass} p */
const passStatus = (p) =>
  p.status === "collected"
    ? p.handovers > 1
      ? html`<span class="pill off">Handed over twice</span>`
      : html`<span class="pill done">Collected</span>`
    : p.status === "paid"
      ? html`<span class="pill go">Paid</span>`
      : p.status === "pending_payment"
        ? html`<span class="pill wait">Paying</span>`
        : html`<span class="pill off">Cancelled</span>`;

// ---- List ----

/** @param {Ctx} c */
async function list(c) {
  const popups = await listPopups(c.env.DB);
  const lives = await Promise.all(popups.map((p) => liveState(c.env.DB, p, c.now)));
  const upcoming = lives.filter((l) => l.phase !== "done" && l.phase !== "cancelled");
  const past = lives.filter((l) => l.phase === "done" || l.phase === "cancelled").reverse();
  /** @param {Live} l */
  const row = (l) => html`<li><a class="row-link" href="/admin/popups/${l.popup.id}">
    <span class="row-icon">${ADMIN_ICONS.popups}</span>
    <span class="row-text"><strong>${l.popup.title}</strong><span class="muted">${whenText(l.popup)} · ${l.popup.venue}</span>${l.inv.stock && l.phase !== "done" && l.phase !== "cancelled" ? html`<span class="muted">${l.usage.held} of ${l.inv.stock - l.popup.walkinReserve} pre-ordered</span>` : ""}</span>
    ${phasePill(l.phase)}${ADMIN_ICONS.chevron}
  </a></li>`;
  return adminPage({
    title: "Pop-ups",
    section: "popups",
    url: c.url,
    body: html`<header class="page-head"><h1>Pop-ups</h1><a class="btn primary" href="/admin/popups/new">New pop-up</a></header>
${upcoming.length ? html`<ul class="rows card">${upcoming.map(row)}</ul>` : html`<p class="muted">Nothing coming up. Start a new pop-up as a draft.</p>`}
${past.length ? html`<h2 class="section-head">Past</h2><ul class="rows card">${past.map(row)}</ul>` : ""}`,
  });
}

// ---- The editor ----

/** @typedef {Record<string, string | string[]>} Draft  Form values as typed, so a refused save keeps them. */

/** @param {Popup} p @returns {Draft} */
function draftOf(p) {
  const start = mytParts(p.startsAt);
  const end = mytParts(p.endsAt);
  const opens = p.opensAt ? mytParts(p.opensAt) : { date: "", time: "" };
  const cutoff = p.cutoffAt ? mytParts(p.cutoffAt) : { date: "", time: "" };
  return {
    id: p.id,
    title: p.title,
    venue: p.venue,
    area: p.area,
    mapsQuery: p.mapsQuery,
    date: start.date,
    start: start.time,
    end: end.time,
    cover: p.cover,
    price: String(p.priceSen / 100),
    perPersonMax: String(p.perPersonMax),
    walkinReserve: String(p.walkinReserve),
    earlyHours: String(p.earlyHours),
    windowMinutes: String(p.windowMinutes),
    windowCapacity: String(p.windowCapacity || 10),
    opensDate: opens.date,
    opensTime: opens.time,
    cutoffDate: cutoff.date,
    cutoffTime: cutoff.time,
    flavourSlug: p.flavours.map((f) => f.slug),
    flavourName: p.flavours.map((f) => f.name),
    flavourStock: p.flavours.map((f) => String(f.stock)),
    noteIcon: p.notes.map((n) => n.icon),
    noteText: p.notes.map((n) => n.text),
    partnerIcon: p.partners.map((x) => x.icon),
    partnerLabel: p.partners.map((x) => x.label),
    partnerHandle: p.partners.map((x) => x.handle),
    partnerUrl: p.partners.map((x) => x.url),
  };
}

/** @param {FormData} form @returns {Draft} */
function draftFromForm(form) {
  /** @type {Draft} */
  const d = {};
  for (const key of new Set(form.keys())) {
    const all = form.getAll(key).map((v) => (typeof v === "string" ? v.slice(0, 300) : ""));
    d[key] =
      all.length > 1 || key.startsWith("flavour") || key.startsWith("note") || key.startsWith("partner")
        ? all
        : (all[0] ?? "");
  }
  return d;
}

/** @param {Draft} d @param {string} key */
const one = (d, key) => {
  const v = d[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
};
/** @param {Draft} d @param {string} key */
const many = (d, key) => {
  const v = d[key];
  return Array.isArray(v) ? v : v ? [v] : [];
};

/** @param {Draft} d @param {string} key @param {number} i */
const at = (d, key, i) => many(d, key)[i] ?? "";

/** @param {Record<string, string>} errors @param {string} key */
const err = (errors, key) => (errors[key] ? html`<span class="field-error">${errors[key]}</span>` : "");

/** @param {string} name @param {string} value */
const iconSelect = (name, value) =>
  html`<select name="${name}" aria-label="Icon">${ICONS.map((i) => html`<option${i === value ? raw(" selected") : ""}>${i}</option>`)}</select>`;

/**
 * @param {{ draft: Draft, action: string, isNew: boolean, errors: Record<string, string>, covers: string[], flavourNames: string[], locked: boolean }} v
 */
function editorForm({ draft: d, action, isNew, errors, covers, flavourNames, locked }) {
  const flavourCount = Math.max(many(d, "flavourName").length + 3, 6);
  const text = (/** @type {string} */ key, /** @type {string} */ label, /** @type {object} */ attrs = {}) =>
    html`<label class="field"><span>${label}</span><input type="text" name="${key}" value="${one(d, key)}" ${raw(
      Object.entries(attrs)
        .map(([k, v]) => `${k}="${v}"`)
        .join(" "),
    )}>${err(errors, key)}</label>`;
  return html`<form method="post" action="${action}" class="stack popup-editor">
  <fieldset class="card stack" ${locked ? raw("disabled") : ""}>
    <legend class="popup-legend">The pop-up</legend>
    ${isNew ? html`<label class="field"><span>Web address <span class="muted">(bakedinchelsea.com/popups/…, can't change later; leave empty to make one from the title)</span></span><input type="text" name="id" value="${one(d, "id")}" pattern="[a-z0-9][a-z0-9-]{1,39}" autocapitalize="off" spellcheck="false">${err(errors, "id")}</label>` : ""}
    ${text("title", "Title", { required: "", maxlength: "80", placeholder: "Pop-up №2" })}
    ${text("venue", "Venue", { required: "", maxlength: "120" })}
    ${text("area", "Area", { required: "", maxlength: "120", placeholder: "Bangsar, Kuala Lumpur" })}
    ${text("mapsQuery", "What to search on Google Maps", { maxlength: "200" })}
    <div class="row popup-when">
      <label class="field"><span>Date</span><input type="date" name="date" required value="${one(d, "date")}"></label>
      <label class="field"><span>Starts</span><input type="time" name="start" required value="${one(d, "start")}">${err(errors, "start")}</label>
      <label class="field"><span>Ends</span><input type="time" name="end" required value="${one(d, "end")}">${err(errors, "end")}</label>
    </div>
    <p class="muted">Malaysia time. An end time earlier than the start means it ends after midnight.</p>
    <label class="field"><span>Cover photo <span class="muted">(optional)</span></span>
      <select name="cover"><option value="">No photo, show the date</option>${covers.map((s) => html`<option value="${s}"${s === one(d, "cover") ? raw(" selected") : ""}>${s}</option>`)}</select>${err(errors, "cover")}
    </label>
    <fieldset class="field"><legend>Notes <span class="muted">(short lines with an icon)</span></legend>
      ${[0, 1, 2].map((i) => html`<div class="row popup-pair">${iconSelect("noteIcon", at(d, "noteIcon", i) || "slice")}<input type="text" name="noteText" maxlength="80" value="${at(d, "noteText", i)}" aria-label="Note ${i + 1}"></div>`)}
    </fieldset>
    <fieldset class="field"><legend>Partners <span class="muted">(coffee, gelato…)</span></legend>
      ${[0, 1, 2].map((i) => html`<div class="row popup-pair">${iconSelect("partnerIcon", at(d, "partnerIcon", i) || "coffee")}<input type="text" name="partnerLabel" maxlength="30" placeholder="Coffee by" value="${at(d, "partnerLabel", i)}" aria-label="Partner ${i + 1} label"><input type="text" name="partnerHandle" maxlength="40" placeholder="Instagram handle" value="${at(d, "partnerHandle", i)}" aria-label="Partner ${i + 1} handle"><input type="text" name="partnerUrl" maxlength="200" placeholder="https://… (optional)" value="${at(d, "partnerUrl", i)}" aria-label="Partner ${i + 1} link"></div>`)}
      ${err(errors, "partners")}
    </fieldset>
  </fieldset>

  <fieldset class="card stack" ${locked ? raw("disabled") : ""}>
    <legend class="popup-legend">Pre-orders</legend>
    <p class="muted">List the slices you'll cut of each flavour. Leave every flavour empty for a walk-in-only pop-up.</p>
    <div class="popup-flavours">
      <span class="slot-head">Flavour</span><span class="slot-head">Slices</span>
      ${Array.from({ length: flavourCount }, (_, i) => html`<input type="hidden" name="flavourSlug" value="${at(d, "flavourSlug", i)}"><input type="text" name="flavourName" list="flavour-names" maxlength="60" value="${at(d, "flavourName", i)}" aria-label="Flavour ${i + 1}"><input type="number" name="flavourStock" min="0" max="2000" inputmode="numeric" value="${at(d, "flavourStock", i)}" aria-label="Slices of flavour ${i + 1}">`)}
    </div>
    <datalist id="flavour-names">${flavourNames.map((n) => html`<option value="${n}">`)}</datalist>
    ${err(errors, "flavours")}
    <div class="row popup-numbers">
      <label class="field price"><span>Price a slice (RM)</span><input type="text" name="price" inputmode="decimal" required value="${one(d, "price")}">${err(errors, "price")}</label>
      <label class="field price"><span>Most slices per person</span><input type="number" name="perPersonMax" min="1" max="20" required value="${one(d, "perPersonMax")}">${err(errors, "perPersonMax")}</label>
      <label class="field price"><span>Keep back for walk-ins</span><input type="number" name="walkinReserve" min="0" max="2000" required value="${one(d, "walkinReserve")}">${err(errors, "walkinReserve")}</label>
    </div>
    <div class="row popup-when">
      <label class="field"><span>Pre-orders open <span class="muted">(empty: when you publish)</span></span><span class="row"><input type="date" name="opensDate" value="${one(d, "opensDate")}" aria-label="Opening date"><input type="time" name="opensTime" value="${one(d, "opensTime")}" aria-label="Opening time"></span>${err(errors, "opens")}</label>
      <label class="field"><span>Cut-off <span class="muted">(empty: at the start)</span></span><span class="row"><input type="date" name="cutoffDate" value="${one(d, "cutoffDate")}" aria-label="Cut-off date"><input type="time" name="cutoffTime" value="${one(d, "cutoffTime")}" aria-label="Cut-off time"></span>${err(errors, "cutoff")}</label>
    </div>
    <label class="field narrow"><span>Passport early access, hours before opening <span class="muted">(0 for none; needs an opening time)</span></span><input type="number" name="earlyHours" min="0" max="168" value="${one(d, "earlyHours")}">${err(errors, "earlyHours")}</label>
    <div class="row popup-numbers">
      <label class="field price"><span>Collection windows</span><select name="windowMinutes">${[
        ["0", "None, any time"],
        ["15", "Every 15 minutes"],
        ["20", "Every 20 minutes"],
      ].map(
        ([v, l]) => html`<option value="${v}"${v === one(d, "windowMinutes") ? raw(" selected") : ""}>${l}</option>`,
      )}</select></label>
      <label class="field price"><span>Passes per window</span><input type="number" name="windowCapacity" min="1" max="500" value="${one(d, "windowCapacity")}">${err(errors, "windowCapacity")}</label>
    </div>
  </fieldset>
  ${locked ? "" : html`<button class="btn primary big">${isNew ? "Create draft" : "Save"}</button>`}
</form>`;
}

/** Photos Marina already has: the menu's and the lookbook's. @param {Ctx} c */
async function coverChoices(c) {
  const products = await listProducts(c.env.DB, { includeHidden: true });
  return {
    covers: [...new Set([...CAKES.map((k) => k.image), ...products.flatMap((p) => p.images)])],
    flavourNames: products.map((p) => p.name),
  };
}

/** @param {Live} l @param {Pass[]} passes */
function summary(l, passes) {
  const p = l.popup;
  const windows = windowsOf(p);
  const paid = passes.filter((x) => x.status === "paid" || x.status === "collected");
  const collected = passes.filter((x) => x.status === "collected").length;
  return html`<section class="card stack">
  <div class="row spread"><h2>Sales</h2>${phasePill(l.phase)}</div>
  <dl class="facts">
    <div><dt>Passes paid</dt><dd>${paid.length}</dd></div>
    <div><dt>Collected</dt><dd>${collected} of ${paid.length}</dd></div>
    <div><dt>Slices on passes</dt><dd>${l.usage.held} of ${Math.max(0, l.inv.stock - p.walkinReserve)}</dd></div>
    <div><dt>Taken</dt><dd>${rm(paid.reduce((n, x) => n + x.totalSen, 0))}</dd></div>
  </dl>
  ${
    p.flavours.length
      ? html`<table class="popup-table">
    <thead><tr><th scope="col">Flavour</th><th scope="col">Cut</th><th scope="col">On passes</th><th scope="col">Walk-in or swapped</th><th scope="col">Left</th></tr></thead>
    <tbody>${l.inv.flavours.map((f) => html`<tr><th scope="row">${f.name}</th><td>${f.stock}</td><td>${f.held}</td><td>${f.tally}</td><td><strong>${f.left}</strong></td></tr>`)}</tbody>
  </table>`
      : html`<p class="muted">Walk-in only: no flavours listed.</p>`
  }
  ${
    windows.length
      ? html`<p class="muted">Passes per window: ${windows
          .map(
            (w) =>
              `${timeRange({ startAt: new Date(w.startsAt), endAt: new Date(w.endsAt) })} ${l.usage.windows.get(w.id) ?? 0}/${p.windowCapacity}`,
          )
          .join(" · ")}</p>`
      : ""
  }
</section>`;
}

/** @param {Popup} p @param {Pass[]} passes */
function passList(p, passes) {
  const live = passes.filter((x) => x.status !== "cancelled");
  if (!live.length) return "";
  return html`<section class="card stack">
  <h2>Passes</h2>
  <table class="popup-table">
    <thead><tr><th scope="col">Pass</th><th scope="col">Name</th><th scope="col">Slices</th>${p.windowMinutes ? html`<th scope="col">Window</th>` : ""}<th scope="col">Status</th></tr></thead>
    <tbody>${live.map(
      (x) =>
        html`<tr><td><a href="/pass/${x.id}?k=${x.accessKey}" target="_blank" rel="noopener">${x.id}</a></td><td>${x.name}<br>${contact(x)}</td><td>${x.lines.map((l) => `${l.qty} ${l.name}`).join(", ")}</td>${p.windowMinutes ? html`<td>${windowText(p, x.windowId) ?? ""}</td>` : ""}<td>${passStatus(x)}</td></tr>`,
    )}</tbody>
  </table>
</section>`;
}

/** @param {Pass[]} passes */
function refundList(passes) {
  const owed = passes.filter((x) => x.status === "cancelled" && (x.paidAt || x.paidAfterCancel));
  if (!owed.length) return "";
  return html`<section class="card stack">
  <div class="row spread"><h2>Refunds to make</h2><strong>${rm(owed.reduce((n, x) => n + x.totalSen, 0))}</strong></div>
  <p class="muted">Refund each one in the CHIP portal by its purchase id. Customers have been emailed.</p>
  <table class="popup-table">
    <thead><tr><th scope="col">Pass</th><th scope="col">Name</th><th scope="col">CHIP purchase</th><th scope="col">Amount</th></tr></thead>
    <tbody>${owed.map((x) => html`<tr><td>${x.id}</td><td>${x.name}<br>${contact(x)}</td><td><code>${x.paymentId ?? ""}</code>${x.paidAfterCancel && !x.paidAt ? html`<br><span class="muted">Paid after cancelling</span>` : ""}</td><td>${rm(x.totalSen)}</td></tr>`)}</tbody>
  </table>
</section>`;
}

/** @param {Live} l @param {Pass[]} passes @param {Date} now */
function actions(l, passes, now) {
  const p = l.popup;
  const doorOpen = p.status === "published" && Date.parse(p.endsAt) + DOOR_GRACE_MS > now.getTime();
  const holding = passes.some((x) => x.status === "paid" || x.status === "collected" || x.status === "pending_payment");
  /** @param {string} action @param {string} label @param {string} cls @param {string} [confirm] */
  const button = (action, label, cls, confirm) =>
    html`<form method="post" action="/admin/popups/${p.id}/${action}"><button class="btn ${cls}"${confirm ? html` data-confirm="${confirm}"` : ""}>${label}</button></form>`;
  return html`<div class="row popup-actions">
  ${p.status === "draft" ? button("publish", "Publish", "primary", `Publish ${p.title}? It goes on the website straight away.`) : ""}
  ${doorOpen ? html`<a class="btn primary" href="/admin/popups/${p.id}/door">Door mode</a>` : ""}
  <a class="btn quiet" href="/admin/popups/${p.id}/preview">Preview</a>
  ${p.status !== "draft" ? html`<a class="btn quiet" href="/popups/${p.id}" target="_blank" rel="noopener">View on site ↗</a>` : ""}
  ${p.status === "published" && !holding ? button("unpublish", "Unpublish", "quiet") : ""}
  ${p.status === "published" && l.phase !== "done" ? button("cancel", "Cancel pop-up", "danger", `Cancel ${p.title}? Every pass holder is emailed that it's off and they'll be refunded. This can't be undone.`) : ""}
  ${p.status === "draft" && !passes.length ? button("delete", "Delete draft", "danger", `Delete the draft ${p.title}?`) : ""}
</div>
${p.status === "published" && holding ? html`<p class="muted">It can't be unpublished now that passes are sold. Cancel it instead, which emails everyone and lists their refunds.</p>` : ""}`;
}

/**
 * @param {Ctx} c @param {{ popup: Popup | null, draft: Draft, errors?: Record<string, string>, error?: string }} v
 */
async function editorPage(c, { popup, draft, errors = {}, error }) {
  const choices = await coverChoices(c);
  if (!popup) {
    return adminPage(
      {
        title: "New pop-up",
        section: "popups",
        url: c.url,
        error: error ? { error } : undefined,
        body: html`<p class="crumb"><a href="/admin/popups">Pop-ups</a></p><header class="page-head"><h1>New pop-up</h1></header>
${editorForm({ draft, action: "/admin/popups/new", isNew: true, errors, ...choices, locked: false })}`,
      },
      error ? { status: 400 } : undefined,
    );
  }
  const l = await liveState(c.env.DB, popup, c.now);
  const passes = await passesOf(c.env.DB, popup.id, c.now);
  return adminPage(
    {
      title: popup.title,
      section: "popups",
      url: c.url,
      error: error ? { error } : undefined,
      body: html`<p class="crumb"><a href="/admin/popups">Pop-ups</a></p>
<header class="page-head"><h1>${popup.title}</h1></header>
${actions(l, passes, c.now)}
${popup.status === "draft" ? "" : summary(l, passes)}
${refundList(passes)}
${passList(popup, passes)}
${editorForm({ draft, action: `/admin/popups/${popup.id}`, isNew: false, errors, ...choices, locked: popup.status === "cancelled" })}
${popup.status === "published" && popup.changedAt ? html`<p class="muted">Time or place last changed ${dateTime(popup.changedAt)}. Pass holders get a change notice about 10 minutes after your last edit.</p>` : ""}`,
    },
    error ? { status: 400 } : undefined,
  );
}

/** @param {Draft} d */
const readers = (d) => ({
  read: (/** @type {string} */ k) => one(d, k),
  readAll: (/** @type {string} */ k) => many(d, k),
});

/** @param {Ctx} c */
async function newForm(c) {
  return editorPage(c, {
    popup: null,
    draft: {
      price: "30",
      perPersonMax: "2",
      walkinReserve: "0",
      earlyHours: "24",
      windowMinutes: "0",
      windowCapacity: "10",
    },
  });
}

/** @param {Ctx} c */
async function create(c) {
  const draft = draftFromForm(c.form);
  const { read, readAll } = readers(draft);
  const parsed = parsePopupForm(read, readAll);
  const id = one(draft, "id") || slugify(one(draft, "title"));
  /** @type {Record<string, string>} */
  const errors = parsed.ok ? {} : { ...parsed.errors };
  if (!ID.test(id) || id === "new") errors.id = "Use lower-case letters, numbers and dashes, like popup-02.";
  if (!parsed.ok || Object.keys(errors).length)
    return editorPage(c, { popup: null, draft, errors, error: "Some fields need a look." });
  if (!(await insertPopup(c.env.DB, id, parsed.value, c.now)))
    return editorPage(c, {
      popup: null,
      draft,
      errors: { id: "That address is taken." },
      error: "Some fields need a look.",
    });
  return redirect(withFlash(`/admin/popups/${id}`, "popup_created"));
}

/** @param {Ctx} c */
async function edit(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  return editorPage(c, { popup, draft: draftOf(popup) });
}

/** @param {Ctx} c */
async function save(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  const draft = draftFromForm(c.form);
  if (popup.status === "cancelled")
    return editorPage(c, { popup, draft, error: "A cancelled pop-up can't be edited." });
  const { read, readAll } = readers(draft);
  const parsed = parsePopupForm(read, readAll);
  if (!parsed.ok) return editorPage(c, { popup, draft, errors: parsed.errors, error: "Some fields need a look." });
  const usage = await usageOf(c.env.DB, popup.id, c.now);
  const problem = editProblem(popup, parsed.value, usage);
  if (problem) return editorPage(c, { popup, draft, error: problem });
  const passes = await passesOf(c.env.DB, popup.id, c.now);
  const notify =
    popup.status === "published" &&
    Date.parse(popup.endsAt) > c.now.getTime() &&
    scheduleChanged(popup, parsed.value) &&
    passes.some((x) => x.status === "paid");
  if (!(await updatePopup(c.env.DB, popup.id, parsed.value, { notify }, c.now)))
    return editorPage(c, {
      popup,
      draft,
      error: "Slices sold while you were editing, so that stock no longer fits. Check the numbers and save again.",
    });
  return redirect(withFlash(`/admin/popups/${popup.id}`, "saved"));
}

/** @param {Ctx} c */
async function publish(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  if (Date.parse(popup.endsAt) <= c.now.getTime())
    return editorPage(c, {
      popup,
      draft: draftOf(popup),
      error: "That pop-up's time has passed. Change the date first.",
    });
  await setPopupStatus(c.env.DB, popup.id, ["draft"], "published", c.now);
  return redirect(withFlash(`/admin/popups/${popup.id}`, "published"));
}

/** @param {Ctx} c */
async function unpublish(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  if (!(await setPopupStatus(c.env.DB, popup.id, ["published"], "draft", c.now)))
    return editorPage(c, {
      popup,
      draft: draftOf(popup),
      error: "Passes are sold, so it can't be unpublished. Cancel it instead.",
    });
  return redirect(withFlash(`/admin/popups/${popup.id}`, "unpublished"));
}

/**
 * Cancel the pop-up and every pass. Unpaid checkouts are cancelled at CHIP so they can't be paid; paid passes are
 * cancelled and their holders emailed. The refund list on the page comes from the same passes.
 * @param {Ctx} c
 */
async function cancel(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  await setPopupStatus(c.env.DB, popup.id, ["draft", "published"], "cancelled", c.now);
  for (const pass of await passesOf(c.env.DB, popup.id, c.now)) {
    if (pass.status === "pending_payment") await cancelUnpaid(c.env, pass, c.admin, c.now);
    if (pass.status === "paid") await moveOrder(c.env.DB, pass.id, ["paid"], "cancelled", c.admin, c.now);
  }
  const cancelled = await getPopup(c.env.DB, popup.id);
  if (cancelled) await sendCancellations(c.env, cancelled, c.now);
  return redirect(withFlash(`/admin/popups/${popup.id}`, "popup_cancelled"));
}

/** @param {Ctx} c */
async function remove(c) {
  if (!(await deleteDraft(c.env.DB, c.params[0]))) return redirect(`/admin/popups/${c.params[0]}`);
  return redirect(withFlash("/admin/popups", "deleted"));
}

/** The public page as it will look, with the form switched off. @param {Ctx} c */
async function preview(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  const live = await liveState(c.env.DB, popup, c.now);
  const view = { ...publicView(live), selling: false };
  return page(
    shell({
      title: `Preview: ${popup.title}`,
      description: "Preview",
      body: html`<p class="notice notice--action pop-preview">Preview only. ${popup.status === "draft" ? "This draft isn't on the website yet." : "This is how the page looks now."} <a href="/admin/popups/${popup.id}">Back to the admin</a></p>${popupPage(view, { turnstileSiteKey: "", cancelled: popup.status === "cancelled" })}`,
      url: c.url,
      stylesheet: "popups.css",
      noindex: true,
    }),
  );
}

const POPUP = "([a-z0-9][a-z0-9-]{1,39})";

/** @type {Route[]} */
export const popupAdminRoutes = [
  { method: "GET", path: /^\/admin\/popups$/, handle: list },
  { method: "GET", path: /^\/admin\/popups\/new$/, handle: newForm },
  { method: "POST", path: /^\/admin\/popups\/new$/, handle: create },
  { method: "GET", path: new RegExp(`^/admin/popups/${POPUP}$`), handle: edit },
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}$`), handle: save },
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}/publish$`), handle: publish },
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}/unpublish$`), handle: unpublish },
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}/cancel$`), handle: cancel },
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}/delete$`), handle: remove },
  { method: "GET", path: new RegExp(`^/admin/popups/${POPUP}/preview$`), handle: preview },
];
