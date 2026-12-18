// @ts-check
// Orders: the lists and search, one order at a glance, and what Marina does to it: move it along, take a move back,
// change its day or plaques, keep a private note, sort out a refund, send a failed email again, print a box label.

import { bookedByDay, dayOverrides, getOrder, getSettings, listOrders, orderCounts, searchOrders } from "../db.js";
import { addDays, capacityOn, isDate, todayInMalaysia } from "../domain/calendar.js";
import { MESSAGE_MAX } from "../domain/catalog.js";
import { rm } from "../domain/money.js";
import { CONFIRMED, EDITABLE, isStanding, refundOwed, standingOf } from "../domain/order.js";
import { slotText } from "../domain/settings.js";
import { whatsappText } from "../emails/messages.js";
import { field, html, redirect } from "../http.js";
import { longDate } from "../notify.js";
import { NOTE_MAX, PAID_AFTER_CANCEL } from "../orders/commands.js";
import { FAILED, failedEmails } from "./inbox.js";
import {
  adminPage,
  contact,
  count,
  dateTime,
  formField,
  ICONS,
  notFound,
  pill,
  returnPath,
  STATUS_LABEL,
  shortDate,
  whatsapp,
  withFlash,
} from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../db.js").Order} Order */
/** @typedef {import("../db.js").EventKind} EventKind */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("../http.js").Html} Html */
/** @typedef {import("./ui.js").FormError} FormError */
/** @typedef {import("./ui.js").Section} Section */
/** @typedef {import("./inbox.js").FailedEmail} FailedEmail */
/** @typedef {import("../emails/messages.js").WatchedEmail} WatchedEmail */

const SHOWS = {
  upcoming: "Upcoming",
  new: "New",
  waiting: "Unpaid",
  past: "Past",
  cancelled: "Cancelled",
};
/** @typedef {keyof typeof SHOWS} Show */

/** Rows per page on the history lists, Past and Cancelled. */
const PAGE = 100;
/** Search results shown; enough to find someone, few enough to scan. */
const SEARCH_LIMIT = 50;
/** Marina's note on an order: a line or two, not a diary. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** The one step forward from each standing, and its button. @type {Partial<Record<Standing, { to: Standing, label: string }>>} */
const FORWARD = {
  paid: { to: "baking", label: "Start baking" },
  baking: { to: "ready", label: "Ready to collect" },
  ready: { to: "collected", label: "Collected" },
};

/** Where an undo takes each standing back to, and what the order page's undo button says. @type {Partial<Record<Standing, { to: Standing, label: string }>>} */
const BACK = {
  baking: { to: "paid", label: "Undo: not baking yet" },
  ready: { to: "baking", label: "Undo: not ready yet" },
  collected: { to: "ready", label: "Undo: not collected yet" },
  no_show: { to: "ready", label: "Undo: back to Ready" },
};

/** What the customer hears when an order arrives at a standing. An undo can't take the email back. @type {Partial<Record<Standing, string>>} */
const TELLS = {
  ready: "The customer gets an email that it's ready.",
  collected: "The customer gets a thank-you email.",
};

/** How the flash describes an order that has just arrived at a standing. @type {Partial<Record<Standing, string>>} */
const ARRIVED = {
  paid: "back to To bake",
  baking: "now baking",
  ready: "ready to collect",
  collected: "collected",
  cancelled: "cancelled",
  no_show: "marked as didn't collect",
};

/** How the order page introduces the collection day: before it, and once it has passed. @type {Record<Standing, [string, string]>} */
const DATE_WORD = {
  pending_payment: ["Collecting", "Was due"],
  paid: ["Collecting", "Was due"],
  baking: ["Collecting", "Was due"],
  ready: ["Collecting", "Was due"],
  collected: ["Collected", "Collected"],
  // The pill beside the name already says why.
  expired: ["Was for", "Was for"],
  cancelled: ["Was for", "Was for"],
  no_show: ["Didn't collect", "Didn't collect"],
};

/** The retention job blanks old orders' names. @param {{ name: string }} o */
const nameOf = (o) => o.name || "Details removed";

/** "Today", "Tomorrow" or "Sat 12 Dec". @param {string} date @param {string} today */
export const dayName = (date, today) =>
  date === today ? "Today" : date === addDays(today, 1) ? "Tomorrow" : shortDate(date);

/** The list an order belongs in, for the way back to it. @param {ListedOrder} o @param {string} today @returns {Show} */
const homeList = (o, today) => {
  const s = standingOf(o);
  if (s === "cancelled" || s === "expired" || s === "no_show") return "cancelled";
  if (o.pickupDate < today) return "past";
  return s === "pending_payment" ? "waiting" : "upcoming";
};

