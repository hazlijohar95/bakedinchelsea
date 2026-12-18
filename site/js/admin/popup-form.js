// @ts-check
// What the pop-up editor tells Marina while she types: the web address, how long the pop-up runs, the slices and
// takings, when ordering opens and closes, and the collection windows. Pure, so tests run it without a page, and built
// on the rules the server saves with, so the summary and the saved pop-up agree.

import { cutoffFollowsDate, defaultCutoff, eventTimes, mytInstant, newPopupId, windowsOf } from "../popup-rules.js";
import { format, shortTime, timeRange } from "../schedule.js";

/**
 * The editor's fields as typed.
 * @typedef {object} Values
 * @property {boolean} isNew  A new pop-up, still to get its address.
 * @property {boolean} published  Already on the website: with no opening time, pre-orders opened when it went up.
 *   Until then an empty cut-off becomes 8pm the evening before, not the start.
 * @property {{ startsAt: string, cutoffAt: string | null } | null} saved  The pop-up as stored, for a cut-off that follows a new date.
 * @property {string} title
 * @property {string} id
 * @property {string} date
 * @property {string} start
 * @property {string} end
 * @property {string} opensDate
 * @property {string} opensTime
 * @property {string} cutoffDate
 * @property {string} cutoffTime
 * @property {string} earlyHours
 * @property {string} windowMinutes
 * @property {string} windowCapacity
 * @property {string} price
 * @property {string} walkinReserve
 * @property {string[]} stocks  Slices typed for each flavour row, "" when empty.
 */

/**
 * @typedef {object} Summary
 * @property {string | null} address  The web address the pop-up will get, or null before there is a title.
 * @property {string | null} when  "Saturday 9 January 2027, 3–6pm · 3 hours", or null until the date and times are in.
 * @property {string | null} overnight  When an end before the start means it finishes the next day.
 * @property {string | null} passed  A date already gone, for a new pop-up or one being moved.
 * @property {{ text: string, warn: boolean }} slices
 * @property {{ label: string, text: string }[]} timeline  Ordering, from first to last; empty for walk-in only.
 * @property {string | null} order  Steps out of order that the save will refuse, said while she can still fix them.
 * @property {string | null} early  Why early access is off, when it's asked for but can't apply.
 * @property {string | null} windows  How many collection windows and passes, when there are windows.
 */

const HOUR = 60 * 60_000;

/**
 * The fields summarise reads, from the server's draft or the page's form. A saved pop-up's address is fixed, so only a
 * new one has one to preview.
 * @param {(key: string) => string} read @param {(key: string) => string[]} readAll
 * @param {{ isNew: boolean, published: boolean, saved: Values["saved"] }} state
 * @returns {Values}
 */
export const valuesFrom = (read, readAll, { isNew, published, saved }) => ({
  isNew,
  published,
  saved,
  title: isNew ? read("title") : "",
  id: isNew ? read("id") : "",
  date: read("date"),
  start: read("start"),
  end: read("end"),
  opensDate: read("opensDate"),
  opensTime: read("opensTime"),
  cutoffDate: read("cutoffDate"),
  cutoffTime: read("cutoffTime"),
  earlyHours: read("earlyHours"),
  windowMinutes: read("windowMinutes"),
  windowCapacity: read("windowCapacity"),
  price: read("price"),
  walkinReserve: read("walkinReserve"),
  stocks: readAll("flavourStock"),
});

/** @param {string} raw */
const whole = (raw) => (/^\d+$/.test(raw.trim()) ? Number(raw.trim()) : 0);

/** @param {number} n @param {string} one @param {string} [many] */
const count = (n, one, many = `${one}s`) => `${n.toLocaleString("en-MY")} ${n === 1 ? one : many}`;

/** "Fri 8 Jan, 8pm". @param {string} iso */
const moment = (iso) => `${format.short.format(new Date(iso))}, ${shortTime(new Date(iso))}`;

/** "Saturday 9 January". @param {string} iso */
const day = (iso) => {
  const d = new Date(iso);
  return `${format.weekday.format(d)} ${Number(format.dayOfMonth.format(d))} ${format.month.format(d)}`;
};

/** "3 hours", "1 hour 30 minutes". @param {number} minutes */
function length(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? count(h, "hour") : "", m ? count(m, "minute") : ""].filter(Boolean).join(" ");
}

