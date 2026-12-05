// @ts-check
// The next eight weeks: what each day holds, closing or resizing a day, and the baking list Marina prints.

import { bookedByDay, dayOverrides, getSettings, listOrders, setDayOverride } from "../db.js";
import { addDays, capacityOn, isDate, todayInMalaysia, weekday } from "../domain/calendar.js";
import { CONFIRMED } from "../domain/order.js";
import { field, html, redirect } from "../http.js";
import { longDate } from "../notify.js";
import { adminPage, notFound, shortDate, slotLabel, withFlash } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../db.js").Order} Order */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {{ capacity: number, note: string }} Override */

export const WEEKS = 8;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * @typedef {object} CalendarDay
 * @property {string} date
 * @property {number} capacity
 * @property {number} booked  Cakes holding the day, unpaid holds included.
 * @property {"weekday" | "override" | null} closedBy
 * @property {Override | undefined} override
 */

/**
 * @param {Settings} settings @param {string} date @param {Override | undefined} override @param {number} booked
 * @returns {CalendarDay}
 */
export function calendarDay(settings, date, override, booked) {
  const capacity = capacityOn(settings, date, override?.capacity);
  const closedBy = capacity > 0 ? null : override ? "override" : "weekday";
  return { date, capacity, booked, closedBy, override };
}

/**
 * Cakes to bake per product and size, and every plaque to pipe. Only confirmed orders: unpaid ones may never come.
 * @param {ListedOrder[]} orders
 */
export function bakingList(orders) {
  const confirmed = orders.filter((o) => CONFIRMED.includes(o.status));
  /** @type {Map<string, { name: string, sizeLabel: string, qty: number }>} */
  const totals = new Map();
  /** @type {{ orderId: string, customer: string, slot: string, cake: string, sizeLabel: string, qty: number, message: string }[]} */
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
          slot: order.pickupSlot,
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
  if (!day.closedBy) return `${day.booked} of ${day.capacity} cakes`;
  const why = day.closedBy === "weekday" ? `${WEEKDAYS[weekday(day.date)]}s` : day.override?.note;
  const booked = day.booked ? ` · ${day.booked} cake${day.booked > 1 ? "s" : ""} booked` : "";
  return `Closed${why ? ` · ${why}` : ""}${booked}`;
}

/** @param {CalendarDay} day */
const meter = (day) => {
  const share = day.capacity ? Math.min(1, day.booked / day.capacity) : 0;
  return html`<span class="meter${day.booked >= day.capacity ? " full" : ""}" aria-hidden="true"><span style="width:${Math.round(share * 100)}%"></span></span>`;
};

/**
 * @param {{ today: string, days: CalendarDay[], lists: Map<string, ReturnType<typeof bakingList>> }} v
 */
export function calendarBody({ today, days, lists }) {
  /** @type {CalendarDay[][]} */
  const weeks = [];
  for (const day of days) {
    if (weeks.length === 0 || weekday(day.date) === 1) weeks.push([]);
    weeks[weeks.length - 1].push(day);
  }
  return html`<h1>Calendar</h1>
<p class="muted">Tap a day to change how many cakes it takes, close it, or see its baking list.</p>
${weeks.map(
  (week) => html`<section class="week">
  <h2 class="week-head">Week of ${shortDate(week[0].date)}</h2>
  <ul class="days">${week.map((day) => {
    const list = lists.get(day.date);
    const summary = list?.rows.map((r) => `${r.qty}× ${r.name} ${r.sizeLabel}`).join(", ");
    return html`<li><a class="day-row${day.closedBy ? " closed" : ""}${day.date === today ? " today" : ""}" href="/admin/calendar/${day.date}">
      <span class="day-date">${shortDate(day.date)}${day.date === today ? html` <span class="tag">Today</span>` : ""}</span>
      <span class="day-status">${dayStatus(day)}${day.override && !day.closedBy ? html` <span class="tag">Changed</span>` : ""}</span>
      ${day.closedBy ? "" : meter(day)}
      ${summary ? html`<span class="day-summary">${summary}</span>` : ""}
    </a></li>`;
  })}</ul>
</section>`,
)}`;
}