/** A confirmed order collected today lives on Today, so its pages light up Today. @param {ListedOrder} o @param {string} today */
const onToday = (o, today) => o.pickupDate === today && CONFIRMED.includes(o.status);

/** @param {ListedOrder} o @param {string} today @returns {Section} */
const sectionOf = (o, today) => (onToday(o, today) ? "today" : "orders");

/**
 * One button that moves an order, in its own form. `from` is the standing the page shows, so the server can refuse a
 * tap made on a page that has gone stale.
 * @param {string} id @param {Standing} from @param {Standing} to @param {string} back
 * @param {{ label: string, cls: string, undo?: boolean }} button
 */
const moveForm = (id, from, to, back, { label, cls, undo = false }) =>
  html`<form method="post" action="/admin/orders/${id}/status">
  <input type="hidden" name="back" value="${back}">
  <input type="hidden" name="from" value="${from}">
  ${undo ? html`<input type="hidden" name="undo" value="1">` : ""}
  <button class="btn ${cls}" name="to" value="${to}">${label}</button>
</form>`;

/** A button that posts to one of the order's own actions. @param {string} id @param {string} action @param {string} label @param {string} cls @param {Html | string} [fields] */
const actionForm = (id, action, label, cls, fields = "") =>
  html`<form method="post" action="/admin/orders/${id}/${action}">${fields}<button class="btn ${cls}">${label}</button></form>`;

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

/** Marina's own note, marked so it can't be mistaken for the customer's. @param {string} note */
const adminNoteBlock = (note) =>
  note ? html`<p class="note admin-note"><span class="note-label">Your note</span>${note}</p>` : "";

/**
 * What to say after a move: who and where it stands now, with a way back while there is one. `standing` is where the
 * move took it, which the caller has checked the order still is.
 * @param {Pick<Order, "id" | "name">} order @param {Standing} standing @param {string} back
 */
export function movedFlash(order, standing, back) {
  const undo = BACK[standing];
  return html`<span><strong>${nameOf(order)}</strong>: ${ARRIVED[standing] ?? STATUS_LABEL[standing]}.</span>
${undo ? moveForm(order.id, standing, undo.to, back, { label: "Undo", cls: "small", undo: true }) : ""}`;
}

/**
 * The message a moved card or the order page carries after a redirect, if the redirect is about this order.
 * A "moved" message shows only while the order is still where the move left it: a refresh after someone else moved
 * it again would otherwise offer an Undo that takes back their move.
 * @param {URL} url @param {Pick<Order, "id" | "name" | "status" | "closedReason">} order @param {string} back
 * @returns {Html | null}
 */
export function noticeFor(url, order, back) {
  if (url.searchParams.get("o") !== order.id) return null;
  const m = url.searchParams.get("m");
  if (m === "moved")
    return url.searchParams.get("s") === standingOf(order) ? movedFlash(order, standingOf(order), back) : null;
  if (m === "undone") return html`<span><strong>${nameOf(order)}</strong>: undone.</span>`;
  if (m === "stale") return html`<span>That order had already changed. This is how it stands now.</span>`;
  return null;
}

/**
 * An order on today's collection timeline: who, what to hand over, and the one next step.
 * @param {ListedOrder} order @param {string} back  Where the status button returns to.
 * @param {{ settings: Settings, today: string, notice?: Html | null }} v
 *   `notice`: she has just acted on this card, so say what happened here, where she is looking, and land focus on it.
 */
export function pickupCard(order, back, { settings, today, notice }) {
  const standing = standingOf(order);
  const next = FORWARD[standing];
  const here = `${back}#o-${order.id}`;
  const focus = notice ? html` tabindex="-1" autofocus` : "";
  const message = notice ? html`<div class="flash">${notice}</div>` : "";
  const link = html`<a href="/admin/orders/${order.id}">${order.name}</a>`;
  if (standing === "collected") {
    return html`<article class="pickup done" id="o-${order.id}"${focus}>
  <header class="pickup-head"><h4>${link}</h4>${pill(standing)}</header>
  ${message}
</article>`;
  }
  return html`<article class="pickup" id="o-${order.id}"${focus}>
  <header class="pickup-head"><h4>${link}</h4>${pill(standing)}</header>
  ${message}
  ${itemList(order.items)}
  ${order.note ? html`<p class="note">${order.note}</p>` : ""}
  ${adminNoteBlock(order.adminNote)}
  <div class="pickup-actions">
    ${next ? moveForm(order.id, standing, next.to, here, { label: next.label, cls: "primary" }) : ""}
    ${
      standing === "ready" && order.phone
        ? html`<a class="btn wa" href="${whatsapp(order.phone, whatsappText(order, settings, today))}" target="_blank" rel="noopener" aria-label="WhatsApp ${order.name}">${ICONS.whatsapp}</a>`
        : ""
    }
  </div>
  ${next && TELLS[next.to] ? html`<p class="hint">${TELLS[next.to]}</p>` : ""}
</article>`;
}

