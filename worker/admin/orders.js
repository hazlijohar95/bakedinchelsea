// @ts-check
// Orders: the list, one order at a glance, and moving it along (bake, ready, collected, or cancel).

import { getOrder, getSettings, listOrders } from "../db.js";
import { addDays, todayInMalaysia } from "../domain/calendar.js";
import { rm } from "../domain/money.js";
import { CONFIRMED, canMove, isStatus, STATUSES } from "../domain/order.js";
import { slotText } from "../domain/settings.js";
import { field, html, redirect } from "../http.js";
import { longDate } from "../notify.js";
import { PAID_AFTER_CANCEL } from "../orders.js";
import {
  adminPage,
  contact,
  count,
  dateTime,
  ICONS,
  notFound,
  pill,
  returnPath,
  STATUS_LABEL,
  shortDate,
  whatsapp,
} from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../db.js").Order} Order */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/order.js").Status} Status */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("../http.js").Html} Html */

const SHOWS = {
  upcoming: "Upcoming",
  new: "New",
  waiting: "Waiting for payment",
  past: "Past",
};
/** @typedef {keyof typeof SHOWS} Show */

const PAST_LIMIT = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Where an order sits on the happy path. A move to a lower step is an undo. @type {Partial<Record<Status, number>>} */
const STEP = { pending_payment: 0, paid: 1, baking: 2, ready: 3, collected: 4 };

/** Button words for moving forward. @type {Partial<Record<Status, string>>} */
const FORWARD = { baking: "Start baking", ready: "Ready to collect", collected: "Collected" };

/** What the customer hears when an order arrives at a status. @type {Partial<Record<Status, string>>} */
const TELLS = {
  ready: "The customer gets an email that it's ready.",
  collected: "The customer gets a thank-you email.",
};

/** The undo button, named for what it takes back. Keyed by the status it returns to. @type {Partial<Record<Status, string>>} */
const UNDO = {
  paid: "Undo: not baking yet",
  baking: "Undo: not ready yet",
  ready: "Undo: not collected yet",
};

/** How the flash describes an order that has just arrived at a status. @type {Partial<Record<Status, string>>} */
const ARRIVED = {
  paid: "back to To bake",
  baking: "now baking",
  ready: "ready to collect",
  collected: "collected",
  cancelled: "cancelled",
};

/** The one step forward from a status, if there is one. @param {Status} status */
export const forwardOf = (status) =>
  STATUSES[status].next.find((to) => to !== "cancelled" && (STEP[to] ?? 0) > (STEP[status] ?? 0));

/** The step an undo goes back to. @param {Status} status */
const backOf = (status) =>
  STATUSES[status].next.find((to) => to !== "cancelled" && (STEP[to] ?? 0) < (STEP[status] ?? 0));

/** Paid in the last day: what "new" means while orders have no seen-by-Marina mark. @param {ListedOrder} o @param {Date} now */
export const isNew = (o, now) =>
  CONFIRMED.includes(o.status) && o.paidAt !== null && now.getTime() - new Date(o.paidAt).getTime() < DAY_MS;

/** The retention job blanks old orders' names. @param {{ name: string }} o */
const nameOf = (o) => o.name || "Details removed";

/** "Today", "Tomorrow" or "Sat 12 Dec". @param {string} date @param {string} today */
export const dayName = (date, today) =>
  date === today ? "Today" : date === addDays(today, 1) ? "Tomorrow" : shortDate(date);

/**
 * One button that moves an order, in its own form.
 * @param {string} id @param {Status} to @param {string} back
 * @param {{ label: string, cls: string, undo?: boolean }} button
 */
const moveForm = (id, to, back, { label, cls, undo = false }) =>
  html`<form method="post" action="/admin/orders/${id}/status">
  <input type="hidden" name="back" value="${back}">
  ${undo ? html`<input type="hidden" name="undo" value="1">` : ""}
  <button class="btn ${cls}" name="to" value="${to}">${label}</button>
</form>`;

/** @param {ListedOrder["items"]} items @param {boolean} [prices] */
export const itemList = (items, prices = false) =>
  html`<ul class="items">${items.map(
    (i) => html`<li>
    <span class="qty">${i.qty}×</span>
    <span class="cake">${i.name} <span class="size">${i.sizeLabel}</span></span>
    ${prices ? html`<span class="price">${rm(i.unitPriceSen * i.qty)}</span>` : ""}
    ${i.message ? html`<p class="plaque"><span class="plaque-label">Plaque</span> <mark>${i.message}</mark></p>` : ""}
  </li>`,
  )}</ul>`;

