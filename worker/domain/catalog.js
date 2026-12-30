// @ts-check
// What the shop sells. Sizes and collections are fixed registries; products and prices live in the database so Marina can edit them.

/** @typedef {"8in" | "9in"} SizeId */
/** No longer sold, but past orders keep it. @typedef {"6in"} RetiredSizeId */
/** @typedef {"chocolate" | "fruit" | "caramel"} CollectionId */

/**
 * Smallest first. `serves` is left out until Marina confirms how many a size feeds, and the shop then says nothing.
 * @type {Record<SizeId, { label: string, serves?: { min: number, max: number } }>}
 */
export const SIZES = {
  "8in": { label: '8"', serves: { min: 14, max: 18 } },
  "9in": { label: '9"' },
};

/** "Serves 14–18" across the sizes given, or "" if any of them has no figure. @param {SizeId[]} sizes */
export function serves(sizes) {
  const ranges = sizes.flatMap((id) => SIZES[id].serves ?? []);
  if (!ranges.length || ranges.length < sizes.length) return "";
  return `Serves ${Math.min(...ranges.map((r) => r.min))}–${Math.max(...ranges.map((r) => r.max))}`;
}

/** @type {Record<CollectionId, { label: string, blurb: string }>} */
export const COLLECTIONS = {
  chocolate: { label: "Chocolate", blurb: "Dark chocolate, and plenty of it." },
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

const NUT = /\b(almond|brazil nut|cashew|hazelnut|macadamia|peanut|pecan|pistachio|walnut)s?\b/gi;

/**
 * The nuts a cake's own words name, in order: "walnuts, pecans and macadamias". Marina writes the description and the
 * allergens separately, so one can name walnuts while the other forgets them. Wherever we list allergens, this goes too.
 * @param {Pick<Product, "description" | "inside">} product
 */
export const nutsIn = ({ description, inside }) =>
  new Intl.ListFormat("en-GB").format(
    new Set(Array.from(`${description} ${inside}`.matchAll(NUT), (m) => `${m[1].toLowerCase()}s`)),
  );

/** @param {Product} product */
export const fromPriceSen = (product) => Math.min(...sizesOf(product).map((s) => s.priceSen));

/** The cakes that have a drawing, on the site (site/assets/art/cakes/) and in emails (site/assets/email/). A new cake
 * borrows the first until it's drawn. */
export const DRAWN = [
  "triple-chocolate",
  "red-velvet-rose",
  "mango-cream",
  "black-forest",
  "vanilla-meringue",
  "caramel-popcorn",
  "chocolate-berries",
  "chocolate-meringue",
  "pandan-berries",
  "caramel-walnut",
  "the-vamp",
];
