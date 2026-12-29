// @ts-check
// The menu: every cake, shown or hidden, with its copy, photos and prices. Loaders and actions for the admin app
// (app/routes/_shell/menu/), and the draft rules its form shares.

import {
  deleteUnorderedProduct,
  getProduct,
  hideProduct,
  listProducts,
  productOrdered,
  saveHiddenProduct,
  saveProduct,
  setMenuOrder,
} from "../db/menu.js";
import { getSettings } from "../db/settings.js";
import { isCollectionId, SIZES, sizesOf } from "../domain/catalog.js";
import { parseRm, rm } from "../domain/money.js";
import { field } from "../http.js";
import { PHOTOS } from "./photos.js";
import { withFlash } from "./ui.js";

/** @typedef {import("./app.js").AdminCtx} AdminCtx */
/** @typedef {import("./app.js").ActionResult} ActionResult */
/** @typedef {import("../domain/catalog.js").Product} Product */
/** @typedef {import("../domain/catalog.js").SizeId} SizeId */
/** @typedef {import("./ui.js").FormError} FormError */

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
/** "new" is the add-a-cake page, so no cake can live there. */
const RESERVED = new Set(["new"]);

/** "Mango & Passionfruit!" to "mango-passionfruit". @param {string} name */
export const slugify = (name) =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");

/** Two names are the same cake when they differ only in case and spacing. @param {string} name */
const sameName = (name) => name.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The web address for a new cake. A name with no Latin letters, such as 芒果蛋糕, still gets one; a name that
 * shares an address with another cake gets a number on the end.
 * @param {string} name @param {Set<string>} taken
 */