/** "1× Triple Chocolate 8", 2× Black Forest 6"". @param {ListedOrder["items"]} items */
const itemSummary = (items) => items.map((i) => `${i.qty}× ${i.name} ${i.sizeLabel}`).join(", ");

/**
 * An order on today's collection timeline: who, what to hand over, and the one next step.
 * @param {ListedOrder} order @param {string} back  Where the status button returns to.
 * @param {boolean} [justMoved]  She has just tapped this card: say what happened here, where she is looking.
 */
export function pickupCard(order, back, justMoved = false) {
  const next = forwardOf(order.status);
  const here = `${back}#o-${order.id}`;
  const moved = justMoved ? html`<div class="flash" role="status">${movedFlash(order, here)}</div>` : "";
  const link = html`<a href="/admin/orders/${order.id}">${order.name}</a>`;
  if (order.status === "collected") {
    return html`<article class="pickup done" id="o-${order.id}">
  <header class="pickup-head"><h4>${link}</h4>${pill(order.status)}</header>
  ${moved}
</article>`;
  }
  return html`<article class="pickup" id="o-${order.id}">
  <header class="pickup-head"><h4>${link}</h4>${pill(order.status)}</header>
  ${moved}
  ${itemList(order.items)}
  ${order.note ? html`<p class="note">${order.note}</p>` : ""}
  <div class="pickup-actions">
    ${next ? moveForm(order.id, next, here, { label: FORWARD[next] ?? "", cls: "primary" }) : ""}
    ${
      order.status === "ready" && order.phone
        ? html`<a class="btn wa" href="${whatsapp(order.phone)}" target="_blank" rel="noopener" aria-label="WhatsApp ${order.name}">${ICONS.whatsapp}</a>`
        : ""
    }
  </div>
</article>`;
}

/**
 * What to say after a move: who and where it stands now, with a way back while there is one.
 * @param {Pick<Order, "id" | "name" | "status">} order @param {string} back
 */
export function movedFlash(order, back) {
  const undo = backOf(order.status);
  return html`<span><strong>${nameOf(order)}</strong>: ${ARRIVED[order.status] ?? STATUS_LABEL[order.status]}.</span>
${undo ? moveForm(order.id, undo, back, { label: "Undo", cls: "small", undo: true }) : ""}`;
}

/** @param {ListedOrder} o @param {Settings} settings @param {string} [extra] */
const orderRow = (o, settings, extra) =>
  html`<li><a class="row-link" href="/admin/orders/${o.id}">
  <span class="row-text">
    <strong>${nameOf(o)}</strong>
    <span class="muted">${slotText(settings, o)} · ${itemSummary(o.items)}</span>
    ${extra ? html`<span class="muted">${extra}</span>` : ""}
  </span>
  ${pill(o.status)}${ICONS.chevron}
</a></li>`;

/** @param {ListedOrder[]} orders @param {Settings} settings @param {(o: ListedOrder) => string | undefined} [extra] */
export const orderRows = (orders, settings, extra) =>
  html`<ul class="rows card">${orders.map((o) => orderRow(o, settings, extra?.(o)))}</ul>`;

/**
 * Orders as rows under a heading per collection day.
 * @param {ListedOrder[]} orders @param {Settings} settings @param {string} today
 * @param {(o: ListedOrder) => string | undefined} [extra]
 */
export function ordersByDay(orders, settings, today, extra) {
  /** @type {Map<string, ListedOrder[]>} */
  const days = new Map();
  for (const o of orders) days.set(o.pickupDate, [...(days.get(o.pickupDate) ?? []), o]);
  return [...days].map(
    ([date, list]) => html`<section class="day">
  <h2 class="day-head">${date >= today ? html`<a href="/admin/calendar/${date}">${dayName(date, today)}</a>` : shortDate(date)}
    <span class="muted">${count(
      list.reduce((n, o) => n + o.cakes, 0),
      "cake",
    )}</span></h2>
  ${orderRows(list, settings, extra)}
</section>`,
  );
}

/**
 * @typedef {object} OrdersView
 * @property {Show} show
 * @property {string} today
 * @property {Settings} settings
 * @property {ListedOrder[]} orders  The list `show` asks for.
 * @property {Partial<Record<Show, number>>} counts
 */

/** @type {Record<Show, string>} */
const EMPTY = {
  upcoming: "No orders booked yet. Paid orders show up here.",
  new: "No new orders since this time yesterday.",
  waiting: "Nobody is part-way through paying.",
  past: "No past orders yet.",
};

