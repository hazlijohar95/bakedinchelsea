// @ts-check
// What is reported about an error in the browser: its name, where in our code it happened and the page's address. A
// message can hold a customer's details, and so can a search in the query string, so neither goes. The browser reads
// this to make a report (crash-watch.js) and the Worker to check it (worker/admin/crash.js).

/** @typedef {{ path: string, error: string, where: string }} Crash */

/** A stack line, as Chrome ("at f (url:1:2)") and Safari and Firefox ("f@url:1:2") write it. */
const FRAME = /^(?:at .+|\S*@.+):\d+:\d+\)?$/;

/** The code locations in a stack, without the message or any query string. @param {string} stack */
export const framesOf = (stack) =>
  stack
    .split("\n")
    .map((line) => line.trim().replace(/\?[^:)]*/g, ""))
    .filter((line) => FRAME.test(line))
    .slice(0, 5)
    .map((line) => line.slice(0, 200));

/**
 * React repairs a page the browser changed before it started, as extensions and translators do, and says so as an
 * error. Nothing is broken, so nobody needs telling.
 */
const REPAIRED = /React error #4(?:18|19|2[0-5])\b|[Hh]ydrat/;

/**
 * What to report about an error, or null when it isn't ours: a lost connection, a browser extension's, or a thrown
 * value that doesn't say where it came from.
 * @param {unknown} error @param {{ origin: string, pathname: string }} page @returns {Crash | null}
 */
export function crashOf(error, { origin, pathname }) {
  if (!(error instanceof Error) || REPAIRED.test(error.message)) return null;
  if (error.name === "AbortError" || /failed to fetch|load failed|networkerror/i.test(error.message)) return null;
  const frames = framesOf(error.stack ?? "");
  if (!frames.some((f) => f.includes(`${origin}/`))) return null;
  return { path: pathname, error: error.name, where: frames.join(" | ") };
}
