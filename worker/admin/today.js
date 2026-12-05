// @ts-check
// Today, the home screen: what needs Marina, who collects when, and what to bake next. Plus "More", the phone's way
// to the screens she opens weekly or less.

import { getSettings, listOrders, listRequests } from "../db.js";
import { addDays, todayInMalaysia } from "../domain/calendar.js";
import { CONFIRMED } from "../domain/order.js";
import { html } from "../http.js";
import { longDate } from "../notify.js";
import { bakingList, bakingListBody } from "./calendar.js";
import { failedEmails, needsYou, paidAfterCancel, uncollectedFrom } from "./inbox.js";
import { dayName, isNew, pickupCard } from "./orders.js";
import { adminPage, count, ICONS, RARE, shortDate } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../db.js").Order} Order */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("./inbox.js").InboxItem} InboxItem */

/** How many collection days "Bake next" looks ahead to. */
const BAKE_DAYS = 3;

/** @param {ListedOrder[]} orders */
const cakeCount = (orders) => orders.reduce((n, o) => n + o.cakes, 0);

/**
 * Today's collections in the order of the day: by the slots as settings list them, not by slot id.
 * @param {ListedOrder[]} orders @param {Settings} settings
 * @returns {{ label: string, orders: ListedOrder[] }[]}
 */
export function timeline(orders, settings) {
  const known = settings.slots.map((s) => ({ label: s.label, orders: orders.filter((o) => o.pickupSlot === s.id) }));
  const other = orders.filter((o) => !settings.slots.some((s) => s.id === o.pickupSlot));
  return [...known, { label: "Another time", orders: other }].filter((slot) => slot.orders.length);
}

/**
 * The next few days with cakes still to make. Ready and collected cakes are left out: they're baked.
 * @param {ListedOrder[]} orders  Confirmed orders from today on, earliest first.
 */
export function bakeNext(orders) {
  /** @type {Map<string, ListedOrder[]>} */
  const days = new Map();
  for (const o of orders) {
    if (o.status !== "paid" && o.status !== "baking") continue;
    days.set(o.pickupDate, [...(days.get(o.pickupDate) ?? []), o]);
  }
  return [...days].slice(0, BAKE_DAYS).map(([date, list]) => ({ date, list: bakingList(list) }));
}

/** @param {InboxItem} item */
const inboxRow = (item) =>
  html`<li><a class="row-link ${item.tone}" href="${item.href}">
  <span class="row-mark" aria-hidden="true">${item.tone === "problem" ? "!" : ""}</span>
  <span class="row-text"><strong>${item.title}</strong><span class="muted">${item.detail}</span></span>
  ${ICONS.chevron}
</a></li>`;

/**
 * @typedef {object} TodayView
 * @property {string} today
 * @property {Settings} settings
 * @property {InboxItem[]} inbox
 * @property {ListedOrder[]} collecting  Today's confirmed orders.
 * @property {ReturnType<typeof bakeNext>} bake
 * @property {string | undefined} nextDay  The next day with a collection, for the empty state.
 * @property {string} [movedId]  The order she has just moved, which says so on its own card.
 */

