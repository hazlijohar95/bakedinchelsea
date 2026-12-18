// @ts-check
// The coming weeks: how full each day is, closing or resizing a day, and the baking list Marina prints.

import { bookedByDay, dayOverrides, getSettings, listOrders, setDayOverride } from "../db.js";
import { addDays, capacityOn, isDate, todayInMalaysia, weekday } from "../domain/calendar.js";
import { CONFIRMED } from "../domain/order.js";
import { slotText } from "../domain/settings.js";
import { field, html, redirect } from "../http.js";
import { longDate } from "../notify.js";
import { orderRows } from "./orders.js";
import { adminPage, count, formField, notFound, shortDate, withFlash } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../db.js").Order} Order */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {{ capacity: number | null, note: string }} Override */

/** The calendar opens on four weeks, the stretch Marina plans in, and can show eight. */
const WEEKS = { short: 4, long: 8 };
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
 * @property {"weekday" | "override" | null} closedBy
 * @property {Override | undefined} override
 */

/**
 * @param {Settings} settings @param {string} date @param {Override | undefined} override @param {number} booked
 * @returns {CalendarDay}
 */
export function calendarDay(settings, date, override, booked) {
  const capacity = capacityOn(settings, date, override?.capacity);
  const closedBy = capacity > 0 ? null : override?.capacity === 0 ? "override" : "weekday";
  return { date, capacity, booked, closedBy, override };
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
  if (!day.closedBy)
    return day.booked > day.capacity
      ? `${day.booked} booked, takes ${day.capacity}`
      : `${day.booked} of ${day.capacity} cakes`;
  const why = day.closedBy === "weekday" ? `${WEEKDAYS[weekday(day.date)]}s` : day.override?.note;
  const booked = day.booked ? ` · ${count(day.booked, "cake")} booked` : "";
  return `Closed${why ? ` · ${why}` : ""}${booked}`;
}

/** A note that isn't already part of the status line. @param {CalendarDay} day */
const extraNote = (day) => (day.override?.note && day.closedBy !== "override" ? day.override.note : "");

/** @param {CalendarDay} day */
const meter = (day) => {
  const share = day.capacity ? Math.min(1, day.booked / day.capacity) : 0;
  return html`<span class="meter${day.booked >= day.capacity ? " full" : ""}" aria-hidden="true"><span style="width:${Math.round(share * 100)}%"></span></span>`;
};

/** Monday first, to match the grid on a wide screen. */
const COLUMNS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** @param {{ long: boolean, past: boolean }} view */
const calendarHref = ({ long, past }) => {
  const q = new URLSearchParams();
  if (long) q.set("weeks", String(WEEKS.long));
  if (past) q.set("past", "1");
  const s = q.toString();
  return `/admin/calendar${s ? `?${s}` : ""}`;
};

/**
 * One list of days. A phone shows it as rows; a wide screen lays the same list out as a month grid.
 * @param {{ today: string, days: CalendarDay[], long: boolean, past: boolean, leadDays: number }} v
 */
export function calendarBody({ today, days, long, past, leadDays }) {
  const firstBookable = addDays(today, leadDays);
  return html`<header class="page-head"><h1>Calendar</h1><a class="btn small soft" href="${calendarHref({ long, past: !past })}">${past ? "Hide past week" : "Past week"}</a></header>
<p class="lede">Tap a day to see what to bake, close it, or change how many cakes you can take.</p>
<ol class="cal-head" aria-hidden="true">${COLUMNS.map((d) => html`<li>${d}</li>`)}</ol>
<ul class="cal">${days.map((day, i) => {
    const [dow, num, month] = shortDate(day.date).split(" ");
    const wd = weekday(day.date);
    const note = extraNote(day);
    const isPast = day.date < today;
    const soon = !isPast && !day.closedBy && day.date < firstBookable;
    const state = [
      day.closedBy ? (day.booked ? "warn" : "closed") : "",
      isPast ? "past" : "",
      day.date === today ? "today" : "",
    ]
      .filter(Boolean)
      .map((s) => ` ${s}`)
      .join("");
    return html`<li class="${i === 0 ? `col-${wd}` : ""}${wd === 1 ? " week-start" : ""}"><a class="day-cell${state}" href="/admin/calendar/${day.date}">
      <span class="day-date"><span class="day-dow">${dow}</span> ${num} <span class="day-month">${month}</span>${day.date === today ? html` <span class="tag">Today</span>` : ""}</span>
      <span class="day-status">${dayStatus(day)}${note ? ` · ${note}` : ""}${soon ? html`<span class="day-soon">Too soon for new orders</span>` : ""}</span>
      ${day.closedBy ? "" : meter(day)}
    </a></li>`;
  })}</ul>
<p class="after"><a class="btn soft" href="${calendarHref({ long: !long, past })}">${long ? `Show ${WEEKS.short} weeks` : `Show ${WEEKS.long - WEEKS.short} more weeks`}</a></p>`;
}

