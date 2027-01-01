// @ts-check
// Shop settings: taking orders, lead time, capacity, collection days and times, plaque price and where to collect.
// Loaders and actions for the admin app (app/routes/_shell/settings.tsx), and the draft rules its form shares.

import { slotBookings } from "../db/calendar.js";
import { getSettings, saveSettings } from "../db/settings.js";
import { websiteNow } from "../db/website.js";
import { todayInMalaysia } from "../domain/dates.js";
import { sameTime } from "../domain/settings.js";
import { field } from "../http.js";
import { settingsDraft, settingsDraftFromForm, settingsFromDraft, settingsVersion } from "./shared/settings.js";
import { count, withFlash } from "./shared/ui.js";

/** @typedef {import("./app.js").AdminCtx} AdminCtx */
/** @typedef {import("../domain/settings.js").Settings} Settings */
/** @typedef {import("./shared/ui.js").FormError} FormError */
/** @typedef {Awaited<ReturnType<typeof slotBookings>>} SlotBookings */

/**
 * What Marina should know about the settings as they stand: they're saved, but customers or orders feel them.
 * @param {Settings} s @param {SlotBookings} bookings
 * @returns {string[]}
 */
export function settingsNotices(s, bookings) {
  const notices = [];
  if (s.pickupWeekdays.length === 0)
    notices.push("No collection days selected. Customers can only book days opened in the Calendar.");
  if (s.dailyCapacity === 0 && s.pickupWeekdays.length > 0)
    notices.push("Daily capacity is 0. Customers can only book days opened in the Calendar.");
  if (!s.pickupAddress)
    notices.push("Full address is blank. Customers won't receive a collection address after payment.");
  for (const b of bookings) {
    const now = s.slots.find((slot) => slot.id === b.slot);
    const booked = b.label ?? s.retiredSlots.find((r) => r.id === b.slot)?.label ?? b.slot;
    if (!now) {
      notices.push(
        `${count(b.orders, "upcoming order")} still ${b.orders === 1 ? "uses" : "use"} the removed time slot ${booked}.`,
      );
    } else if (b.label !== null && sameTime(b.label) !== sameTime(now.label)) {
      notices.push(
        `${count(b.orders, "upcoming order")} still ${b.orders === 1 ? "shows" : "show"} ${b.label}, renamed to ${now.label}.`,
      );
    }
  }
  return notices;
}

/**
 * A rejected save: the first problem, as every action answers, and the whole list, which the page shows at once.
 * @typedef {{ error: string, field?: string, errors: FormError[] }} SettingsError
 */

/**
 * The settings page: the form as stored, whether orders are open, what to warn about, and how many upcoming orders
 * each collection time has.
 * @param {AdminCtx} c
 */
export async function loadSettings(c) {
  const [settings, site, bookings] = await Promise.all([
    getSettings(c.env.DB),
    websiteNow(c.env.DB, c.now),
    slotBookings(c.env.DB, todayInMalaysia(c.now), c.now),
  ]);
  /** @type {Record<string, number>} */
  const upcoming = {};
  for (const b of bookings) upcoming[b.slot] = (upcoming[b.slot] ?? 0) + b.orders;
  return {
    draft: settingsDraft(settings),
    ordersOpen: settings.ordersOpen,
    cakeOrders: settings.cakeOrders,
    /** What she chose, and the pop-up that shows: null while none is published, when visitors get the whole shop. */
    website: { shows: settings.website, popup: site.popup?.title ?? null },
    notices: settingsNotices(settings, bookings),
    upcoming,
  };
}

const STALE = "Settings were updated elsewhere. Your changes weren't saved. Reload the page and try again.";

/**
 * Save the long form. Taking orders isn't in it, so a save leaves that as it is. The form's `base` is the version she
 * was editing, and a save over a newer one is refused, unless that one says the same: her own save, sent again because
 * its answer was lost.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string } | SettingsError>}
 */
export async function saveSettingsForm(c, form) {
  const current = await getSettings(c.env.DB);
  const parsed = settingsFromDraft(settingsDraftFromForm(form), current);
  if (!parsed.ok) return { ...parsed.errors[0], errors: parsed.errors };
  const base = form.get("base");
  const now = settingsVersion(settingsDraft(current));
  if (base && base !== now && settingsVersion(settingsDraft(parsed.settings)) !== now)
    return { error: STALE, errors: [] };
  await saveSettings(c.env.DB, parsed.settings);
  return { to: withFlash("/admin/settings", "saved") };
}

/**
 * Pause or resume checkout in one tap, apart from the long form.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string }>}
 */
export async function setOrdersOpen(c, form) {
  const open = field(form, "open", 1) === "1";
  const current = await getSettings(c.env.DB);
  await saveSettings(c.env.DB, { ...current, ordersOpen: open });
  return { to: withFlash("/admin/settings", open ? "orders_resumed" : "orders_paused") };
}

/**
 * Open whole-cake orders, or put them back to "opening soon". Pop-up slices sell either way.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string }>}
 */
export async function setCakeOrders(c, form) {
  const cakeOrders = field(form, "cakes", 4) === "open" ? "open" : "soon";
  const current = await getSettings(c.env.DB);
  await saveSettings(c.env.DB, { ...current, cakeOrders });
  return { to: withFlash("/admin/settings", cakeOrders === "open" ? "cakes_open" : "cakes_soon") };
}

/**
 * Show visitors the whole shop, or just the current pop-up with the shop put away (worker/website.js).
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string } | FormError>}
 */
export async function setWebsite(c, form) {
  const website = field(form, "website", 5) === "popup" ? "popup" : "shop";
  const [current, site] = await Promise.all([getSettings(c.env.DB), websiteNow(c.env.DB, c.now)]);
  if (website === "popup" && !site.popup) return { error: "Publish a pop-up before switching to pop-up only." };
  await saveSettings(c.env.DB, { ...current, website });
  return { to: withFlash("/admin/settings", website === "popup" ? "website_popup" : "website_shop") };
}
