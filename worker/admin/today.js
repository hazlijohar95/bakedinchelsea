// @ts-check
// Today, the home screen, as data: what needs Marina, who collects when, and what to bake next. The admin app draws
// it (app/routes/_shell/index.tsx); the JSON API returns it.

import { countNewRequests, getSettings, latestRequests, listOrders, orderCounts } from "../db.js";
import { addDays, todayInMalaysia } from "../domain/calendar.js";
import { CONFIRMED } from "../domain/order.js";
import { eventDate } from "../domain/popup.js";
import { listPopups, passesOf } from "../popups/store.js";
import { bakingList } from "./calendar.js";
import { failedEmails, needsYou, newsOf, REQUESTS_SHOWN, refundsOwed, uncollectedFrom } from "./inbox.js";

/** @typedef {import("../db.js").Order} Order */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("./inbox.js").InboxItem} InboxItem */

/** A pop-up on today or tomorrow, with how many passes have been handed over. @typedef {{ id: string, title: string, date: string, startsAt: string, endsAt: string, collected: number, passes: number }} PopupDay */

/** How many collection days "Bake next" looks ahead to. */
const BAKE_DAYS = 3;

/** @param {ListedOrder[]} orders */
export const cakeCount = (orders) => orders.reduce((n, o) => n + o.cakes, 0);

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

/**
 * Published pop-ups on today or tomorrow, with their hand-overs so far.
 * @param {D1Database} db @param {Date} now @param {string} today @returns {Promise<PopupDay[]>}
 */
async function popupsSoon(db, now, today) {
  const soon = (await listPopups(db, { statuses: ["published"], endedAfter: now.toISOString() })).filter((p) =>
    [today, addDays(today, 1)].includes(eventDate(p)),
  );
  return Promise.all(
    soon.map(async (p) => {
      const passes = (await passesOf(db, p.id, now)).filter((x) => x.status === "paid" || x.status === "collected");
      return {
        id: p.id,
        title: p.title,
        date: eventDate(p),
        startsAt: p.startsAt,
        endsAt: p.endsAt,
        collected: passes.filter((x) => x.status === "collected").length,
        passes: passes.length,
      };
    }),
  );
}

/**
 * Everything Today shows, as data. The admin renders it; the JSON API returns it.
 * @param {D1Database} db @param {Date} now
 */
export async function loadToday(db, now) {
  const today = todayInMalaysia(now);
  const paidSince = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const [settings, confirmed, uncollected, requests, requestCount, refunds, emails, counts, popups] = await Promise.all(
    [
      getSettings(db),
      listOrders(db, { from: today, statuses: CONFIRMED }),
      listOrders(db, { from: uncollectedFrom(today), to: addDays(today, -1), statuses: ["paid", "baking", "ready"] }),
      latestRequests(db, "new", REQUESTS_SHOWN),
      countNewRequests(db),
      refundsOwed(db, now),
      failedEmails(db, now, today),
      orderCounts(db, today, paidSince),
      popupsSoon(db, now, today),
    ],
  );
  return {
    today,
    settings,
    requestCount,
    collecting: confirmed.filter((o) => o.pickupDate === today),
    inbox: needsYou({ refunds, failedEmails: emails, uncollected, requests, requestCount }),
    news: newsOf(counts.new),
    popups,
    bake: bakeNext(confirmed),
    nextDay: confirmed.find((o) => o.pickupDate > today)?.pickupDate,
  };
}