/**
 * @typedef {object} RowOptions
 * @property {(o: ListedOrder) => string | undefined} [extra]  A second line under the order.
 * @property {boolean} [dated]  Say the day on each row, for lists not grouped by day.
 * @property {boolean} [pills]  Show each row's status; off where every row has the same one.
 */

/** @param {ListedOrder} o @param {Settings} settings @param {RowOptions} options */
const orderRow = (o, settings, { extra, dated = false, pills = true }) => {
  const more = extra?.(o);
  return html`<li><a class="row-link" href="/admin/orders/${o.id}">
  <span class="row-text">
    <strong>${nameOf(o)}${o.adminNote ? html` <span class="marker" title="You left a note">Note</span>` : ""}</strong>
    <span class="muted">${dated ? `${shortDate(o.pickupDate)}, ` : ""}${slotText(settings, o)} · ${itemSummary(o.items)}</span>
    ${more ? html`<span class="muted">${more}</span>` : ""}
  </span>
  ${pills ? pill(standingOf(o)) : ""}${ICONS.chevron}
</a></li>`;
};

/** @param {ListedOrder[]} orders @param {Settings} settings @param {RowOptions} [options] */
export const orderRows = (orders, settings, options = {}) =>
  html`<ul class="rows card">${orders.map((o) => orderRow(o, settings, options))}</ul>`;

/**
 * Orders as rows under a heading per collection day.
 * @param {ListedOrder[]} orders @param {Settings} settings @param {string} today @param {RowOptions} [options]
 */
