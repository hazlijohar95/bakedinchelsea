// @ts-check
// The coming weeks: how full each day is, closing or resizing a day, and the baking list Marina prints. The admin app
// draws them (app/routes/_shell/calendar/).

import { dayOverrides, loadByDay, setDayOverride } from "../db/calendar.js";
import { listOrders } from "../db/orders.js";
import { listPopups } from "../db/popups.js";
import { getSettings } from "../db/settings.js";
import { capacityOn } from "../domain/calendar.js";
import { addDays, isDate, todayInMalaysia, weekday } from "../domain/dates.js";
import { CONFIRMED } from "../domain/order.js";
import { eventDate } from "../domain/popup.js";
import { field } from "../http.js";
import { count, withFlash } from "./ui.js";

/** @typedef {import("./app.js").AdminCtx} AdminCtx */
/** @typedef {import("./app.js").ActionResult} ActionResult */
/** @typedef {import("../db/orders.js").Order} Order */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {{ capacity: number | null, note: string }} Override */

/** The calendar opens on four weeks, the stretch Marina plans in, and can show eight. */
export const WEEKS = { short: 4, long: 8 };
/** "Past week" reaches back this far, so yesterday's sheet is a tap away. */
const PAST_DAYS = 7;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Cakes still to make. Ready and collected cakes are baked; Today's Bake next uses the same rule. */
const TO_BAKE = /** @type {Status[]} */ (["paid", "baking"]);

/**
 * @typedef {object} CalendarDay
 * @property {string} date
 * @property {number} capacity
 * @property {number} booked  Cakes holding the day, unpaid holds included.
 * @property {number} unpaid  How many of them are still being paid for.
 * @property {"weekday" | "override" | null} closedBy
 * @property {Override | undefined} override
 */

/**
 * @param {Settings} settings @param {string} date @param {Override | undefined} override @param {number} booked
 * @param {number} [unpaid]
 * @returns {CalendarDay}
 */
export function calendarDay(settings, date, override, booked, unpaid = 0) {
  const capacity = capacityOn(settings, date, override?.capacity);
  const closedBy = capacity > 0 ? null : override?.capacity === 0 ? "override" : "weekday";
  return { date, capacity, booked, unpaid, closedBy, override };
}

/**
 * Cakes to bake per product and size, and every plaque to pipe. Only confirmed orders: unpaid ones may never come.
 * @param {ListedOrder[]} orders @param {Status[]} [statuses]  Which orders count; by default, cakes still to make.
 */
export function bakingList(orders, statuses = TO_BAKE) {
  const confirmed = orders.filter((o) => statuses.includes(o.status));
  /** @type {Map<string, { name: string, sizeLabel: string, qty: number }>} */
  const totals = new Map();
  /** @type {{ orderId: string, customer: string, pickupSlot: string, pickupSlotLabel: string | null, cake: string, sizeLabel: string, qty: number, message: string }[]} */
  const plaques = [];
  for (const order of confirmed) {
    for (const item of order.items) {
      const key = `${item.name}\u0000${item.sizeLabel}`;
      const row = totals.get(key) ?? { name: item.name, sizeLabel: item.sizeLabel, qty: 0 };
      row.qty += item.qty;
      totals.set(key, row);
      if (item.message) {
        plaques.push({
          orderId: order.id,
          customer: order.name,
          pickupSlot: order.pickupSlot,
          pickupSlotLabel: order.pickupSlotLabel,
          cake: item.name,
          sizeLabel: item.sizeLabel,
          qty: item.qty,
          message: item.message,
        });
      }
    }
  }
  const rows = [...totals.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.sizeLabel.localeCompare(b.sizeLabel),
  );
  return { rows, plaques, cakes: rows.reduce((n, r) => n + r.qty, 0) };
}

/** @param {CalendarDay} day */
export function dayStatus(day) {
  // Orders and Today count only what is paid, so the day says how much of its number isn't yet.
  const unpaid = day.unpaid ? `, ${day.unpaid} unpaid` : "";
  if (!day.closedBy)
    return day.booked > day.capacity
      ? `${day.booked} booked, takes ${day.capacity}${unpaid}`
      : `${day.booked} of ${day.capacity} cakes${unpaid}`;
  const why = day.closedBy === "override" ? day.override?.note : "";
  const booked = day.booked ? `, ${count(day.booked, "cake")} booked${unpaid}` : "";
  return `Closed${booked}${why ? `. ${why}` : ""}`;
}

