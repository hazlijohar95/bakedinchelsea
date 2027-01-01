// @ts-check
// Today, the home screen, as data: what needs Marina, who collects when, what to bake next, and the run-up to the
// next pop-up. The admin app draws it (app/routes/_shell/index.tsx); the JSON API returns it.

import { listOrders, orderCounts } from "../db/orders.js";
import { passCounts, popupsForList } from "../db/popups.js";
import { countNewRequests, latestRequests } from "../db/requests.js";
import { getSettings } from "../db/settings.js";
import { waitlistsForComingPopups } from "../db/waitlist.js";
import { addDays, daysBetween, todayInMalaysia } from "../domain/dates.js";
import { momentsAhead } from "../domain/launch.js";
import { CONFIRMED } from "../domain/order.js";
import { eventDate } from "../domain/popup.js";
import { liveOf } from "../popups/live.js";
import { invitesToMake } from "../waitlist/plan.js";
import { bakingList } from "./calendar.js";
import { failedEmails, needsYou, newsOf, REQUESTS_SHOWN, refundsOwed, uncollectedFrom } from "./inbox.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../db/orders.js").Order} Order */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("./inbox.js").InboxItem} InboxItem */
/** @typedef {import("../domain/popup.js").Live} Live */

/** A pop-up on today or tomorrow, with how many passes have been handed over. @typedef {{ id: string, title: string, date: string, startsAt: string, endsAt: string, collected: number, passes: number }} PopupDay */

/** How many collection days with cakes to make come back: today, and the three Today lists under "Coming up". */
const BAKE_DAYS = 4;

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
 * The next pop-up after today, in the run-up to it. On its own day it is one of `popups`, with Door mode.
 * @typedef {object} Launch
 * @property {string} id
 * @property {string} title
 * @property {number} days  Until its day, in Malaysia.
 * @property {{ n: number, label: string }[]} figures  The waitlist until slices can be ordered, then the slices.
 * @property {import("../domain/launch.js").Moment[]} ahead  What is still to come, soonest first.
 */

/**
 * The numbers that matter now. Slices held by an unpaid checkout count as on passes, as on the pop-up's own page.
 * @param {Live} live @param {{ total: number, lastDay: number, invited: number, closesAt: string } | null} waitlist
 * @param {Date} now @returns {Launch["figures"]}
 */
function launchFigures({ inv, usage, phase }, waitlist, now) {
  const onPasses = { n: usage.held, label: "slices sold or held" };
  const invited = waitlist?.invited ? [{ n: waitlist.invited, label: "invited" }] : [];
  if (phase === "upcoming") {
    // The priority list may order before anyone else can.
    const early = usage.held ? [onPasses] : [];
    if (!waitlist) return early;
    const joining = now.getTime() < Date.parse(waitlist.closesAt);
    return [
      { n: waitlist.total, label: "waitlist signups" },
      ...(joining ? [{ n: waitlist.lastDay, label: "new in the last 24 hours" }] : []),
      ...invited,
      ...early,
    ];
  }
  return [
    onPasses,
    phase === "closed"
      ? { n: inv.left, label: "available for walk-ins" }
      : { n: inv.poolLeft, label: "available to pre-order" },
    ...(phase === "early" ? invited : []),
  ];
}

/**
 * Published pop-ups on today or tomorrow with their hand-overs so far, the run-up to the next one, and who to invite.
 * @param {Database} db @param {Date} now @param {string} today
 */
async function popupsAhead(db, now, today) {
  const [{ current }, counts, waitlists] = await Promise.all([
    popupsForList(db, now, 0),
    passCounts(db, now),
    waitlistsForComingPopups(db, now),
  ]);
  const live = current.filter(({ popup }) => popup.status === "published");
  /** @type {PopupDay[]} */
  const popups = live
    .map(({ popup }) => popup)
    .filter((p) => [today, addDays(today, 1)].includes(eventDate(p)))
    .map((p) => ({
      id: p.id,
      title: p.title,
      date: eventDate(p),
      startsAt: p.startsAt,
      endsAt: p.endsAt,
      collected: counts.get(p.id)?.collected ?? 0,
      passes: counts.get(p.id)?.passes ?? 0,
    }));
  const next = live.find(({ popup }) => eventDate(popup) > today);
  if (!next) return { popups, launch: null, invite: null };
  const state = liveOf(next.popup, next.usage, now);
  const waitlist = waitlists.find((w) => w.popupId === next.popup.id) ?? null;
  /** @type {Launch} */
  const launch = {
    id: next.popup.id,
    title: next.popup.title,
    days: daysBetween(today, eventDate(next.popup)),
    figures: launchFigures(state, waitlist, now),
    ahead: momentsAhead(next.popup, waitlist, now),
  };
  // Another trip, but only in the days between the waitlist closing and pre-orders opening to everyone.
  return { popups, launch, invite: waitlist && (await invitesToMake(db, waitlist, state, now)) };
}

/**
 * Everything Today shows, as data. The admin renders it; the JSON API returns it.
 * @param {Database} db @param {Date} now
 */
export async function loadToday(db, now) {
  const today = todayInMalaysia(now);
  const paidSince = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const [settings, confirmed, uncollected, requests, requestCount, refunds, emails, counts, ahead] = await Promise.all([
    getSettings(db),
    listOrders(db, { from: today, statuses: CONFIRMED }),
    listOrders(db, { from: uncollectedFrom(today), to: addDays(today, -1), statuses: ["paid", "baking", "ready"] }),
    latestRequests(db, "new", REQUESTS_SHOWN),
    countNewRequests(db),
    refundsOwed(db, now),
    failedEmails(db, now, today),
    orderCounts(db, today, paidSince),
    popupsAhead(db, now, today),
  ]);
  return {
    today,
    settings,
    requestCount,
    collecting: confirmed.filter((o) => o.pickupDate === today),
    inbox: needsYou({ refunds, failedEmails: emails, uncollected, requests, requestCount, invite: ahead.invite }),
    news: newsOf(counts.new),
    popups: ahead.popups,
    launch: ahead.launch,
    bake: bakeNext(confirmed),
    nextDay: confirmed.find((o) => o.pickupDate > today)?.pickupDate,
  };
}
