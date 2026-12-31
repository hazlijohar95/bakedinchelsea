// @ts-check
// Shop rules Marina edits in the admin. Stored as one JSON value; parsed here so a bad edit falls back instead of breaking checkout.

/**
 * @typedef {object} Slot
 * @property {string} id
 * @property {string} label  "11am–1pm"
 *
 * @typedef {object} Settings
 * @property {boolean} ordersOpen  Off pauses every checkout, cakes and pop-up slices, without hiding the menu.
 * @property {"soon" | "open"} cakeOrders  "soon": customers can do everything up to paying for a whole cake, and Pay
 *   says orders open soon. Pop-up slices aren't affected.
 * @property {"shop" | "popup"} website  "popup": visitors see only the current pop-up, and the cakes, custom cakes and
 *   box are put away (worker/website.js).
 * @property {number} leadDays  Earliest collection is today plus this many days, in Malaysia time.
 * @property {number} windowDays  How far ahead customers can book.
 * @property {number} dailyCapacity  Cakes Marina can bake for one collection day.
 * @property {number[]} pickupWeekdays  0 is Sunday.
 * @property {Slot[]} slots  In the order customers see them, which is also the order of the day.
 * @property {Slot[]} retiredSlots  Times Marina removed. Retyping one brings back its id, so its orders still match it.
 * @property {number} plaquePriceSen  Chocolate plaque with a message.
 * @property {number} holdMinutes  How long an unpaid checkout keeps its cakes counted against the day.
 * @property {number} quoteDays  How long a custom-cake quote stays payable, unless its collection day comes first.
 * @property {string} pickupAddress  Sent once an order is paid.
 * @property {string} pickupArea  Shown before paying: "Bangsar, Kuala Lumpur".
 * @property {string} receiptDetails  The business as receipts name it, such as its registered name and number. "" shows
 *   only "Baked in Chelsea".
 * @property {import("../../site/js/shop/points.js").PointsRules} points  Loyalty points (docs/points.md).
 */

/** @type {Settings} */
export const DEFAULT_SETTINGS = {
  ordersOpen: true,
  // Until Marina opens them, so a shop that has never been told otherwise takes no money by accident.
  cakeOrders: "soon",
  website: "shop",
  leadDays: 3,
  windowDays: 45,
  dailyCapacity: 6,
  pickupWeekdays: [3, 4, 5, 6, 0],
  slots: [
    { id: "11-13", label: "11am–1pm" },
    { id: "14-16", label: "2–4pm" },
    { id: "16-18", label: "4–6pm" },
  ],
  retiredSlots: [],
  plaquePriceSen: 1000,
  holdMinutes: 20,
  quoteDays: 3,
  pickupAddress: "",
  pickupArea: "Kuala Lumpur",
  receiptDetails: "",
  points: {
    on: false,
    // One point for every RM1: 5% back.
    perTen: 10,
    // points_last_until() in postgres/0006_points.sql falls back to the same number.
    expiryMonths: 12,
    maxPercent: 50,
    minOrderSen: 0,
    doubleDays: [],
    doubleCakes: [],
    doubleBirthday: true,
  },
};

/** The range each number may take. The admin form checks the same bounds, so a save is never silently swapped for a default. */
export const BOUNDS = {
  leadDays: { min: 0, max: 30 },
  windowDays: { min: 7, max: 180 },
  dailyCapacity: { min: 0, max: 100 },
  holdMinutes: { min: 10, max: 240 },
  quoteDays: { min: 1, max: 30 },
};

/** The same for the points rules. Something is always left to pay, so an order still goes through CHIP. */
export const POINTS_BOUNDS = {
  perTen: { min: 1, max: 40 },
  expiryMonths: { min: 0, max: 60 },
  maxPercent: { min: 5, max: 90 },
  minOrderSen: { min: 0, max: 1_000_000 },
};

const int = (/** @type {unknown} */ v, /** @type {number} */ min, /** @type {number} */ max) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined;

const str = (/** @type {unknown} */ v, /** @type {number} */ max) =>
  typeof v === "string" && v.length <= max ? v.trim() : undefined;

/** @param {unknown} raw @returns {number[] | undefined} */
const weekdayList = (raw) =>
  Array.isArray(raw) ? [...new Set(raw.filter((n) => int(n, 0, 6) !== undefined))] : undefined;

