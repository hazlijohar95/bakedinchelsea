// @ts-check
// Orders, the home screen: today's collections, what's coming, what's unpaid, and moving an order along.

import { bookedByDay, dayOverrides, getOrder, getSettings, listOrders } from "../db.js";
import { addDays, todayInMalaysia } from "../domain/calendar.js";
import { rm } from "../domain/money.js";
import { CONFIRMED, isStatus, STATUSES } from "../domain/order.js";
import { field, html, redirect } from "../http.js";
import { longDate } from "../notify.js";
import { calendarDay, dayStatus } from "./calendar.js";
import { adminPage, contact, dateTime, notFound, pill, returnPath, shortDate, slotLabel, withFlash } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../db.js").Order} Order */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {import("../domain/settings.js").Settings} Settings */

const TABS = {
  today: "Today",
  upcoming: "Upcoming",
  pending: "Awaiting payment",
  past: "Past",
};
/** @typedef {keyof typeof TABS} Tab */

const PAST_LIMIT = 100;

/** Where an order sits on the happy path. A move to a lower step is an undo. @type {Partial<Record<Status, number>>} */
const STEP = { pending_payment: 0, paid: 1, baking: 2, ready: 3, collected: 4 };

/** Button words for moving forward. @type {Partial<Record<Status, string>>} */
const FORWARD = { baking: "Start baking", ready: "Ready to collect", collected: "Collected" };

/** @param {Status} from @param {Status} to @param {string} id */
function moveButton(from, to, id) {
  if (to === "cancelled") {
    return html`<button class="btn danger" name="to" value="cancelled" data-confirm="Cancel order ${id}? The customer gets an email.">Cancel order</button>`;
  }
  const back = (STEP[to] ?? 0) < (STEP[from] ?? 0);
  return back
    ? html`<button class="btn quiet" name="to" value="${to}">Undo: back to ${STATUSES[to].label}</button>`
    : html`<button class="btn primary big" name="to" value="${to}">${FORWARD[to] ?? STATUSES[to].label}</button>`;
}

/** The order's next allowed moves, from STATUSES. @param {Pick<Order, "id" | "status">} order @param {string} back */
export function statusActions(order, back) {
  const next = STATUSES[order.status].next;
  if (next.length === 0) return "";
  return html`<form method="post" action="/admin/orders/${order.id}/status" class="actions">
  <input type="hidden" name="back" value="${back}">
  ${next.map((to) => moveButton(order.status, to, order.id))}
</form>`;
}

/** @param {ListedOrder["items"]} items @param {boolean} [prices] */
export const itemList = (items, prices = false) =>
  html`<ul class="items">${items.map(
    (i) => html`<li>
    <span class="qty">${i.qty}×</span>
    <span class="cake">${i.name} <span class="size">${i.sizeLabel}</span></span>
    ${prices ? html`<span class="price">${rm(i.unitPriceSen * i.qty)}</span>` : ""}
    ${i.message ? html`<p class="plaque">Plaque <mark>${i.message}</mark></p>` : ""}
  </li>`,
  )}</ul>`;

/**
 * @param {ListedOrder} order @param {Settings} settings @param {string} back
 * @param {{ showDate?: boolean }} [options]
 */
