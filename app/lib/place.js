// @ts-check
// Where she was in a list of people, kept in this tab while she looks at someone in it: the list's address, with its
// page, filter and search, who it showed, and whom she opened. Their page leads back to the same spot, and on to the
// next person. Storage can be full or switched off; going back then starts at the top, as it would without this.

/** The lists that keep a place. @typedef {"waitlist" | "customers" | "priority"} List */
/**
 * @typedef {object} Place
 * @property {string} href  The list's address.
 * @property {string[]} ids  Who it showed, in order.
 * @property {boolean} whole  Whether `ids` is everyone on all its pages, not only the page she was on.
 * @property {string} last  Whom she opened, or "".
 */

/** @param {List} list */
const keyOf = (list) => `place:${list}`;

/** @param {List} list @returns {Place | null} */
export function placeIn(list) {
  try {
    /** @type {unknown} */
    const kept = JSON.parse(sessionStorage.getItem(keyOf(list)) ?? "null");
    if (typeof kept !== "object" || kept === null) return null;
    if (!("href" in kept && "ids" in kept && "whole" in kept && "last" in kept)) return null;
    const { href, ids, whole, last } = kept;
    if (typeof href !== "string" || !href.startsWith("/admin/") || typeof last !== "string") return null;
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return null;
    return { href, ids, whole: whole === true, last };
  } catch {
    return null;
  }
}

/** @param {List} list @param {Place} place */
export function keepPlace(list, place) {
  try {
    sessionStorage.setItem(keyOf(list), JSON.stringify(place));
  } catch {}
}

/** Who comes `by` after someone: 1 for the next, -1 for the one before. @param {string[]} ids @param {string} id @param {number} by */
export function besideIn(ids, id, by) {
  const at = ids.indexOf(id);
  return at < 0 ? undefined : ids[at + by];
}

/**
 * Whom to bring her back to: the person she opened, or, once they have left the list (excluded from the ones to review,
 * say), whoever came next in it, or else before. @param {string[]} ids  The list as it was. @param {string} id
 * @param {string[]} shown  The list as it is now.
 */
export function nearestTo(ids, id, shown) {
  const now = new Set(shown);
  if (now.has(id)) return id;
  const at = ids.indexOf(id);
  if (at < 0) return undefined;
  return (
    ids.slice(at + 1).find((x) => now.has(x)) ??
    ids
      .slice(0, at)
      .reverse()
      .find((x) => now.has(x))
  );
}

/**
 * The list's address, on the page that someone is on. @param {Place} place @param {string} id
 * @param {number} [size]  How many it shows a page, for a list she can walk past the end of a page of.
 */
export function hrefAt({ href, ids, whole }, id, size) {
  const at = ids.indexOf(id);
  if (!whole || !size || at < 0) return href;
  const [path, search] = href.split("?");
  const query = new URLSearchParams(search);
  const page = Math.floor(at / size) + 1;
  if (page > 1) query.set("page", String(page));
  else query.delete("page");
  return query.size ? `${path}?${query}` : path;
}

/** Set as someone's page closes, and read by a list that opens in the same moment. @type {List | null} */
let leaving = null;

/** Someone's page is closing. @param {List} list */
export function leavePerson(list) {
  leaving = list;
  // Any other screen opening means she didn't go back to the list.
  setTimeout(() => {
    leaving = null;
  });
}

/** Whether this list is opening from the page of someone in it. @param {List} list */
export const fromPerson = (list) => leaving === list;