export function ordersByDay(orders, settings, today, options) {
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
  ${orderRows(list, settings, options)}
</section>`,
  );
}

/**
 * @typedef {object} OrdersView
 * @property {Show} show
 * @property {string} today
 * @property {Settings} settings
 * @property {ListedOrder[]} orders  The list `show` asks for, or the search results.
 * @property {Partial<Record<Show, number>>} counts
 * @property {string} query  What she searched for; empty when not searching.
 * @property {number} page  1 for the newest page of a history list.
 * @property {boolean} older  There is another page after this one.
 */

/** @type {Record<Show, string>} */
const EMPTY = {
  upcoming: "No orders booked yet. Paid orders show up here.",
  new: "No new orders since this time yesterday.",
  waiting: "Nobody is part-way through paying.",
  past: "No past orders yet.",
  cancelled: "No cancelled orders.",
};

/** @param {OrdersView} v */
const searchResults = (v) =>
  html`<h2 class="section-head">${v.orders.length ? `Matching “${v.query}”` : `Nothing matches “${v.query}”`}</h2>
${v.orders.length ? orderRows(v.orders, v.settings, { dated: true }) : ""}
${
  /^(?:BIC-?)?[A-Z0-9]{6}$/i.test(v.query)
    ? ""
    : html`<p class="muted search-note">Older orders past the privacy period have no name, email or phone to search by. Search by order number instead.</p>`
}
<p class="after"><a class="tap" href="/admin/orders">Clear search</a></p>`;

/** @param {OrdersView} v */
function showList(v) {
  if (!v.orders.length) return html`<p class="calm">${EMPTY[v.show]}</p>`;
  const held = (/** @type {ListedOrder} */ o) =>
    o.status === "pending_payment" && o.holdUntil ? `Held until ${dateTime(o.holdUntil)}` : undefined;
  const list =
    v.show === "cancelled"
      ? orderRows(v.orders, v.settings, { dated: true })
      : ordersByDay(v.orders, v.settings, v.today, { extra: held, pills: v.show !== "waiting" });
  return html`${list}${
    v.older
      ? html`<p class="after"><a class="tap" href="/admin/orders?show=${v.show}&amp;page=${v.page + 1}">Show older</a></p>`
      : ""
  }`;
}

/** @param {OrdersView} v */
export function ordersBody(v) {
  return html`<h1>Orders</h1>
<form class="search" role="search" method="get" action="/admin/orders">
  <label class="sr-only" for="f-q">Search orders</label>
  <input type="search" id="f-q" name="q" value="${v.query}" placeholder="Name, phone or order no." autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
  <button class="btn soft">Search</button>
</form>
${
  v.query
    ? searchResults(v)
    : html`<nav class="chips" aria-label="Which orders">${Object.entries(SHOWS).map(([id, label]) => {
        const n = v.counts[/** @type {Show} */ (id)];
        return html`<a href="/admin/orders?show=${id}"${id === v.show ? html` aria-current="page"` : ""}>${label}${n ? html` <span class="count">${n}</span>` : ""}</a>`;
      })}</nav>
${showList(v)}`
}`;
}

/** @param {Ctx} c */
async function list(c) {
  const db = c.env.DB;
  const param = c.url.searchParams.get("show") ?? "";
  const show = /** @type {Show} */ (Object.hasOwn(SHOWS, param) ? param : "upcoming");
  const query = (c.url.searchParams.get("q") ?? "").trim().slice(0, 100);
  const page = Math.max(1, Math.min(1000, Number.parseInt(c.url.searchParams.get("page") ?? "1", 10) || 1));
  const today = todayInMalaysia(c.now);
  const paidSince = new Date(c.now.getTime() - DAY_MS).toISOString();
  const history = { limit: PAGE + 1, offset: (page - 1) * PAGE };
  /** @type {Record<Show, () => Promise<ListedOrder[]>>} */
  const lists = {
    upcoming: () => listOrders(db, { from: today, statuses: CONFIRMED }),
    new: () => listOrders(db, { from: today, statuses: CONFIRMED, paidSince }),
    waiting: () => listOrders(db, { from: today, statuses: ["pending_payment"] }),
    past: () => listOrders(db, { to: addDays(today, -1), order: "desc", ...history }),
    cancelled: () => listOrders(db, { statuses: ["cancelled", "expired"], order: "changed", ...history }),
  };
  const paged = !query && (show === "past" || show === "cancelled");
  const [settings, counts, found] = await Promise.all([
    getSettings(db),
    orderCounts(db, today, paidSince),
    query ? searchOrders(db, query, SEARCH_LIMIT) : lists[show](),
  ]);
  return adminPage({
    title: "Orders",
    section: "orders",
    url: c.url,
    badges: c.badges,
    body: ordersBody({
      show,
      today,
      settings,
      orders: paged ? found.slice(0, PAGE) : found,
      counts,
      query,
      page,
      older: paged && found.length > PAGE,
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

/** History entries that aren't a status. @type {Record<"refunded" | "changed", string>} */
const DID = { refunded: "Marked refunded", changed: "Day, time or plaque changed" };

/** @param {EventKind} kind */
const eventLabel = (kind) => (kind === "refunded" || kind === "changed" ? DID[kind] : STATUS_LABEL[kind]);

/** @param {Order} order @param {string} admin */
const history = (order, admin) =>
  html`<ol class="history">${order.events.map((e) =>
    e.actor === PAID_AFTER_CANCEL
      ? html`<li><span>Paid after it was cancelled</span> <span class="muted">${dateTime(e.at)}</span></li>`
      : html`<li><span>${eventLabel(e.status)}</span> <span class="muted">${dateTime(e.at)} · ${actorName(e.actor, admin)}</span></li>`,
  )}</ol>`;

/** @param {Order} order */
const payment = (order) =>
  order.paidAt
    ? html`<p class="muted">Paid ${dateTime(order.paidAt)}${order.refundedAt ? html`. Refunded ${dateTime(order.refundedAt)}` : ""}</p>`
    : order.status === "pending_payment"
      ? html`<p class="muted">Not paid yet.${order.holdUntil ? ` Held until ${dateTime(order.holdUntil)}.` : ""}</p>
  ${order.paymentUrl ? html`<p class="muted">Payment link to send them: <a href="${order.paymentUrl}" class="break">${order.paymentUrl}</a></p>` : ""}`
      : order.refundedAt
        ? html`<p class="muted">Refunded ${dateTime(order.refundedAt)}</p>`
        : html`<p class="muted">Not paid.</p>`;

/**
 * How full a collection day is, for warning Marina before she adds to it. `capacity` 0 means the day is closed.
 * @typedef {{ date: string, capacity: number, booked: number }} DayLoad
 */

/** @param {Ctx} c @param {string} date @param {Settings} settings @returns {Promise<DayLoad>} */
async function dayLoad(c, date, settings) {
  const [overrides, booked] = await Promise.all([
    dayOverrides(c.env.DB, date, date),
    bookedByDay(c.env.DB, date, date, c.now),
  ]);
  return { date, capacity: capacityOn(settings, date, overrides[0]?.capacity), booked: booked.get(date) ?? 0 };
}

/**
 * The warning for adding `cakes` to a day, or null when they fit.
 * @param {DayLoad} load @param {number} cakes @param {string} verb  What she is about to do: "Baking it", "Moving it here".
 */
export function overWarning(load, cakes, verb) {
  if (load.capacity === 0) return `${longDate(load.date)} is closed. ${verb} adds ${count(cakes, "cake")} anyway.`;
  if (load.booked + cakes <= load.capacity) return null;
  return `${longDate(load.date)} is full: ${load.booked} of ${count(load.capacity, "cake")} booked. ${verb} makes ${load.booked + cakes}.`;
}

/**
 * @typedef {object} DetailView
 * @property {Order} order
 * @property {Settings} settings
 * @property {string} today
 * @property {string} admin
 * @property {Html | null} [notice]  A message about what she just did here.
 * @property {boolean} [undoInFlash]  The notice carries its own Undo, so the bottom one steps aside.
 * @property {FailedEmail[]} [failed]  This order's customer emails that didn't send.
 * @property {string | null} [overDay]  Baking a paid-after-cancel order would overfill or open its day.
 */

/** @param {Order} order @param {FailedEmail[]} failed @param {string} wa */
const failedNotice = (order, failed, wa) =>
  failed.map(
    (f) => html`<div class="alert order-alert">
  <p><strong>${FAILED[f.what].title}.</strong> ${FAILED[f.what].todo}</p>
  <div class="row">
    ${order.email ? actionForm(order.id, "resend", "Resend email", "small", html`<input type="hidden" name="what" value="${f.what}">`) : ""}
    ${order.phone ? html`<a class="btn small wa" href="${whatsapp(order.phone, wa)}" target="_blank" rel="noopener">${ICONS.whatsapp}WhatsApp</a>` : ""}
  </div>
</div>`,
  );

/**
 * @param {Order} order @param {boolean} late  Paid after she cancelled.
 * @param {boolean} bakeable  Its day is still ahead, so baking it after all is possible.
 * @param {string | null} overDay
 */
const refundNotice = (order, late, bakeable, overDay) =>
  html`<div class="alert order-alert">
  ${
    late
      ? html`<p><strong>Paid after you cancelled.</strong> ${rm(order.totalSen)} arrived for this order. ${bakeable ? "Refund it in CHIP, or bake it after all." : "Its day has passed, so refund it in CHIP."}</p>
  ${bakeable && overDay ? html`<p>${overDay}</p>` : ""}`
      : html`<p><strong>Refund owed.</strong> They paid ${rm(order.totalSen)} and the order is cancelled. Refund it in CHIP, then mark it refunded.</p>`
  }
  <div class="row">
    ${late && bakeable ? actionForm(order.id, "reinstate", "Bake it after all", "small") : ""}
    <form method="post" action="/admin/orders/${order.id}/refunded"><button class="btn small soft" data-confirm="Have you sent ${rm(order.totalSen)} back to ${order.name} in CHIP? Marking it refunded takes it off your list.">Mark refunded</button></form>
  </div>
  ${late && bakeable ? html`<p class="hint">Baking it emails the customer their booking confirmation.</p>` : ""}
</div>`;

/** The box label, shown only when printing. @param {Order} order @param {Settings} settings */
const printLabel = (order, settings) =>
  html`<section class="print-label" aria-hidden="true">
  <p class="print-label-id">${order.id}</p>
  <h2>${nameOf(order)}</h2>
  <p><strong>${longDate(order.pickupDate)}, ${slotText(settings, order)}</strong></p>
  ${itemList(order.items)}
  ${order.note ? html`<p class="note">${order.note}</p>` : ""}
</section>`;

/** @param {Order} order */
const noteForm = (order) =>
  html`<form class="card stack note-form" method="post" action="/admin/orders/${order.id}/note">
  ${formField({
    label: "Your note",
    name: "note",
    hint: "Only you see this. It shows on the order's card and in lists.",
    control: (attrs) => html`<textarea rows="2" maxlength="${NOTE_MAX}"${attrs}>${order.adminNote}</textarea>`,
  })}
  <button class="btn soft">Save note</button>
</form>`;

/** @param {DetailView} v */
export function orderDetailBody({
  order,
  settings,
  today,
  admin,
  notice = null,
  undoInFlash = false,
  failed = [],
  overDay = null,
}) {
  const here = `/admin/orders/${order.id}`;
  const standing = standingOf(order);
  const next = FORWARD[standing];
  const undo = BACK[standing];
  const cancellable = standing === "pending_payment" || standing === "paid";
  const paidLate = order.events.some((e) => e.actor === PAID_AFTER_CANCEL);
  const owed = refundOwed(order, paidLate);
  const wa = whatsappText(order, settings, today);
  const [before, after] = DATE_WORD[standing];
  return html`<p class="crumb">${
    onToday(order, today)
      ? html`<a href="/admin#o-${order.id}">Today</a>`
      : html`<a href="/admin/orders?show=${homeList(order, today)}">Orders</a>`
  }</p>
${notice ? html`<div class="flash" tabindex="-1" autofocus>${notice}</div>` : ""}
<header class="page-head">
  <h1>${nameOf(order)}</h1>
  ${pill(standing)}
</header>
<p class="lede">${order.pickupDate < today ? after : before} <strong>${longDate(order.pickupDate)}, ${slotText(settings, order)}</strong></p>
${owed ? refundNotice(order, paidLate, order.pickupDate >= today, overDay) : ""}
${failedNotice(order, failed, wa)}
${
  next
    ? html`<section class="next">
  ${moveForm(order.id, standing, next.to, here, { label: next.label, cls: "primary big" })}
  ${TELLS[next.to] ? html`<p class="hint">${TELLS[next.to]}</p>` : ""}
  ${
    standing === "ready" && order.pickupDate <= today
      ? html`${moveForm(order.id, standing, "no_show", here, { label: "Didn't collect", cls: "soft" })}
  <p class="hint">For a cake nobody came for. The customer isn't emailed.</p>`
      : ""
  }
</section>`
    : ""
}
${contact(order, wa)}
<section class="card">
  <h2>${order.items.reduce((n, i) => n + i.qty, 0) === 1 ? "The cake" : "The cakes"}</h2>
  ${itemList(order.items, true)}
  ${order.note ? html`<p class="note"><span class="note-label">Customer's note</span>${order.note}</p>` : ""}
  <p class="total"><span>Total</span> <span>${rm(order.totalSen)}</span></p>
  ${payment(order)}
  ${order.kind === "custom" && order.requestId ? html`<p><a class="tap" href="/admin/requests/${order.requestId}">See the custom request</a></p>` : ""}
  <div class="row order-tools">
    ${EDITABLE.includes(order.status) ? html`<a class="btn soft small" href="${here}/edit">Change day, time or plaque</a>` : ""}
    ${["cancelled", "expired"].includes(standing) ? "" : html`<button type="button" class="btn soft small no-print" data-print hidden>Print label</button>`}
  </div>
</section>
${noteForm(order)}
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
  (undo && !undoInFlash) || cancellable
    ? html`<div class="other-actions">
  ${undo && !undoInFlash ? moveForm(order.id, standing, undo.to, here, { label: undo.label, cls: "soft", undo: true }) : ""}
  ${cancellable ? html`<a class="btn danger" href="${here}/cancel">Cancel order</a>` : ""}
</div>`
    : ""
}
${printLabel(order, settings)}`;
}

/** The confirmation before a cancel, as a page so it works without JavaScript. @param {Order} order */
export function cancelBody(order) {
  const here = `/admin/orders/${order.id}`;
  const standing = standingOf(order);
  return html`<p class="crumb"><a href="${here}">${order.name}</a></p>
