// @ts-check
// A cake's form: what is typed, and the rules that turn it into a cake. The editor and its preview run them as Marina
// types, and the server again when she saves.

import { isCollectionId, SIZES } from "../../domain/catalog.js";
import { parseRm } from "../../domain/money.js";
import { field } from "../../http.js";
import { PHOTOS } from "./photos.js";

/** @typedef {import("../../domain/catalog.js").Product} Product */
/** @typedef {import("../../domain/catalog.js").SizeId} SizeId */

/**
 * The edit form as typed, so a rejected save comes back exactly as Marina left it.
 * @typedef {object} ProductDraft
 * @property {string} name
 * @property {string} tagline
 * @property {string} description
 * @property {string} inside
 * @property {string} allergens
 * @property {string} collection
 * @property {string[]} images  Photo stems; the first is the cover.
 * @property {Record<SizeId, string>} prices  Ringgit as typed; empty means not offered.
 * @property {boolean} active
 */

/** The sizes, smallest first: the order of the price boxes. */
export const SIZE_IDS = /** @type {SizeId[]} */ (Object.keys(SIZES));
/** Photos with both sizes on file. The photo picker offers these. */
export const ON_FILE = new Set(PHOTOS);

/** @param {number} sen */
const ringgit = (sen) => (sen / 100).toFixed(sen % 100 === 0 ? 0 : 2);

/** @param {Product} p @returns {ProductDraft} */
export const draftOf = (p) => ({
  name: p.name,
  tagline: p.tagline,
  description: p.description,
  inside: p.inside,
  allergens: p.allergens,
  collection: p.collection,
  images: p.images,
  prices: /** @type {Record<SizeId, string>} */ (
    Object.fromEntries(SIZE_IDS.map((id) => [id, p.prices[id] === undefined ? "" : ringgit(p.prices[id])]))
  ),
  active: p.active,
});

/**
 * The cover is a radio and the rest are ticks, so picking a cover also uses that photo.
 * @param {FormData} form @returns {ProductDraft}
 */
export function draftFromForm(form) {
  const picked = [
    ...new Set(
      form
        .getAll("photo")
        .filter((v) => typeof v === "string")
        .map((v) => v.slice(0, 80)),
    ),
  ];
  const cover = field(form, "cover", 80);
  return {
    name: field(form, "name", 80),
    tagline: field(form, "tagline", 160),
    description: field(form, "description", 2000),
    inside: field(form, "inside", 1000),
    allergens: field(form, "allergens", 300),
    collection: field(form, "collection", 20),
    images: cover ? [cover, ...picked.filter((s) => s !== cover)] : picked,
    prices: /** @type {Record<SizeId, string>} */ (
      Object.fromEntries(SIZE_IDS.map((id) => [id, field(form, `price_${id}`, 20)]))
    ),
    active: form.get("active") === "on",
  };
}

/**
 * @param {ProductDraft} d @param {string} slug @param {number} sort  Where it sits on the menu; the list's arrows move it.
 * @returns {{ ok: true, product: Product } | { ok: false, error: string, field: string }}
 */
export function productFromDraft(d, slug, sort) {
  if (!d.name) return { ok: false, field: "name", error: "Enter a name." };
  if (!isCollectionId(d.collection)) return { ok: false, field: "collection", error: "Select a collection." };
  /** @type {Product["prices"]} */
  const prices = {};
  for (const id of SIZE_IDS) {
    if (!d.prices[id]) continue;
    const sen = parseRm(d.prices[id]);
    if (sen === null)
      return {
        ok: false,
        field: `price_${id}`,
        error: `The ${SIZES[id].label} price must be a valid amount, e.g. 168 or 168.50.`,
      };
    prices[id] = sen;
  }
  if (d.active && Object.keys(prices).length === 0)
    return { ok: false, field: `price_${SIZE_IDS[0]}`, error: "At least one price is required to publish." };
  const missing = d.images.filter((s) => !ON_FILE.has(s));
  if (missing.length)
    return {
      ok: false,
      field: "images",
      error: `${missing.map((s) => `"${s}"`).join(", ")} ${missing.length === 1 ? "isn't" : "aren't"} in site/assets/img in both sizes. Deselect ${missing.length === 1 ? "it" : "them"}, or add the files.`,
    };
  if (d.active && d.images.length === 0)
    return { ok: false, field: "images", error: "At least one photo is required to publish." };
  return {
    ok: true,
    product: {
      slug,
      name: d.name,
      tagline: d.tagline,
      description: d.description,
      inside: d.inside,
      allergens: d.allergens,
      collection: d.collection,
      images: d.images,
      prices,
      active: d.active,
      sort,
    },
  };
}

/** A cake as its form holds it, to tell whether it was saved elsewhere since the form opened. @param {ProductDraft} d */
export const versionOf = (d) => JSON.stringify(d);

/** The version a draft becomes once it is stored, or null when it would be refused. @param {ProductDraft} draft */
export function versionOnceStored(draft) {
  const parsed = productFromDraft(draft, "", 0);
  return parsed.ok ? versionOf(draftOf(parsed.product)) : null;
}
