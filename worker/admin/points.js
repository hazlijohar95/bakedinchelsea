// @ts-check
// The points page: whether customers come back, what the points cost, and the rules. Loaders and actions for the admin
// app (app/routes/_shell/points.tsx). docs/points.md explains how points work.

import { worthSen } from "../../site/js/shop/points.js";
import { listProducts } from "../db/menu.js";
import { loyalty } from "../db/points.js";
import { getSettings, saveSettings } from "../db/settings.js";
import { todayInMalaysia } from "../domain/dates.js";
import { parseRm } from "../domain/money.js";
import { POINTS_BOUNDS, parseSettings } from "../domain/settings.js";
import { field } from "../http.js";
import { withFlash } from "./ui.js";

/** @typedef {import("./app.js").AdminCtx} AdminCtx */
/** @typedef {import("./ui.js").FormError} FormError */

/** The figures cover this long, and someone with no order for this long is worth a message. */
export const SALES_MONTHS = 12;
export const QUIET_MONTHS = 6;

/** @param {Date} now @param {number} months */
function monthsAgo(now, months) {
  const then = new Date(now);
  then.setUTCMonth(then.getUTCMonth() - months);
  return then;
}

/** What Marina gives back, as a share of what people pay. @param {number} perTen */
export const percentBack = (perTen) => worthSen(perTen) / 10;

/** @param {AdminCtx} c */
export async function loadPoints(c) {
  const [settings, menu, figures] = await Promise.all([
    getSettings(c.env.DB),
    listProducts(c.env.DB),
    loyalty(
      c.env.DB,
      {
        since: monthsAgo(c.now, SALES_MONTHS).toISOString(),
        quietBefore: todayInMalaysia(monthsAgo(c.now, QUIET_MONTHS)),
      },
      c.now,
    ),
  ]);
  return { rules: settings.points, cakes: menu.map((p) => ({ slug: p.slug, name: p.name })), ...figures };
}

/** Turn points on or off, apart from the rules. @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string }>} */
export async function setPointsOn(c, form) {
  const on = field(form, "on", 1) === "1";
  const current = await getSettings(c.env.DB);
  await saveSettings(c.env.DB, { ...current, points: { ...current.points, on } });
  return { to: withFlash("/admin/points", on ? "points_on" : "points_off") };
}

/**
 * Save the rules. They count for orders placed from now on: an order already placed keeps what it was promised.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string } | FormError>}
 */
export async function savePoints(c, form) {
  const [current, menu] = await Promise.all([getSettings(c.env.DB), listProducts(c.env.DB)]);
  /** @param {"perTen" | "expiryMonths" | "maxPercent"} name */
  const whole = (name) => {
    const typed = field(form, name, 6);
    const n = /^\d+$/.test(typed) ? Number(typed) : Number.NaN;
    return n >= POINTS_BOUNDS[name].min && n <= POINTS_BOUNDS[name].max ? n : null;
  };
  /** @param {keyof typeof POINTS_BOUNDS} name @param {string} what @returns {FormError} */
  const range = (name, what) => ({
    error: `${what} must be a whole number from ${POINTS_BOUNDS[name].min} to ${POINTS_BOUNDS[name].max}.`,
    field: name,
  });
  const perTen = whole("perTen");
  if (perTen === null) return range("perTen", "Points earned per RM10");
  const maxPercent = whole("maxPercent");
  if (maxPercent === null) return range("maxPercent", "Maximum redemption");
  const expiryMonths = whole("expiryMonths");
  if (expiryMonths === null) return range("expiryMonths", "Points expiry");
  const minimum = field(form, "minOrder", 12);
  const minOrderSen = /^(rm)?\s*0*(\.0*)?$/i.test(minimum) ? 0 : parseRm(minimum);
  if (minOrderSen === null || minOrderSen > POINTS_BOUNDS.minOrderSen.max)
    return { error: "Enter a minimum order value in ringgit, e.g. 100, or leave blank.", field: "minOrder" };
  const doubleDays = form.getAll("doubleDay").map(Number);
  const known = new Set(menu.map((p) => p.slug));
  const doubleCakes = form.getAll("doubleCake").filter((s) => typeof s === "string" && known.has(s));
  const doubleBirthday = form.has("doubleBirthday");
  await saveSettings(
    c.env.DB,
    parseSettings({
      ...current,
      points: {
        on: current.points.on,
        perTen,
        maxPercent,
        expiryMonths,
        minOrderSen,
        doubleDays,
        doubleCakes,
        doubleBirthday,
      },
    }),
  );
  return { to: withFlash("/admin/points", "saved") };
}