/** A note that isn't already part of the status line. @param {CalendarDay} day */
const extraNote = (day) => (day.override?.note && day.closedBy !== "override" ? day.override.note : "");

/** The day's line: how full or why closed, then any note not already in it. @param {CalendarDay} day */
const statusLine = (day) => {
  const note = extraNote(day);
  return `${dayStatus(day)}${note ? `. ${note}` : ""}`;
};

/** @param {{ long: boolean, past: boolean }} view */
const calendarHref = ({ long, past }) => {
  const q = new URLSearchParams();
  if (long) q.set("weeks", String(WEEKS.long));
  if (past) q.set("past", "1");
  const s = q.toString();
  return `/admin/calendar${s ? `?${s}` : ""}`;
};

/** A pop-up on a day, so she doesn't fill a day she is out selling. @typedef {{ id: string, title: string, slices: number, draft: boolean }} DayPopup */

/**
 * The pop-ups on each day from `first` to `last`, drafts included and cancelled ones not.
 * @param {import("../env.js").Env["DB"]} db @param {string} first @param {string} last
 * @returns {Promise<Map<string, DayPopup[]>>}
 */
async function popupsByDay(db, first, last) {
  /** @type {Map<string, DayPopup[]>} */
  const days = new Map();
  for (const p of await listPopups(db, { statuses: ["draft", "published"], endedAfter: `${first}T00:00:00+08:00` })) {
    if (!p.startsAt) continue;
    const date = eventDate(p);
    if (date < first || date > last) continue;
    const slices = p.flavours.reduce((n, f) => n + f.stock, 0);
    days.set(date, [...(days.get(date) ?? []), { id: p.id, title: p.title, slices, draft: p.status === "draft" }]);
  }
  return days;
}

/**
 * A day on the calendar, with what its cell says.
 * @typedef {CalendarDay & { weekday: number, status: string, note: string, past: boolean, today: boolean, popups: DayPopup[] }} CalendarCell
 */

/**
 * The calendar: one list of days, from today (or a week back) to the end of the fourth or eighth week. A phone shows
 * it as rows; a wide screen lays the same list out as a month grid.
 * @param {AdminCtx} c @param {{ weeks?: string, past?: string }} query  The page's `?weeks=` and `?past=`.
 */
export async function loadCalendar(c, query) {
  const db = c.env.DB;
  const today = todayInMalaysia(c.now);
  const long = query.weeks === String(WEEKS.long);
  const past = query.past === "1";
  const first = past ? addDays(today, -PAST_DAYS) : today;
  // Whole weeks, so the grid's last row is complete.
  const sunday = addDays(today, (7 - weekday(today)) % 7);
  const last = addDays(sunday, ((long ? WEEKS.long : WEEKS.short) - 1) * 7);
  const [settings, overrides, booked, popups] = await Promise.all([
    getSettings(db),
    dayOverrides(db, first, last),
    loadByDay(db, first, last, c.now),
    popupsByDay(db, first, last),
  ]);
  const overrideOn = new Map(overrides.map((o) => [o.date, o]));
  /** @type {CalendarCell[]} */
  const days = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const held = booked.get(date);
    const day = calendarDay(settings, date, overrideOn.get(date), held?.booked ?? 0, held?.unpaid);
    days.push({
      ...day,
      weekday: weekday(date),
      status: statusLine(day),
      note: day.override?.note ?? "",
      past: date < today,
      today: date === today,
      popups: popups.get(date) ?? [],
    });
  }
  return {
    today,
    days,
    long,
    past,
    pastHref: calendarHref({ long, past: !past }),
    weeksHref: calendarHref({ long: !long, past }),
  };
}

/**
 * One day: what to bake, its orders, and the form that sets, closes or resets it. Null for a date that isn't one.
 * @param {AdminCtx} c @param {string} date
 */
