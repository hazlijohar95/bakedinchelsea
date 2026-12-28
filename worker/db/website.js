// @ts-check
// What the website shows right now: the whole shop, or just the current pop-up.

import { SETTINGS_SQL, toSettings } from "./settings.js";

/** @typedef {import("../database.js").Database} Database */

/**
 * @typedef {object} Website
 * @property {boolean} popupOnly  Marina chose "just the pop-up", and there is one to show.
 * @property {{ id: string, title: string } | null} popup  The one it shows, or would.
 */

/**
 * The next published pop-up that isn't over. With none, the latest that has been: over, or cancelled after it was
 * published, so its page can say so.
 */
const CURRENT_SQL = `SELECT id, title FROM popups
  WHERE status = 'published' OR (status = 'cancelled' AND published_at IS NOT NULL)
  ORDER BY
    CASE WHEN status = 'published' AND instant(ends_at) > instant(?1) THEN 0 ELSE 1 END,
    CASE WHEN status = 'published' AND instant(ends_at) > instant(?1) THEN instant(starts_at) END,
    instant(starts_at) DESC
  LIMIT 1`;

/** @param {Database} db @param {Date} now @returns {Promise<Website>} */
export async function websiteNow(db, now) {
  const [settings, popups] = await db.batch([
    db.prepare(SETTINGS_SQL),
    db.prepare(CURRENT_SQL).bind(now.toISOString()),
  ]);
  const row = popups.results[0];
  const popup = row ? { id: String(row.id), title: String(row.title) } : null;
  return { popup, popupOnly: popup !== null && toSettings(settings.results[0]?.value).website === "popup" };
}
