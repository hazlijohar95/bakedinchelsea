// @ts-check
// The frame around every admin screen: the counts beside the nav, and which nav.

import { countNewRequests } from "../db/requests.js";
import { websiteNow } from "../db/website.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("./shared/ui.js").Badges} Badges */

/** What needs her in each section, shown beside the nav. One COUNT. @param {Database} db @returns {Promise<Badges>} */
export const navBadges = async (db) => ({ requests: await countNewRequests(db) });

/** What the frame around every screen shows: the counts, and which nav. @typedef {{ badges: Badges, popupOnly: boolean }} Frame */

/** @param {Database} db @param {Date} now @returns {Promise<Frame>} */
export async function loadFrame(db, now) {
  const [badges, { popupOnly }] = await Promise.all([navBadges(db), websiteNow(db, now)]);
  return { badges, popupOnly };
}