<h1>Cancel ${order.name}'s order?</h1>
<div class="card">
  ${itemList(order.items)}
  <p>${
    order.status === "pending_payment"
      ? "They haven't paid. Their payment link stops working and the day frees up."
      : html`They paid ${rm(order.totalSen)}. Cancelling doesn't refund it, so send the refund in CHIP yourself. It stays in Needs you until you mark it refunded.`
  }</p>
  <p>The customer gets an email that the order is cancelled. You can't undo this.</p>
</div>
<div class="other-actions">
  ${moveForm(order.id, standing, "cancelled", here, { label: "Cancel order", cls: "danger solid" })}
  <a class="btn soft" href="${here}">Keep order</a>
</div>`;
}

/** @param {Ctx} c */
async function detail(c) {
  const [order, settings] = await Promise.all([getOrder(c.env.DB, c.params[0]), getSettings(c.env.DB)]);
  if (!order) return notFound(c.url);
  if (order.kind === "popup") return redirect(order.popupId ? `/admin/popups/${order.popupId}` : "/admin/popups");
  const today = todayInMalaysia(c.now);
  const here = `/admin/orders/${order.id}`;
  const paidLate = order.events.some((e) => e.actor === PAID_AFTER_CANCEL);
  const [failed, overDay] = await Promise.all([
    failedEmails(c.env.DB, c.now, today, order.id),
    paidLate && refundOwed(order, paidLate)
      ? dayLoad(c, order.pickupDate, settings).then((load) => overWarning(load, order.cakes, "Baking it"))
      : null,
  ]);
  const notice = noticeFor(c.url, order, here);
  return adminPage({
    title: nameOf(order),
    section: sectionOf(order, today),
    url: c.url,
    badges: c.badges,
    // A message about this order shows in the page, where focus lands; any other ?m= shows in the usual place.
    flash: notice ? null : undefined,
    body: orderDetailBody({
      order,
      settings,
      today,
      admin: c.admin,
      notice,
      undoInFlash: notice !== null && c.url.searchParams.get("m") === "moved",
      failed,
      overDay,
    }),
  });
}

/** @param {Ctx} c */
async function confirmCancel(c) {
  const order = await getOrder(c.env.DB, c.params[0]);
  if (!order) return notFound(c.url);
  const standing = standingOf(order);
  if (standing !== "pending_payment" && standing !== "paid") return redirect(`/admin/orders/${order.id}`);
  return adminPage({
    title: "Cancel order",
    section: sectionOf(order, todayInMalaysia(c.now)),
    url: c.url,
    badges: c.badges,
    body: cancelBody(order),
  });
}

/** @param {Ctx} c */
async function move(c) {
  const id = c.params[0];
  const to = field(c.form, "to", 30);
  const from = field(c.form, "from", 30);
  const back = new URL(returnPath(field(c.form, "back"), `/admin/orders/${id}`), "http://admin.invalid");
  // A form without `from` comes from a page older than this check: treat it as stale rather than guess.
  const moved =
    isStanding(to) && isStanding(from) && (await c.deps.orders.move(c.env, { orderId: id, to, from }, c.act)).ok;
  // An undo says "Undone" and offers nothing further: a second Undo would be a different move, not a redo.
  back.searchParams.set("m", !moved ? "stale" : c.form.has("undo") ? "undone" : "moved");
  back.searchParams.set("o", id);
  if (moved && !c.form.has("undo")) back.searchParams.set("s", to);
  return redirect(`${back.pathname}${back.search}${back.hash}`);
}

/** @param {Ctx} c */
async function saveNote(c) {
  const id = c.params[0];
  const note = field(c.form, "note", NOTE_MAX);
  const result = await c.deps.orders.setNote(c.env, { orderId: id, note }, c.act);
  return result.ok ? redirect(withFlash(`/admin/orders/${id}`, note ? "noted" : "note_cleared")) : notFound(c.url);
}

/** @param {Ctx} c */
async function refunded(c) {
  const id = c.params[0];
  const { ok } = await c.deps.orders.markRefunded(c.env, { orderId: id }, c.act);
  return redirect(withFlash(`/admin/orders/${id}`, ok ? "refunded" : "stale"));
}

/** @param {Ctx} c */
async function reinstate(c) {
  const id = c.params[0];
  const { ok } = await c.deps.orders.reinstate(c.env, { orderId: id }, c.act);
  return redirect(withFlash(`/admin/orders/${id}`, ok ? "reinstated" : "stale"));
}

/** @param {Ctx} c */
async function resend(c) {
  const id = c.params[0];
  const result = await c.deps.orders.resend(c.env, { orderId: id, what: field(c.form, "what", 20) }, c.act);
  if (result.ok) return redirect(withFlash(`/admin/orders/${id}`, "resent"));
  if (result.code === "not_found") return notFound(c.url);
  // An unknown email, or one that isn't failing any more: the page shows where things stand.
  if (result.code !== "upstream") return redirect(`/admin/orders/${id}`);
  return redirect(withFlash(`/admin/orders/${id}`, "resend_failed"));
}

/**
 * @typedef {object} EditDraft
 * @property {string} date
 * @property {string} slot
 * @property {string[]} messages  By line.
 */

/**
 * The form for moving an order to another day or time, or changing its plaques.
 * @param {{ order: Order, settings: Settings, today: string, draft: EditDraft, error?: FormError, warning?: string | null }} v
 */
export function editBody({ order, settings, today, draft, error, warning }) {
  const here = `/admin/orders/${order.id}`;
  const slots = settings.slots.some((s) => s.id === order.pickupSlot)
    ? settings.slots
    : [...settings.slots, { id: order.pickupSlot, label: slotText(settings, order) }];
  return html`<p class="crumb"><a href="${here}">${nameOf(order)}</a></p>
