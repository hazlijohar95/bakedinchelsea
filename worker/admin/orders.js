// @ts-check
// Orders as data: the lists and search, one order at a glance, and what Marina does to it: move it along, take a move
// back, change its day or plaques, keep a private note, sort out a refund, send a failed email again. The admin app
// draws them (app/routes/_shell/orders/, app/components/order.tsx).

import { bookedByDay, dayOverrides } from "../db/calendar.js";
import { getOrder, listOrders, orderCounts, searchOrders } from "../db/orders.js";
import { getPopup } from "../db/popups.js";
import { getSettings } from "../db/settings.js";
import { capacityOn } from "../domain/calendar.js";
import { addDays, isDate, longDate, shortDate, todayInMalaysia } from "../domain/dates.js";
import { parseRm } from "../domain/money.js";
import {
  CONFIRMED,
  canMove,
  EDITABLE,
  isStanding,
  NOTE_MAX,
  PAID_AFTER_CANCEL,
  refundByPolicy,
  refundOwed,
  standingOf,
} from "../domain/order.js";
import { slotText } from "../domain/settings.js";
import { whatsappText } from "../emails/messages.js";
import { field } from "../http.js";
import { EMAIL_HOLD_MS } from "../result.js";
import { FAILED, failedEmails } from "./inbox.js";
import { count, returnPath, STATUS_LABEL, withFlash } from "./ui.js";

/** @typedef {import("./app.js").AdminCtx} AdminCtx */
/** @typedef {import("./app.js").ActionResult} ActionResult */
/** @typedef {import("../db/orders.js").Order} Order */
/** @typedef {import("../db/orders.js").EventKind} EventKind */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/order.js").Standing} Standing */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("./ui.js").Section} Section */
/** @typedef {import("../emails/messages.js").WatchedEmail} WatchedEmail */

/** The lists on the Orders screen, in chip order, with their chip labels. */
export const SHOWS = {
  upcoming: "Upcoming",
  new: "New",
  waiting: "Unpaid",
  past: "Past",
  cancelled: "Cancelled",
};
/** @typedef {keyof typeof SHOWS} Show */

/** What each list says when it is empty. @type {Record<Show, string>} */
export const EMPTY = {
  upcoming: "No orders booked yet. Paid orders show up here.",
  new: "No new orders since this time yesterday.",
  waiting: "Nobody is part-way through paying.",
  past: "No past orders yet.",
  cancelled: "No cancelled orders.",
};

/** Rows per page on the history lists, Past and Cancelled. */
const PAGE = 100;
/** Search results shown; enough to find someone, few enough to scan. */
const SEARCH_LIMIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
/** An order number, the only shape an order's address or an action's id can take. */
const ORDER_ID = /^BIC-[A-Z0-9]{6}$/;

/**
 * The hidden field that carries Marina's yes on a form that asks before it acts, and the field the action names when it
 * asks for that yes instead: to a full or closed day (`saveEdit`), or to what a quote says (`quoteRequest`).
 */
export const CONFIRM_FIELD = "confirm";

/** The one step forward from each standing, and its button: always a verb, so it can't read as the status beside it. @type {Partial<Record<Standing, { to: Standing, label: string }>>} */
export const FORWARD = {
  paid: { to: "baking", label: "Start baking" },
  baking: { to: "ready", label: "Mark ready" },
  ready: { to: "collected", label: "Mark collected" },
};

/** Where an undo takes each standing back to, and what the order page's undo button says. @type {Partial<Record<Standing, { to: Standing, label: string }>>} */
export const BACK = {
  baking: { to: "paid", label: "Undo: not baking yet" },
  ready: { to: "baking", label: "Undo: not ready yet" },
  collected: { to: "ready", label: "Undo: not collected yet" },
  no_show: { to: "ready", label: "Undo: back to Ready" },
};

/** What the customer hears when an order arrives at a standing, once the time to undo it is up. @type {Partial<Record<Standing, string>>} */
export const TELLS = {
  ready: `Emails the customer after ${EMAIL_HOLD_MS / 1000} seconds, so you can undo it first.`,
  collected: `Emails a thank-you after ${EMAIL_HOLD_MS / 1000} seconds, so you can undo it first.`,
};

