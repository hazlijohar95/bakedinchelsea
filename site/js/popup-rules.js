// @ts-check
// Pop-up rules the worker and the admin's editor share: the web address made from a title, Malaysia time, the default
// cut-off and collection windows. The editor's live summary uses the same code the server saves with, so they agree.

export const MYT_MS = 8 * 60 * 60_000;

/** @param {string} iso */
const ms = (iso) => Date.parse(iso);

/** A pop-up's web address. "new" is taken by the page that makes one. */
export const ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

/**
 * The web address a new pop-up gets: the one typed, else one made from the title. Null when the save would refuse it.
 * @param {string} typed @param {string} title
 */
export function newPopupId(typed, title) {
  const id = typed || slugify(title);
  return ID.test(id) && id !== "new" ? id : null;
}

/** @param {string} value */
export const slugify = (value) =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/**
 * A Malaysia date and wall-clock time to an ISO instant: "2026-12-05" + "15:00" → "2026-12-05T15:00:00+08:00".
 * @param {string} date @param {string} time
 */
export function mytInstant(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const iso = `${date}T${time}:00+08:00`;
  const t = Date.parse(iso);
  if (Number.isNaN(t) || new Date(t + MYT_MS).toISOString().slice(0, 16) !== `${date}T${time}`) return null;
  return iso;
}

/** 8pm Malaysia time the evening before a start. @param {string} startsAt @returns {string | null} */
export function eveningBefore(startsAt) {
  const day = new Date(ms(`${mytParts(startsAt).date}T00:00:00+08:00`) - 24 * 60 * 60_000);
  return mytInstant(new Date(day.getTime() + MYT_MS).toISOString().slice(0, 10), "20:00");
}

/**
 * The cut-off a new pop-up gets when Marina leaves it empty: 8pm the evening before, so the prep list reaches her the
 * night before rather than as she opens. Null, meaning "at the start", when that evening has already gone or comes
 * before pre-orders open.
 * @param {{ startsAt: string, opensAt: string | null }} p @param {Date} now
 */
export function defaultCutoff(p, now) {
  const evening = eveningBefore(p.startsAt);
  if (!evening) return null;
  const opens = p.opensAt ? ms(p.opensAt) : now.getTime();
  return ms(evening) > Math.max(opens, now.getTime()) ? evening : null;
}

/**
 * Whether an edit moves the pop-up while its cut-off is still the default, 8pm the evening before, left as it was: then
 * the cut-off follows the new date, so moving the pop-up doesn't leave pre-orders closing on the old evening, or fail
 * as a cut-off after the start when it moves earlier. One Marina set herself stays put.
 * @param {{ startsAt: string, cutoffAt: string | null }} before @param {{ date: string, start: string, cutoffDate: string, cutoffTime: string }} posted
 */
export function cutoffFollowsDate(before, posted) {
  if (!before.cutoffAt || before.cutoffAt !== eveningBefore(before.startsAt)) return false;
  const cutoff = mytParts(before.cutoffAt);
  const start = mytParts(before.startsAt);
  return (
    posted.cutoffDate === cutoff.date &&
    posted.cutoffTime === cutoff.time &&
    (posted.date !== start.date || posted.start !== start.time)
  );
}

/** The Malaysia date and time of an instant, for form fields. @param {string} iso */
export function mytParts(iso) {
  const local = new Date(ms(iso) + MYT_MS).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/**
 * A pop-up's start and end from its date and wall-clock times. An end at or before the start is after midnight, the
 * next day. Null for a time not yet chosen.
 * @param {string} date @param {string} start @param {string} end
 */
export function eventTimes(date, start, end) {
  const startsAt = mytInstant(date, start);
  let endsAt = mytInstant(date, end);
  if (startsAt && endsAt && ms(endsAt) <= ms(startsAt))
    endsAt = mytInstant(mytParts(new Date(ms(endsAt) + 24 * 60 * 60_000).toISOString()).date, end);
  return { startsAt, endsAt };
}

/**
 * @typedef {object} CollectionWindow
 * @property {string} id  Minutes after the start, so moving the pop-up moves the window with it.
 * @property {string} startsAt
 * @property {string} endsAt
 */

/** @param {{ startsAt: string, endsAt: string, windowMinutes: number }} p @returns {CollectionWindow[]} */
export function windowsOf(p) {
  if (!p.windowMinutes) return [];
  const start = ms(p.startsAt);
  const end = ms(p.endsAt);
  /** @type {CollectionWindow[]} */
  const out = [];
  for (let offset = 0; start + offset * 60_000 < end; offset += p.windowMinutes) {
    const from = start + offset * 60_000;
    out.push({
      id: String(offset),
      startsAt: new Date(from).toISOString(),
      endsAt: new Date(Math.min(end, from + p.windowMinutes * 60_000)).toISOString(),
    });
  }
  return out;
}