/** @param {ReturnType<typeof bakingList>} list @param {Settings} settings */
export const bakingListBody = (list, settings) =>
  list.rows.length === 0
    ? html`<p class="empty">No paid orders for this day yet.</p>`
    : html`<table class="bake">
  <thead><tr><th>Cake</th><th>Size</th><th class="num">Qty</th></tr></thead>
  <tbody>${list.rows.map((r) => html`<tr><td>${r.name}</td><td>${r.sizeLabel}</td><td class="num">${r.qty}</td></tr>`)}</tbody>
  <tfoot><tr><td colspan="2">Total</td><td class="num">${list.cakes}</td></tr></tfoot>
</table>
${
  list.plaques.length
    ? html`<h3>Plaques</h3>
<ul class="plaques">${list.plaques.map(
        (p) => html`<li><mark class="plaque-text">${p.message}</mark>
  <span class="muted">${p.qty > 1 ? `${p.qty}× ` : ""}${p.cake} ${p.sizeLabel} · ${p.customer} · ${slotLabel(settings, p.slot)} · ${p.orderId}</span></li>`,
      )}</ul>`
    : html`<p class="muted">No plaques.</p>`
}`;

/**
 * @param {{ day: CalendarDay, settings: Settings, orders: ListedOrder[] }} v
 */
