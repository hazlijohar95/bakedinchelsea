// @ts-check
// Cron: reminds customers of the days they saved, in time to order a cake (docs/accounts.md).

import { birthdayOf, dueReminders, reminderRef } from "../db/occasions.js";
import { getSettings } from "../db/settings.js";
import { websiteNow } from "../db/website.js";
import { hourInMalaysia, todayInMalaysia } from "../domain/dates.js";
import { reminderDays } from "../domain/occasions.js";
import { occasionReminder } from "../emails/account.js";
import { allowance, SHARES, settle, waitlistEmail } from "../notify.js";

/** @typedef {import("../env.js").Env} Env */

/** Nobody is written to about cake at night. Malaysia hours. */
const HOURS = { from: 10, to: 20 };

/** Nothing goes while there is no cake to order: the shop is put away, paused, or not open yet. @param {Env} env @param {Date} now */
export async function sendOccasionReminders(env, now) {
  const hour = hourInMalaysia(now);
  if (hour < HOURS.from || hour >= HOURS.to) return;
  const [settings, { popupOnly }] = await Promise.all([getSettings(env.DB), websiteNow(env.DB, now)]);
  if (popupOnly || !settings.ordersOpen || settings.cakeOrders !== "open") return;
  const due = await dueReminders(
    env.DB,
    reminderDays(todayInMalaysia(now), settings.leadDays),
    await allowance(env, SHARES.list, now),
    now,
  );
  for (const o of due) {
    const treat =
      o.own && settings.points.on && settings.points.doubleBirthday && (await birthdayOf(env.DB, o.emailKey));
    const mail = occasionReminder(o, {
      siteUrl: env.SITE_URL,
      leadDays: settings.leadDays,
      double: !!treat && o.date >= treat.from,
    });
    await settle("occasion", [waitlistEmail(env, "occasion", { id: reminderRef(o.id, o.date), email: o.email }, mail)]);
  }
}
