// @ts-check
// What a waitlist adds up to: when people joined, what they want, how they heard, who brought friends, how far everyone
// has got, and what its pop-up has sold and how soon after the email. The signups are those the admin has already read,
// so it always agrees with the list, and the sales are the passes the pop-up's own page counts.

import { addDays, todayInMalaysia } from "../domain/dates.js";
import { rm } from "../domain/money.js";
import { cutoffAt } from "../domain/popup.js";
import { BEEN, SOURCES } from "../domain/waitlist.js";
import { passState } from "./plan.js";

/** @typedef {import("./plan.js").Ranked} Ranked */
/** @typedef {import("../db/priority.js").Emailed} Emailed */
/** @typedef {import("../db/priority.js").Sale} Sale */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** A bar: what it is, the number beside it, and how full it is in a hundred. @typedef {{ label: string, count: number | string, share: number }} Bar */

const HOUR = 60 * 60_000;
/** The most days a chart shows, up to the last. */
const DAYS = 31;
/** How many of the people who brought the most friends the page names. The rest are in the list. */
const TOP = 5;

/** @param {number} n @param {number} of */
const percent = (n, of) => (of ? Math.round((n / of) * 100) : 0);

/** @param {Ranked[]} entries @param {(e: Ranked) => unknown} is */
const countOf = (entries, is) => entries.filter(is).length;

// ---- Referrals ----

/**
 * The friends a signup's link has brought. Only the confirmed ones add to its score. `network`: the most of them to
 * join from one network, which is an office or a household, or one person signing up as several.
 * @typedef {{ joined: number, confirmed: number, bought: number, network: number }} Brought
 */

/** @param {Ranked[]} friends @returns {Brought} */
export function broughtOf(friends) {
  /** @type {Map<string, number>} */
  const networks = new Map();
  for (const { clientKey } of friends) if (clientKey) networks.set(clientKey, (networks.get(clientKey) ?? 0) + 1);
  return {
    joined: friends.length,
    confirmed: countOf(friends, (f) => f.confirmedAt),
    bought: countOf(friends, (f) => passState(f) === "bought"),
    network: Math.max(0, ...networks.values()),
  };
}

/**
 * Everyone whose link brought someone, and what it brought: most confirmed friends first, then most friends, then rank.
 * @param {Ranked[]} ranked
 */
export function referrersOf(ranked) {
  /** @type {Map<string, Ranked[]>} */
  const friends = new Map();
  for (const e of ranked) {
    if (!e.referredBy) continue;
    const theirs = friends.get(e.referredBy);
    if (theirs) theirs.push(e);
    else friends.set(e.referredBy, [e]);
  }
  return ranked
    .flatMap((entry) => {
      const theirs = friends.get(entry.id);
      return theirs ? [{ entry, brought: broughtOf(theirs) }] : [];
    })
    .sort((a, b) => b.brought.confirmed - a.brought.confirmed || b.brought.joined - a.brought.joined);
}

// ---- Over time ----

/**
 * A column of a chart: the hour it starts at, its day or its name, what it adds up to, and the part of that drawn at
 * its foot: the signups by a friend's link, or what waitlist invitations brought in.
 * @typedef {{ at: string, total: number, part: number }} Column
 */
/** One thing a chart counts: when it happened or how long it took, how much it adds, and whether to the foot. @typedef {{ at: number, adds: number, part: boolean }} Moment */

/**
 * One column for each of `keys`, in order, the empty ones included.
 * @param {Moment[]} moments @param {string[]} keys @param {(at: number) => string} keyOf  The column a moment falls in.
 * @returns {Column[]}
 */
function columns(moments, keys, keyOf) {
  const byKey = new Map(keys.map((at) => [at, { at, total: 0, part: 0 }]));
  for (const m of moments) {
    const column = byKey.get(keyOf(m.at));
    if (!column) continue;
    column.total += m.adds;
    if (m.part) column.part += m.adds;
  }
  return [...byKey.values()];
}