/** @param {unknown} raw @returns {Settings["points"]} */
function parsePoints(raw) {
  /** @type {Record<string, unknown>} */
  const r = raw !== null && typeof raw === "object" ? /** @type {Record<string, unknown>} */ (raw) : {};
  const d = DEFAULT_SETTINGS.points;
  const bound = (/** @type {keyof typeof POINTS_BOUNDS} */ key) =>
    int(r[key], POINTS_BOUNDS[key].min, POINTS_BOUNDS[key].max) ?? d[key];
  return {
    on: r.on === true,
    perTen: bound("perTen"),
    expiryMonths: bound("expiryMonths"),
    maxPercent: bound("maxPercent"),
    minOrderSen: bound("minOrderSen"),
    doubleDays: weekdayList(r.doubleDays) ?? d.doubleDays,
    doubleCakes: Array.isArray(r.doubleCakes)
      ? [...new Set(r.doubleCakes.filter((s) => typeof s === "string" && s !== ""))]
      : d.doubleCakes,
    doubleBirthday: typeof r.doubleBirthday === "boolean" ? r.doubleBirthday : d.doubleBirthday,
  };
}

/** @param {unknown} raw @returns {Slot[] | undefined} */
const slotList = (raw) =>
  Array.isArray(raw)
    ? raw
        .map((s) => (s !== null && typeof s === "object" ? /** @type {Record<string, unknown>} */ (s) : {}))
        .map((s) => ({ id: str(s.id, 20) ?? "", label: str(s.label, 40) ?? "" }))
        .filter((s) => s.id && s.label)
    : undefined;

/**
 * Two labels name the same time when they differ only in case, spacing or which dash was typed: "6–8pm", "6 - 8 PM".
 * @param {string} label
 */
export const sameTime = (label) =>
  label
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-");

/**
 * Merge stored JSON over the defaults, keeping only well-formed fields.
 * @param {unknown} raw
 * @returns {Settings}
 */
export function parseSettings(raw) {
  /** @type {Record<string, unknown>} */
  const r = raw !== null && typeof raw === "object" ? /** @type {Record<string, unknown>} */ (raw) : {};
  const d = DEFAULT_SETTINGS;
  const slots = slotList(r.slots);
  const bound = (/** @type {keyof typeof BOUNDS} */ key) => int(r[key], BOUNDS[key].min, BOUNDS[key].max) ?? d[key];
  return {
    ordersOpen: typeof r.ordersOpen === "boolean" ? r.ordersOpen : d.ordersOpen,
    cakeOrders: r.cakeOrders === "open" || r.cakeOrders === "soon" ? r.cakeOrders : d.cakeOrders,
    website: r.website === "popup" ? "popup" : "shop",
    leadDays: bound("leadDays"),
    windowDays: bound("windowDays"),
    dailyCapacity: bound("dailyCapacity"),
    pickupWeekdays: weekdayList(r.pickupWeekdays) ?? d.pickupWeekdays,
    slots: slots?.length ? slots : d.slots,
    retiredSlots: slotList(r.retiredSlots) ?? d.retiredSlots,
    plaquePriceSen: int(r.plaquePriceSen, 0, 100_000) ?? d.plaquePriceSen,
    holdMinutes: bound("holdMinutes"),
    quoteDays: bound("quoteDays"),
    pickupAddress: str(r.pickupAddress, 300) ?? d.pickupAddress,
    pickupArea: str(r.pickupArea, 80) || d.pickupArea,
    receiptDetails: str(r.receiptDetails, 300) ?? d.receiptDetails,
    points: parsePoints(r.points),
  };
}

/** "at least 3 days ahead", or "" when a cake can be collected the day it's ordered. @param {Settings} settings */
export const daysAhead = ({ leadDays }) =>
  leadDays ? `at least ${leadDays} day${leadDays === 1 ? "" : "s"} ahead` : "";

/**
 * The collection time an order shows: the label it was booked with, else today's label for its slot, else the raw id.
 * @param {Settings} settings @param {{ pickupSlot: string, pickupSlotLabel: string | null }} order
 */
export const slotText = (settings, order) =>
  order.pickupSlotLabel ?? settings.slots.find((s) => s.id === order.pickupSlot)?.label ?? order.pickupSlot;
