// @ts-check
// When to offer "Add to home screen", and how. Pure rules plus a small never-throwing memory in localStorage.

/**
 * @typedef {object} InstallMemory
 * @property {number} visits  Browsing sessions on this device, counting this one.
 * @property {boolean} dismissed  The customer said "Not now". Never offered unprompted again.
 * @property {boolean} installed
 *
 * @typedef {"prompt" | "ios" | "none"} InstallPlatform
 *   prompt: Chromium has a deferred beforeinstallprompt. ios: Safari on iPhone or iPad, which installs only
 *   through Share, then Add to Home Screen. none: nothing this browser can do.
 * @typedef {"paid-order" | "browse"} InstallMoment
 */

/**
 * The offer to show, or null. Never on a first visit while browsing, never once dismissed or installed.
 * A paid order is reason enough on its own: the home screen is where its tracker lives.
 * @param {{ memory: InstallMemory, standalone: boolean, platform: InstallPlatform, moment: InstallMoment }} p
 * @returns {"prompt" | "ios" | null}
 */
export function installOffer({ memory, standalone, platform, moment }) {
  if (standalone || platform === "none" || memory.installed || memory.dismissed) return null;
  if (moment === "browse" && memory.visits < 2) return null;
  return platform;
}

/**
 * iOS Safari, the one iOS browser whose Add to Home Screen makes a standalone app. In-app browsers
 * (Instagram, Facebook, Google, LINE) and other iOS browsers can't, so they get nothing.
 * @param {{ userAgent: string, maxTouchPoints: number, hasPrompt: boolean }} p
 * @returns {InstallPlatform}
 */
export function installPlatform({ userAgent, maxTouchPoints, hasPrompt }) {
  if (hasPrompt) return "prompt";
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  // Safari says "Version/… Safari/"; Chrome and Edge say "Safari/" too, so they're ruled out by name.
  const safari =
    /Version\/[\d.]+.*Safari\//.test(userAgent) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|FBAN|FBAV|Instagram|Line\/|Chrome\/|Edg\//.test(userAgent);
  return ios && safari ? "ios" : "none";
}

const KEY = "bic.install";
const SESSION = "bic.session";

/** @param {unknown} raw @returns {InstallMemory} */
export function parseMemory(raw) {
  const o = raw !== null && typeof raw === "object" ? /** @type {Record<string, unknown>} */ (raw) : {};
  const visits = typeof o.visits === "number" && Number.isFinite(o.visits) ? Math.max(0, Math.floor(o.visits)) : 0;
  return { visits, dismissed: o.dismissed === true, installed: o.installed === true };
}

/** @param {Storage | undefined} storage */
export function loadMemory(storage) {
  try {
    return parseMemory(JSON.parse(storage?.getItem(KEY) ?? "{}"));
  } catch {
    return parseMemory({});
  }
}

/** @param {Storage | undefined} storage @param {Partial<InstallMemory>} change */
export function updateMemory(storage, change) {
  const next = { ...loadMemory(storage), ...change };
  try {
    storage?.setItem(KEY, JSON.stringify(next));
  } catch {}
  return next;
}

/**
 * Count this page view as a visit if it starts a new browsing session.
 * @param {Storage | undefined} local @param {Storage | undefined} session
 */
export function countVisit(local, session) {
  // Without session storage every page view would look like a new visit.
  if (!session) return loadMemory(local);
  try {
    if (session.getItem(SESSION)) return loadMemory(local);
    session.setItem(SESSION, "1");
  } catch {
    return loadMemory(local);
  }
  return updateMemory(local, { visits: loadMemory(local).visits + 1 });
}