/** What to bake and what to pipe, as two short lists. @param {ReturnType<typeof bakingList>} list @param {Settings} settings */
export const bakingListBody = (list, settings) =>
  html`<ul class="bake">${list.rows.map(
    (r) =>
      html`<li><span class="qty">${r.qty}×</span> <span class="cake">${r.name} <span class="size">${r.sizeLabel}</span></span></li>`,
  )}</ul>
${
  list.plaques.length
    ? html`<p class="sub">Plaques to pipe</p>
<ul class="plaques">${list.plaques.map(
        (p) => html`<li><mark>${p.message}</mark>
  <span class="muted">${p.qty > 1 ? `${p.qty}× ` : ""}${p.cake} ${p.sizeLabel} · ${p.customer} · ${slotText(settings, p)}</span></li>`,
      )}</ul>`
    : ""
}`;

/**
 * The printed sheet: one block per order, in the order of the day, with everything the customer asked for.
 * @param {ListedOrder[]} orders @param {Settings} settings
 */
const printSheet = (orders, settings) =>
  orders.length
    ? html`<section class="print-only setup-sheet">
  <h2>Collections</h2>
  ${orders.map(
    (o) => html`<article>
    <h3>${slotText(settings, o)} · ${o.name}</h3>
    <ul>${o.items.map(
      (i) =>
        html`<li>${i.qty}× ${i.name} ${i.sizeLabel}${i.message ? html` · plaque: <mark>${i.message}</mark>` : ""}</li>`,
    )}</ul>
    ${o.note ? html`<p class="note">${o.note}</p>` : ""}
  </article>`,
  )}
</section>`
    : "";

/**
 * @param {{ day: CalendarDay, today: string, settings: Settings, orders: ListedOrder[], draft?: { capacity: string, note: string }, error?: import("./ui.js").FormError }} v
 */