<h1>Change ${nameOf(order)}'s order</h1>
<form method="post" action="${here}/edit" class="card stack">
  ${
    warning
      ? html`<div class="alert order-alert" role="alert"><p>${warning}</p><p>Save anyway if you can fit it in.</p></div>
  <input type="hidden" name="confirm" value="${draft.date}">`
      : ""
  }
  ${formField({
    label: "Collection day",
    name: "date",
    error,
    cls: "narrow",
    control: (attrs) => html`<input type="date" min="${today}" required value="${draft.date}"${attrs}>`,
  })}
  ${formField({
    label: "Collection time",
    name: "slot",
    error,
    cls: "narrow",
    control: (attrs) =>
      html`<select${attrs}>${slots.map((s) => html`<option value="${s.id}"${s.id === draft.slot ? html` selected` : ""}>${s.label}</option>`)}</select>`,
  })}
  ${order.items.map((item, i) =>
    formField({
      label: `Plaque on ${item.qty}× ${item.name} ${item.sizeLabel}`,
      name: `message-${i}`,
      hint: i === 0 ? `Up to ${MESSAGE_MAX} characters. Leave empty for no plaque. Prices stay as paid.` : undefined,
      error,
      control: (attrs) =>
        html`<input type="text" maxlength="${MESSAGE_MAX}" autocomplete="off" value="${draft.messages[i] ?? ""}"${attrs}>`,
    }),
  )}
  <p class="hint">The customer gets an email with the new details.</p>
  <button class="btn primary big">${warning ? "Save anyway" : "Save changes"}</button>