/** @param {OrdersView} v */
export function ordersBody(v) {
  const held = (/** @type {ListedOrder} */ o) =>
    o.status === "pending_payment" && o.holdUntil ? `Held until ${dateTime(o.holdUntil)}` : undefined;
  return html`<h1>Orders</h1>
<nav class="chips" aria-label="Which orders">${Object.entries(SHOWS).map(([id, label]) => {
    const n = v.counts[/** @type {Show} */ (id)];
    return html`<a href="/admin/orders?show=${id}"${id === v.show ? html` aria-current="page"` : ""}>${label}${n ? html` <span class="count">${n}</span>` : ""}</a>`;
  })}</nav>
${v.orders.length ? ordersByDay(v.orders, v.settings, v.today, held) : html`<p class="calm">${EMPTY[v.show]}</p>`}`;
}

/** @param {Ctx} c */
async function list(c) {
  const db = c.env.DB;
  const param = c.url.searchParams.get("show") ?? "";
  const show = /** @type {Show} */ (Object.hasOwn(SHOWS, param) ? param : "upcoming");
  const today = todayInMalaysia(c.now);
  const [settings, current] = await Promise.all([getSettings(db), listOrders(db, { from: today })]);
  const lists = {
    upcoming: current.filter((o) => CONFIRMED.includes(o.status)),
    new: current.filter((o) => isNew(o, c.now)),
    waiting: current.filter((o) => o.status === "pending_payment"),
  };
  const orders =
    show === "past" ? await listOrders(db, { to: addDays(today, -1), order: "desc", limit: PAST_LIMIT }) : lists[show];
  return adminPage({
    title: "Orders",
    section: "orders",
    url: c.url,
    body: ordersBody({
      show,
      today,
      settings,
      orders,
      counts: { new: lists.new.length, waiting: lists.waiting.length },
    }),
  });
}

/** Who made a history entry, in Marina's words. @param {string} actor @param {string} admin */
const actorName = (actor, admin) =>
  actor === admin
    ? "you"
    : actor === "customer"
      ? "the customer"
      : actor === "payment"
        ? "the payment"
        : actor === "system"
          ? "automatic"
          : actor;

/** @param {Order} order @param {string} admin */
const history = (order, admin) =>
  html`<ol class="history">${order.events.map((e) =>
    e.actor === PAID_AFTER_CANCEL
      ? html`<li><span>Paid after it was cancelled</span> <span class="muted">${dateTime(e.at)}</span></li>`
      : html`<li><span>${STATUS_LABEL[e.status] ?? e.status}</span> <span class="muted">${dateTime(e.at)} · ${actorName(e.actor, admin)}</span></li>`,
  )}</ol>`;

/** @param {Order} order */
const payment = (order) =>
  order.paidAt
    ? html`<p class="muted">Paid ${dateTime(order.paidAt)}</p>`
    : order.status === "pending_payment"
      ? html`<p class="muted">Not paid yet.${order.holdUntil ? ` Held until ${dateTime(order.holdUntil)}.` : ""}</p>
  ${order.paymentUrl ? html`<p class="muted">Payment link to send them: <a href="${order.paymentUrl}" class="break">${order.paymentUrl}</a></p>` : ""}`
      : html`<p class="muted">Not paid.</p>`;

/**
 * @param {{ order: Order, settings: Settings, today: string, admin: string }} v
 */
