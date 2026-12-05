// @ts-check
// Shop rules Marina edits in the admin. Stored as one JSON value; parsed here so a bad edit falls back instead of breaking checkout.

/**
 * @typedef {object} Slot
 * @property {string} id
 * @property {string} label  "11am–1pm"
 *
 * @typedef {object} Settings
 * @property {boolean} ordersOpen  Off pauses checkout without hiding the menu.
 * @property {number} leadDays  Earliest collection is today plus this many days, in Malaysia time.
 * @property {number} windowDays  How far ahead customers can book.
 * @property {number} dailyCapacity  Cakes Marina can bake for one collection day.
 * @property {number[]} pickupWeekdays  0 is Sunday.
 * @property {Slot[]} slots
 * @property {number} plaquePriceSen  Chocolate plaque with a message.
 * @property {number} holdMinutes  How long an unpaid checkout keeps its cakes counted against the day.
 * @property {number} quoteDays  How long a custom-cake quote stays payable.
 * @property {string} pickupAddress  Sent once an order is paid.
 * @property {string} pickupArea  Shown before paying: "Bangsar, Kuala Lumpur".
 */

/** @type {Settings} */
export const DEFAULT_SETTINGS = {
  ordersOpen: true,
  leadDays: 3,
  windowDays: 45,
  dailyCapacity: 6,
  pickupWeekdays: [3, 4, 5, 6, 0],
  slots: [
    { id: "11-13", label: "11am–1pm" },
    { id: "14-16", label: "2–4pm" },
    { id: "16-18", label: "4–6pm" },
  ],
  plaquePriceSen: 1000,
  holdMinutes: 20,
  quoteDays: 3,
  pickupAddress: "",
  pickupArea: "Kuala Lumpur",
};

const int = (/** @type {unknown} */ v, /** @type {number} */ min, /** @type {number} */ max) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined;

const str = (/** @type {unknown} */ v, /** @type {number} */ max) =>
  typeof v === "string" && v.length <= max ? v.trim() : undefined;

/**
 * Merge stored JSON over the defaults, keeping only well-formed fields.
 * @param {unknown} raw
 * @returns {Settings}
 */
export function parseSettings(raw) {
  /** @type {Record<string, unknown>} */
  const r = raw !== null && typeof raw === "object" ? /** @type {Record<string, unknown>} */ (raw) : {};
  const d = DEFAULT_SETTINGS;
  const weekdays = Array.isArray(r.pickupWeekdays)
    ? [...new Set(r.pickupWeekdays.filter((n) => int(n, 0, 6) !== undefined))]
    : undefined;
  const slots = Array.isArray(r.slots)
    ? r.slots
        .map((s) => (s !== null && typeof s === "object" ? /** @type {Record<string, unknown>} */ (s) : {}))
        .map((s) => ({ id: str(s.id, 20), label: str(s.label, 40) }))
        .filter((s) => s.id && s.label)
    : undefined;
  return {
    ordersOpen: typeof r.ordersOpen === "boolean" ? r.ordersOpen : d.ordersOpen,
    leadDays: int(r.leadDays, 0, 30) ?? d.leadDays,
    windowDays: int(r.windowDays, 7, 180) ?? d.windowDays,
    dailyCapacity: int(r.dailyCapacity, 0, 100) ?? d.dailyCapacity,
    pickupWeekdays: weekdays ?? d.pickupWeekdays,
    slots: slots?.length ? /** @type {Slot[]} */ (slots) : d.slots,
    plaquePriceSen: int(r.plaquePriceSen, 0, 100_000) ?? d.plaquePriceSen,
    holdMinutes: int(r.holdMinutes, 10, 240) ?? d.holdMinutes,
    quoteDays: int(r.quoteDays, 1, 30) ?? d.quoteDays,
    pickupAddress: str(r.pickupAddress, 300) ?? d.pickupAddress,
    pickupArea: str(r.pickupArea, 80) || d.pickupArea,
  };
}

/**
 * The collection time an order shows: the label it was booked with, else today's label for its slot, else the raw id.
 * @param {Settings} settings @param {{ pickupSlot: string, pickupSlotLabel: string | null }} order
 */
export const slotText = (settings, order) =>
  order.pickupSlotLabel ?? settings.slots.find((s) => s.id === order.pickupSlot)?.label ?? order.pickupSlot;
