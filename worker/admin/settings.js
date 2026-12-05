// @ts-check
// Shop settings: taking orders, lead time, capacity, collection days and times, plaque price and where to collect.

import { getSettings, saveSettings } from "../db.js";
import { parseRm } from "../domain/money.js";
import { parseSettings } from "../domain/settings.js";
import { field, html, redirect } from "../http.js";
import { adminPage, fieldError, formField, moneyInput, withFlash } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("../domain/settings.js").Slot} Slot */
/** @typedef {import("./ui.js").FormError} FormError */

/**
 * The form as typed.
 * @typedef {object} SettingsDraft
 * @property {boolean} ordersOpen
 * @property {string} leadDays
 * @property {string} dailyCapacity
 * @property {number[]} pickupWeekdays
 * @property {Slot[]} slots
 * @property {string} plaquePrice  Ringgit.
 * @property {string} pickupArea
 * @property {string} pickupAddress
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
const BLANK_SLOTS = 2;

/** @param {Settings} s @returns {SettingsDraft} */
export const settingsDraft = (s) => ({
  ordersOpen: s.ordersOpen,
  leadDays: String(s.leadDays),
  dailyCapacity: String(s.dailyCapacity),
  pickupWeekdays: s.pickupWeekdays,
  slots: s.slots,
  plaquePrice: (s.plaquePriceSen / 100).toFixed(s.plaquePriceSen % 100 === 0 ? 0 : 2),
  pickupArea: s.pickupArea,
  pickupAddress: s.pickupAddress,
});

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

/** @param {FormData} form @returns {SettingsDraft} */
export function settingsDraftFromForm(form) {
  const ids = form.getAll("slotId");
  const labels = form.getAll("slotLabel");
  const text = (/** @type {FormDataEntryValue | undefined} */ v) =>
    typeof v === "string" ? v.trim().slice(0, 60) : "";
  // A row with its label cleared is a time removed.
  const rows = labels.map((label, i) => ({ id: text(ids[i]), label: text(label) })).filter((s) => s.label);
  const taken = new Set(rows.map((s) => s.id).filter(Boolean));
  const slots = rows.map((s) => {
    if (s.id) return s;
    const id = slotId(s.label, taken);
    taken.add(id);
    return { id, label: s.label };
  });
  return {
    ordersOpen: form.get("ordersOpen") === "on",
    leadDays: field(form, "leadDays", 5),
    dailyCapacity: field(form, "dailyCapacity", 5),
    pickupWeekdays: form
      .getAll("weekday")
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
    slots,
    plaquePrice: field(form, "plaquePrice", 20),
    pickupArea: field(form, "pickupArea", 100),
    pickupAddress: field(form, "pickupAddress", 400),
  };
}

/** @param {string} value @param {number} max */
const wholeNumber = (value, max) => {
  const n = Number(value);
  return value !== "" && Number.isInteger(n) && n >= 0 && n <= max ? n : null;
};

/**
 * Validate the draft and merge it over the stored settings, so fields the form doesn't show keep their values.
 * @param {SettingsDraft} d @param {Settings} current
 * @returns {{ ok: true, settings: Settings } | { ok: false, error: string, field: string }}
 */
export function settingsFromDraft(d, current) {
  const leadDays = wholeNumber(d.leadDays, 30);
  if (leadDays === null) return { ok: false, field: "leadDays", error: "Days' notice is a whole number from 0 to 30." };
  const dailyCapacity = wholeNumber(d.dailyCapacity, 100);
  if (dailyCapacity === null)
    return { ok: false, field: "dailyCapacity", error: "Cakes a day is a whole number from 0 to 100." };
  if (d.slots.length === 0) return { ok: false, field: "slots", error: "Add at least one collection time." };
  for (const slot of d.slots) {
    if (!slot.id || !slot.label || !SLOT_ID.test(slot.id))
      return { ok: false, field: "slots", error: "Write each collection time the way customers should read it." };
    if (slot.label.length > 40)
      return { ok: false, field: "slots", error: `Keep "${slot.label}" under 40 characters.` };
  }
  if (new Set(d.slots.map((s) => s.id)).size !== d.slots.length) {
    return { ok: false, field: "slots", error: "Two collection times are the same. Change one of them." };
  }
  const plaquePriceSen = /^\s*(rm)?\s*0*(\.0*)?\s*$/i.test(d.plaquePrice) ? 0 : parseRm(d.plaquePrice);
  if (plaquePriceSen === null || plaquePriceSen > 100_000)
    return { ok: false, field: "plaquePrice", error: "Enter the plaque price, like 10 or 10.50." };
  if (!d.pickupArea) return { ok: false, field: "pickupArea", error: "Add the area customers see before paying." };
  if (d.pickupArea.length > 80) return { ok: false, field: "pickupArea", error: "Keep the area under 80 characters." };
  if (d.pickupAddress.length > 300)
    return { ok: false, field: "pickupAddress", error: "Keep the address under 300 characters." };
  return {
    ok: true,
    settings: parseSettings({
      ...current,
      ordersOpen: d.ordersOpen,
      leadDays,
      dailyCapacity,
      pickupWeekdays: [...new Set(d.pickupWeekdays)].sort(),
      slots: d.slots,
      plaquePriceSen,
      pickupArea: d.pickupArea,
      pickupAddress: d.pickupAddress,
    }),
  };
}