</form>
<p class="after"><a class="tap" href="${here}">Keep it as it is</a></p>`;
}

/** @param {Ctx} c @param {Order} order @param {Settings} settings @param {EditDraft} draft @param {{ error?: FormError, warning?: string | null }} [problems] */
const editPage = (c, order, settings, draft, problems = {}) =>
  adminPage(
    {
      title: "Change order",
      section: sectionOf(order, todayInMalaysia(c.now)),
      url: c.url,
      badges: c.badges,
      body: editBody({ order, settings, today: todayInMalaysia(c.now), draft, ...problems }),
      error: problems.error,
    },
    { status: problems.error ? 400 : 200 },
  );

/** @param {Ctx} c */
async function editForm(c) {
  const [order, settings] = await Promise.all([getOrder(c.env.DB, c.params[0]), getSettings(c.env.DB)]);
  if (!order) return notFound(c.url);
  // A pass's time is its pop-up's; changing it here would move it off the pop-up's day.
  if (order.kind === "popup" || !EDITABLE.includes(order.status)) return redirect(`/admin/orders/${order.id}`);
  return editPage(c, order, settings, {
    date: order.pickupDate,
    slot: order.pickupSlot,
    messages: order.items.map((i) => i.message),
  });
}

/** @param {Ctx} c */
async function saveEdit(c) {
  const [order, settings] = await Promise.all([getOrder(c.env.DB, c.params[0]), getSettings(c.env.DB)]);
  if (!order) return notFound(c.url);
  if (order.kind === "popup" || !EDITABLE.includes(order.status))
    return redirect(withFlash(`/admin/orders/${order.id}`, "stale"));
  /** @type {EditDraft} */
  const draft = {
    date: field(c.form, "date", 10),
    slot: field(c.form, "slot", 20),
    messages: order.items.map((_, i) => field(c.form, `message-${i}`, 200)),
  };
  // Moving to a full or closed day is Marina's call, so it asks once instead of refusing. Her yes is for that day only.
  const today = todayInMalaysia(c.now);
  if (
    field(c.form, "confirm", 10) !== draft.date &&
    draft.date !== order.pickupDate &&
    isDate(draft.date) &&
    draft.date >= today
  ) {
    const warning = overWarning(await dayLoad(c, draft.date, settings), order.cakes, "Moving it there");
    if (warning) return editPage(c, order, settings, draft, { warning });
  }
  const result = await c.deps.orders.changeBooking(
    c.env,
    { orderId: order.id, pickupDate: draft.date, pickupSlot: draft.slot, messages: draft.messages },
    c.act,
  );
  if (!result.ok) {
    // The command names fields by its input; the form names them its own way.
    const field = result.field
      ?.replace(/^messages\.(\d+)$/, "message-$1")
      .replace(/^pickupDate$/, "date")
      .replace(/^pickupSlot$/, "slot");
    return editPage(c, order, settings, draft, { error: { error: result.error, field } });
  }
  return redirect(withFlash(`/admin/orders/${order.id}`, result.changed ? "changed" : "unchanged"));
}

const ORDER = "(BIC-[A-Z0-9]{6})";

/** @type {Route[]} */
export const orderRoutes = [
  { method: "GET", path: /^\/admin\/orders$/, handle: list },
  { method: "GET", path: new RegExp(`^/admin/orders/${ORDER}$`), handle: detail },
  { method: "GET", path: new RegExp(`^/admin/orders/${ORDER}/cancel$`), handle: confirmCancel },
  { method: "GET", path: new RegExp(`^/admin/orders/${ORDER}/edit$`), handle: editForm },
  { method: "POST", path: new RegExp(`^/admin/orders/${ORDER}/edit$`), handle: saveEdit },
  { method: "POST", path: new RegExp(`^/admin/orders/${ORDER}/status$`), handle: move },
  { method: "POST", path: new RegExp(`^/admin/orders/${ORDER}/note$`), handle: saveNote },
  { method: "POST", path: new RegExp(`^/admin/orders/${ORDER}/refunded$`), handle: refunded },
  { method: "POST", path: new RegExp(`^/admin/orders/${ORDER}/reinstate$`), handle: reinstate },
  { method: "POST", path: new RegExp(`^/admin/orders/${ORDER}/resend$`), handle: resend },
];