export async function loadDay(c, date) {
  // isDate throws on a well-formed string that isn't a day ("2026-13-45"), so that is ruled out first.
  if (Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || !isDate(date)) return null;
  const db = c.env.DB;
  const [settings, overrides, booked, orders, popups] = await Promise.all([
    getSettings(db),
    dayOverrides(db, date, date),
    loadByDay(db, date, date, c.now),
    listOrders(db, { from: date, to: date, statuses: [...CONFIRMED, "pending_payment"] }),
    popupsByDay(db, date, date),
  ]);
  const today = todayInMalaysia(c.now);
  const held = booked.get(date);
  const day = calendarDay(settings, date, overrides[0], held?.booked ?? 0, held?.unpaid);
  const past = date < today;
  const usual = capacityOn(settings, date, undefined);
  const bookedHint = !day.booked
    ? undefined
    : !day.closedBy && day.booked > day.capacity
      ? `${count(day.booked, "cake")} booked, more than the ${day.capacity} this day takes. Booked cakes stay booked.`
      : `${count(day.booked, "cake")} booked so far. A lower number doesn't cancel them.`;
  return {
    date,
    today,
    settings,
    day,
    past,
    status: statusLine(day),
    popups: popups.get(date) ?? [],
    orders,
    /** What to bake, or on a past day what was baked. */
    list: bakingList(orders, past ? CONFIRMED : TO_BAKE),
    /** Cakes already ready or collected, left out of To bake. */
    made: past ? 0 : bakingList(orders, ["ready", "collected"]).cakes,
    /** Orders still waiting for payment, not counted in To bake. */
    unpaid: orders.filter((o) => o.status === "pending_payment").length,
    /** The printed sheet: confirmed orders in the order of the day. */
    sheet: orders.filter((o) => CONFIRMED.includes(o.status)),
    // A closed day's box starts at the number that would open it, so opening is one tap.
    capacity: String(day.capacity || usual || settings.dailyCapacity),
    bookedHint,
    /** What "Back to usual" goes back to. */
    usual: usual ? count(usual, "cake") : `closed on ${WEEKDAYS[weekday(date)]}s`,
  };
}

/**
 * What the day form asks for. `capacity` null means back to the weekly default.
 * @param {FormData} form
 * @returns {{ ok: true, action: "save" | "close" | "reset" | "note", capacity: number | null, note: string } | { ok: false, error: string, field: string }}
 */
export function parseDayForm(form) {
  const action = field(form, "action", 10);
  const note = field(form, "note", 100);
  if (action === "reset") return { ok: true, action, capacity: null, note: "" };
  if (action === "note") return { ok: true, action, capacity: null, note };
  if (action === "close") return { ok: true, action, capacity: 0, note };
  const raw = field(form, "capacity", 5);
  const capacity = Number(raw);
  if (raw === "" || !Number.isInteger(capacity) || capacity < 0 || capacity > 100) {
    return { ok: false, field: "capacity", error: "Enter a number of cakes from 0 to 100." };
  }
  return { ok: true, action: "save", capacity, note };
}

/**
 * What a saved day stores. The usual number isn't pinned, so a later change to "Cakes a day" still reaches the day;
 * reopening a closed day drops the closure's note unless Marina rewrote it.
 * A note on its own leaves the day's number as it is, so a closed day stays closed.
 * @param {CalendarDay} day @param {number} usual @param {{ action: "save" | "close" | "reset" | "note", capacity: number | null, note: string }} change
 * @returns {{ capacity: number | null, note: string }}
 */
export function dayChange(day, usual, change) {
  if (change.action === "note") return { capacity: day.override?.capacity ?? null, note: change.note };
  if (change.action !== "save") return { capacity: change.capacity, note: change.note };
  const reopened = day.closedBy === "override" && change.capacity !== 0;
  const note = reopened && change.note === day.override?.note ? "" : change.note;
  return { capacity: change.capacity === usual ? null : change.capacity, note };
}

/**
 * Set, close, reset or note a day. The day comes from the form's hidden `date`.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function saveDay(c, form) {
  const date = field(form, "date", 10);
  const loaded = await loadDay(c, date);
  // Not a date: back to the calendar rather than a page for a day that doesn't exist.
  if (!loaded) return { to: "/admin/calendar" };
  if (loaded.past) return { error: "That day has passed, so it can't be changed." };
  const parsed = parseDayForm(form);
  if (!parsed.ok) return { error: parsed.error, field: parsed.field };
  const usual = capacityOn(loaded.settings, date, undefined);
  const { capacity, note } = dayChange(loaded.day, usual, parsed);
  await setDayOverride(c.env.DB, date, capacity, note);
  const takes = capacity ?? usual;
  const over = parsed.action === "save" && takes > 0 && loaded.day.booked > takes;
  const flash = parsed.action === "note" ? "day_note" : over ? "saved_overbooked" : "saved";
  return { to: withFlash(`/admin/calendar/${date}`, flash) };
}