/** The 24 hours up to `end`, by the hour. Malaysia is a whole number of hours from UTC. @param {Moment[]} moments @param {number} end */
function hourly(moments, end) {
  const hourOf = (/** @type {number} */ t) => new Date(Math.floor(t / HOUR) * HOUR).toISOString();
  const keys = Array.from({ length: 24 }, (_, i) => hourOf(end - (23 - i) * HOUR));
  return columns(moments, keys, hourOf);
}

/** The days up to `end`, from the first with anything in it, by the day in Malaysia. @param {Moment[]} moments @param {number} end */
function daily(moments, end) {
  const dayOf = (/** @type {number} */ t) => todayInMalaysia(new Date(t));
  const last = dayOf(end);
  const first = dayOf(Math.min(end, ...moments.map((m) => m.at)));
  const keys = Array.from({ length: DAYS }, (_, i) => addDays(last, i - DAYS + 1)).filter((day) => day >= first);
  return columns(moments, keys, dayOf);
}

// ---- Emails and sales ----

/** The ways in to a pop-up's pre-orders. @type {Record<Sale["way"], string>} */
const WAYS = { waitlist: "Waitlist invitations", list: "Priority list", open: "General sale" };

/** How long after their email people pre-ordered, a column each: up to how long, and what that is called. */
const WAITS = /** @type {const} */ ([
  [HOUR / 4, "Within 15 minutes"],
  [HOUR, "15 minutes to 1 hour"],
  [3 * HOUR, "1 to 3 hours"],
  [6 * HOUR, "3 to 6 hours"],
  [12 * HOUR, "6 to 12 hours"],
  [24 * HOUR, "12 to 24 hours"],
  [Number.POSITIVE_INFINITY, "After 24 hours"],
]);

/** The middle one of some numbers in order, or halfway between the middle two. @param {number[]} sorted */
const middle = (sorted) =>
  ((sorted[Math.floor((sorted.length - 1) / 2)] ?? 0) + (sorted[Math.floor(sorted.length / 2)] ?? 0)) / 2;

/**
 * What a pop-up's pre-orders have brought in, and what came of the emails saying people could pre-order.
 * @param {{ emailed: Emailed[], sales: Sale[] }} from @param {Popup} popup @param {Date} now
 */
export function salesInsightsOf({ emailed, sales }, popup, now) {
  const closes = Date.parse(cutoffAt(popup));
  const open = popup.status === "published" && now.getTime() < closes;
  const moments = sales.map((s) => ({ at: Date.parse(s.paidAt), adds: s.sen, part: s.way === "waitlist" }));
  // Once pre-orders have closed the charts stop there, or at a payment that came through just after.
  const end = open ? now.getTime() : Math.min(now.getTime(), Math.max(closes - 1, ...moments.map((m) => m.at)));
  const sumOf = (/** @type {Sale[]} */ some) => some.reduce((n, s) => n + s.sen, 0);
  const totalSen = sumOf(sales);
  /** Passes bought by someone we had emailed, and how long after. Someone let in without an email has no wait. */
  const answers = sales.flatMap((s) => {
    const wait = s.emailedAt ? Date.parse(s.paidAt) - Date.parse(s.emailedAt) : -1;
    return wait >= 0 ? [{ way: s.way, wait }] : [];
  });
  const waitOf = (/** @type {number} */ wait) => WAITS.find(([upTo]) => wait < upTo)?.[1] ?? "";
  return {
    revenue: {
      open,
      hours: hourly(moments, end),
      days: daily(moments, end),
      totalSen,
      passes: sales.length,
      slices: sales.reduce((n, s) => n + s.slices, 0),
      ways: /** @type {const} */ (["waitlist", "list", "open"]).flatMap((way) => {
        const sen = sumOf(sales.filter((s) => s.way === way));
        return sen ? [{ label: WAYS[way], count: rm(sen), share: percent(sen, totalSen) }] : [];
      }),
    },
    emails: {
      ways: /** @type {const} */ (["waitlist", "list"]).flatMap((way) => {
        const sent = emailed.filter((e) => e.way === way).map((e) => e.emailedAt);
        if (!sent.length) return [];
        const waits = answers.filter((a) => a.way === way).map((a) => a.wait);
        waits.sort((a, b) => a - b);
        return [
          {
            name: WAYS[way],
            sent: sent.length,
            bought: waits.length,
            share: percent(waits.length, sent.length),
            fastestMs: waits[0] ?? null,
            typicalMs: waits.length > 1 ? middle(waits) : null,
            lastSentAt: sent.sort().at(-1) ?? "",
            /** Pre-ordered by this way without the email, such as by a link she sent on WhatsApp. */
            unsent: sales.filter((s) => s.way === way).length - waits.length,
          },
        ];
      }),
      waits: columns(
        answers.map((a) => ({ at: a.wait, adds: 1, part: a.way === "waitlist" })),
        WAITS.map(([, name]) => name),
        waitOf,
      ),
    },
  };
}