export function newSlug(name, taken) {
  const made = slugify(name).slice(0, 56).replace(/-+$/, "") || "cake";
  const base = RESERVED.has(made) ? `${made}-cake` : made;
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/** @param {number} sen */
const ringgit = (sen) => (sen / 100).toFixed(sen % 100 === 0 ? 0 : 2);

const blankPrices = () => /** @type {Record<SizeId, string>} */ (Object.fromEntries(SIZE_IDS.map((id) => [id, ""])));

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
  if (!d.name) return { ok: false, field: "name", error: "Give the cake a name." };
  if (!isCollectionId(d.collection)) return { ok: false, field: "collection", error: "Choose a collection." };
  /** @type {Product["prices"]} */
  const prices = {};
  for (const id of SIZE_IDS) {
    if (!d.prices[id]) continue;
    const sen = parseRm(d.prices[id]);
    if (sen === null)
      return {
        ok: false,
        field: `price_${id}`,
        error: `The ${SIZES[id].label} price should be an amount like 168 or 168.50.`,
      };
    prices[id] = sen;
  }
  if (d.active && Object.keys(prices).length === 0)
    return { ok: false, field: `price_${SIZE_IDS[0]}`, error: "A cake on the menu needs at least one price." };
  const missing = d.images.filter((s) => !ON_FILE.has(s));
  if (missing.length)
    return {
      ok: false,
      field: "images",
      error: `${missing.map((s) => `"${s}"`).join(", ")} ${missing.length === 1 ? "isn't" : "aren't"} in site/assets/img in both sizes. Untick ${missing.length === 1 ? "it" : "them"}, or add the files.`,
    };
  if (d.active && d.images.length === 0)
    return { ok: false, field: "images", error: "A cake on the menu needs at least one photo." };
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

/** "8" RM248, 9" RM320". @param {Product} p */
const priceLine = (p) =>
  SIZE_IDS.filter((id) => p.prices[id] !== undefined)
    .map((id) => `${SIZES[id].label} ${rm(/** @type {number} */ (p.prices[id]))}`)
    .join(", ") || "No prices yet";

/**
 * A row of the menu list. `cover` is a photo stem, or "" for a cake without photos. `unsold` is a cake that is shown
 * but has no price, which the shop leaves out.
 * @typedef {{ slug: string, name: string, cover: string, prices: string, unsold: boolean }} MenuRow
 */

/** @param {Product} p @returns {MenuRow} */
const rowOf = (p) => ({
  slug: p.slug,
  name: p.name,
  cover: p.images[0] ?? "",
  prices: priceLine(p),
  unsold: p.active && sizesOf(p).length === 0,
});

/**
 * The menu list: shown cakes in the order customers see them, then the hidden ones.
 * @param {AdminCtx} c
 */
export async function loadMenu(c) {
  const products = await listProducts(c.env.DB, { includeHidden: true });
  return {
    shown: products.filter((p) => p.active).map(rowOf),
    hidden: products.filter((p) => !p.active).map(rowOf),
  };
}

/** @returns {ProductDraft} */
const blankDraft = () => ({
  name: "",
  tagline: "",
  description: "",
  inside: "",
  allergens: "",
  collection: "",
  images: [],
  prices: blankPrices(),
  active: false,
});

/**
 * The add-a-cake form. With `from`, Duplicate's copy of that cake: its copy, prices and photos, no name, hidden.
 * @param {AdminCtx} c @param {string} [from]
 */
export async function loadNewCake(c, from) {
  const [source, settings] = await Promise.all([from ? getProduct(c.env.DB, from) : null, getSettings(c.env.DB)]);
  return {
    draft: source ? { ...draftOf(source), name: "", active: false } : blankDraft(),
    copiedFrom: source?.name ?? null,
    /** The shop's settings, for the preview of its page. */
    settings,
  };
}

/**
 * Whether a cake can be deleted: only a hidden one nobody has ordered. Otherwise, why not.
 * @typedef {{ slug: string } | { why: string }} Removable
 */

/** @param {AdminCtx} c @param {Product} product @returns {Promise<Removable>} */
async function removableOf(c, product) {
  if (product.active) return { why: "To delete this cake, hide it first." };
  if (await productOrdered(c.env.DB, product.slug))
    return {
      why: "This cake has been ordered, so it stays in the menu's records. Customers can't see it while it's hidden.",
    };
  return { slug: product.slug };
}

/**
 * A cake's edit form, or null if there's no such cake.
 * @param {AdminCtx} c @param {string} slug
 */
export async function loadCake(c, slug) {
  const [product, settings] = await Promise.all([getProduct(c.env.DB, slug), getSettings(c.env.DB)]);
  if (!product) return null;
  return {
    slug: product.slug,
    name: product.name,
    draft: draftOf(product),
    removable: await removableOf(c, product),
    settings,
  };
}

/**
 * The delete confirmation, or null if there's no such cake.
 * @param {AdminCtx} c @param {string} slug
 * @returns {Promise<{ slug: string, name: string, shown: boolean, removable: Removable } | null>}
 */
export async function loadDeleteCake(c, slug) {
  const product = await getProduct(c.env.DB, slug);
  if (!product) return null;
  return { slug: product.slug, name: product.name, shown: product.active, removable: await removableOf(c, product) };
}

const SLUG = /^[a-z0-9-]{1,60}$/;

/** The cake an action works on, from its hidden `slug` field; "" if it can't be one. @param {FormData} form */
const slugOf = (form) => {
  const slug = field(form, "slug", 60);
  return SLUG.test(slug) ? slug : "";
};

/** @param {string} name */
const twinError = (name) => ({ field: "name", error: `There's already a cake called ${name}. Pick a different name.` });

/**
 * Add a cake. It goes to the end of the menu, under an address made from its name.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function addCake(c, form) {
  const draft = draftFromForm(form);
  const products = await listProducts(c.env.DB, { includeHidden: true });
  const twin = products.find((p) => sameName(p.name) === sameName(draft.name));
  if (draft.name && twin) return twinError(twin.name);
  const slug = newSlug(draft.name, new Set(products.map((p) => p.slug)));
  const parsed = productFromDraft(draft, slug, Math.max(0, ...products.map((p) => p.sort)) + 1);
  if (!parsed.ok) return { error: parsed.error, field: parsed.field };
  await saveProduct(c.env.DB, parsed.product);
  return { to: withFlash(`/admin/menu/${slug}`, parsed.product.active ? "added" : "added_hidden") };
}

/** A cake as its form holds it, to tell whether it was saved elsewhere since the form opened. @param {ProductDraft} d */
export const versionOf = (d) => JSON.stringify(d);

const SHOWN = "This cake is on the menu now. Reload the page to edit it there.";
const STALE = "This cake was changed somewhere else since you opened it here. Reload the page to see it as it is now.";

/** The version a draft becomes once it is stored, or null when it would be refused. @param {ProductDraft} draft */
export function versionOnceStored(draft) {
  const parsed = productFromDraft(draft, "", 0);
  return parsed.ok ? versionOf(draftOf(parsed.product)) : null;
}

/**
 * Store a cake's form over the cake. It keeps its address and its place on the menu. The form's `base` is the version
 * she was editing, and any she sent whose answer never came: a save over another one is refused, unless it says the
 * same. `typing` is a save made as she types, which only a hidden cake takes.
 * @param {AdminCtx} c @param {Product} product @param {FormData} form @param {ProductDraft} draft @param {boolean} [typing]
 * @returns {Promise<{ ok: true, product: Product } | { ok: false, refused: FormError }>}
 */
async function store(c, product, form, draft, typing = false) {
  const products = await listProducts(c.env.DB, { includeHidden: true });
  const twin = products.find((p) => p.slug !== product.slug && sameName(p.name) === sameName(draft.name));
  if (draft.name && twin) return { ok: false, refused: twinError(twin.name) };
  const parsed = productFromDraft(draft, product.slug, product.sort);
  if (!parsed.ok) return { ok: false, refused: { error: parsed.error, field: parsed.field } };
  const bases = form.getAll("base").filter((b) => b !== "");
  const now = versionOf(draftOf(product));
  if (now === versionOf(draftOf(parsed.product))) return { ok: true, product };
  if (bases.length && !bases.includes(now)) return { ok: false, refused: { error: STALE } };
  if (!typing) await saveProduct(c.env.DB, parsed.product);
  else if (!(await saveHiddenProduct(c.env.DB, parsed.product))) return { ok: false, refused: { error: SHOWN } };
  return { ok: true, product: parsed.product };
}

/** The cake a form acts on. @param {AdminCtx} c @param {FormData} form */
async function namedCake(c, form) {
  const slug = slugOf(form);
  return { slug, product: slug ? await getProduct(c.env.DB, slug) : null };
}

/** Save a cake's edit form. See `store`. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function saveCake(c, form) {
  const { slug, product } = await namedCake(c, form);
  // Gone since the form was opened: its address now says so.
  if (!product) return { to: slug ? `/admin/menu/${slug}` : "/admin/menu" };
  const stored = await store(c, product, form, draftFromForm(form));
  if (!stored.ok) return stored.refused;
  const shown = stored.product.active && !product.active;
  return { to: withFlash(`/admin/menu/${product.slug}`, shown ? "added" : "saved") };
}

/**
 * Save a hidden cake as she types. One on the menu is saved only when she says, since customers see it.
 * @param {AdminCtx} c @param {FormData} form
 * @returns {Promise<{ saved: ProductDraft } | FormError>}
 */
export async function autosaveCake(c, form) {
  const { product } = await namedCake(c, form);
  if (!product) return { error: "This cake was deleted somewhere else, so it can't be saved." };
  if (product.active) return { error: SHOWN };
  const stored = await store(c, product, form, { ...draftFromForm(form), active: false }, true);
  return stored.ok ? { saved: draftOf(stored.product) } : stored.refused;
}

/**
 * Move a cake among the shown, or the hidden, cakes: `dir` swaps it with its neighbour (`up` or `down`), or puts it
 * first (`top`).
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function moveCake(c, form) {
  const slug = slugOf(form);
  const products = await listProducts(c.env.DB, { includeHidden: true });
  const at = products.findIndex((p) => p.slug === slug);
  if (at === -1) return { to: "/admin/menu" };
  const dir = field(form, "dir", 4);
  if (dir === "top") {
    const rest = products.filter((p) => p.slug !== slug);
    const first = rest.findIndex((p) => p.active === products[at].active);
    rest.splice(first === -1 ? at : first, 0, products[at]);
    await setMenuOrder(
      c.env.DB,
      rest.map((p) => p.slug),
    );
    return { to: `/admin/menu#p-${slug}` };
  }
  const step = dir === "up" ? -1 : 1;
  let to = at + step;
  while (to >= 0 && to < products.length && products[to].active !== products[at].active) to += step;
  if (to >= 0 && to < products.length) {
    const order = [...products];
    [order[at], order[to]] = [order[to], order[at]];
    await setMenuOrder(
      c.env.DB,
      order.map((p) => p.slug),
    );
  }
  return { to: `/admin/menu#p-${slug}` };
}

/**
 * Take a cake off the menu from its delete page, which then asks about deleting it.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function hideCake(c, form) {
  const slug = slugOf(form);
  if (!slug) return { to: "/admin/menu" };
  await hideProduct(c.env.DB, slug);
  return { to: withFlash(`/admin/menu/${slug}/delete`, "cake_hidden") };
}

/**
 * Delete a hidden cake nobody has ordered. One that can't be deleted goes back to the confirmation, which says why.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function deleteCake(c, form) {
  const slug = slugOf(form);
  if (!slug) return { to: "/admin/menu" };
  if (await deleteUnorderedProduct(c.env.DB, slug)) return { to: withFlash("/admin/menu", "cake_deleted") };
  return { to: `/admin/menu/${slug}/delete` };
}