export function orderDetailBody({ order, settings, today, admin }) {
  const here = `/admin/orders/${order.id}`;
  const next = forwardOf(order.status);
  const undo = backOf(order.status);
  const cancellable = canMove(order.status, "cancelled");
  const onToday = order.pickupDate === today && CONFIRMED.includes(order.status);
  return html`<p class="crumb">${
    onToday
      ? html`<a href="/admin#o-${order.id}">Today</a>`
      : html`<a href="/admin/orders?show=${order.pickupDate < today ? "past" : order.status === "pending_payment" ? "waiting" : "upcoming"}">Orders</a>`
  }</p>
<header class="page-head">
  <h1>${nameOf(order)}</h1>
  ${pill(order.status)}
</header>
<p class="lede">Collecting <strong>${longDate(order.pickupDate)}, ${slotText(settings, order)}</strong></p>
${
  order.events.some((e) => e.actor === PAID_AFTER_CANCEL)
    ? html`<p class="alert"><strong>Paid after you cancelled.</strong> ${rm(order.totalSen)} arrived for this order. Refund it in CHIP, or message the customer and bake it after all.</p>`
    : ""
}
${
  next
    ? html`<section class="next">
  ${moveForm(order.id, next, here, { label: FORWARD[next] ?? "", cls: "primary big" })}
  ${TELLS[next] ? html`<p class="hint">${TELLS[next]}</p>` : ""}
</section>`
    : ""
}
${contact(order)}
<section class="card">
  <h2>${order.items.reduce((n, i) => n + i.qty, 0) === 1 ? "The cake" : "The cakes"}</h2>
  ${itemList(order.items, true)}
  ${order.note ? html`<p class="note"><span class="note-label">Customer's note</span>${order.note}</p>` : ""}
  <p class="total"><span>Total</span> <span>${rm(order.totalSen)}</span></p>
  ${payment(order)}
  ${order.kind === "custom" && order.requestId ? html`<p><a class="tap" href="/admin/requests/${order.requestId}">See the custom request</a></p>` : ""}
</section>
<details class="card fold">
  <summary>Order number and history</summary>
  <dl class="facts">
    <div><dt>Order number</dt><dd>${order.id}</dd></div>
    <div><dt>Placed</dt><dd>${dateTime(order.createdAt)}</dd></div>
    ${order.paymentId ? html`<div><dt>CHIP payment</dt><dd class="break">${order.paymentId}</dd></div>` : ""}
  </dl>
  ${history(order, admin)}
</details>
${
  undo || cancellable
    ? html`<div class="other-actions">
  ${undo ? moveForm(order.id, undo, here, { label: UNDO[undo] ?? "Undo", cls: "soft", undo: true }) : ""}
  ${cancellable ? html`<a class="btn danger" href="${here}/cancel">Cancel order</a>` : ""}
</div>`
    : ""
}`;
}

/** The confirmation before a cancel, as a page so it works without JavaScript. @param {Order} order */
export function cancelBody(order) {
  const here = `/admin/orders/${order.id}`;
  return html`<p class="crumb"><a href="${here}">${order.name}</a></p>
<h1>Cancel ${order.name}'s order?</h1>
<div class="card">
  ${itemList(order.items)}
  <p>${
    order.status === "pending_payment"
      ? "They haven't paid. Their payment link stops working and the day frees up."
      : html`They paid ${rm(order.totalSen)}. Cancelling doesn't refund it, so send the refund in CHIP yourself.`
  }</p>
  <p>The customer gets an email that the order is cancelled. You can't undo this.</p>
</div>
<div class="other-actions">
  ${moveForm(order.id, "cancelled", here, { label: "Cancel order", cls: "danger solid" })}
  <a class="btn soft" href="${here}">Keep order</a>
</div>`;
}

/** @param {Ctx} c */
async function detail(c) {
  const [order, settings] = await Promise.all([getOrder(c.env.DB, c.params[0]), getSettings(c.env.DB)]);
  if (!order) return notFound(c.url);
  if (order.kind === "popup") return redirect("/admin/popups");
  const here = `/admin/orders/${order.id}`;
  return adminPage({
    title: nameOf(order),
    section: "orders",
    url: c.url,
    flash: c.url.searchParams.get("m") === "moved" ? movedFlash(order, here) : undefined,
    body: orderDetailBody({ order, settings, today: todayInMalaysia(c.now), admin: c.admin }),
  });
}

/** @param {Ctx} c */
async function confirmCancel(c) {
  const order = await getOrder(c.env.DB, c.params[0]);
  if (!order) return notFound(c.url);
  if (!canMove(order.status, "cancelled")) return redirect(`/admin/orders/${order.id}`);
  return adminPage({ title: "Cancel order", section: "orders", url: c.url, body: cancelBody(order) });
}

/** @param {Ctx} c */
async function move(c) {
  const id = c.params[0];
  const to = field(c.form, "to", 30);
  const back = new URL(returnPath(field(c.form, "back"), `/admin/orders/${id}`), "http://admin.invalid");
  const moved = isStatus(to) && (await c.deps.updateStatus(c.env, id, to, c.admin));
  // An undo says "Undone" and offers nothing further: a second Undo would be a different move, not a redo.
  back.searchParams.set("m", !moved ? "stale" : c.form.has("undo") ? "undone" : "moved");
  if (moved) back.searchParams.set("o", id);
  return redirect(`${back.pathname}${back.search}${back.hash}`);
}

/** @type {Route[]} */
export const orderRoutes = [
  { method: "GET", path: /^\/admin\/orders$/, handle: list },
  { method: "GET", path: /^\/admin\/orders\/(BIC-[A-Z0-9]{6})$/, handle: detail },
  { method: "GET", path: /^\/admin\/orders\/(BIC-[A-Z0-9]{6})\/cancel$/, handle: confirmCancel },
  { method: "POST", path: /^\/admin\/orders\/(BIC-[A-Z0-9]{6})\/status$/, handle: move },
];
