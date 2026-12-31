// @ts-check
// Shop settings: taking orders, lead time, capacity, collection days and times, plaque price and where to collect.
// Loaders and actions for the admin app (app/routes/_shell/settings.tsx), and the draft rules its form shares.

import { slotBookings } from "../db/calendar.js";
import { getSettings, saveSettings } from "../db/settings.js";
import { websiteNow } from "../db/website.js";
import { todayInMalaysia } from "../domain/dates.js";
import { parseRm } from "../domain/money.js";
import { BOUNDS, parseSettings, sameTime } from "../domain/settings.js";
import { field } from "../http.js";
import { count, withFlash } from "./ui.js";

/** @typedef {import("./app.js").AdminCtx} AdminCtx */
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
 * @property {string} receiptDetails
 * @property {string} windowDays
 * @property {string} holdMinutes
 * @property {string} quoteDays
 */

/** Monday first, the way a week reads in Malaysia. 0 is Sunday. @type {[number, string][]} */
export const WEEK = [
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
  receiptDetails: s.receiptDetails,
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
    receiptDetails: field(form, "receiptDetails", 400),
    windowDays: field(form, "windowDays", 5),
    holdMinutes: field(form, "holdMinutes", 5),
    quoteDays: field(form, "quoteDays", 5),
  };
}

/**
 * "Add another time" and a time's up, down and Remove buttons change the form without saving it. A removed time keeps
 * its empty row until the save, as when she clears the box, so typing in it brings the time back.
 * @template {{ slots: SlotRow[], blankRows: number }} D
 * @param {D} d @param {string} edit  "add", "up:2", "down:0" or "remove:1".
 * @returns {D | null}  null when `edit` isn't one of these.
 */
export function editDraft(d, edit) {
  if (edit === "add") return { ...d, blankRows: Math.min(MAX_BLANK_ROWS, d.blankRows + 1) };
  const removed = /^remove:(\d{1,2})$/.exec(edit);
  if (removed) {
    const at = Number(removed[1]);
    return { ...d, slots: d.slots.flatMap((s, i) => (i !== at ? [s] : s.id ? [{ ...s, label: "" }] : [])) };
  }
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
  if (d.receiptDetails.length > 300) need("receiptDetails", "Keep the receipt details under 300 characters.");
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
      receiptDetails: d.receiptDetails,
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

/**
 * A rejected save: the first problem, as every action answers, and the whole list, which the page shows at once.
 * @typedef {{ error: string, field?: string, errors: FormError[] }} SettingsError
 */

/**
 * The settings page: the form as stored, whether orders are open, what to warn about, and how many upcoming orders
 * each collection time has.
 * @param {AdminCtx} c
 */
export async function loadSettings(c) {
  const [settings, site, bookings] = await Promise.all([
    getSettings(c.env.DB),
    websiteNow(c.env.DB, c.now),
    slotBookings(c.env.DB, todayInMalaysia(c.now), c.now),
  ]);
  /** @type {Record<string, number>} */
  const upcoming = {};
  for (const b of bookings) upcoming[b.slot] = (upcoming[b.slot] ?? 0) + b.orders;
  return {
    draft: settingsDraft(settings),
    ordersOpen: settings.ordersOpen,
    cakeOrders: settings.cakeOrders,
    /** What she chose, and the pop-up that shows: null while none is published, when visitors get the whole shop. */
    website: { shows: settings.website, popup: site.popup?.title ?? null },
    notices: settingsNotices(settings, bookings),
    upcoming,
  };
}

const STALE =
  "Settings have changed since you opened this page, so nothing was saved. Reload it to see them as they are now, then make your change again.";

/** The long form as stored, to tell a save over it from one over an older page. @param {SettingsDraft} d */
export const settingsVersion = (d) => JSON.stringify(d);

/**
 * Save the long form. Taking orders isn't in it, so a save leaves that as it is. The form's `base` is the version she
 * was editing, and a save over a newer one is refused, unless that one says the same: her own save, sent again because
 * its answer was lost.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string } | SettingsError>}
 */
export async function saveSettingsForm(c, form) {
  const current = await getSettings(c.env.DB);
  const parsed = settingsFromDraft(settingsDraftFromForm(form), current);
  if (!parsed.ok) return { ...parsed.errors[0], errors: parsed.errors };
  const base = form.get("base");
  const now = settingsVersion(settingsDraft(current));
  if (base && base !== now && settingsVersion(settingsDraft(parsed.settings)) !== now)
    return { error: STALE, errors: [] };
  await saveSettings(c.env.DB, parsed.settings);
  return { to: withFlash("/admin/settings", "saved") };
}

/**
 * Pause or resume checkout in one tap, apart from the long form.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string }>}
 */
export async function setOrdersOpen(c, form) {
  const open = field(form, "open", 1) === "1";
  const current = await getSettings(c.env.DB);
  await saveSettings(c.env.DB, { ...current, ordersOpen: open });
  return { to: withFlash("/admin/settings", open ? "orders_resumed" : "orders_paused") };
}

/**
 * Open whole-cake orders, or put them back to "opening soon". Pop-up slices sell either way.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string }>}
 */
export async function setCakeOrders(c, form) {
  const cakeOrders = field(form, "cakes", 4) === "open" ? "open" : "soon";
  const current = await getSettings(c.env.DB);
  await saveSettings(c.env.DB, { ...current, cakeOrders });
  return { to: withFlash("/admin/settings", cakeOrders === "open" ? "cakes_open" : "cakes_soon") };
}

/**
 * Show visitors the whole shop, or just the current pop-up with the shop put away (worker/website.js).
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string } | FormError>}
 */
export async function setWebsite(c, form) {
  const website = field(form, "website", 5) === "popup" ? "popup" : "shop";
  const [current, site] = await Promise.all([getSettings(c.env.DB), websiteNow(c.env.DB, c.now)]);
  if (website === "popup" && !site.popup) return { error: "Publish a pop-up first, so there's something to show." };
  await saveSettings(c.env.DB, { ...current, website });
  return { to: withFlash("/admin/settings", website === "popup" ? "website_popup" : "website_shop") };
}
