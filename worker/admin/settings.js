// @ts-check
// Shop settings: taking orders, lead time, capacity, collection days and times, plaque price and where to collect.

import { getSettings, saveSettings, slotBookings } from "../db.js";
import { todayInMalaysia } from "../domain/calendar.js";
import { parseRm } from "../domain/money.js";
import { BOUNDS, parseSettings, sameTime } from "../domain/settings.js";
import { field, html, raw, redirect } from "../http.js";
import { adminPage, count, formField, moneyInput, withFlash } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("../domain/settings.js").Slot} Slot */
/** @typedef {import("./ui.js").FormError} FormError */
/** @typedef {Awaited<ReturnType<typeof slotBookings>>} SlotBookings */

/**
 * A row of the times list as typed. `id` "" is a new time; a row with an id and no label is a time being removed,
 * kept so a mistaken clear can be typed back with the same id.
 * @typedef {{ id: string, label: string }} SlotRow
 */

/**
 * The form as typed. Taking orders has its own form, so it isn't here.
 * @typedef {object} SettingsDraft
 * @property {string} leadDays
 * @property {string} dailyCapacity
 * @property {number[]} pickupWeekdays
 * @property {SlotRow[]} slots
 * @property {number} blankRows  Empty boxes for new times; "Add another time" asks for one more.
 * @property {string} plaquePrice  Ringgit.
 * @property {string} pickupArea
 * @property {string} pickupAddress
 * @property {string} windowDays
 * @property {string} holdMinutes
 * @property {string} quoteDays
 */

/** Monday first, the way a week reads in Malaysia. 0 is Sunday. @type {[number, string][]} */
const WEEK = [
  [1, "Mon"],
  [2, "Tue"],
  [3, "Wed"],
  [4, "Thu"],
  [5, "Fri"],
  [6, "Sat"],
  [0, "Sun"],
];
const SLOT_ID = /^[\w-]{1,20}$/;
const MAX_BLANK_ROWS = 6;
/** Enough removed times to cover a season of changes; older ones have no upcoming orders left to match. */
const MAX_RETIRED = 30;

/** @param {Settings} s @returns {SettingsDraft} */
export const settingsDraft = (s) => ({
  leadDays: String(s.leadDays),
  dailyCapacity: String(s.dailyCapacity),
  pickupWeekdays: s.pickupWeekdays,
  slots: s.slots,
  blankRows: 1,
  plaquePrice: (s.plaquePriceSen / 100).toFixed(s.plaquePriceSen % 100 === 0 ? 0 : 2),
  pickupArea: s.pickupArea,
  pickupAddress: s.pickupAddress,
  windowDays: String(s.windowDays),
  holdMinutes: String(s.holdMinutes),
  quoteDays: String(s.quoteDays),
});

/** @param {FormData} form @returns {SettingsDraft} */
export function settingsDraftFromForm(form) {
  const ids = form.getAll("slotId");
  const labels = form.getAll("slotLabel");
  const text = (/** @type {unknown} */ v, /** @type {number} */ max) =>
    typeof v === "string" ? v.trim().slice(0, max) : "";
  const rows = labels.map((label, i) => ({ id: text(ids[i], 20), label: text(label, 60) }));
  return {
    leadDays: field(form, "leadDays", 5),
    dailyCapacity: field(form, "dailyCapacity", 5),
    pickupWeekdays: form
      .getAll("weekday")
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
    slots: rows.filter((s) => s.id || s.label),
    blankRows: rows.filter((s) => !s.id && !s.label).length,
    plaquePrice: field(form, "plaquePrice", 20),
    pickupArea: field(form, "pickupArea", 100),
    pickupAddress: field(form, "pickupAddress", 400),
    windowDays: field(form, "windowDays", 5),
    holdMinutes: field(form, "holdMinutes", 5),
    quoteDays: field(form, "quoteDays", 5),
  };
}

/**
 * "Add another time" and the up and down buttons change the form without saving it.
 * @param {SettingsDraft} d @param {string} edit  "add", "up:2" or "down:0".
 * @returns {SettingsDraft | null}  null when `edit` isn't one of these.
 */
export function editDraft(d, edit) {
  if (edit === "add") return { ...d, blankRows: Math.min(MAX_BLANK_ROWS, d.blankRows + 1) };
  const move = /^(up|down):(\d{1,2})$/.exec(edit);
  if (!move) return null;
  const from = Number(move[2]);
  const to = move[1] === "up" ? from - 1 : from + 1;
  if (from >= d.slots.length || to < 0 || to >= d.slots.length) return d;
  const slots = [...d.slots];
  [slots[from], slots[to]] = [slots[to], slots[from]];
  return { ...d, slots };
}

