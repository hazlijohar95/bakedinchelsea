// @ts-check
// Shop settings: taking orders, lead time, capacity, collection days and times, plaque price and where to collect.

import { getSettings, saveSettings } from "../db.js";
import { parseRm } from "../domain/money.js";
import { parseSettings } from "../domain/settings.js";
import { field, html, redirect } from "../http.js";
import { adminPage, withFlash } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("../domain/settings.js").Slot} Slot */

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

/** @param {FormData} form @returns {SettingsDraft} */
export function settingsDraftFromForm(form) {
  const ids = form.getAll("slotId");
  const labels = form.getAll("slotLabel");
  const text = (/** @type {FormDataEntryValue | undefined} */ v) =>
    typeof v === "string" ? v.trim().slice(0, 60) : "";
  return {
    ordersOpen: form.get("ordersOpen") === "on",
    leadDays: field(form, "leadDays", 5),
    dailyCapacity: field(form, "dailyCapacity", 5),
    pickupWeekdays: form
      .getAll("weekday")
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
    slots: ids.map((id, i) => ({ id: text(id), label: text(labels[i]) })).filter((s) => s.id || s.label),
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
 * @returns {{ ok: true, settings: Settings } | { ok: false, error: string }}
 */
export function settingsFromDraft(d, current) {
  const leadDays = wholeNumber(d.leadDays, 30);
  if (leadDays === null) return { ok: false, error: "Days' notice is a whole number from 0 to 30." };
  const dailyCapacity = wholeNumber(d.dailyCapacity, 100);
  if (dailyCapacity === null) return { ok: false, error: "Cakes per day is a whole number from 0 to 100." };
  if (d.slots.length === 0) return { ok: false, error: "Add at least one collection time." };
  for (const slot of d.slots) {
    if (!slot.id || !slot.label) return { ok: false, error: "Each collection time needs a short code and a label." };
    if (!SLOT_ID.test(slot.id))
      return { ok: false, error: `Use letters, numbers and dashes for the code "${slot.id}".` };
    if (slot.label.length > 40) return { ok: false, error: `Keep "${slot.label}" under 40 characters.` };
  }
  if (new Set(d.slots.map((s) => s.id)).size !== d.slots.length) {
    return { ok: false, error: "Two collection times share a code." };
  }
  const plaquePriceSen = /^\s*(rm)?\s*0*(\.0*)?\s*$/i.test(d.plaquePrice) ? 0 : parseRm(d.plaquePrice);
  if (plaquePriceSen === null || plaquePriceSen > 100_000)
    return { ok: false, error: "Plaque price should be like 10 or 10.50." };
  if (!d.pickupArea) return { ok: false, error: "Add the pickup area customers see before paying." };
  if (d.pickupArea.length > 80) return { ok: false, error: "Keep the pickup area under 80 characters." };
  if (d.pickupAddress.length > 300) return { ok: false, error: "Keep the address under 300 characters." };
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

/** @param {SettingsDraft} d */
export function settingsBody(d) {
  const rows = [...d.slots, ...Array.from({ length: BLANK_SLOTS }, () => ({ id: "", label: "" }))];
  return html`<h1>Settings</h1>
<form method="post" action="/admin/settings" class="stack">
  <section class="card stack">
    <label class="toggle big"><input type="checkbox" name="ordersOpen"${d.ordersOpen ? html` checked` : ""}>
      <span>Taking orders <span class="muted">Turn off to pause checkout. The menu stays up.</span></span></label>
  </section>
  <section class="card stack">
    <h2>Capacity</h2>
    <div class="row">
      <label class="field narrow"><span>Days' notice</span>
        <input type="number" name="leadDays" min="0" max="30" inputmode="numeric" required value="${d.leadDays}"></label>
      <label class="field narrow"><span>Cakes per day</span>
        <input type="number" name="dailyCapacity" min="0" max="100" inputmode="numeric" required value="${d.dailyCapacity}"></label>
    </div>
    <fieldset class="field"><legend>Collection days</legend>
      <div class="choices days-of-week">${WEEK.map(
        ([n, label]) =>
          html`<label class="choice"><input type="checkbox" name="weekday" value="${n}"${d.pickupWeekdays.includes(n) ? html` checked` : ""}> <span>${label}</span></label>`,
      )}</div>
    </fieldset>
  </section>
  <section class="card stack">
    <h2>Collection times</h2>
    <p class="muted">Clear both boxes to remove a time. The code is saved on orders, so change only the label of a time that has bookings.</p>
    <div class="slots">
      <span class="slot-head">Code</span><span class="slot-head">Label</span>
      ${rows.map(
        (
          s,
        ) => html`<input type="text" name="slotId" maxlength="20" autocapitalize="off" spellcheck="false" aria-label="Code" value="${s.id}">
      <input type="text" name="slotLabel" maxlength="40" aria-label="Label" value="${s.label}">`,
      )}
    </div>
  </section>
  <section class="card stack">
    <h2>Plaque and pickup</h2>
    <label class="field narrow"><span>Plaque price in RM</span>
      <input type="text" name="plaquePrice" inputmode="decimal" value="${d.plaquePrice}"></label>
    <label class="field"><span>Pickup area <span class="muted">(shown before paying)</span></span>
      <input type="text" name="pickupArea" maxlength="80" required value="${d.pickupArea}"></label>
    <label class="field"><span>Full pickup address <span class="muted">(sent once paid)</span></span>
      <textarea name="pickupAddress" rows="3" maxlength="300">${d.pickupAddress}</textarea></label>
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
      { title: "Settings", section: "settings", url: c.url, error: parsed.error, body: settingsBody(draft) },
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
