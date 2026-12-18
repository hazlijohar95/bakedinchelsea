// @ts-check
// Pop-ups in the admin: create, edit, preview, publish, unpublish, cancel, duplicate, and see what's sold, what's
// owed back and how the day went.

import { CAKES } from "../../site/content.js";
import { summarise, valuesFrom } from "../../site/js/admin/popup-form.js";
import { timeRange } from "../../site/js/schedule.js";
import {
  ICONS as ADMIN_ICONS,
  adminPage,
  contact,
  dateTime,
  formField,
  moneyInput,
  notFound,
  photoLabel,
  withFlash,
} from "../admin/ui.js";
import { ChipError, refundPurchase } from "../chip.js";
import { listProducts, moveOrder } from "../db.js";
import { rm } from "../domain/money.js";
import {
  asMyt,
  cutoffAt,
  cutoffFollowsDate,
  DOOR_GRACE_MS,
  defaultCutoff,
  editProblem,
  eventDate,
  ICONS,
  ID,
  inventory,
  mytParts,
  newPopupId,
  offersPreorders,
  overlaps,
  parsePopupForm,
  phaseOf,
  scheduleChanged,
  slicesText,
  slugify,
  windowsOf,
} from "../domain/popup.js";
import { whenText, windowText } from "../emails/popups.js";
import { html, page, raw, redirect } from "../http.js";
import { cancelUnpaid } from "../orders/commands.js";
import { errorName, logEvent } from "../security/log.js";
import { shell } from "../shop/layout.js";
import { liveState, publicView } from "./live.js";
import { sendCancellations, sendPassCancelled } from "./notify.js";
import { popupPage } from "./pages.js";
import {
  deleteDraft,
  getPass,
  getPopup,
  insertPopup,
  listPopups,
  markRefunded,
  passesOf,
  popupsForList,
  setPopupStatus,
  tallyCounts,
  unmarkRefunded,
  updatePopup,
  usageOf,
} from "./store.js";

/** @typedef {import("../admin/app.js").Route} Route */
/** @typedef {import("../admin/app.js").Ctx} Ctx */
/** @typedef {import("../admin/ui.js").FormError} FormError */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").PopupFields} PopupFields */
/** @typedef {import("../domain/popup.js").Phase} Phase */
/** @typedef {import("../domain/popup.js").Icon} Icon */
/** @typedef {import("../../site/js/admin/popup-form.js").Summary} Summary */
/** @typedef {import("./store.js").Pass} Pass */
/** @typedef {import("./live.js").Live} Live */
/** @typedef {import("../http.js").Html} Html */
/** @typedef {Awaited<ReturnType<typeof tallyCounts>>} Tally */