/**
 * A collection time's code is what orders store, so Marina never types one. A new time gets a code made from its
 * label; an existing time keeps the code it has, however its label changes.
 * @param {string} label @param {Set<string>} taken
 */
function slotId(label, taken) {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 16) || "time";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** @param {string} value @param {keyof typeof BOUNDS} key */
const bounded = (value, key) => {
  const n = Number(value);
  const { min, max } = BOUNDS[key];
  return value !== "" && Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/** A free plaque is typed as 0; parseRm only reads positive amounts. */
const ZERO = /^\s*(rm)?\s*0+(\.0{1,2})?\s*$/i;

/**
 * Validate the draft and merge it over the stored settings, so fields the form doesn't show keep their values.
 * Every problem comes back at once, in the order the form shows them.
 * @param {SettingsDraft} d @param {Settings} current
 * @returns {{ ok: true, settings: Settings } | { ok: false, errors: FormError[] }}
 */
export function settingsFromDraft(d, current) {
  /** @type {FormError[]} */
  const errors = [];
  const need = (/** @type {string} */ name, /** @type {string} */ error) => void errors.push({ field: name, error });
  /** @param {keyof typeof BOUNDS} key @param {string} what */
  const number = (key, what) => {
    const n = bounded(d[key], key);
    if (n === null) need(key, `${what} is a whole number from ${BOUNDS[key].min} to ${BOUNDS[key].max}.`);
    return n;
  };

  const dailyCapacity = number("dailyCapacity", "Cakes a day");
  const leadDays = number("leadDays", "Days' notice");

  const live = d.slots.map((s, i) => ({ ...s, field: `slot-${i}` })).filter((s) => s.label);
  if (live.length === 0) need("slot-0", "Add at least one collection time.");
  /** @type {Map<string, string>} */
  const seen = new Map();
  const ids = new Set();
  for (const s of live) {
    if (s.id && (!SLOT_ID.test(s.id) || ids.has(s.id)))
      need(s.field, "Write each collection time the way customers should read it.");
    else if (s.label.length > 40) need(s.field, `Keep "${s.label}" under 40 characters.`);
    else if (seen.has(sameTime(s.label))) need(s.field, `"${s.label}" is listed twice. Change or clear one.`);
    seen.set(sameTime(s.label), s.field);
    ids.add(s.id);
  }

  const plaquePriceSen = ZERO.test(d.plaquePrice) ? 0 : parseRm(d.plaquePrice);
  if (!d.pickupArea) need("pickupArea", "Add the area customers see before paying.");
  else if (d.pickupArea.length > 80) need("pickupArea", "Keep the area under 80 characters.");
  if (d.pickupAddress.length > 300) need("pickupAddress", "Keep the address under 300 characters.");
  if (plaquePriceSen === null || plaquePriceSen > 100_000)
    need("plaquePrice", "Enter the plaque price, like 10 or 10.50. Use 0 to make it free.");

  const windowDays = number("windowDays", "Booking window");
  if (windowDays !== null && leadDays !== null && windowDays <= leadDays)
    need("windowDays", "The booking window has to be longer than the days' notice.");
  const holdMinutes = number("holdMinutes", "Checkout hold");
  const quoteDays = number("quoteDays", "Quote lasts");

  if (
    errors.length ||
    dailyCapacity === null ||
    leadDays === null ||
    windowDays === null ||
    holdMinutes === null ||
    quoteDays === null ||
    plaquePriceSen === null
  )
    return { ok: false, errors };

  const { slots, retiredSlots } = assignSlotIds(d.slots, current);
  return {
    ok: true,
    settings: parseSettings({
      ...current,
      leadDays,
      dailyCapacity,
      windowDays,
      holdMinutes,
      quoteDays,
      pickupWeekdays: [...new Set(d.pickupWeekdays)].sort(),
      slots,
      retiredSlots,
      plaquePriceSen,
      pickupArea: d.pickupArea,
      pickupAddress: d.pickupAddress,
    }),
  };
}

/**
 * Give new times a code, reusing the code of a removed time typed back in, and remember the times removed now.
 * @param {SlotRow[]} rows @param {Settings} current
 */
function assignSlotIds(rows, current) {
  const labelOf = new Map(current.slots.map((s) => [s.id, s.label]));
  const removed = rows
    .filter((s) => s.id && !s.label && labelOf.has(s.id))
    .map((s) => ({ id: s.id, label: labelOf.get(s.id) ?? "" }));
  const retired = [...removed, ...current.retiredSlots];
  const taken = new Set([...rows.map((s) => s.id), ...retired.map((s) => s.id)].filter(Boolean));
  /** @type {Set<string>} */
  const used = new Set();
  /** @type {Slot[]} */
  const slots = [];
  for (const row of rows) {
    if (!row.label) continue;
    if (row.id) {
      used.add(row.id);
      slots.push(row);
      continue;
    }
    const back = retired.find((r) => sameTime(r.label) === sameTime(row.label) && !used.has(r.id));
    const id = back?.id ?? slotId(row.label, taken);
    taken.add(id);
    used.add(id);
    slots.push({ id, label: row.label });
  }
  const retiredSlots = retired
    .filter((r, i) => !used.has(r.id) && retired.findIndex((o) => o.id === r.id) === i)
    .slice(0, MAX_RETIRED);
  return { slots, retiredSlots };
}

/**
 * What Marina should know about the settings as they stand: they're saved, but customers or orders feel them.
 * @param {Settings} s @param {SlotBookings} bookings
 * @returns {string[]}
 */
export function settingsNotices(s, bookings) {
  const notices = [];
  if (s.pickupWeekdays.length === 0)
    notices.push("No collection days are ticked, so customers can only book days you open in the Calendar.");
  if (s.dailyCapacity === 0 && s.pickupWeekdays.length > 0)
    notices.push("Cakes a day is 0, so customers can only book days you open in the Calendar.");
  if (!s.pickupAddress) notices.push("The full address is empty, so paid customers aren't told where to collect.");
  for (const b of bookings) {
    const now = s.slots.find((slot) => slot.id === b.slot);
    const booked = b.label ?? s.retiredSlots.find((r) => r.id === b.slot)?.label ?? b.slot;
    if (!now) {
      notices.push(
        `${count(b.orders, "upcoming order")} ${b.orders === 1 ? "is" : "are"} booked for ${booked}, a time you removed. They keep that time.`,
      );
    } else if (b.label !== null && sameTime(b.label) !== sameTime(now.label)) {
      notices.push(
        `${count(b.orders, "upcoming order")} ${b.orders === 1 ? "was" : "were"} booked for ${b.label}, now called ${now.label}. They keep ${b.label}.`,
      );
    }
  }
  return notices;
}

/** @param {FormError[]} errors */
const errorSummary = (errors) =>
  errors.length
    ? html`<div class="flash error setup-errors" role="alert"><p>${
        errors.length === 1 ? "One thing to fix before saving:" : `${errors.length} things to fix before saving:`
      }</p><ul>${errors.map((e) => html`<li><a href="#f-${e.field}">${e.error}</a></li>`)}</ul></div>`
    : "";

/** @param {boolean} open */
export const ordersSwitch = (open) =>
  html`<form method="post" action="/admin/settings/orders" class="card setup-switch${open ? "" : " paused"}">
  <input type="hidden" name="open" value="${open ? "0" : "1"}">
  <p class="setup-state">${
    open
      ? html`<strong>Taking orders.</strong> Customers can check out.`
      : html`<strong>Orders paused.</strong> The menu stays up, but nobody can check out.`
  }</p>
  <button class="btn${open ? " soft" : " primary"}">${open ? "Pause orders" : "Resume orders"}</button>
</form>`;

/**
 * @typedef {object} SettingsView
 * @property {SettingsDraft} draft
 * @property {boolean} ordersOpen
 * @property {string[]} notices
 * @property {Map<string, number>} upcoming  Upcoming orders per collection time.
 * @property {FormError[]} [errors]
 * @property {boolean} [unsaved]  The form came back from "Add another time" or a move.
 * @property {string} [edit]  That edit, so the box it added or the button that moved a time keeps her focus.
 */

/** @param {SettingsView} v */
export function settingsBody({ draft: d, ordersOpen, notices, upcoming, errors = [], unsaved, edit }) {
  const errorFor = (/** @type {string} */ name) => errors.find((e) => e.field === name);
  const advancedError = errors.some((e) => ["windowDays", "holdMinutes", "quoteDays"].includes(e.field ?? ""));
  const last = d.slots.length - 1;
  const slotRow = (/** @type {SlotRow} */ s, /** @type {number} */ i) => {
    const name = `slot-${i}`;
    const error = errorFor(name);
    const booked = s.id ? (upcoming.get(s.id) ?? 0) : 0;
    const label = s.label || `Time ${i + 1}`;
    // The time she moved is now at i: her focus follows it, onto the other arrow once it reaches an end.
    const movedUp = edit === `up:${i + 1}`;
    const movedDown = edit === `down:${i - 1}`;
    const focusUp = (movedUp && i > 0) || (movedDown && i === last);
    const focusDown = (movedDown && i < last) || (movedUp && i === 0);
    return html`<li class="setup-slot">
      <input type="hidden" name="slotId" value="${s.id}">
      <input type="text" name="slotLabel" id="f-${name}" maxlength="40" aria-label="Collection time ${i + 1}"${
        booked || error
          ? html` aria-describedby="${[booked ? `h-${name}` : "", error ? `e-${name}` : ""].filter(Boolean).join(" ")}"`
          : ""
      }${error ? html` aria-invalid="true" autofocus` : ""} placeholder="${s.id && !s.label ? "Removed. Type a time to keep it." : ""}" value="${s.label}">
      <span class="setup-moves">
        <button class="btn small soft" name="edit" value="up:${i}" formaction="/admin/settings#times" aria-label="Move ${label} earlier"${i === 0 ? html` disabled` : ""}${focusUp ? html` autofocus` : ""}>↑</button>
        <button class="btn small soft" name="edit" value="down:${i}" formaction="/admin/settings#times" aria-label="Move ${label} later"${i === last ? html` disabled` : ""}${focusDown ? html` autofocus` : ""}>↓</button>
      </span>
      ${booked ? html`<span class="hint" id="h-${name}">${count(booked, "upcoming order")} at this time.</span>` : ""}
      ${error ? html`<p class="field-error" id="e-${name}">${error.error}</p>` : ""}
    </li>`;
  };
  const blank = (/** @type {number} */ n) => {
    const i = d.slots.length + n;
    const name = `slot-${i}`;
    const error = errorFor(name);
    return html`<li class="setup-slot">
      <input type="hidden" name="slotId" value="">
      <input type="text" name="slotLabel" id="f-${name}" maxlength="40" aria-label="New collection time" placeholder="e.g. 6–8pm" value=""${
        error ? html` aria-invalid="true" aria-describedby="e-${name}" autofocus` : ""
      }${edit === "add" && !error && n === Math.max(1, d.blankRows) - 1 ? html` autofocus` : ""}>
      ${error ? html`<p class="field-error" id="e-${name}">${error.error}</p>` : ""}
    </li>`;
  };
  const number = (/** @type {{ label: string, name: keyof typeof BOUNDS, hint: string }} */ f) =>
    formField({
      label: f.label,
      name: f.name,
      cls: "narrow",
      hint: f.hint,
      error: errorFor(f.name),
      control: (a) =>
        html`<input type="number" min="${BOUNDS[f.name].min}" max="${BOUNDS[f.name].max}" inputmode="numeric" required${a} value="${d[f.name]}">`,
    });

  return html`<h1>Settings</h1>
${ordersSwitch(ordersOpen)}
${notices.map((n) => html`<p class="notice">${n}</p>`)}
${errorSummary(errors)}
<form method="post" action="/admin/settings" class="stack" novalidate data-guard${unsaved || errors.length ? raw(" data-dirty") : ""}>
  <button class="sr-only" tabindex="-1" aria-hidden="true">Save settings</button>
  <section class="card stack">
    <h2>How much you take on</h2>
    <div class="row top">
      ${number({ label: "Cakes a day", name: "dailyCapacity", hint: "Change a single day in the Calendar." })}
      ${number({ label: "Days' notice", name: "leadDays", hint: "The soonest a customer can collect." })}
    </div>
  </section>
  <section class="card stack">
    <h2>When customers collect</h2>
    <fieldset class="field"><legend>Days</legend>
      <div class="choices">${WEEK.map(
        ([n, label]) =>
          html`<label class="choice"><input type="checkbox" name="weekday" value="${n}"${d.pickupWeekdays.includes(n) ? html` checked` : ""}> <span>${label}</span></label>`,
      )}</div>
    </fieldset>
    <fieldset class="field" id="times"><legend>Times</legend>
      <p class="hint">Written the way customers read them, in the order of the day. Clear a box to remove that time.</p>
      <ol class="setup-slots">${d.slots.map(slotRow)}${Array.from({ length: Math.max(1, d.blankRows) }, (_, n) => blank(n))}</ol>
      <button class="btn small soft setup-add" name="edit" value="add" formaction="/admin/settings#times">Add another time</button>
    </fieldset>
  </section>
  <section class="card stack">
    <h2>Where customers collect</h2>
    ${formField({
      label: "Area",
      name: "pickupArea",
      hint: "Shown before paying.",
      error: errorFor("pickupArea"),
      control: (a) => html`<input type="text" maxlength="80" required${a} value="${d.pickupArea}">`,
    })}
    ${formField({
      label: "Full address",
      name: "pickupAddress",
      hint: "Sent only once the customer has paid.",
      error: errorFor("pickupAddress"),
      control: (a) => html`<textarea rows="3" maxlength="300"${a}>${d.pickupAddress}</textarea>`,
    })}
  </section>
  <section class="card stack">
    <h2>Chocolate plaque</h2>
    ${formField({
      label: "Price",
      name: "plaquePrice",
      cls: "narrow",
      hint: "Use 0 to make it free.",
      error: errorFor("plaquePrice"),
      control: (a) => moneyInput(a, d.plaquePrice),
    })}
  </section>
  <details class="card fold"${advancedError ? html` open` : ""}>
    <summary>Advanced</summary>
    <div class="stack">
    ${number({ label: "Booking window, in days", name: "windowDays", hint: "How far ahead customers can book." })}
    ${number({
      label: "Checkout hold, in minutes",
      name: "holdMinutes",
      hint: "How long an unpaid checkout keeps its cakes counted against the day.",
    })}
    ${number({ label: "Quote lasts, in days", name: "quoteDays", hint: "How long a custom-cake quote stays payable." })}
    </div>
  </details>
  <div class="save-bar">${unsaved ? html`<p>Not saved yet.</p>` : ""}<button class="btn primary big">Save settings</button></div>
</form>`;
}

/** @param {Ctx} c @param {Settings} settings @param {{ draft: SettingsDraft, errors?: FormError[], unsaved?: boolean, edit?: string }} v @param {ResponseInit} [init] */
async function settingsPage(c, settings, v, init) {
  const bookings = await slotBookings(c.env.DB, todayInMalaysia(c.now), c.now);
  /** @type {Map<string, number>} */
  const upcoming = new Map();
  for (const b of bookings) upcoming.set(b.slot, (upcoming.get(b.slot) ?? 0) + b.orders);
  return adminPage(
    {
      title: "Settings",
      section: "settings",
      url: c.url,
      badges: c.badges,
      body: settingsBody({
        ...v,
        ordersOpen: settings.ordersOpen,
        notices: settingsNotices(settings, bookings),
        upcoming,
      }),
    },
    init,
  );
}

/** @param {Ctx} c */
async function show(c) {
  const settings = await getSettings(c.env.DB);
  return settingsPage(c, settings, { draft: settingsDraft(settings) });
}

/** @param {Ctx} c */
async function save(c) {
  const draft = settingsDraftFromForm(c.form);
  const current = await getSettings(c.env.DB);
  const edited = editDraft(draft, field(c.form, "edit", 10));
  if (edited) return settingsPage(c, current, { draft: edited, unsaved: true, edit: field(c.form, "edit", 10) });
  const parsed = settingsFromDraft(draft, current);
  if (!parsed.ok) return settingsPage(c, current, { draft, errors: parsed.errors }, { status: 400 });
  await saveSettings(c.env.DB, parsed.settings);
  return redirect(withFlash("/admin/settings", "saved"));
}

/** Pause or resume checkout in one tap, apart from the long form. @param {Ctx} c */
async function setOrdersOpen(c) {
  const open = field(c.form, "open", 1) === "1";
  const current = await getSettings(c.env.DB);
  await saveSettings(c.env.DB, { ...current, ordersOpen: open });
  return redirect(withFlash("/admin/settings", open ? "orders_resumed" : "orders_paused"));
}

/** @type {Route[]} */
export const settingsRoutes = [
  { method: "GET", path: /^\/admin\/settings$/, handle: show },
  { method: "POST", path: /^\/admin\/settings$/, handle: save },
  { method: "POST", path: /^\/admin\/settings\/orders$/, handle: setOrdersOpen },
];
