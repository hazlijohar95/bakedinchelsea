// @ts-check
// Pop-up timing: parse the content once, then answer "what is on at time t" and format it in Malaysia time.

/** @typedef {import("../content.js").PopUp} PopUp */
/** @typedef {PopUp & { startAt: Date, endAt: Date }} ScheduledPopUp */
/** @typedef {"before" | "live" | "none"} Phase */
/** @typedef {{ next: ScheduledPopUp | null, later: ScheduledPopUp[], past: ScheduledPopUp[], phase: Phase }} ScheduleState */

export const TIME_ZONE = "Asia/Kuala_Lumpur";

// Loose strings such as "5 December" parse to a real but wrong date, so only full ISO times with an offset are accepted.
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parse and order pop-ups. Throws on content mistakes so they surface in `npm run check`, not on the live page.
 * @param {PopUp[]} popups
 * @returns {ScheduledPopUp[]}
 */
export function schedule(popups) {
  const ids = new Set();
  return popups
    .map((p) => {
      if (!ISO_WITH_OFFSET.test(p.start) || !ISO_WITH_OFFSET.test(p.end)) {
        throw new Error(`Pop-up "${p.id}" needs start and end like "2026-12-05T15:00:00+08:00".`);
      }
      const startAt = new Date(p.start);
      const endAt = new Date(p.end);
      if (endAt <= startAt) throw new Error(`Pop-up "${p.id}" ends before it starts.`);
      if (ids.has(p.id)) throw new Error(`Pop-up id "${p.id}" is used twice.`);
      ids.add(p.id);
      return { ...p, startAt, endAt };
    })
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/**
 * @param {ScheduledPopUp[]} popups  Ordered by start, as `schedule` returns them.
 * @param {Date} at
 * @returns {ScheduleState}
 */
export function stateAt(popups, at) {
  const coming = popups.filter((p) => p.endAt > at);
  const next = coming[0] ?? null;
  const past = popups.filter((p) => p.endAt <= at).reverse();
  const phase = next === null ? "none" : at < next.startAt ? "before" : "live";
  return { next, later: coming.slice(1), past, phase };
}

/** @param {Intl.DateTimeFormatOptions} options */
const inMalaysia = (options) => new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, ...options });

export const format = {
  weekday: inMalaysia({ weekday: "long" }),
  dayOfMonth: inMalaysia({ day: "2-digit" }),
  month: inMalaysia({ month: "long" }),
  date: inMalaysia({ day: "numeric", month: "short", year: "numeric" }),
  short: inMalaysia({ weekday: "short", day: "numeric", month: "short" }),
  year: inMalaysia({ year: "numeric" }),
};

const clock = inMalaysia({ hour: "numeric", minute: "2-digit", hour12: true });

/**
 * "3pm", or "3:30pm" when the minutes matter.
 * @param {Date} date
 */
export function shortTime(date) {
  return clock.format(date).replace(":00", "").replace(/\s/g, "").toLowerCase();
}

/**
 * "3–5pm", or "11am–1pm" across noon.
 * @param {{ startAt: Date, endAt: Date }} popup
 */
export function timeRange({ startAt, endAt }) {
  const start = shortTime(startAt);
  const end = shortTime(endAt);
  const samePeriod = start.slice(-2) === end.slice(-2);
  return `${samePeriod ? start.slice(0, -2) : start}–${end}`;
}

/**
 * Whole days, hours, minutes and seconds from `from` until `to`, never negative.
 * @param {Date} from
 * @param {Date} to
 * @returns {[number, number, number, number]}
 */
export function countdown(from, to) {
  const total = Math.max(0, Math.floor((to.getTime() - from.getTime()) / 1000));
  return [Math.floor(total / 86400), Math.floor((total % 86400) / 3600), Math.floor((total % 3600) / 60), total % 60];
}