/** "RM720", "RM1,234.50". @param {number} sen */
const ringgit = (sen) =>
  `RM${(sen / 100).toLocaleString("en-MY", { minimumFractionDigits: sen % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** @param {string} raw @returns {number | null} */
function priceSen(raw) {
  const price = raw.replace(/rm|,|\s/gi, "");
  return /^\d+(\.\d{1,2})?$/.test(price) ? Math.round(Number(price) * 100) : null;
}

/** @param {Values} v @param {Date} now @returns {Summary} */
export function summarise(v, now) {
  const slug = v.isNew ? newPopupId(v.id, v.title) : null;
  const { startsAt, endsAt } = eventTimes(v.date, v.start, v.end);
  const times = startsAt && endsAt ? { startsAt, endsAt } : null;
  const minutes = times ? (Date.parse(times.endsAt) - Date.parse(times.startsAt)) / 60_000 : 0;

  const total = v.stocks.reduce((n, s) => n + whole(s), 0);
  const reserve = whole(v.walkinReserve);
  const price = priceSen(v.price);
  const preorder = Math.max(0, total - reserve);
  const slices =
    total === 0
      ? { text: "No slices listed, so it's walk-in only. Add flavours to take pre-orders.", warn: false }
      : reserve > total
        ? { text: `You're keeping back ${count(reserve, "slice")} for walk-ins but have ${total}.`, warn: true }
        : {
            text: [
              `${count(total, "slice")}: ${preorder} for pre-orders${reserve ? `, ${reserve} kept for walk-ins` : ""}.`,
              price ? `${ringgit(total * price)} if every slice sells.` : "",
            ]
              .filter(Boolean)
              .join(" "),
            warn: false,
          };

  const start = times ? Date.parse(times.startsAt) : null;
  const moved = !v.saved || (start !== null && start !== Date.parse(v.saved.startsAt));
  const passed =
    start !== null && moved && start <= now.getTime()
      ? `${day(times?.startsAt ?? "")} ${format.year.format(start)} has passed. Check the date and year.`
      : null;

  const opensAt = mytInstant(v.opensDate, v.opensTime);
  const earlyHours = whole(v.earlyHours);
  // A saved cut-off still at its default moves with the date, as the save will move it.
  const follows = Boolean(
    v.saved &&
      cutoffFollowsDate(v.saved, { date: v.date, start: v.start, cutoffDate: v.cutoffDate, cutoffTime: v.cutoffTime }),
  );
  const typedCutoff = follows ? null : mytInstant(v.cutoffDate, v.cutoffTime);
  const cutoff =
    typedCutoff ?? ((!v.published || follows) && startsAt ? defaultCutoff({ startsAt, opensAt }, now) : null);
  /** @type {{ label: string, text: string }[]} */
  const timeline = [];
  if (preorder > 0) {
    if (opensAt && earlyHours > 0)
      timeline.push({
        label: "Early access",
        text: `from ${moment(new Date(Date.parse(opensAt) - earlyHours * HOUR).toISOString())}`,
      });
    timeline.push({
      label: "Pre-orders open",
      text: opensAt ? moment(opensAt) : v.published ? "since you published" : "as soon as you publish",
    });
    timeline.push({
      label: "Pre-orders close",
      text: cutoff ? moment(cutoff) : startsAt ? `at the start, ${moment(startsAt)}` : "at the start",
    });
  }
  if (times && timeline.length)
    timeline.push({
      label: "Pop-up",
      text: `${format.short.format(new Date(times.startsAt))}, ${timeRange({ startAt: new Date(times.startsAt), endAt: new Date(times.endsAt) })}`,
    });

  // The same checks the save makes (parsePopupForm), so the reason shows before she presses Create.
  const closes = typedCutoff ?? startsAt;
  const order =
    startsAt && typedCutoff && Date.parse(typedCutoff) > Date.parse(startsAt)
      ? passed
        ? "Pre-orders would close after the pop-up starts, because its date has passed. Check the date and year above."
        : `Pre-orders would close after the pop-up starts. Close them by ${moment(startsAt)}.`
      : opensAt && closes && Date.parse(opensAt) >= Date.parse(closes)
        ? "Pre-orders would open after they close. Open them earlier."
        : null;

  const windowMinutes = whole(v.windowMinutes);
  const windows = times && windowMinutes ? windowsOf({ ...times, windowMinutes }).length : 0;
  const capacity = whole(v.windowCapacity);

  return {
    address: slug ? `bakedinchelsea.com/popups/${slug}` : null,
    when: times
      ? `${day(times.startsAt)} ${format.year.format(new Date(times.startsAt))}, ${timeRange({ startAt: new Date(times.startsAt), endAt: new Date(times.endsAt) })} · ${length(minutes)}`
      : null,
    overnight:
      times && day(times.endsAt) !== day(times.startsAt) ? `Ends after midnight, on ${day(times.endsAt)}.` : null,
    passed,
    slices,
    timeline,
    order,
    early:
      earlyHours > 0 && !opensAt
        ? `Off for now. Set when pre-orders open, and passport holders get ${earlyHours} ${earlyHours === 1 ? "hour" : "hours"} before that.`
        : null,
    windows: windows
      ? `${count(windows, "window")} of ${windowMinutes} minutes${capacity ? `, up to ${count(windows * capacity, "pass", "passes")}` : ""}.`
      : null,
  };
}
