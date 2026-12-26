// @ts-check
// The pop-up jobs in the 10-minute cron. Each step is safe to repeat because every message goes through the ledger.

import { listPopups } from "../db/popups.js";
import { addDays, todayInMalaysia } from "../domain/dates.js";
import { cutoffAt, eventDate, offersPreorders } from "../domain/popup.js";
import { dueNow } from "../emails/schedule.js";
import {
  sendCancellations,
  sendChangeNotices,
  sendCutoffSummary,
  sendPassCancelled,
  sendReminders,
  sendThanks,
} from "./notify.js";

/** @typedef {import("../env.js").Env} Env */

/** How long a change sits before holders hear of it, so a run of fixes to a typo sends one email, not five. */
export const CHANGE_SETTLE_MS = 10 * 60_000;
const LOOKBACK_MS = 30 * 24 * 60 * 60_000;

/** @param {Env} env @param {Date} now */
export async function runPopupSchedules(env, now) {
  const popups = await listPopups(env.DB, {
    statuses: ["published", "cancelled"],
    endedAfter: new Date(now.getTime() - LOOKBACK_MS).toISOString(),
  });
  const reminderDay = dueNow(now).reminder?.pickupDate ?? null;
  for (const popup of popups) {
    if (popup.status === "cancelled") {
      await sendCancellations(env, popup, now);
      continue;
    }
    const ended = Date.parse(popup.endsAt) <= now.getTime();
    if (ended) {
      // In the reminders' hours, and only the next day: a pop-up from before this email existed never gets one.
      if (reminderDay && todayInMalaysia(now) === addDays(eventDate(popup), 1)) await sendThanks(env, popup, now);
      continue;
    }
    await sendPassCancelled(env, popup, now);
    if (popup.changedAt && now.getTime() - Date.parse(popup.changedAt) >= CHANGE_SETTLE_MS)
      await sendChangeNotices(env, popup, now);
    if (offersPreorders(popup) && Date.parse(cutoffAt(popup)) <= now.getTime())
      await sendCutoffSummary(env, popup, now);
    if (reminderDay === eventDate(popup)) await sendReminders(env, popup, now);
  }
}