/** @param {TodayView} v */
export function todayBody(v) {
  const waiting = v.collecting.filter((o) => o.status !== "collected").length;
  return html`<h1>${longDate(v.today)}</h1>
<p class="lede">${
    v.collecting.length
      ? html`<a href="#collecting">${count(v.collecting.length, "collection")} today</a> · ${waiting ? `${waiting} still to hand over` : "all handed over"}`
      : "No collections today."
  }</p>
<div class="today">
<div class="today-main">
<section aria-labelledby="needs">
  <h2 class="section-head" id="needs">Needs you${v.inbox.length ? html` <span class="count">${v.inbox.length}</span>` : ""}</h2>
  ${
    v.inbox.length
      ? html`<ul class="rows card">${v.inbox.map(inboxRow)}</ul>`
      : html`<p class="calm">${ICONS.check}Nothing needs you right now.</p>`
  }
</section>
<section aria-labelledby="collecting">
  <h2 class="section-head" id="collecting">Collecting today${v.collecting.length ? html` <span class="muted">${count(cakeCount(v.collecting), "cake")}</span>` : ""}</h2>
  ${
    v.collecting.length
      ? timeline(v.collecting, v.settings).map(
          (slot) => html`<div class="slot">
  <h3 class="slot-time">${slot.label}</h3>
  <div class="slot-orders">${slot.orders.map((o) => pickupCard(o, "/admin", o.id === v.movedId))}</div>
</div>`,
        )
      : html`<p class="calm">No collections today.${v.nextDay ? ` The next one is ${dayName(v.nextDay, v.today) === "Tomorrow" ? "tomorrow" : `on ${shortDate(v.nextDay)}`}.` : ""}</p>`
  }
</section>
</div>
<section class="today-side" aria-labelledby="bake">
  <h2 class="section-head" id="bake">Bake next</h2>
  ${
    v.bake.length
      ? v.bake.map(
          ({ date, list }) => html`<div class="card bake-day">
  <h3><a href="/admin/calendar/${date}">${dayName(date, v.today)}</a> <span class="muted">${count(list.cakes, "cake")}</span></h3>
  ${bakingListBody(list, v.settings)}
</div>`,
        )
      : html`<p class="calm">Nothing to bake yet. Paid orders show up here.</p>`
  }
  <p class="after"><a class="tap" href="/admin/calendar">See the calendar</a></p>
</section>
</div>`;
}

/** @param {Ctx} c */
async function home(c) {
  const db = c.env.DB;
  const today = todayInMalaysia(c.now);
  const [settings, current, uncollected, requests, cancelledPaid, emails] = await Promise.all([
    getSettings(db),
    listOrders(db, { from: today }),
    listOrders(db, { from: uncollectedFrom(today), to: addDays(today, -1), statuses: ["paid", "baking", "ready"] }),
    listRequests(db),
    paidAfterCancel(db, c.now),
    failedEmails(db, c.now, today),
  ]);
  const confirmed = current.filter((o) => CONFIRMED.includes(o.status));
  const collecting = confirmed.filter((o) => o.pickupDate === today);
  const moved = c.url.searchParams.get("m") === "moved" && collecting.find((o) => o.id === c.url.searchParams.get("o"));
  return adminPage({
    title: "Today",
    section: "today",
    url: c.url,
    // The page lands on the moved card, so the card carries the message and the top of the page stays quiet.
    flash: moved ? null : undefined,
    body: todayBody({
      today,
      settings,
      collecting,
      inbox: needsYou({
        paidAfterCancel: cancelledPaid,
        failedEmails: emails,
        uncollected,
        requests: requests.filter((r) => r.status === "new"),
        newOrders: current.filter((o) => isNew(o, c.now)).length,
      }),
      bake: bakeNext(confirmed),
      nextDay: confirmed.find((o) => o.pickupDate > today)?.pickupDate,
      movedId: moved ? moved.id : undefined,
    }),
  });
}

/** What each of the rarer screens is for, in a line. @type {Record<string, string>} */
const ABOUT = {
  requests: "Quote or decline one-off cakes",
  popups: "Plan a pop-up, take slice pre-orders, run the door",
  menu: "Prices, photos, show or hide a cake",
  settings: "Pause orders, collection days and times, pickup address",
};

/** @param {number} waiting  Requests waiting for a quote. */
export function moreBody(waiting) {
  return html`<h1>More</h1>
<ul class="rows card">${RARE.map(
    (n) => html`<li><a class="row-link" href="${n.href}">
  <span class="row-icon">${ICONS[n.id]}</span>
  <span class="row-text"><strong>${n.label}</strong><span class="muted">${ABOUT[n.id]}</span></span>
  ${n.id === "requests" && waiting ? html`<span class="count">${waiting}</span>` : ""}${ICONS.chevron}
</a></li>`,
  )}</ul>
<form class="after" method="post" action="/admin/logout"><button class="btn soft">Sign out</button></form>`;
}

/** @param {Ctx} c */
async function more(c) {
  const requests = await listRequests(c.env.DB);
  return adminPage({
    title: "More",
    section: "more",
    url: c.url,
    body: moreBody(requests.filter((r) => r.status === "new").length),
  });
}

/** @type {Route[]} */
export const todayRoutes = [
  { method: "GET", path: /^\/admin$/, handle: home },
  { method: "GET", path: /^\/admin\/more$/, handle: more },
];