// ---- The page ----

/**
 * How many gave each answer, most first. @param {Ranked[]} entries @param {(e: Ranked) => string[]} answers
 * @param {(answer: string) => string} [label] @returns {Bar[]}
 */
function bars(entries, answers, label = (answer) => answer) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const e of entries) for (const a of answers(e)) if (a) counts.set(a, (counts.get(a) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([answer, n]) => ({ label: label(answer), count: n, share: percent(n, entries.length) }));
}

/**
 * Everything on the Insights page. @param {Ranked[]} ranked @param {{ closesAt: string }} waitlist @param {Date} now
 */
export function insightsOf(ranked, waitlist, now) {
  const closes = Date.parse(waitlist.closesAt);
  const open = now.getTime() < closes;
  // Once it has closed, the charts stop there. The closing moment itself belongs to the hour before.
  const end = open ? now.getTime() : closes - 1;
  const moments = ranked.map((e) => ({ at: Date.parse(e.createdAt), adds: 1, part: Boolean(e.referredBy) }));
  const byLink = ranked.filter((e) => e.referredBy);
  const others = ranked.filter((e) => !e.referredBy);
  const referrers = referrersOf(ranked);
  return {
    open,
    hours: hourly(moments, end),
    days: daily(moments, end),
    slices: ranked.reduce((n, e) => n + e.slices, 0),
    /** How far people have got. Someone on the priority list can pre-order without being invited from here. */
    steps: [
      { label: "joined", count: ranked.length },
      { label: "emails confirmed", count: countOf(ranked, (e) => e.confirmedAt) },
      { label: "invited", count: countOf(ranked, (e) => e.inviteId) },
      { label: "pre-ordered", count: countOf(ranked, (e) => passState(e) === "bought") },
    ],
    flavours: bars(ranked, (e) => e.flavours),
    been: bars(
      ranked,
      (e) => [e.been],
      (k) => BEEN[/** @type {keyof typeof BEEN} */ (k)] ?? k,
    ),
    sources: bars(
      ranked,
      (e) => [e.source],
      (k) => SOURCES[/** @type {keyof typeof SOURCES} */ (k)] ?? k,
    ),
    /** The links Marina tagged with where she posted them (utm_source and the like). */
    campaigns: bars(ranked, (e) => [e.landing.split(" / ").filter(Boolean).join(" / ")]),
    referrals: {
      joined: byLink.length,
      share: percent(byLink.length, ranked.length),
      bought: countOf(byLink, (e) => passState(e) === "bought"),
      /** In a hundred, how many confirmed their email: whether friends are as keen as everyone else. */
      confirmed: percent(
        countOf(byLink, (e) => e.confirmedAt),
        byLink.length,
      ),
      othersConfirmed: percent(
        countOf(others, (e) => e.confirmedAt),
        others.length,
      ),
      /** They said a friend told them, but came without a friend's link, so nobody is credited. */
      withoutLink: countOf(others, (e) => e.source === "friend"),
      referrers: referrers.length,
      top: referrers.slice(0, TOP).map(({ entry, brought }) => ({ id: entry.id, name: entry.name, brought })),
    },
  };
}