export function dayBody({ day, settings, orders }) {
  const list = bakingList(orders);
  const unpaid = orders.filter((o) => o.status === "pending_payment");
  const usual = capacityOn(settings, day.date, undefined);
  return html`<p class="crumb"><a href="/admin/calendar">Calendar</a></p>
<header class="page-head"><h1>${longDate(day.date)}</h1></header>
<p class="big-line">${dayStatus(day)}</p>

<section class="card no-print">
  <h2>This day</h2>
  <form method="post" action="/admin/calendar/${day.date}" class="stack">
    <label class="field"><span>Cakes you can bake</span>
      <input type="number" name="capacity" min="0" max="100" inputmode="numeric" value="${day.capacity}">
    </label>
    <label class="field"><span>Note <span class="muted">(optional, only you see it)</span></span>
      <input type="text" name="note" maxlength="100" value="${day.override?.note ?? ""}">
    </label>
    <div class="row">
      <button class="btn primary" name="action" value="save">Save</button>
      ${day.capacity > 0 ? html`<button class="btn danger" name="action" value="close" data-confirm="Close ${shortDate(day.date)} to new orders?">Close this day</button>` : ""}
      ${day.override ? html`<button class="btn quiet" name="action" value="reset">Back to usual (${usual ? `${usual} cakes` : `closed on ${WEEKDAYS[weekday(day.date)]}s`})</button>` : ""}
    </div>
  </form>
  ${day.booked > day.capacity ? html`<p class="muted">Already ${day.booked} cakes booked. Lowering the number doesn't cancel orders.</p>` : ""}
</section>

<section class="card">
  <div class="row spread"><h2>Baking list</h2><button type="button" class="btn quiet no-print" data-print hidden>Print</button></div>
  ${bakingListBody(list, settings)}
  ${unpaid.length ? html`<p class="muted">Not counted: ${unpaid.length} unpaid order${unpaid.length > 1 ? "s" : ""}.</p>` : ""}
</section>

${
  orders.length
    ? html`<section class="card no-print">
  <h2>Orders</h2>
  <ul class="links">${orders.map(
    (o) =>
      html`<li><a href="/admin/orders/${o.id}"><span>${o.id} · ${o.name}</span> <span class="muted">${slotLabel(settings, o.pickupSlot)} · ${o.cakes} cake${o.cakes > 1 ? "s" : ""}</span></a></li>`,
  )}</ul>
</section>`
    : ""
}`;
}

/** @param {Ctx} c */
async function calendar(c) {
  const db = c.env.DB;
  const today = todayInMalaysia(c.now);
  const last = addDays(today, WEEKS * 7 - 1);
  const [settings, overrides, booked, orders] = await Promise.all([
    getSettings(db),
    dayOverrides(db, today, last),
    bookedByDay(db, today, last, c.now),
    listOrders(db, { from: today, to: last, statuses: CONFIRMED }),
  ]);
  const overrideOn = new Map(overrides.map((o) => [o.date, o]));
  /** @type {CalendarDay[]} */
  const days = [];
  for (let date = today; date <= last; date = addDays(date, 1)) {
    days.push(calendarDay(settings, date, overrideOn.get(date), booked.get(date) ?? 0));
  }
  /** @type {Map<string, ListedOrder[]>} */
  const byDay = new Map();
  for (const o of orders) byDay.set(o.pickupDate, [...(byDay.get(o.pickupDate) ?? []), o]);
  const lists = new Map([...byDay].map(([date, list]) => [date, bakingList(list)]));
  return adminPage({ title: "Calendar", section: "calendar", url: c.url, body: calendarBody({ today, days, lists }) });
}

/** @param {Ctx} c @param {string} date */
async function loadDay(c, date) {
  const db = c.env.DB;
  const [settings, overrides, booked, orders] = await Promise.all([
    getSettings(db),
    dayOverrides(db, date, date),
    bookedByDay(db, date, date, c.now),
    listOrders(db, { from: date, to: date, statuses: [...CONFIRMED, "pending_payment"] }),
  ]);
  return { settings, orders, day: calendarDay(settings, date, overrides[0], booked.get(date) ?? 0) };
}

/** @param {Ctx} c */
async function day(c) {
  const date = c.params[0];
  if (!isDate(date)) return notFound(c.url);
  return adminPage({ title: shortDate(date), section: "calendar", url: c.url, body: dayBody(await loadDay(c, date)) });
}

/**
 * What the day form asks for. `capacity` null means back to the weekly default.
 * @param {FormData} form
 * @returns {{ ok: true, capacity: number | null, note: string } | { ok: false, error: string }}
 */
export function parseDayForm(form) {
  const action = field(form, "action", 10);
  const note = field(form, "note", 100);
  if (action === "reset") return { ok: true, capacity: null, note: "" };
  if (action === "close") return { ok: true, capacity: 0, note };
  const raw = field(form, "capacity", 5);
  const capacity = Number(raw);
  if (raw === "" || !Number.isInteger(capacity) || capacity < 0 || capacity > 100) {
    return { ok: false, error: "Enter a number of cakes from 0 to 100." };
  }
  return { ok: true, capacity, note };
}

/** @param {Ctx} c */
async function saveDay(c) {
  const date = c.params[0];
  if (!isDate(date)) return notFound(c.url);
  const parsed = parseDayForm(c.form);
  if (!parsed.ok) {
    return adminPage(
      {
        title: shortDate(date),
        section: "calendar",
        url: c.url,
        error: parsed.error,
        body: dayBody(await loadDay(c, date)),
      },
      { status: 400 },
    );
  }
  await setDayOverride(c.env.DB, date, parsed.capacity, parsed.note);
  return redirect(withFlash(`/admin/calendar/${date}`, "saved"));
}

/** @type {Route[]} */
export const calendarRoutes = [
  { method: "GET", path: /^\/admin\/calendar$/, handle: calendar },
  { method: "GET", path: /^\/admin\/calendar\/(\d{4}-\d{2}-\d{2})$/, handle: day },
  { method: "POST", path: /^\/admin\/calendar\/(\d{4}-\d{2}-\d{2})$/, handle: saveDay },
];