/** How the flash describes an order that has just arrived at a standing. @type {Partial<Record<Standing, string>>} */
export const ARRIVED = {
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

/** @param {ListedOrder} order @param {string} today */
const dateWordOf = (order, today) => DATE_WORD[standingOf(order)][order.pickupDate < today ? 1 : 0];

/** The retention job blanks old orders' names. @param {{ name: string }} o */
export const nameOf = (o) => o.name || "Details removed";

/** "Today", "Tomorrow" or "Sat 12 Dec". @param {string} date @param {string} today */
export const dayName = (date, today) =>
  date === today ? "Today" : date === addDays(today, 1) ? "Tomorrow" : shortDate(date);

/** "1× Triple Chocolate 8", 2× Black Forest 9"". @param {ListedOrder["items"]} items */
export const itemSummary = (items) => items.map((i) => `${i.qty}× ${i.name} ${i.sizeLabel}`).join(", ");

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

/** @param {string} id */
const orderPath = (id) => `/admin/orders/${id}`;

/** The order an action works on, from its hidden field; empty when it isn't an order number. @param {FormData} form */
const orderIdOf = (form) => {
  const id = field(form, "id", 20);
  return ORDER_ID.test(id) ? id : "";
};

// ---- Lists and search ----

/**
 * @typedef {object} OrdersView
 * @property {Show} show
 * @property {string} today
 * @property {Settings} settings
 * @property {ListedOrder[]} orders  The list `show` asks for, or the search results.
 * @property {Partial<Record<Show, number>>} counts
 * @property {string} query  What she searched for; empty when not searching.
 * @property {boolean} byNumber  The search looks like an order number, which survives the retention job.
 * @property {number} page  1 for the newest page of a history list.
 * @property {boolean} older  There are more after these: another page, or more than a search shows.
 * @property {FoundPass | null} pass  The pop-up pass with the number she searched for. Passes aren't in these lists.
 */

/** @typedef {{ id: string, name: string, standing: Standing, popup: string, href: string }} FoundPass */

/**
 * The pop-up pass with this number, and where it is in the admin: found in its pop-up's passes, or for one that isn't
 * listed there, such as one never paid for, just its pop-up.
 * @param {AdminCtx} c @param {string} id @returns {Promise<FoundPass | null>}
 */
async function findPass(c, id) {
  const order = await getOrder(c.env.DB, id);
  if (order?.kind !== "popup" || !order.popupId) return null;
  const popup = await getPopup(c.env.DB, order.popupId);
  if (!popup) return null;
  const listed = order.status === "paid" || order.status === "collected";
  return {
    id,
    name: nameOf(order),
    standing: standingOf(order),
    popup: popup.title,
    href: `/admin/popups/${popup.id}${listed ? `?q=${id}#passes` : ""}`,
  };
}

/**
 * The Orders screen: one list, or what a search finds. The arguments are the query string as written.
 * @param {AdminCtx} c @param {{ show?: string, q?: string, page?: string }} params @returns {Promise<OrdersView>}
 */
export async function loadOrders(c, params) {
  const db = c.env.DB;
  const param = params.show ?? "";
  const show = /** @type {Show} */ (Object.hasOwn(SHOWS, param) ? param : "upcoming");
  const query = (params.q ?? "").trim().slice(0, 100);
  const page = Math.max(1, Math.min(1000, Number.parseInt(params.page ?? "1", 10) || 1));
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
  const number = /^(?:BIC-?)?([A-Z0-9]{6})$/i.exec(query)?.[1].toUpperCase();
  const shown = query ? SEARCH_LIMIT : show === "past" || show === "cancelled" ? PAGE : null;
  const [settings, counts, found, pass] = await Promise.all([
    getSettings(db),
    orderCounts(db, today, paidSince),
    query ? searchOrders(db, query, SEARCH_LIMIT + 1) : lists[show](),
    number ? findPass(c, `BIC-${number}`) : null,
  ]);
  return {
    show,
    today,
    settings,
    orders: shown ? found.slice(0, shown) : found,
    counts,
    query,
    byNumber: number !== undefined,
    page,
    older: shown !== null && found.length > shown,
    pass,
  };
}

// ---- One order ----

/** Who made a history entry, in Marina's words; a refund says how much, after her name. @param {string} actor @param {string} admin */
const actorName = (actor, admin) =>
  actor === admin || actor.startsWith(`${admin}, `)
    ? `you${actor.slice(admin.length)}`
    : actor === "customer"
      ? "the customer"
      : actor === "payment"
        ? "the payment"
        : actor === "system"
          ? "automatic"
          : actor;

/** History entries that aren't a status. @type {Record<"refunded" | "kept" | "changed", string>} */
const DID = {
  refunded: "Refunded",
  kept: "Closed without a refund",
  changed: "Day, time or plaque changed",
};

/** @param {EventKind} kind */
const eventLabel = (kind) =>
  kind === "refunded" || kind === "kept" || kind === "changed" ? DID[kind] : STATUS_LABEL[kind];

/**
 * How full a collection day is, for warning Marina before she adds to it. `capacity` 0 means the day is closed.
 * `note` is why, on a day she closed herself.
 * @typedef {{ date: string, capacity: number, booked: number, note?: string }} DayLoad
 */

/** @param {AdminCtx} c @param {string} date @param {Settings} settings @returns {Promise<DayLoad>} */
export async function dayLoad(c, date, settings) {
  const [overrides, booked] = await Promise.all([
    dayOverrides(c.env.DB, date, date),
    bookedByDay(c.env.DB, date, date, c.now),
  ]);
  const [override] = overrides;
  const note = override?.capacity === 0 && override.note ? { note: override.note } : {};
  return { date, capacity: capacityOn(settings, date, override?.capacity), booked: booked.get(date) ?? 0, ...note };
}

/** How full the chosen day is, as the date field's hint. @param {DayLoad | null} load @param {string} today */
export const dayLoadHint = (load, today) =>
  !load
    ? undefined
    : load.date < today
      ? "That day has passed. Pick one from today."
      : `Booked that day: ${count(load.booked, "cake")}${load.capacity ? ` of ${load.capacity}` : ", and it's closed"}.`;

/**
 * The warning for adding `cakes` to a day, or null when they fit.
 * @param {DayLoad} load @param {number} cakes @param {string} verb  What she is about to do: "Baking it", "Moving it here".
 */
export function overWarning(load, cakes, verb) {
  if (load.capacity === 0)
    return `${longDate(load.date)} is closed${load.note ? ` (${load.note})` : ""}. ${verb} adds ${count(cakes, "cake")} anyway.`;
  if (load.booked + cakes <= load.capacity) return null;
  return `${longDate(load.date)} is full: ${load.booked} of ${count(load.capacity, "cake")} booked. ${verb} makes ${load.booked + cakes}.`;
}

/** When it was last cancelled. @param {Order} order */
const cancelledAt = (order) => order.events.filter((e) => e.status === "cancelled").at(-1)?.at ?? order.updatedAt;

/** Where a loader sends her instead of drawing its screen. @typedef {{ redirect: string }} Elsewhere */

/**
 * @typedef {object} OrderView
 * @property {Section} section  The nav item the page lights up: Today for a confirmed order collected today.
 * @property {Order} order
 * @property {Settings} settings
 * @property {string} today
 * @property {Standing} standing
 * @property {{ href: string, label: string }} crumb  The way back: the order's card on Today, or its list.
 * @property {string} dateWord  How the lede introduces the collection day: "Collecting", "Was due", "Was for"…
 * @property {string} whatsapp  What a WhatsApp chat with the customer starts with, for where the order stands.
 * @property {{ late: boolean, bakeable: boolean, overDay: string | null, policy: ReturnType<typeof refundByPolicy> | null } | null} refund
 *   A refund she owes: `late` when the money came after she cancelled, `bakeable` when its day is still ahead,
 *   `overDay` when baking it would overfill or open that day, `policy` what the refund policy gives back for the day it
 *   was cancelled, null when it was paid afterwards and all of it goes back.
 * @property {boolean} kept  It was closed without a refund.
 * @property {{ what: WatchedEmail, title: string, todo: string }[]} failed  Its customer emails that didn't send.
 * @property {boolean} noShow  A ready cake whose day has come can be closed as Didn't collect.
 * @property {boolean} cancellable
 * @property {boolean} editable  Its day, time and plaques can still change.
 * @property {boolean} printable  It has a box label to print.
 * @property {{ what: string, at: string, by: string | null }[]} history  `by` is null for money paid after a cancel.
 */

/**
 * One order's page. Null when there is no such order; a pop-up pass goes to its pop-up.
 * @param {AdminCtx} c @param {string} id @returns {Promise<OrderView | Elsewhere | null>}
 */
export async function loadOrder(c, id) {
  if (!ORDER_ID.test(id)) return null;
  const today = todayInMalaysia(c.now);
  const [order, settings, failed] = await Promise.all([
    getOrder(c.env.DB, id),
    getSettings(c.env.DB),
    failedEmails(c.env.DB, c.now, today, id),
  ]);
  if (!order) return null;
  if (order.kind === "popup") return { redirect: order.popupId ? `/admin/popups/${order.popupId}` : "/admin/popups" };
  const standing = standingOf(order);
  const paidLate = order.events.some((e) => e.actor === PAID_AFTER_CANCEL);
  const owed = refundOwed(order, paidLate);
  // Only a cancelled order paid afterwards needs its day's load, so only it takes a second trip.
  const overDay =
    paidLate && owed ? overWarning(await dayLoad(c, order.pickupDate, settings), order.cakes, "Baking it") : null;
  return {
    section: sectionOf(order, today),
    order,
    settings,
    today,
    standing,
    crumb: onToday(order, today)
      ? { href: `/admin#o-${order.id}`, label: "Today" }
      : { href: `/admin/orders?show=${homeList(order, today)}`, label: "Orders" },
    dateWord: dateWordOf(order, today),
    whatsapp: whatsappText(order, settings, today),
    refund: owed
      ? {
          late: paidLate,
          bakeable: order.pickupDate >= today,
          overDay,
          policy: paidLate ? null : refundByPolicy(order, todayInMalaysia(new Date(cancelledAt(order)))),
        }
      : null,
    kept: order.events.some((e) => e.status === "kept"),
    failed: failed.map((f) => ({ what: f.what, title: FAILED[f.what].title, todo: FAILED[f.what].todo })),
    noShow: standing === "ready" && order.pickupDate <= today,
    cancellable: canMove(standing, "cancelled"),
    editable: EDITABLE.includes(order.status),
    printable: standing !== "cancelled" && standing !== "expired",
    history: order.events.map((e) =>
      e.actor === PAID_AFTER_CANCEL
        ? { what: "Paid after it was cancelled", at: e.at, by: null }
        : { what: eventLabel(e.status), at: e.at, by: actorName(e.actor, c.admin) },
    ),
  };
}

/**
 * The confirmation before a cancel. An order that can't be cancelled any more has nothing to confirm.
 * @param {AdminCtx} c @param {string} id
 * @returns {Promise<{ section: Section, order: Order, standing: Standing, dateWord: string, when: string,
 *   policy: ReturnType<typeof refundByPolicy> } | Elsewhere | null>}
 *   `policy`: what the refund policy gives back if the customer cancels today, which depends on `when` they collect.
 */
export async function loadCancel(c, id) {
  if (!ORDER_ID.test(id)) return null;
  const [order, settings] = await Promise.all([getOrder(c.env.DB, id), getSettings(c.env.DB)]);
  if (!order) return null;
  const standing = standingOf(order);
  if (!canMove(standing, "cancelled")) return { redirect: orderPath(order.id) };
  const today = todayInMalaysia(c.now);
  return {
    section: sectionOf(order, today),
    order,
    standing,
    dateWord: dateWordOf(order, today),
    when: `${longDate(order.pickupDate)}, ${slotText(settings, order)}`,
    policy: refundByPolicy(order, today),
  };
}

/**
 * @typedef {object} EditView
 * @property {Section} section
 * @property {Order} order
 * @property {string} today  The earliest day it can move to.
 * @property {string | undefined} dayHint  What its collection day already holds.
 * @property {{ id: string, label: string }[]} slots  The collection times, with the order's own when settings no
 *   longer list it.
 */

/**
 * The form for moving an order to another day or time, or changing its plaques. A pass's time is its pop-up's, and a
 * ready cake's plaque is piped, so those go back to the order.
 * @param {AdminCtx} c @param {string} id @returns {Promise<EditView | Elsewhere | null>}
 */
export async function loadEdit(c, id) {
  if (!ORDER_ID.test(id)) return null;
  const [order, settings] = await Promise.all([getOrder(c.env.DB, id), getSettings(c.env.DB)]);
  if (!order) return null;
  if (order.kind === "popup" || !EDITABLE.includes(order.status)) return { redirect: orderPath(order.id) };
  const today = todayInMalaysia(c.now);
  const slots = settings.slots.map((s) => ({ id: s.id, label: s.label }));
  return {
    section: sectionOf(order, today),
    order,
    today,
    dayHint: dayLoadHint(await dayLoad(c, order.pickupDate, settings), today),
    slots: slots.some((s) => s.id === order.pickupSlot)
      ? slots
      : [...slots, { id: order.pickupSlot, label: slotText(settings, order) }],
  };
}

// ---- Actions ----

/**
 * Move an order one step, or undo one. `from` is the standing the page showed, so a tap on a page that has gone stale
 * is refused rather than applied to an order someone else has moved since.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function moveOrder(c, form) {
  const id = field(form, "id", 20);
  const to = field(form, "to", 30);
  const from = field(form, "from", 30);
  const back = new URL(returnPath(field(form, "back"), orderPath(id)), "http://admin.invalid");
  // A form without `from` comes from a page older than this check: treat it as stale rather than guess.
  const move =
    isStanding(to) && isStanding(from) ? await c.deps.orders.move(c.env, { orderId: id, to, from }, c.act) : null;
  // An undo says "Undone" and offers nothing further: a second Undo would be a different move, not a redo.
  const undo = form.has("undo");
  back.searchParams.set("m", !move?.ok ? "stale" : undo ? "undone" : "moved");
  back.searchParams.set("o", id);
  if (move?.ok && undo) {
    // Whether the customer had already heard, which is what she needs to know after a slip.
    if (move.told !== undefined) back.searchParams.set("told", move.told ? "1" : "0");
  } else if (move?.ok) {
    back.searchParams.set("s", to);
    if (move.emailDue) back.searchParams.set("due", String(move.emailDue.getTime()));
  }
  return { to: `${back.pathname}${back.search}${back.hash}` };
}

/**
 * Start baking several orders at once, such as everything for one day. Each moves only if it is still waiting to be
 * baked, so one that has changed since the page was drawn stays as it is.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function startBaking(c, form) {
  const back = returnPath(field(form, "back"), "/admin/orders");
  const ids = [...new Set(field(form, "ids", 4000).split(","))].filter((id) => ORDER_ID.test(id));
  const moved = await Promise.all(
    ids.map((orderId) => c.deps.orders.move(c.env, { orderId, to: "baking", from: "paid" }, c.act)),
  );
  return { to: withFlash(back, ids.length && moved.every((m) => m.ok) ? "all_baking" : "some_baking") };
}

/** Save or clear Marina's private note. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function saveNote(c, form) {
  const id = orderIdOf(form);
  if (!id) return { to: "/admin/orders" };
  const note = field(form, "note", NOTE_MAX);
  const result = await c.deps.orders.setNote(c.env, { orderId: id, note }, c.act);
  if (result.ok) return { to: withFlash(orderPath(id), note ? "noted" : "note_cleared") };
  // A missing order: its page says so.
  if (result.code === "not_found") return { to: orderPath(id) };
  return { error: result.error, field: result.field };
}

/**
 * Refund a cancelled order through CHIP: the amount she typed, up to what they paid.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function refundOrder(c, form) {
  const id = orderIdOf(form);
  if (!id) return { to: "/admin/orders" };
  const amountSen = parseRm(field(form, "amount", 20));
  if (amountSen === null) return { error: "Enter the amount to refund, like 240.", field: "amount" };
  const result = await c.deps.orders.refund(c.env, { orderId: id, amountSen }, c.act);
  if (result.ok) return { to: withFlash(orderPath(id), result.pending ? "order_refund_pending" : "order_refund_sent") };
  if (result.code === "invalid") return { error: result.error, field: "amount" };
  // Settled in another tab, or gone: the page shows where it stands.
  return result.code === "upstream" ? { error: result.error } : { to: withFlash(orderPath(id), "stale") };
}

/** Close a cancelled order without a refund. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function keepPayment(c, form) {
  const id = orderIdOf(form);
  if (!id) return { to: "/admin/orders" };
  const { ok } = await c.deps.orders.keepPayment(c.env, { orderId: id }, c.act);
  return { to: withFlash(orderPath(id), ok ? "refund_kept" : "stale") };
}

/** She has sent the refund in CHIP. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function markRefunded(c, form) {
  const id = orderIdOf(form);
  if (!id) return { to: "/admin/orders" };
  const { ok } = await c.deps.orders.markRefunded(c.env, { orderId: id }, c.act);
  return { to: withFlash(orderPath(id), ok ? "refunded" : "stale") };
}

/** Bake an order paid after she cancelled it after all. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function reinstate(c, form) {
  const id = orderIdOf(form);
  if (!id) return { to: "/admin/orders" };
  const { ok } = await c.deps.orders.reinstate(c.env, { orderId: id }, c.act);
  return { to: withFlash(orderPath(id), ok ? "reinstated" : "stale") };
}

/** Send a customer email that failed once more. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function resend(c, form) {
  const id = orderIdOf(form);
  if (!id) return { to: "/admin/orders" };
  const result = await c.deps.orders.resend(c.env, { orderId: id, what: field(form, "what", 20) }, c.act);
  if (result.ok) return { to: withFlash(orderPath(id), "resent") };
  // A missing order, an unknown email, or one that isn't failing any more: the page shows where things stand.
  if (result.code !== "upstream") return { to: orderPath(id) };
  return { to: withFlash(orderPath(id), "resend_failed") };
}

/**
 * Move an order to another day or time, or change its plaques. Moving to a full or closed day is Marina's call, so
 * the first try answers with the warning on CONFIRM_FIELD instead of saving; the form sends the day she said yes to
 * back in that field. Her yes is for that day only.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function saveEdit(c, form) {
  const id = orderIdOf(form);
  if (!id) return { to: "/admin/orders" };
  const [order, settings] = await Promise.all([getOrder(c.env.DB, id), getSettings(c.env.DB)]);
  if (!order) return { to: orderPath(id) };
  if (order.kind === "popup" || !EDITABLE.includes(order.status)) return { to: withFlash(orderPath(id), "stale") };
  const date = field(form, "date", 10);
  const slot = field(form, "slot", 20);
  const messages = order.items.map((_, i) => field(form, `message-${i}`, 200));
  const today = todayInMalaysia(c.now);
  if (field(form, CONFIRM_FIELD, 10) !== date && date !== order.pickupDate && isDate(date) && date >= today) {
    const warning = overWarning(await dayLoad(c, date, settings), order.cakes, "Moving it there");
    if (warning) return { error: warning, field: CONFIRM_FIELD };
  }
  const result = await c.deps.orders.changeBooking(
    c.env,
    { orderId: order.id, pickupDate: date, pickupSlot: slot, messages },
    c.act,
  );
  if (!result.ok) {
    // The command names fields by its input; the form names them its own way.
    const named = result.field
      ?.replace(/^messages\.(\d+)$/, "message-$1")
      .replace(/^pickupDate$/, "date")
      .replace(/^pickupSlot$/, "slot");
    return named ? { error: result.error, field: named } : { error: result.error };
  }
  return { to: withFlash(orderPath(order.id), result.changed ? "changed" : "unchanged") };
}
