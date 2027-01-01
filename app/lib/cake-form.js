// @ts-check
// The cake form's logic without React.

import { SIZE_IDS } from "../../worker/admin/shared/menu.js";

/** @typedef {import("../../worker/admin/shared/menu.js").ProductDraft} ProductDraft */

const TEXTS = /** @type {const} */ (["name", "tagline", "description", "inside", "allergens", "collection"]);

/**
 * A draft kept on this device, or null when it isn't one: kept by an older version of the form, say.
 * @param {unknown} value @returns {ProductDraft | null}
 */
export function keptCake(value) {
  if (typeof value !== "object" || value === null) return null;
  const v = /** @type {Record<string, unknown>} */ (value);
  if (TEXTS.some((key) => typeof v[key] !== "string") || typeof v.active !== "boolean") return null;
  if (!Array.isArray(v.images) || v.images.some((i) => typeof i !== "string")) return null;
  if (typeof v.prices !== "object" || v.prices === null) return null;
  const prices = /** @type {Record<string, unknown>} */ (v.prices);
  if (SIZE_IDS.some((id) => typeof prices[id] !== "string")) return null;
  return /** @type {ProductDraft} */ (value);
}

/**
 * The photos after a tick is changed. Taking the cover off makes the next photo the cover.
 * @param {string[]} images  The first is the cover. @param {string} stem @param {boolean} used
 */
export const tickPhoto = (images, stem, used) =>
  used ? [...images.filter((s) => s !== stem), stem] : images.filter((s) => s !== stem);

/** The photos with this one as the cover, which also uses it. @param {string[]} images @param {string} stem */
export const makeCover = (images, stem) => [stem, ...images.filter((s) => s !== stem)];
