// @ts-check
// Today, the home screen: what needs Marina, who collects when, and what to bake next. Plus "More", the phone's way
// to the screens she opens weekly or less.

import { countNewRequests, getSettings, latestRequests, listOrders, orderCounts } from "../db.js";
import { addDays, todayInMalaysia } from "../domain/calendar.js";
import { CONFIRMED } from "../domain/order.js";
import { eventDate } from "../domain/popup.js";
import { html } from "../http.js";
import { longDate } from "../notify.js";
import { listPopups, passesOf } from "../popups/store.js";
import { bakingList, bakingListBody } from "./calendar.js";
import { failedEmails, needsYou, newsOf, REQUESTS_SHOWN, refundsOwed, uncollectedFrom } from "./inbox.js";
import { dayName, noticeFor, pickupCard } from "./orders.js";
import { adminPage, count, ICONS, RARE, shortDate } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../db.js").Order} Order */
/** @typedef {Omit<Order, "events">} ListedOrder */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("./inbox.js").InboxItem} InboxItem */
/** @typedef {import("../http.js").Html} Html */

/** A pop-up on today or tomorrow, with how many passes have been handed over. @typedef {{ id: string, title: string, date: string, startsAt: string, endsAt: string, collected: number, passes: number }} PopupDay */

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

const clockFormat = new Intl.DateTimeFormat("en-GB", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Kuala_Lumpur",
});
/** "2:00 pm". @param {string} iso */
const clock = (iso) => clockFormat.format(new Date(iso));

/** @param {PopupDay} p @param {string} today */
const popupCard = (p, today) =>
  html`<article class="card popup-today">
  <h3><a href="/admin/popups/${p.id}">${p.title}</a></h3>
  <p class="muted">${dayName(p.date, today)}, ${clock(p.startsAt)}–${clock(p.endsAt)} · ${p.collected} of ${count(p.passes, "pass", "passes")} collected</p>
  <a class="btn primary" href="/admin/popups/${p.id}/door">Door mode</a>
</article>`;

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
 * @property {InboxItem | null} news  New orders: worth a glance, after the work.
 * @property {PopupDay[]} popups  Pop-ups on today or tomorrow.
 * @property {ListedOrder[]} collecting  Today's confirmed orders.
 * @property {ReturnType<typeof bakeNext>} bake
 * @property {string | undefined} nextDay  The next day with a collection, for the empty state.
 * @property {{ id: string, notice: Html }} [acted]  The card she has just acted on, and what to say on it.
 */

/** @param {TodayView} v */
export function todayBody(v) {
  const waiting = v.collecting.filter((o) => o.status !== "collected").length;
  return html`<h1>${longDate(v.today)}</h1>
${
  v.collecting.length
    ? html`<p class="lede"><a href="#collecting">${count(v.collecting.length, "collection")} today</a> · ${waiting ? `${waiting} still to hand over` : "all handed over"}</p>`
    : ""
}
${
  v.settings.ordersOpen
    ? ""
    : html`<p class="alert orders-paused"><strong>Orders paused.</strong> Customers can't check out. <a href="/admin/settings">Turn on in Settings</a></p>`
}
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
  <div class="slot-orders">${slot.orders.map((o) =>
    pickupCard(o, "/admin", {
      settings: v.settings,
      today: v.today,
      notice: o.id === v.acted?.id ? v.acted.notice : null,
    }),
  )}</div>
</div>`,
        )
      : html`<p class="calm">No collections today.${v.nextDay ? ` The next one is ${dayName(v.nextDay, v.today) === "Tomorrow" ? "tomorrow" : `on ${shortDate(v.nextDay)}`}.` : ""}</p>`
  }
</section>
${
  v.popups.length
    ? html`<section aria-labelledby="popups">
  <h2 class="section-head" id="popups">Pop-ups</h2>
  ${v.popups.map((p) => popupCard(p, v.today))}
</section>`
    : ""
}
${v.news ? html`<ul class="rows card news">${inboxRow(v.news)}</ul>` : ""}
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

/** @param {Ctx} c */
async function home(c) {
  const { requestCount, ...view } = await loadToday(c.env.DB, c.now);
  const card = view.collecting.find((o) => o.id === c.url.searchParams.get("o"));
  const notice = card ? noticeFor(c.url, card, `/admin#o-${card.id}`) : null;
  return adminPage({
    title: "Today",
    section: "today",
    url: c.url,
    badges: c.badges,
    // The page lands on the card she acted on, so the card carries the message and the top of the page stays quiet.
    flash: notice ? null : undefined,
    body: todayBody({ ...view, acted: card && notice ? { id: card.id, notice } : undefined }),
  });
}

/** What each of the rarer screens is for, in a line. @type {Record<string, string>} */
const ABOUT = {
  requests: "Quote or decline one-off cakes",
  popups: "Plan a pop-up, take slice pre-orders, run the door",
  priority: "People who pre-order first at the next pop-up",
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
  return adminPage({
    title: "More",
    section: "more",
    url: c.url,
    badges: c.badges,
    body: moreBody((await c.badges).requests ?? 0),
  });
}

/** @type {Route[]} */
export const todayRoutes = [
  { method: "GET", path: /^\/admin$/, handle: home },
  { method: "GET", path: /^\/admin\/more$/, handle: more },
];