/** @type {Record<Phase, { label: string, tone: string }>} */
const PHASES = {
  draft: { label: "Draft", tone: "wait" },
  upcoming: { label: "Published, pre-orders not open", tone: "go" },
  early: { label: "Early access ordering", tone: "go" },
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

/** Past pop-ups shown before "Show all". */
const PAST_SHOWN = 10;

/** @param {Ctx} c */
async function list(c) {
  const all = c.url.searchParams.get("past") === "all";
  const { current, past, pastTotal } = await popupsForList(c.env.DB, c.now, all ? 1000 : PAST_SHOWN);
  const lives = current.map(({ popup, usage }) => {
    const inv = inventory(popup, usage);
    return { popup, usage, inv, phase: phaseOf(popup, inv, c.now) };
  });
  /** @param {Popup} p @param {Phase} phase @param {Html | string} extra */
  const row = (p, phase, extra) => html`<li><a class="row-link" href="/admin/popups/${p.id}">
    <span class="row-icon">${ADMIN_ICONS.popups}</span>
    <span class="row-text"><strong>${p.title}</strong><span class="muted">${whenText(p)} · ${p.venue}</span>${extra}${phasePill(phase)}</span>
    ${ADMIN_ICONS.chevron}
  </a></li>`;
  /** @param {Live} l */
  const currentRow = (l) =>
    row(
      l.popup,
      l.phase,
      l.inv.stock
        ? html`<span class="muted">${l.usage.held} of ${l.inv.stock - l.popup.walkinReserve} pre-ordered</span>`
        : "",
    );
  return adminPage({
    title: "Pop-ups",
    section: "popups",
    url: c.url,
    badges: c.badges,
    body: html`<header class="page-head"><h1>Pop-ups</h1><div class="row"><a class="btn soft" href="/admin/priority">Priority list</a><a class="btn primary" href="/admin/popups/new">New pop-up</a></div></header>
${lives.length ? html`<ul class="rows card">${lives.map(currentRow)}</ul>` : html`<p class="muted">Nothing coming up. Start a new pop-up as a draft.</p>`}
${
  past.length
    ? html`<h2 class="section-head">Past</h2><ul class="rows card">${past.map((p) => row(p, p.status === "cancelled" ? "cancelled" : "done", ""))}</ul>
${!all && pastTotal > past.length ? html`<p><a class="tap" href="/admin/popups?past=all">Show all ${pastTotal} past pop-ups</a></p>` : ""}`
    : ""
}`,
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

/**
 * The editor's fields in page order, so the message at the top links to the first one that needs a look.
 * Flavour rows are "flavour-<row>".
 * @param {Draft} d
 */
const fieldOrder = (d) => [
  "title",
  "id",
  "venue",
  "area",
  "mapsQuery",
  "date",
  "start",
  "end",
  "cover",
  "partners",
  ...many(d, "flavourName").map((_, i) => `flavour-${i}`),
  "price",
  "perPersonMax",
  "walkinReserve",
  "opens",
  "cutoff",
  "earlyHours",
  "windowMinutes",
  "windowCapacity",
];

/** The one message at the top: the first problem, linked to its field. @param {Draft} d @param {Record<string, string>} errors @returns {FormError} */
function topError(d, errors) {
  const keys = Object.keys(errors);
  const first = fieldOrder(d).find((k) => errors[k]) ?? keys[0];
  const more = keys.length - 1;
  return { error: `${errors[first]}${more ? ` And ${more} more below.` : ""}`, field: first };
}

/** A problem from editProblem, keyed to the row of the flavour it names. @param {Draft} d @param {{ error: string, field: string }} problem */
function problemErrors(d, { error, field }) {
  if (!field.startsWith("flavour:")) return { [field]: error };
  const slug = field.slice("flavour:".length);
  const row = many(d, "flavourSlug").findIndex(
    (s, i) => (s || slugify(at(d, "flavourName", i))) === slug && (s || at(d, "flavourName", i)),
  );
  return { [row >= 0 ? `flavour-${row}` : "flavour-0"]: error };
}

/** @param {Record<string, string>} errors @param {string} key @returns {FormError | undefined} */
const errorOf = (errors, key) => (errors[key] ? { error: errors[key], field: key } : undefined);

/** Ties a hand-built control to its error, as formField does. @param {Record<string, string>} errors @param {string} key */
const invalid = (errors, key) => (errors[key] ? raw(` aria-describedby="e-${key}" aria-invalid="true"`) : "");

/** @param {Record<string, string>} errors @param {string} key */
const errorText = (errors, key) => (errors[key] ? html`<p class="field-error" id="e-${key}">${errors[key]}</p>` : "");

/** Icon names as Marina reads them. @type {Record<Icon, string>} */
const ICON_LABELS = {
  slice: "Slice",
  calendar: "Calendar",
  clock: "Clock",
  pin: "Pin",
  coffee: "Coffee",
  gelato: "Gelato",
};

/** @param {string} name @param {string} value @param {string} label */
const iconSelect = (name, value, label) =>
  html`<select name="${name}" aria-label="${label}">${ICONS.map((i) => html`<option value="${i}"${i === value ? raw(" selected") : ""}>${ICON_LABELS[i]}</option>`)}</select>`;

/**
 * A line the editor works out from what is typed, filled again by popup-editor.js as she types. Hidden while empty.
 * `status` makes it a live region, which must be there from the first render for its changes to be read out.
 * @param {string} key @param {string | null} text @param {string} [cls] @param {boolean} [status]
 */
const live = (key, text, cls = "", status = cls === "popup-live--warn") =>
  html`<p class="popup-live ${cls}" data-out="${key}"${status ? raw(' role="status"') : ""}${text ? "" : raw(" hidden")}>${text ?? ""}</p>`;

/** @param {Summary["timeline"]} steps */
const timelineOf = (steps) =>
  html`<dl class="popup-timeline" data-out="timeline"${steps.length ? "" : raw(" hidden")}>${steps.map((s) => html`<div><dt>${s.label}</dt><dd>${s.text}</dd></div>`)}</dl>`;

/** A row of repeating fields: the server sends them all, and popup-editor.js folds away the empty ones but one. @param {Html[]} rows @param {string} add */
const rowsOf = (rows, add) =>
  html`<div class="popup-rows" data-rows>${rows}<button type="button" class="btn quiet popup-add" data-add hidden>${add}</button><p class="hint" data-full hidden>That's as many as there's room for.</p></div>`;

/** @param {string} stem */
const coverThumb = (stem) =>
  stem
    ? html`<img src="/assets/img/${stem}_s.webp" alt="" width="48" height="60" decoding="async">`
    : html`<span>No photo</span>`;

/**
 * @param {{ draft: Draft, action: string, saved: Popup | null, errors: Record<string, string>, covers: string[], flavourNames: string[], now: Date }} v
 */
function editorForm({ draft: d, action, saved, errors, covers, flavourNames, now }) {
  const isNew = !saved;
  const published = saved?.status === "published";
  const flavourCount = Math.max(many(d, "flavourName").length + 3, 6);
  const sum = summarise(
    valuesFrom(
      (k) => one(d, k),
      (k) => many(d, k),
      { isNew, published, saved: saved && { startsAt: saved.startsAt, cutoffAt: saved.cutoffAt } },
    ),
    now,
  );
  /** @param {string} key @param {string} label @param {Html} extra @param {string} [hint] */
  const text = (key, label, extra, hint) =>
    formField({
      label,
      name: key,
      hint,
      error: errorOf(errors, key),
      control: (a) => html`<input type="text"${a} value="${one(d, key)}"${extra}>`,
    });
  /** @param {string} key @param {string} label @param {number} min @param {number} max */
  const number = (key, label, min, max) =>
    formField({
      label,
      name: key,
      error: errorOf(errors, key),
      control: (a) =>
        html`<input type="number" inputmode="numeric" min="${min}" max="${max}" required${a} value="${one(d, key)}">`,
    });
  /** @param {"opens" | "cutoff"} key @param {string} label @param {string} hint */
  const moment = (key, label, hint) =>
    html`<div class="field"><label for="f-${key}">${label}</label><p class="hint" id="h-${key}">${hint}</p><span class="popup-datetime"><input type="date" id="f-${key}" name="${key}Date" value="${one(d, `${key}Date`)}" aria-describedby="h-${key}${errors[key] ? ` e-${key}` : ""}"${errors[key] ? raw(' aria-invalid="true"') : ""}><input type="time" name="${key}Time" value="${one(d, `${key}Time`)}" aria-label="${label} time"></span>${errorText(errors, key)}</div>`;
  const cover = one(d, "cover");
  return html`<form method="post" action="${action}" class="stack popup-editor"${saved ? html` data-saved-start="${saved.startsAt}" data-saved-cutoff="${saved.cutoffAt ?? ""}"` : raw(" data-new")}${published ? raw(" data-published") : ""}>
  <fieldset class="card stack">
    <legend class="popup-legend">Name and place</legend>
    ${text("title", "Title", html` required maxlength="80" placeholder="Pop-up №2"`)}
    ${
      isNew
        ? html`${text("id", "Web address", html` pattern="[a-z0-9][a-z0-9-]{1,39}" autocapitalize="off" spellcheck="false" placeholder="made from the title"`, "It can't change later. Leave it empty to make one from the title.")}
    ${live("address", sum.address, "popup-live--note")}`
        : ""
    }
    ${text("venue", "Venue", html` required maxlength="120" placeholder="Paolo Paolo @ The Five"`)}
    ${text("area", "Area", html` required maxlength="120" placeholder="Bangsar, Kuala Lumpur"`)}
    ${text("mapsQuery", "What to search on Google Maps", html` maxlength="200"`, "Leave it empty to search for the venue and area.")}
  </fieldset>

  <fieldset class="card stack">
    <legend class="popup-legend">Date and time</legend>
    <div class="popup-when">
      ${formField({ label: "Date", name: "date", cls: "popup-when__date", error: errorOf(errors, "date"), control: (a) => html`<input type="date" required${a} value="${one(d, "date")}">` })}
      ${formField({ label: "Starts", name: "start", error: errorOf(errors, "start"), control: (a) => html`<input type="time" required${a} value="${one(d, "start")}">` })}
      ${formField({ label: "Ends", name: "end", error: errorOf(errors, "end"), control: (a) => html`<input type="time" required${a} value="${one(d, "end")}">` })}
    </div>
    ${live("when", sum.when)}
    ${live("passed", sum.passed, "popup-live--warn")}
    ${live("overnight", sum.overnight, "popup-live--note")}
    <p class="hint">Malaysia time. An end time earlier than the start means it ends after midnight.</p>
  </fieldset>

  <fieldset class="card stack">
    <legend class="popup-legend">On its page <span class="muted">(optional)</span></legend>
    <details class="cover-pick" id="f-cover"${errors.cover ? raw(" open") : ""}>
      <summary><span class="cover-pick__now" data-out="cover">${coverThumb(cover)}</span><span class="cover-pick__text"><strong>Cover photo</strong><span class="muted">${cover ? photoLabel(cover) : "None: the page shows the date"}</span></span><span class="btn quiet cover-pick__change" aria-hidden="true">Change</span></summary>
      <fieldset class="covers-set"${invalid(errors, "cover")}><legend class="sr-only">Cover photo</legend>
        <div class="covers">
          <label class="cover-card cover-card--none"><input type="radio" name="cover" value=""${cover ? "" : raw(" checked")}><span>No photo</span></label>
          ${covers.map((s) => html`<label class="cover-card"><input type="radio" name="cover" value="${s}"${s === cover ? raw(" checked") : ""}><img src="/assets/img/${s}_s.webp" alt="${photoLabel(s)}" width="80" height="100" loading="lazy" decoding="async"></label>`)}
        </div>
      </fieldset>
      ${errorText(errors, "cover")}
    </details>
    <fieldset class="field"><legend>Notes</legend>
      <p class="hint">Short lines with an icon, like “Slices only, no whole cakes”.</p>
      ${rowsOf(
        [0, 1, 2].map(
          (i) =>
            html`<div class="popup-note" data-row>${iconSelect("noteIcon", at(d, "noteIcon", i) || "slice", `Note ${i + 1} icon`)}<input type="text" name="noteText" maxlength="80" value="${at(d, "noteText", i)}" aria-label="Note ${i + 1}"${i === 0 ? raw(' placeholder="Slices only, no whole cakes"') : ""}></div>`,
        ),
        "Add a note",
      )}
    </fieldset>
    <fieldset class="field" id="f-partners"${invalid(errors, "partners")}><legend>Partners</legend>
      <p class="hint" id="h-partners">Who's there with you: what they bring, their Instagram handle, and a link if you like.</p>
      ${rowsOf(
        [0, 1, 2].map(
          (i) =>
            html`<div class="popup-partner" data-row>${iconSelect("partnerIcon", at(d, "partnerIcon", i) || "coffee", `Partner ${i + 1} icon`)}<input type="text" name="partnerLabel" maxlength="30" placeholder="Coffee by" value="${at(d, "partnerLabel", i)}" aria-label="Partner ${i + 1}: what they bring" aria-describedby="h-partners"><input type="text" name="partnerHandle" maxlength="40" placeholder="@handle" autocapitalize="off" spellcheck="false" value="${at(d, "partnerHandle", i)}" aria-label="Partner ${i + 1}: Instagram handle"><input type="text" inputmode="url" autocapitalize="off" spellcheck="false" name="partnerUrl" maxlength="200" placeholder="https://… (optional)" value="${at(d, "partnerUrl", i)}" aria-label="Partner ${i + 1}: link"></div>`,
        ),
        "Add a partner",
      )}
      ${errorText(errors, "partners")}
    </fieldset>
  </fieldset>

  <fieldset class="card stack">
    <legend class="popup-legend">Slices</legend>
    <p class="hint">The slices you'll cut of each flavour. Leave them all empty for a walk-in-only pop-up. A flavour with slices sold keeps its name.</p>
    <div class="popup-flavours">
      <div class="popup-flavour popup-flavour--head" aria-hidden="true"><span>Flavour</span><span>Slices</span></div>
      ${rowsOf(
        Array.from({ length: flavourCount }, (_, i) => {
          const key = `flavour-${i}`;
          return html`<div class="popup-flavour" data-row><input type="hidden" name="flavourSlug" value="${at(d, "flavourSlug", i)}"><input type="text" name="flavourName" id="f-${key}" list="flavour-names" maxlength="60" value="${at(d, "flavourName", i)}" aria-label="Flavour ${i + 1}"${i === 0 ? raw(' placeholder="Black Forest"') : ""}${invalid(errors, key)}><input type="number" name="flavourStock" min="0" max="2000" inputmode="numeric" value="${at(d, "flavourStock", i)}" aria-label="Slices of flavour ${i + 1}"${i === 0 ? raw(' placeholder="12"') : ""}${invalid(errors, key)}>${errors[key] ? html`<p class="field-error popup-flavour__error" id="e-${key}">${errors[key]}</p>` : ""}</div>`;
        }),
        "Add a flavour",
      )}
    </div>
    <datalist id="flavour-names">${flavourNames.map((n) => html`<option value="${n}">`)}</datalist>
    <div class="popup-grid popup-grid--money">
      ${formField({ label: "Price a slice", name: "price", error: errorOf(errors, "price"), control: (a) => moneyInput(html`${a} required`, one(d, "price")) })}
      ${number("perPersonMax", "Most per person", 1, 20)}
      ${number("walkinReserve", "Keep for walk-ins", 0, 2000)}
    </div>
    ${live("slices", sum.slices.text, sum.slices.warn ? "popup-live--warn" : "", true)}
  </fieldset>

  <fieldset class="card stack">
    <legend class="popup-legend">Ordering</legend>
    <div class="popup-pair">
      ${moment("opens", "Pre-orders open", "Leave empty to open them when you publish.")}
      ${moment("cutoff", "Pre-orders close", published ? "Leave empty to close them at the start." : "Leave empty to close them at 8pm the evening before.")}
    </div>
    ${formField({
      label: "Early access, in hours",
      name: "earlyHours",
      cls: "narrow",
      hint: "The priority list and five-stamp passport holders can order this long before everyone else. 0 turns it off.",
      error: errorOf(errors, "earlyHours"),
      control: (a) =>
        html`<input type="number" min="0" max="168" inputmode="numeric"${a} value="${one(d, "earlyHours")}">${live("early", sum.early, "popup-live--note")}`,
    })}
    <div class="popup-grid popup-grid--two">
      ${formField({
        label: "Collection windows",
        name: "windowMinutes",
        hint: published ? "Fixed once passes are sold: each pass is booked into its window." : undefined,
        error: errorOf(errors, "windowMinutes"),
        control: (a) =>
          html`<select${a}>${[
            ["0", "None, any time"],
            ["15", "Every 15 minutes"],
            ["20", "Every 20 minutes"],
          ].map(
            ([v, l]) =>
              html`<option value="${v}"${v === one(d, "windowMinutes") ? raw(" selected") : ""}>${l}</option>`,
          )}</select>`,
      })}
      <div class="popup-grid__cell" data-needs-windows>${number("windowCapacity", "Passes per window", 1, 500)}</div>
    </div>
    ${live("windows", sum.windows)}
    ${timelineOf(sum.timeline)}
    ${live("order", sum.order, "popup-live--warn")}
  </fieldset>
  <div class="save-bar"><button class="btn primary big">${isNew ? "Create draft" : "Save"}</button></div>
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
      ? html`<div class="table-scroll" tabindex="0" role="region" aria-label="Slices by flavour"><table class="popup-table">
    <thead><tr><th scope="col">Flavour</th><th scope="col">Cut</th><th scope="col">On passes</th><th scope="col">Walk-in or swapped</th><th scope="col">Left</th></tr></thead>
    <tbody>${l.inv.flavours.map((f) => html`<tr><th scope="row">${f.name}</th><td>${f.stock}</td><td>${f.held}</td><td>${f.tally}</td><td><strong>${f.left}</strong></td></tr>`)}</tbody>
  </table></div>`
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

/**
 * How the day went, once it has started: passes collected and not, walk-ins at the slice price, swaps and takings.
 * Walk-ins are counted at the pre-order price, which is what the table charges.
 * @param {Live} l @param {Pass[]} passes @param {Tally} tally @param {Date} now
 */
function dayEnd(l, passes, tally, now) {
  const p = l.popup;
  if (p.status !== "published" || Date.parse(p.startsAt) > now.getTime()) return "";
  const over = l.phase === "done";
  const paid = passes.filter((x) => x.status === "paid" || x.status === "collected");
  const collected = paid.filter((x) => x.status === "collected");
  const waiting = paid.filter((x) => x.status === "paid");
  const sum = (/** @type {Pass[]} */ xs) => xs.reduce((n, x) => n + x.slices, 0);
  const walkins = tally.filter((t) => t.kind === "walkin").reduce((n, t) => n + t.count, 0);
  const swaps = tally.filter((t) => t.kind === "replacement").reduce((n, t) => n + t.count, 0);
  const preorderSen = paid.reduce((n, x) => n + x.totalSen, 0);
  const walkinSen = walkins * p.priceSen;
  return html`<section class="card stack">
  <h2>${over ? "How the day went" : "So far today"}</h2>
  <dl class="facts">
    <div><dt>Pre-orders collected</dt><dd>${collected.length} of ${paid.length} passes, ${slicesText(sum(collected))}</dd></div>
    <div><dt>${over ? "No-shows" : "Not collected yet"}</dt><dd>${waiting.length} pass${waiting.length === 1 ? "" : "es"}, ${slicesText(sum(waiting))}</dd></div>
    <div><dt>Walk-ins</dt><dd>${slicesText(walkins)} × ${rm(p.priceSen)} = ${rm(walkinSen)}</dd></div>
    <div><dt>Swapped for damage</dt><dd>${slicesText(swaps)}</dd></div>
    <div><dt>Takings</dt><dd><strong>${rm(preorderSen + walkinSen)}</strong> <span class="muted">(${rm(preorderSen)} pre-orders, ${rm(walkinSen)} walk-ins)</span></dd></div>
  </dl>
  ${waiting.length ? html`<p><a class="tap" href="/admin/popups/${p.id}?show=waiting#passes">See who hasn't collected</a></p>` : ""}
</section>`;
}

/** Window order, then name: the order Marina meets them at the table. @param {Pass} a @param {Pass} b */
const tableOrder = (a, b) =>
  (a.windowId === "any" ? -1 : Number(a.windowId)) - (b.windowId === "any" ? -1 : Number(b.windowId)) ||
  a.name.localeCompare(b.name);

/**
 * Passes, filtered by a search and by "not collected yet". The filters are a GET form, so they work without JS.
 * @param {Popup} p @param {Pass[]} passes @param {URL} url @param {Date} now
 */
function passList(p, passes, url, now) {
  const cancellable = p.status === "published" && Date.parse(p.endsAt) > now.getTime();
  const live = passes.filter((x) => x.status !== "cancelled");
  if (!live.length) return "";
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
  const waitingOnly = url.searchParams.get("show") === "waiting";
  const lower = q.toLowerCase();
  const digits = q.replace(/\D/g, "");
  const shown = live
    .filter((x) => !waitingOnly || x.status === "paid")
    .filter(
      (x) =>
        !q ||
        x.name.toLowerCase().includes(lower) ||
        x.id.toLowerCase().includes(lower) ||
        (digits.length >= 4 && x.phone.replace(/\D/g, "").includes(digits)),
    )
    .sort(tableOrder);
  return html`<section class="card stack" id="passes">
  <div class="row spread"><h2>Passes</h2><span class="muted">${shown.length} of ${live.length}</span></div>
  <form method="get" action="/admin/popups/${p.id}#passes" class="row passes-filter" role="search">
    <input type="search" name="q" value="${q}" placeholder="Name, code or phone" aria-label="Find a pass">
    <select name="show" aria-label="Which passes"><option value="">All passes</option><option value="waiting"${waitingOnly ? raw(" selected") : ""}>Not collected yet</option></select>
    <button class="btn">Filter passes</button>
  </form>
  ${
    shown.length
      ? html`<div class="table-scroll" tabindex="0" role="region" aria-label="Passes"><table class="popup-table passes-table">
    <thead><tr><th scope="col">Pass</th><th scope="col">Name</th><th scope="col">Slices</th>${p.windowMinutes ? html`<th scope="col">Window</th>` : ""}</tr></thead>
    <tbody>${shown.map(
      (x) =>
        html`<tr><td class="nowrap"><a href="/pass/${x.id}?k=${x.accessKey}" target="_blank" rel="noopener">${x.id}</a><br>${passStatus(x)}${cancellable && x.status === "paid" ? cancelPassButton(p, x) : ""}</td><td>${x.name}${waitingOnly ? contact(x) : html`<br><span class="muted nowrap">${x.phone}</span>`}</td><td>${x.lines.map((l) => `${l.qty} ${l.name}`).join(", ")}</td>${p.windowMinutes ? html`<td class="nowrap">${windowText(p, x.windowId) ?? ""}</td>` : ""}</tr>`,
    )}</tbody>
  </table></div>`
      : html`<p class="muted">No pass matches.${q || waitingOnly ? html` <a class="tap" href="/admin/popups/${p.id}#passes">Show all</a>` : ""}</p>`
  }
</section>`;
}

/**
 * Cancel one pass, usually because its holder asked: the slices go back on sale and the holder is emailed. Its refund
 * then waits in "Refunds to make".
 * @param {Popup} p @param {Pass} x
 */
const cancelPassButton = (p, x) =>
  html`<form method="post" action="/admin/popups/${p.id}/cancel-pass" class="pass-cancel"><input type="hidden" name="order" value="${x.id}"><button class="btn small quiet" data-confirm="Cancel ${x.id} for ${x.name}? Their ${slicesText(x.slices)} go back on sale and they're emailed that the pass is cancelled and refunded. You then send the refund under Refunds to make.">Cancel pass</button></form>`;

/** @param {Popup} p @param {Pass[]} passes */
function refundList(p, passes) {
  const owed = passes.filter((x) => x.status === "cancelled" && (x.paidAt || x.paidAfterCancel));
  if (!owed.length) return "";
  const toDo = owed.filter((x) => !x.refundedAt);
  const done = owed.filter((x) => x.refundedAt);
  /** @param {Pass} x */
  const purchase = (x) =>
    html`<code class="nowrap">${x.paymentId ?? ""}</code>${x.paidAfterCancel && !x.paidAt ? html`<br><span class="muted">Paid after cancelling</span>` : ""}`;
  return html`<section class="card stack" id="refunds">
  <div class="row spread"><h2>Refunds to make</h2><strong>${rm(toDo.reduce((n, x) => n + x.totalSen, 0))}</strong></div>
  ${
    toDo.length
      ? html`<p class="muted">Refund each one through CHIP here. If you refunded one in the CHIP portal instead, mark it refunded. Customers have been emailed.</p>
  <div class="table-scroll" tabindex="0" role="region" aria-label="Refunds to make"><table class="popup-table refund-table">
    <thead><tr><th scope="col">Pass</th><th scope="col">Name</th><th scope="col">CHIP purchase</th><th scope="col">Amount</th><th scope="col"><span class="sr-only">Done</span></th></tr></thead>
    <tbody>${toDo.map((x) => html`<tr><td class="nowrap">${x.id}</td><td>${x.name}<br><span class="muted nowrap">${x.phone}</span></td><td>${purchase(x)}</td><td class="nowrap">${rm(x.totalSen)}</td><td><div class="row refund-actions">${x.paymentId ? html`<form method="post" action="/admin/popups/${p.id}/refund"><input type="hidden" name="order" value="${x.id}"><button class="btn small primary" data-confirm="Refund ${rm(x.totalSen)} to ${x.name} through CHIP? It goes back to the card or account they paid with.">Refund ${rm(x.totalSen)}</button></form>` : ""}<form method="post" action="/admin/popups/${p.id}/refunded"><input type="hidden" name="order" value="${x.id}"><button class="btn small quiet" data-confirm="Have you sent ${rm(x.totalSen)} back to ${x.name}? Marking it refunded takes it off this list.">Mark refunded</button></form></div></td></tr>`)}</tbody>
  </table></div>`
      : html`<p class="calm">${ADMIN_ICONS.check}Every refund is done.</p>`
  }
  ${
    done.length
      ? html`<details class="refunded"><summary>Refunded (${done.length})</summary>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Refunded passes"><table class="popup-table">
      <thead><tr><th scope="col">Pass</th><th scope="col">Name</th><th scope="col">Amount</th><th scope="col">Refunded</th></tr></thead>
      <tbody>${done.map((x) => html`<tr><td class="nowrap">${x.id}</td><td>${x.name}</td><td class="nowrap">${rm(x.totalSen)}</td><td class="muted">${x.refundedAt ? dateTime(x.refundedAt) : ""}</td></tr>`)}</tbody>
    </table></div>
  </details>`
      : ""
  }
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
  ${p.status !== "draft" ? html`<a class="btn quiet" href="/popups/${p.id}" target="_blank" rel="noopener">View on site <span aria-hidden="true">↗</span><span class="sr-only"> (opens in a new tab)</span></a>` : ""}
  ${p.flavours.length && p.status === "published" && l.phase !== "done" ? html`<a class="btn quiet" href="/admin/popups/${p.id}/prep">Prep list</a>` : ""}
  ${button("duplicate", "Duplicate", "quiet")}
</div>
${p.status === "published" && holding ? html`<p class="muted">It can't be unpublished now that passes are sold. Cancel it instead, which emails everyone and lists their refunds.</p>` : ""}`;
}

/** The rarer, riskier buttons, at the foot of the page away from Publish. @param {Live} l @param {Pass[]} passes */
function otherActions(l, passes) {
  const p = l.popup;
  const holding = passes.some((x) => x.status === "paid" || x.status === "collected" || x.status === "pending_payment");
  /** @param {string} action @param {string} label @param {string} cls @param {string} confirm */
  const button = (action, label, cls, confirm) =>
    html`<form method="post" action="/admin/popups/${p.id}/${action}"><button class="btn ${cls}" data-confirm="${confirm}">${label}</button></form>`;
  const buttons = [
    p.status === "published" && !holding && l.phase !== "done"
      ? button("unpublish", "Unpublish", "quiet", `Take ${p.title} off the website? It goes back to a draft.`)
      : "",
    p.status === "published" && l.phase !== "done"
      ? button(
          "cancel",
          "Cancel pop-up",
          "danger",
          `Cancel ${p.title}? Every pass holder is emailed that it's off and they'll be refunded. This can't be undone.`,
        )
      : "",
    p.status === "draft" && !passes.length
      ? button("delete", "Delete draft", "danger", `Delete the draft ${p.title}?`)
      : "",
  ].filter(Boolean);
  return buttons.length ? html`<div class="other-actions">${buttons}</div>` : "";
}

/** What a cancelled pop-up was, in place of a form that can't be used. @param {Popup} p */
const cancelledDetails = (p) => html`<section class="card stack">
  <h2>Details</h2>
  <dl class="facts">
    <div><dt>When</dt><dd>${whenText(p)}</dd></div>
    <div><dt>Where</dt><dd>${p.venue}, ${p.area}</dd></div>
    <div><dt>Price a slice</dt><dd>${rm(p.priceSen)}</dd></div>
    ${p.cancelledAt ? html`<div><dt>Cancelled</dt><dd>${dateTime(p.cancelledAt)}</dd></div>` : ""}
  </dl>
</section>`;

/**
 * Other drafts and published pop-ups on at the same time as this one, while it is still to come or on. Nothing stops
 * two at once, but it is usually a wrong date, so the page says so.
 * @param {Ctx} c @param {Popup} popup @returns {Promise<Popup[]>}
 */
async function clashesWith(c, popup) {
  if (popup.status === "cancelled" || Date.parse(popup.endsAt) <= c.now.getTime()) return [];
  const others = await listPopups(c.env.DB, { statuses: ["draft", "published"], endedAfter: popup.startsAt });
  return others.filter((o) => o.id !== popup.id && overlaps(o, popup));
}

/** @param {Popup} o */
const clashNotice = (o) =>
  html`<p class="notice" role="note">Same time as <a href="/admin/popups/${o.id}">${o.title}</a>${o.status === "draft" ? " (draft)" : ""}, ${whenText(o)}. Check the dates if that isn't meant to happen.</p>`;

/**
 * @param {Ctx} c @param {{ popup: Popup | null, draft: Draft, errors?: Record<string, string> }} v
 */
async function editorPage(c, { popup, draft, errors = {} }) {
  const error = Object.keys(errors).length ? topError(draft, errors) : undefined;
  const init = error ? { status: 400 } : undefined;
  if (!popup) {
    const choices = await coverChoices(c);
    return adminPage(
      {
        title: "New pop-up",
        section: "popups",
        url: c.url,
        badges: c.badges,
        error,
        body: html`<p class="crumb"><a href="/admin/popups">Pop-ups</a></p><header class="page-head"><h1>New pop-up</h1></header>
${editorForm({ draft, action: "/admin/popups/new", saved: null, errors, now: c.now, ...choices })}`,
      },
      init,
    );
  }
  const [choices, l, passes, tally, clashes] = await Promise.all([
    coverChoices(c),
    liveState(c.env.DB, popup, c.now),
    passesOf(c.env.DB, popup.id, c.now),
    tallyCounts(c.env.DB, popup.id),
    clashesWith(c, popup),
  ]);
  const form = editorForm({
    draft,
    action: `/admin/popups/${popup.id}`,
    saved: popup,
    errors,
    now: c.now,
    ...choices,
  });
  const editor =
    popup.status === "cancelled"
      ? cancelledDetails(popup)
      : popup.status === "published"
        ? html`<details class="popup-edit"${error ? raw(" open") : ""}><summary class="btn">Edit details</summary>${form}</details>`
        : form;
  return adminPage(
    {
      title: popup.title,
      section: "popups",
      url: c.url,
      badges: c.badges,
      error,
      body: html`<p class="crumb"><a href="/admin/popups">Pop-ups</a></p>
<header class="page-head"><h1>${popup.title}</h1></header>
${clashes.map(clashNotice)}
${actions(l, passes, c.now)}
${dayEnd(l, passes, tally, c.now)}
${popup.status === "draft" ? "" : summary(l, passes)}
${refundList(popup, passes)}
${passList(popup, passes, c.url, c.now)}
${editor}
${popup.status === "published" && popup.changedAt ? html`<p class="muted">Time or place last changed ${dateTime(popup.changedAt)}. Pass holders get a change notice about 10 minutes after your last edit.</p>` : ""}
${otherActions(l, passes)}`,
    },
    init,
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
  const id = newPopupId(one(draft, "id"), one(draft, "title"));
  /** @type {Record<string, string>} */
  const errors = parsed.ok ? {} : { ...parsed.errors };
  if (!id) errors.id = "Use lower-case letters, numbers and dashes, like popup-02.";
  if (!id || !parsed.ok || Object.keys(errors).length) return editorPage(c, { popup: null, draft, errors });
  const fields = { ...parsed.value, cutoffAt: parsed.value.cutoffAt ?? defaultCutoff(parsed.value, c.now) };
  // An address she typed is hers to change. One made from the title takes the next free number, as Duplicate does.
  const typed = Boolean(one(draft, "id").trim());
  for (let n = 1; n <= (typed ? 1 : 20); n++) {
    const tried = n === 1 ? id : `${id.slice(0, 36).replace(/-+$/, "")}-${n}`;
    if (ID.test(tried) && (await insertPopup(c.env.DB, tried, fields, c.now)))
      return redirect(withFlash(`/admin/popups/${tried}`, "popup_created"));
  }
  return editorPage(c, { popup: null, draft, errors: { id: "That address is taken." } });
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
  if (popup.status === "cancelled") return redirect(`/admin/popups/${popup.id}`);
  const follows = cutoffFollowsDate(popup, {
    date: one(draft, "date"),
    start: one(draft, "start"),
    cutoffDate: one(draft, "cutoffDate"),
    cutoffTime: one(draft, "cutoffTime"),
  });
  // A default cut-off that follows the date is left out of the parse, so the old evening isn't checked against the
  // new start, and is worked out again from it.
  const { read, readAll } = readers(follows ? { ...draft, cutoffDate: "", cutoffTime: "" } : draft);
  const parsed = parsePopupForm(read, readAll);
  if (!parsed.ok) return editorPage(c, { popup, draft, errors: parsed.errors });
  const [usage, passes] = await Promise.all([usageOf(c.env.DB, popup.id, c.now), passesOf(c.env.DB, popup.id, c.now)]);
  // A draft treats an empty cut-off as a new pop-up does, so fixing a past date still gets the evening before.
  const unset = popup.status === "draft" && !one(draft, "cutoffDate") && !one(draft, "cutoffTime");
  const fields = follows || unset ? { ...parsed.value, cutoffAt: defaultCutoff(parsed.value, c.now) } : parsed.value;
  const problem = editProblem(popup, fields, usage);
  if (problem) return editorPage(c, { popup, draft, errors: problemErrors(draft, problem) });
  const notify =
    popup.status === "published" &&
    Date.parse(popup.endsAt) > c.now.getTime() &&
    scheduleChanged(popup, fields) &&
    passes.some((x) => x.status === "paid");
  if (!(await updatePopup(c.env.DB, popup.id, fields, { notify }, c.now))) {
    // Passes were bought while she edited. Ask again with today's counts, so the message sits by what no longer fits.
    const late = editProblem(popup, fields, await usageOf(c.env.DB, popup.id, c.now));
    return editorPage(c, {
      popup,
      draft,
      errors: late
        ? problemErrors(draft, { ...late, error: `Passes were bought while you were editing. ${late.error}` })
        : { title: "Passes were bought while you were editing, so this no longer fits. Check it and save again." },
    });
  }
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
      errors: { date: "That pop-up's time has passed. Change the date first, save, then publish." },
    });
  if (offersPreorders(popup) && Date.parse(cutoffAt(popup)) <= c.now.getTime())
    return editorPage(c, {
      popup,
      draft: draftOf(popup),
      errors: {
        cutoff: `The cut-off, ${dateTime(cutoffAt(popup))}, has passed, so pre-orders would open already closed. Move it later or clear it, save, then publish.`,
      },
    });
  await setPopupStatus(c.env.DB, popup.id, ["draft"], "published", c.now);
  return redirect(withFlash(`/admin/popups/${popup.id}`, "published"));
}

/** An action that can't be done, said at the top of a page that leads back. @param {Ctx} c @param {Popup} popup @param {string} error */
const refused = (c, popup, error) =>
  adminPage(
    {
      title: popup.title,
      section: "popups",
      url: c.url,
      badges: c.badges,
      error: { error },
      body: html`<p><a class="tap" href="/admin/popups/${popup.id}">Back to ${popup.title}</a></p>`,
    },
    { status: 400 },
  );

/** @param {Ctx} c */
async function unpublish(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  if (!(await setPopupStatus(c.env.DB, popup.id, ["published"], "draft", c.now)))
    return refused(c, popup, "Passes are sold, so it can't be unpublished. Cancel it instead.");
  return redirect(withFlash(`/admin/popups/${popup.id}`, "unpublished"));
}

/**
 * Cancel the pop-up and every pass. Unpaid checkouts are cancelled at CHIP so they can't be paid; paid passes are
 * cancelled and their holders emailed. The refund list on the page comes from the same passes. A pop-up that has
 * ended can't be cancelled: its uncollected passes are no-shows, not refunds. Sending it again for a cancelled
 * pop-up finishes any pass a failed first try left behind.
 * @param {Ctx} c
 */
async function cancel(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  if (popup.status !== "cancelled" && Date.parse(popup.endsAt) <= c.now.getTime())
    return refused(c, popup, "This pop-up has ended, so it can't be cancelled. Passes not collected are no-shows.");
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

/** @param {Ctx} c */
async function refunded(c) {
  const order = c.form.get("order");
  if (typeof order === "string") await markRefunded(c.env.DB, c.params[0], order, c.admin, c.now);
  return redirect(withFlash(`/admin/popups/${c.params[0]}`, "refunded"));
}

/** The pass a form names, if it belongs to this pop-up. @param {Ctx} c @param {Popup} popup */
async function namedPass(c, popup) {
  const order = c.form.get("order");
  const found = typeof order === "string" ? await getPass(c.env.DB, order) : null;
  return found && found.popupId === popup.id ? found.pass : null;
}

/**
 * Cancel one paid pass that hasn't been collected, and email its holder. Compare-and-set, so a pass handed over at
 * the door a moment before stays collected.
 * @param {Ctx} c
 */
async function cancelPass(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  const pass = await namedPass(c, popup);
  if (!pass) return redirect(`/admin/popups/${popup.id}`);
  if (Date.parse(popup.endsAt) <= c.now.getTime())
    return refused(
      c,
      popup,
      `This pop-up has ended, so ${pass.id} can't be cancelled. A pass not collected is a no-show.`,
    );
  if (!(await moveOrder(c.env.DB, pass.id, ["paid"], "cancelled", c.admin, c.now)))
    return refused(
      c,
      popup,
      pass.status === "collected"
        ? `${pass.id} has been collected, so it can't be cancelled.`
        : `${pass.id} isn't a paid pass waiting to be collected, so there's nothing to cancel.`,
    );
  await sendPassCancelled(c.env, popup, c.now, pass.id);
  return redirect(withFlash(`/admin/popups/${popup.id}`, "pass_cancelled", "refunds"));
}

/**
 * Send a cancelled pass's refund through CHIP. The pass is marked refunded first, so a second click can't send the
 * money twice; if CHIP refuses or doesn't answer, the mark comes off and the refund stays owed.
 * @param {Ctx} c
 */
async function refund(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  const pass = await namedPass(c, popup);
  if (!pass?.paymentId || !(pass.paidAt || pass.paidAfterCancel))
    return refused(c, popup, "That pass has no payment to refund.");
  if (!(await markRefunded(c.env.DB, popup.id, pass.id, `${c.admin} through CHIP`, c.now)))
    return redirect(`/admin/popups/${popup.id}#refunds`);
  try {
    const { pending } = await refundPurchase(c.env, pass.paymentId, pass.totalSen);
    return redirect(withFlash(`/admin/popups/${popup.id}`, pending ? "refund_pending" : "refund_sent", "refunds"));
  } catch (error) {
    await unmarkRefunded(c.env.DB, pass.id, c.now);
    logEvent("chip_refund_failed", {
      orderId: pass.id,
      status: error instanceof ChipError ? error.status : undefined,
      error: errorName(error),
    });
    return refused(
      c,
      popup,
      error instanceof ChipError && error.status < 500
        ? `CHIP refused the refund for ${pass.id} (status ${error.status}). Check purchase ${pass.paymentId} in the CHIP portal: it may already be refunded.`
        : `CHIP didn't answer, so the refund for ${pass.id} may or may not have gone through. Check purchase ${pass.paymentId} in the CHIP portal before trying again.`,
    );
  }
}

/**
 * The same pop-up again as a new draft, a whole number of weeks later so the weekday and times stay: at least a
 * week on, and never in the past. Passes and sales stay with the original.
 * @param {Popup} p @param {Date} now @returns {PopupFields}
 */
export function duplicateFields(p, now) {
  const week = 7 * 24 * 60 * 60_000;
  const weeks = Math.max(1, Math.ceil((now.getTime() - Date.parse(p.startsAt)) / week));
  const shift = (/** @type {string} */ iso) => asMyt(new Date(Date.parse(iso) + weeks * week).toISOString());
  return {
    title: p.title,
    venue: p.venue,
    area: p.area,
    mapsQuery: p.mapsQuery,
    startsAt: shift(p.startsAt),
    endsAt: shift(p.endsAt),
    notes: p.notes,
    partners: p.partners,
    cover: p.cover,
    priceSen: p.priceSen,
    perPersonMax: p.perPersonMax,
    walkinReserve: p.walkinReserve,
    opensAt: p.opensAt ? shift(p.opensAt) : null,
    cutoffAt: p.cutoffAt
      ? shift(p.cutoffAt)
      : defaultCutoff({ startsAt: shift(p.startsAt), opensAt: p.opensAt ? shift(p.opensAt) : null }, now),
    earlyHours: p.earlyHours,
    windowMinutes: p.windowMinutes,
    windowCapacity: p.windowCapacity,
    flavours: p.flavours,
  };
}

/** @param {Ctx} c */
async function duplicate(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  const fields = duplicateFields(popup, c.now);
  const base = `${slugify(`${popup.title} ${eventDate(fields)}`).slice(0, 36)}`.replace(/-+$/, "");
  for (let n = 1; n <= 20; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (ID.test(id) && (await insertPopup(c.env.DB, id, fields, c.now)))
      return redirect(withFlash(`/admin/popups/${id}`, "duplicated"));
  }
  return redirect(`/admin/popups/${popup.id}`);
}

/**
 * The prep list, to print: slices to set aside per flavour, and with collection windows, each window's passes.
 * @param {Ctx} c
 */
async function prep(c) {
  const popup = await getPopup(c.env.DB, c.params[0]);
  if (!popup) return notFound(c.url);
  const [l, all] = await Promise.all([liveState(c.env.DB, popup, c.now), passesOf(c.env.DB, popup.id, c.now)]);
  const passes = all.filter((x) => x.status === "paid" || x.status === "collected").sort(tableOrder);
  const unpaid = all.filter((x) => x.status === "pending_payment");
  const windows = windowsOf(popup);
  /** @param {Pass[]} xs */
  const byFlavour = (xs) =>
    popup.flavours
      .map((f) => ({
        name: f.name,
        qty: xs.reduce((n, x) => n + x.lines.filter((li) => li.slug === f.slug).reduce((m, li) => m + li.qty, 0), 0),
      }))
      .filter((f) => f.qty);
  /** @param {Pass[]} xs */
  const passRows = (xs) =>
    html`<table class="popup-table prep-table"><thead><tr><th scope="col">Pass</th><th scope="col">Name</th><th scope="col">Slices</th><th scope="col"><span class="sr-only">Handed over</span></th></tr></thead><tbody>${xs.map((x) => html`<tr><td class="nowrap">${x.id}</td><td>${x.name}</td><td>${x.lines.map((li) => `${li.qty} ${li.name}`).join(", ")}</td><td class="prep-tick" aria-hidden="true"></td></tr>`)}</tbody></table>`;
  return adminPage({
    title: `Prep list · ${popup.title}`,
    section: "popups",
    url: c.url,
    badges: c.badges,
    body: html`<p class="crumb"><a href="/admin/popups/${popup.id}">${popup.title}</a></p>
<header class="page-head"><h1>Prep list</h1><button class="btn no-print" type="button" data-print hidden>Print</button></header>
<p class="lede">${popup.title} · ${whenText(popup)} · ${popup.venue}</p>
<section class="card stack prep">
  <h2>By flavour</h2>
  <div class="table-scroll" tabindex="0" role="region" aria-label="Slices by flavour"><table class="popup-table">
    <thead><tr><th scope="col">Flavour</th><th scope="col" class="num">On paid passes</th>${unpaid.length ? html`<th scope="col" class="num">Held, not paid</th>` : ""}<th scope="col" class="num">Cut</th><th scope="col" class="num">For walk-ins</th></tr></thead>
    <tbody>${l.inv.flavours.map((f) => html`<tr><th scope="row">${f.name}</th><td class="num"><strong>${byFlavour(passes).find((b) => b.name === f.name)?.qty ?? 0}</strong></td>${unpaid.length ? html`<td class="num">${byFlavour(unpaid).find((b) => b.name === f.name)?.qty ?? 0}</td>` : ""}<td class="num">${f.stock}</td><td class="num">${f.left}</td></tr>`)}</tbody>
  </table></div>
  ${unpaid.length ? html`<p class="hint">Held slices belong to checkouts still being paid. If one isn't paid in time, its slices go back to walk-ins.</p>` : ""}
</section>
${
  windows.length
    ? windows.map((w) => {
        const xs = passes.filter((x) => x.windowId === w.id);
        return xs.length
          ? html`<section class="card stack prep">
  <h2>${timeRange({ startAt: new Date(w.startsAt), endAt: new Date(w.endsAt) })}</h2>
  <p class="muted">${byFlavour(xs)
    .map((f) => `${f.qty} ${f.name}`)
    .join(" · ")}</p>
  ${passRows(xs)}
</section>`
          : "";
      })
    : passes.length
      ? html`<section class="card stack prep"><h2>Passes</h2>${passRows(passes)}</section>`
      : html`<p class="muted">No passes yet.</p>`
}`,
  });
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
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}/refunded$`), handle: refunded },
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}/refund$`), handle: refund },
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}/cancel-pass$`), handle: cancelPass },
  { method: "POST", path: new RegExp(`^/admin/popups/${POPUP}/duplicate$`), handle: duplicate },
  { method: "GET", path: new RegExp(`^/admin/popups/${POPUP}/prep$`), handle: prep },
  { method: "GET", path: new RegExp(`^/admin/popups/${POPUP}/preview$`), handle: preview },
];