/** @param {SettingsDraft} d @param {FormError} [error] */
export function settingsBody(d, error) {
  const rows = [...d.slots, ...Array.from({ length: BLANK_SLOTS }, () => ({ id: "", label: "" }))];
  const slotsError = error?.field === "slots";
  return html`<h1>Settings</h1>
<form method="post" action="/admin/settings" class="stack">
  <section class="card">
    <label class="toggle big"><input type="checkbox" name="ordersOpen"${d.ordersOpen ? html` checked` : ""}>
      <span>Taking orders <span class="hint">Turn off to pause checkout. The menu stays up.</span></span></label>
  </section>
  <section class="card stack">
    <h2>How much you take on</h2>
    <div class="row top">
      ${formField({
        label: "Cakes a day",
        name: "dailyCapacity",
        cls: "narrow",
        hint: "Change a single day in the Calendar.",
        error,
        control: (a) =>
          html`<input type="number" min="0" max="100" inputmode="numeric" required${a} value="${d.dailyCapacity}">`,
      })}
      ${formField({
        label: "Days' notice",
        name: "leadDays",
        cls: "narrow",
        hint: "The soonest a customer can collect.",
        error,
        control: (a) =>
          html`<input type="number" min="0" max="30" inputmode="numeric" required${a} value="${d.leadDays}">`,
      })}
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
    <fieldset class="field" id="f-slots"${slotsError ? html` aria-describedby="e-slots"` : ""}><legend>Times</legend>
      <p class="hint">Written the way customers read them. Clear a box to remove that time; the empty boxes add new ones.</p>
      <div class="slots">${rows.map(
        (s, i) => html`<input type="hidden" name="slotId" value="${s.id}">
        <input type="text" name="slotLabel" maxlength="40" aria-label="${s.id ? `Collection time ${i + 1}` : "New collection time"}" placeholder="${s.id ? "" : "6–8pm"}" value="${s.label}">`,
      )}</div>
      ${fieldError(error, "slots")}
    </fieldset>
  </section>
  <section class="card stack">
    <h2>Where customers collect</h2>
    ${formField({
      label: "Area",
      name: "pickupArea",
      hint: "Shown before paying.",
      error,
      control: (a) => html`<input type="text" maxlength="80" required${a} value="${d.pickupArea}">`,
    })}
    ${formField({
      label: "Full address",
      name: "pickupAddress",
      hint: "Sent only once the customer has paid.",
      error,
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
      error,
      control: (a) => moneyInput(a, d.plaquePrice),
    })}
  </section>
  <button class="btn primary big">Save settings</button>
</form>`;
}

/** @param {Ctx} c */
async function show(c) {
  const settings = await getSettings(c.env.DB);
  return adminPage({ title: "Settings", section: "settings", url: c.url, body: settingsBody(settingsDraft(settings)) });
}

/** @param {Ctx} c */
async function save(c) {
  const draft = settingsDraftFromForm(c.form);
  const parsed = settingsFromDraft(draft, await getSettings(c.env.DB));
  if (!parsed.ok) {
    return adminPage(
      { title: "Settings", section: "settings", url: c.url, error: parsed, body: settingsBody(draft, parsed) },
      { status: 400 },
    );
  }
  await saveSettings(c.env.DB, parsed.settings);
  return redirect(withFlash("/admin/settings", "saved"));
}

/** @type {Route[]} */
export const settingsRoutes = [
  { method: "GET", path: /^\/admin\/settings$/, handle: show },
  { method: "POST", path: /^\/admin\/settings$/, handle: save },
];
