// @ts-check
// What the shop sells. Sizes and collections are fixed registries; products and prices live in D1 so Marina can edit them.

/** @typedef {"6in" | "8in"} SizeId */
/** @typedef {"chocolate" | "fruit" | "caramel"} CollectionId */

/** @type {Record<SizeId, { label: string, servesMin: number, servesMax: number }>} */
export const SIZES = {
  "6in": { label: '6"', servesMin: 8, servesMax: 10 },
  "8in": { label: '8"', servesMin: 14, servesMax: 18 },
};

/** "Serves 8–10". @param {SizeId} size */
export const serves = (size) => `Serves ${SIZES[size].servesMin}–${SIZES[size].servesMax}`;

/** @type {Record<CollectionId, { label: string, blurb: string }>} */
export const COLLECTIONS = {
  chocolate: { label: "Chocolate", blurb: "Dark, rich and generously layered." },
  fruit: { label: "Fruit & cream", blurb: "Light sponge, whipped cream, fresh fruit." },
  caramel: { label: "Caramel & nut", blurb: "Toasty, salty, sticky." },
};

export const MESSAGE_MAX = 32;
export const QTY_MAX = 5;

/**
 * @typedef {object} Product
 * @property {string} slug
 * @property {string} name
 * @property {string} tagline  One line on the card.
 * @property {string} description
 * @property {CollectionId} collection
 * @property {string[]} images  Asset stems; the first is the cover.
 * @property {string} inside  "What's inside" copy.
 * @property {string} allergens
 * @property {boolean} active
 * @property {number} sort
 * @property {Partial<Record<SizeId, number>>} prices  Sen per size. A missing size is not offered.
 */

/** @param {string} value @returns {value is SizeId} */
export const isSizeId = (value) => Object.hasOwn(SIZES, value);

/** @param {string} value @returns {value is CollectionId} */
export const isCollectionId = (value) => Object.hasOwn(COLLECTIONS, value);

/**
 * Sizes a product is sold in, smallest first.
 * @param {Product} product
 * @returns {{ id: SizeId, priceSen: number }[]}
 */
export function sizesOf(product) {
  return /** @type {SizeId[]} */ (Object.keys(SIZES))
    .filter((id) => product.prices[id] !== undefined)
    .map((id) => ({ id, priceSen: /** @type {number} */ (product.prices[id]) }));
}

/** @param {Product} product */
export const fromPriceSen = (product) => Math.min(...sizesOf(product).map((s) => s.priceSen));