export function dayBody({ day, today, settings, orders, draft, error }) {
  const past = day.date < today;
  const list = bakingList(orders, past ? CONFIRMED : TO_BAKE);
  const made = past ? 0 : bakingList(orders, ["ready", "collected"]).cakes;
  const confirmed = orders.filter((o) => CONFIRMED.includes(o.status));
  const unpaid = orders.filter((o) => o.status === "pending_payment").length;
  const usual = capacityOn(settings, day.date, undefined);
  // A closed day's box starts at the number that would open it, so opening is one tap.
  const capacity = draft?.capacity ?? String(day.capacity || usual || settings.dailyCapacity);
  const note = extraNote(day);
  const bookedHint = !day.booked
    ? undefined
    : !day.closedBy && day.booked > day.capacity
      ? `${count(day.booked, "cake")} booked, more than the ${day.capacity} this day takes. Booked cakes stay booked.`
      : `${count(day.booked, "cake")} booked so far. A lower number doesn't cancel them.`;
  return html`<p class="crumb"><a href="/admin/calendar${past ? "?past=1" : ""}">Calendar</a></p>
<h1>${longDate(day.date)}</h1>
<p class="lede">${dayStatus(day)}${note ? ` · ${note}` : ""}</p>
${day.closedBy && day.booked && !past ? html`<p class="notice">This day is closed, but ${count(day.booked, "cake")} ${day.booked === 1 ? "is" : "are"} still booked. They stay booked until you cancel them.</p>` : ""}

<section class="card">
  <div class="row spread"><h2>${past ? "Baked" : "To bake"}</h2><button type="button" class="btn small no-print" data-print hidden>Print</button></div>
  ${list.rows.length ? bakingListBody(list, settings) : html`<p class="calm">${past ? "No paid orders on this day." : made ? "Everything for this day is made." : "No paid orders for this day yet."}</p>`}
  ${made && list.rows.length ? html`<p class="muted">Already made: ${count(made, "cake")}.</p>` : ""}
  ${unpaid && !past ? html`<p class="muted">Not counted: ${count(unpaid, "order")} still waiting for payment.</p>` : ""}
</section>

${printSheet(confirmed, settings)}

${
  orders.length
    ? html`<section class="no-print">
  <h2 class="day-head">Orders</h2>
  ${orderRows(orders, settings, { extra: (o) => o.note || undefined })}
</section>`
    : ""
}

${
  past
    ? html`<p class="calm no-print">This day has passed, so it can't be changed.</p>`
    : html`<section class="card no-print">
  <h2>Change this day</h2>
  <form method="post" action="/admin/calendar/${day.date}" class="stack">
    ${day.closedBy ? html`<button class="sr-only" tabindex="-1" aria-hidden="true" name="action" value="note">Save note</button>` : ""}
    ${formField({
      label: "Cakes you can take",
      name: "capacity",
      cls: "narrow",
      hint: bookedHint,
      error,
      control: (a) => html`<input type="number" min="0" max="100" inputmode="numeric"${a} value="${capacity}">`,
    })}
    ${formField({
      label: "Note to yourself (optional)",
      name: "note",
      hint: "Customers don't see it.",
      control: (a) => html`<input type="text" maxlength="100"${a} value="${draft?.note ?? day.override?.note ?? ""}">`,
    })}
    <div class="row">
      <button class="btn primary" name="action" value="save">${day.closedBy ? "Open this day" : "Save"}</button>
      ${day.closedBy ? html`<button class="btn soft" name="action" value="note" formnovalidate>Save note, keep closed</button>` : ""}
      ${day.closedBy ? "" : html`<button class="btn danger" name="action" value="close" formnovalidate>Close this day</button>`}
      ${day.override ? html`<button class="btn soft" name="action" value="reset" formnovalidate>Back to usual (${usual ? count(usual, "cake") : `closed on ${WEEKDAYS[weekday(day.date)]}s`})</button>` : ""}
    </div>
    ${day.closedBy ? "" : html`<p class="hint">Closing stops new orders for this day. Booked cakes stay booked, and you can reopen it here.</p>`}
  </form>
</section>`
}`;
}

/** @param {Ctx} c */
async function calendar(c) {
  const db = c.env.DB;
  const today = todayInMalaysia(c.now);
  const long = c.url.searchParams.get("weeks") === String(WEEKS.long);
  const past = c.url.searchParams.get("past") === "1";
  const first = past ? addDays(today, -PAST_DAYS) : today;
  // Whole weeks, so the grid's last row is complete.
  const sunday = addDays(today, (7 - weekday(today)) % 7);
  const last = addDays(sunday, ((long ? WEEKS.long : WEEKS.short) - 1) * 7);
  const [settings, overrides, booked] = await Promise.all([
    getSettings(db),
    dayOverrides(db, first, last),
    bookedByDay(db, first, last, c.now),
  ]);
  const overrideOn = new Map(overrides.map((o) => [o.date, o]));
  /** @type {CalendarDay[]} */
  const days = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    days.push(calendarDay(settings, date, overrideOn.get(date), booked.get(date) ?? 0));
  }
  return adminPage({
    title: "Calendar",
    section: "calendar",
    url: c.url,
    badges: c.badges,
    body: calendarBody({ today, days, long, past, leadDays: settings.leadDays }),
  });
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
  return {
    settings,
    orders,
    today: todayInMalaysia(c.now),
    day: calendarDay(settings, date, overrides[0], booked.get(date) ?? 0),
  };
}

/** @param {Ctx} c */
async function day(c) {
  const date = c.params[0];
  if (!isDate(date)) return notFound(c.url);
  return adminPage({
    title: shortDate(date),
    section: "calendar",
    url: c.url,
    badges: c.badges,
    body: dayBody(await loadDay(c, date)),
  });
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

/** @param {Ctx} c */
async function saveDay(c) {
  const date = c.params[0];
  if (!isDate(date)) return notFound(c.url);
  const loaded = await loadDay(c, date);
  const page = (/** @type {import("./ui.js").FormError} */ error) =>
    adminPage(
      {
        title: shortDate(date),
        section: "calendar",
        url: c.url,
        badges: c.badges,
        error,
        body: dayBody({
          ...loaded,
          draft: { capacity: field(c.form, "capacity", 5), note: field(c.form, "note", 100) },
          error,
        }),
      },
      { status: 400 },
    );
  if (date < loaded.today) return page({ error: "That day has passed, so it can't be changed." });
  const parsed = parseDayForm(c.form);
  if (!parsed.ok) return page(parsed);
  const usual = capacityOn(loaded.settings, date, undefined);
  const { capacity, note } = dayChange(loaded.day, usual, parsed);
  await setDayOverride(c.env.DB, date, capacity, note);
  const takes = capacity ?? usual;
  const over = parsed.action === "save" && takes > 0 && loaded.day.booked > takes;
  const flash = parsed.action === "note" ? "day_note" : over ? "saved_overbooked" : "saved";
  return redirect(withFlash(`/admin/calendar/${date}`, flash));
}

/** @type {Route[]} */
export const calendarRoutes = [
  { method: "GET", path: /^\/admin\/calendar$/, handle: calendar },
  { method: "GET", path: /^\/admin\/calendar\/(\d{4}-\d{2}-\d{2})$/, handle: day },
  { method: "POST", path: /^\/admin\/calendar\/(\d{4}-\d{2}-\d{2})$/, handle: saveDay },
];
