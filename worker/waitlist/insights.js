// @ts-check
// What a waitlist's signups add up to: when they came, what they want, how they heard, who brought friends, and how far
// everyone has got. Worked out from the signups the admin has already read, so it always agrees with the list.

import { addDays, todayInMalaysia } from "../domain/dates.js";
import { BEEN, SOURCES } from "../domain/waitlist.js";
import { passState } from "./plan.js";

/** @typedef {import("./plan.js").Ranked} Ranked */
/** A bar: what it is, the number beside it, and how full it is in a hundred. @typedef {{ label: string, count: number | string, share: number }} Bar */

const HOUR = 60 * 60_000;
/** The days the chart shows, up to the last. A waitlist is open for about two weeks. */
const DAYS = 14;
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

// ---- Signups over time ----

/**
 * A column of the chart: the hour it starts at or its day, how many joined, and how many of them by a friend's link.
 * @typedef {{ at: string, joined: number, byLink: number }} Column
 */

/**
 * One column for each of `keys`, in order, those with no signups included.
 * @param {Ranked[]} entries @param {string[]} keys @param {(at: string) => string} keyOf  The column a moment falls in.
 * @returns {Column[]}
 */
function columns(entries, keys, keyOf) {
  const byKey = new Map(keys.map((at) => [at, { at, joined: 0, byLink: 0 }]));
  for (const e of entries) {
    const column = byKey.get(keyOf(e.createdAt));
    if (!column) continue;
    column.joined++;
    if (e.referredBy) column.byLink++;
  }
  return [...byKey.values()];
}

/** The 24 hours up to `end`, by the hour. Malaysia is a whole number of hours from UTC. @param {Ranked[]} entries @param {number} end */
function hourly(entries, end) {
  const hourOf = (/** @type {number} */ t) => new Date(Math.floor(t / HOUR) * HOUR).toISOString();
  const keys = Array.from({ length: 24 }, (_, i) => hourOf(end - (23 - i) * HOUR));
  return columns(entries, keys, (at) => hourOf(Date.parse(at)));
}

/** The days up to `end`, from the first with a signup, by the day in Malaysia. @param {Ranked[]} entries @param {number} end */
function daily(entries, end) {
  const dayOf = (/** @type {number} */ t) => todayInMalaysia(new Date(t));
  const last = dayOf(end);
  const first = dayOf(Math.min(end, ...entries.map((e) => Date.parse(e.createdAt))));
  const keys = Array.from({ length: DAYS }, (_, i) => addDays(last, i - DAYS + 1)).filter((day) => day >= first);
  return columns(entries, keys, (at) => dayOf(Date.parse(at)));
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
  const byLink = ranked.filter((e) => e.referredBy);
  const others = ranked.filter((e) => !e.referredBy);
  const referrers = referrersOf(ranked);
  return {
    open,
    hours: hourly(ranked, end),
    days: daily(ranked, end),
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
