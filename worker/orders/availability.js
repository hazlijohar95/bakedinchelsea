// @ts-check
// Which collection days are bookable right now. Checkout inlines it and GET /api/days serves it.

import { capacityState } from "../db/calendar.js";
import { bookableDays } from "../domain/calendar.js";
import { addDays, todayInMalaysia } from "../domain/dates.js";

/** @typedef {import("../env.js").Env} Env */

/** Settings plus every bookable day with its live remaining capacity. @param {Env} env @param {Date} now */
export async function availability(env, now) {
  const from = todayInMalaysia(now);
  const { settings, overrides, booked } = await capacityState(env.DB, from, (s) => addDays(from, s.windowDays), now);
  const days = bookableDays({ settings, now, overrides: new Map(overrides.map((o) => [o.date, o.capacity])), booked });
  return { settings, days, overrides };
}

/**
 * What checkout needs to offer collection days: GET /api/days, and inlined into /checkout.
 * @param {Awaited<ReturnType<typeof availability>>} availability
 */
export function checkoutDays({ settings, days }) {
  return {
    ordersOpen: settings.ordersOpen,
    leadDays: settings.leadDays,
    slots: settings.slots,
    days,
    pickupArea: settings.pickupArea,
    plaquePriceSen: settings.plaquePriceSen,
  };
}