export function orderCard(order, settings, back, { showDate = false } = {}) {
  const when = showDate
    ? `${shortDate(order.pickupDate)}, ${slotLabel(settings, order.pickupSlot)}`
    : slotLabel(settings, order.pickupSlot);
  return html`<article class="order card" id="o-${order.id}">
  <header class="order-head">
    <a class="ref" href="/admin/orders/${order.id}">${order.id}</a>
    ${pill(order.status)}
  </header>
  <p class="who"><strong>${order.name}</strong> <span class="when">${when}</span></p>
  <p>${contact(order.phone)}</p>
  ${itemList(order.items)}
  ${order.note ? html`<p class="note">${order.note}</p>` : ""}
  ${
    order.status === "pending_payment" && order.holdUntil
      ? html`<p class="muted">Unpaid. Held until ${dateTime(order.holdUntil)}.</p>`
      : ""
  }
  <p class="total">${rm(order.totalSen)}</p>
  ${statusActions(order, `${back}#o-${order.id}`)}
</article>`;
}

/** @param {Tab} active @param {Partial<Record<Tab, number>>} counts */
const tabBar = (active, counts) =>
  html`<nav class="tabs" aria-label="Orders">${Object.entries(TABS).map(([id, label]) => {
    const n = counts[/** @type {Tab} */ (id)];
    return html`<a href="/admin?tab=${id}"${id === active ? html` aria-current="page"` : ""}>${label}${n ? html` <span class="count">${n}</span>` : ""}</a>`;
  })}</nav>`;

/** @template T @param {T[]} items @param {(item: T) => string} key */
function groupBy(items, key) {
  /** @type {Map<string, T[]>} */
  const groups = new Map();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

/** @param {ListedOrder[]} orders */
const cakeCount = (orders) => orders.reduce((n, o) => n + o.cakes, 0);

/** @param {string} text */
const empty = (text) => html`<p class="empty">${text}</p>`;

/**
 * @typedef {object} OrdersView
 * @property {Tab} tab
 * @property {string} today
 * @property {Settings} settings
 * @property {Record<"today" | "upcoming" | "pending", ListedOrder[]>} lists
 * @property {ListedOrder[]} past
 * @property {Map<string, import("./calendar.js").CalendarDay>} days  Capacity per upcoming day.
 */

/** @param {OrdersView} v */
export function ordersBody(v) {
  const back = `/admin?tab=${v.tab}`;
  const counts = { today: v.lists.today.length, pending: v.lists.pending.length };
  /** @type {Record<Tab, () => import("../http.js").Html | import("../http.js").Html[]>} */
  const bodies = {
    today: () =>
      v.lists.today.length
        ? [
            html`<h2 class="day-head">${longDate(v.today)} <span class="muted">${cakeCount(v.lists.today)} cakes</span></h2>`,
            ...v.lists.today.map((o) => orderCard(o, v.settings, back)),
          ]
        : empty("No collections today."),
    upcoming: () =>
      v.lists.upcoming.length
        ? [...groupBy(v.lists.upcoming, (o) => o.pickupDate)].map(([date, orders]) => {
            const day = v.days.get(date);
            const unpaid = day ? day.booked - cakeCount(orders) : 0;
            return html`<section class="day">
  <h2 class="day-head"><a href="/admin/calendar/${date}">${shortDate(date)}</a>
    ${day ? html`<span class="muted">${dayStatus(day)}${unpaid > 0 ? ` · ${unpaid} unpaid` : ""}</span>` : ""}</h2>
  ${orders.map((o) => orderCard(o, v.settings, back))}
</section>`;
          })
        : empty("Nothing booked yet."),
    pending: () =>
      v.lists.pending.length
        ? v.lists.pending.map((o) => orderCard(o, v.settings, back, { showDate: true }))
        : empty("Every order is paid."),
    past: () =>
      v.past.length
        ? [...groupBy(v.past, (o) => o.pickupDate)].map(
            ([date, orders]) => html`<section class="day">
  <h2 class="day-head">${shortDate(date)}</h2>
  ${orders.map((o) => orderCard(o, v.settings, back))}
</section>`,
          )
        : empty("No past orders yet."),
  };
  return [
    html`<h1 class="sr-only">Orders</h1>`,
    tabBar(v.tab, counts),
    html`<div class="list">${bodies[v.tab]()}</div>`,
  ];
}

/** @param {Ctx} c */
async function home(c) {
  const db = c.env.DB;
  const tabParam = c.url.searchParams.get("tab") ?? "";
  const tab = /** @type {Tab} */ (Object.hasOwn(TABS, tabParam) ? tabParam : "today");
  const today = todayInMalaysia(c.now);
  const [settings, current] = await Promise.all([getSettings(db), listOrders(db, { from: today })]);
  const confirmed = (/** @type {ListedOrder} */ o) => CONFIRMED.includes(o.status);
  const lists = {
    today: current.filter((o) => o.pickupDate === today && confirmed(o)),
    upcoming: current.filter((o) => o.pickupDate > today && confirmed(o)),
    pending: current.filter((o) => o.status === "pending_payment"),
  };
  /** @type {OrdersView["days"]} */
  const days = new Map();
  if (tab === "upcoming" && lists.upcoming.length) {
    const from = addDays(today, 1);
    const to = lists.upcoming[lists.upcoming.length - 1].pickupDate;
    const [overrides, booked] = await Promise.all([dayOverrides(db, from, to), bookedByDay(db, from, to, c.now)]);
    const overrideOn = new Map(overrides.map((o) => [o.date, o]));
    for (const date of new Set(lists.upcoming.map((o) => o.pickupDate))) {
      days.set(date, calendarDay(settings, date, overrideOn.get(date), booked.get(date) ?? 0));
    }
  }
  const past = tab === "past" ? await listOrders(db, { to: addDays(today, -1), order: "desc", limit: PAST_LIMIT }) : [];
  return adminPage({
    title: "Orders",
    section: "orders",
    url: c.url,
    body: ordersBody({ tab, today, settings, lists, past, days }),
  });
}

/** The orders tab an order shows under. @param {Pick<Order, "status" | "pickupDate">} order @param {string} today @returns {Tab} */
const tabOf = (order, today) =>
  order.pickupDate < today
    ? "past"
    : order.status === "pending_payment"
      ? "pending"
      : order.pickupDate === today
        ? "today"
        : "upcoming";

/** @param {Order} order @param {Settings} settings @param {string} today */
export function orderDetailBody(order, settings, today) {
  const back = `/admin/orders/${order.id}`;
  return html`<p class="crumb"><a href="/admin?tab=${tabOf(order, today)}#o-${order.id}">Orders</a></p>
<header class="page-head">
  <h1>${order.id}</h1>
  ${pill(order.status)}
</header>
<section class="card">
  <h2>Collection</h2>
  <p class="big-line">${longDate(order.pickupDate)}, ${slotLabel(settings, order.pickupSlot)}</p>
  ${statusActions(order, back)}
</section>
<section class="card">
  <h2>Cakes</h2>
  ${itemList(order.items, true)}
  <p class="total">Total ${rm(order.totalSen)}</p>
  ${order.note ? html`<p class="note">${order.note}</p>` : ""}
  ${order.kind === "custom" && order.requestId ? html`<p><a class="tap" href="/admin/requests/${order.requestId}">Custom request</a></p>` : ""}
</section>
<section class="card">
  <h2>Customer</h2>
  <p><strong>${order.name}</strong></p>
  <p>${contact(order.phone)}</p>
  <p><a class="tap break" href="mailto:${order.email}">${order.email}</a></p>
</section>
<section class="card">
  <h2>Payment</h2>
  ${
    order.paidAt
      ? html`<p>Paid ${dateTime(order.paidAt)}${order.paymentId ? html` <span class="muted">· CHIP ${order.paymentId}</span>` : ""}</p>`
      : order.status === "pending_payment"
        ? html`<p>Not paid yet.${order.holdUntil ? ` Held until ${dateTime(order.holdUntil)}.` : ""}</p>
  ${order.paymentUrl ? html`<p class="muted">Payment link: <a href="${order.paymentUrl}" class="break tap">${order.paymentUrl}</a></p>` : ""}`
        : html`<p>Not paid.</p>`
  }
</section>
<section class="card">
  <h2>History</h2>
  <ol class="history">${order.events.map(
    (e) =>
      html`<li><span>${STATUSES[e.status].label}</span> <span class="muted">${dateTime(e.at)} · ${e.actor}</span></li>`,
  )}</ol>
  <p class="muted">Placed ${dateTime(order.createdAt)}</p>
</section>`;
}

/** @param {Ctx} c */
async function detail(c) {
  const [order, settings] = await Promise.all([getOrder(c.env.DB, c.params[0]), getSettings(c.env.DB)]);
  if (!order) return notFound(c.url);
  if (order.kind === "popup") return redirect("/admin/popups");
  return adminPage({
    title: order.id,
    section: "orders",
    url: c.url,
    body: orderDetailBody(order, settings, todayInMalaysia(c.now)),
  });
}

/** @param {Ctx} c */
async function move(c) {
  const id = c.params[0];
  const to = field(c.form, "to", 30);
  const back = returnPath(field(c.form, "back"), `/admin/orders/${id}`);
  const moved = isStatus(to) && (await c.deps.updateStatus(c.env, id, to, c.admin));
  const [path, hash] = back.split("#");
  return redirect(withFlash(path, moved ? "moved" : "stale", hash));
}

/** @type {Route[]} */
export const orderRoutes = [
  { method: "GET", path: /^\/admin$/, handle: home },
  { method: "GET", path: /^\/admin\/orders\/(BIC-[A-Z0-9]{6})$/, handle: detail },
  { method: "POST", path: /^\/admin\/orders\/(BIC-[A-Z0-9]{6})\/status$/, handle: move },
];
