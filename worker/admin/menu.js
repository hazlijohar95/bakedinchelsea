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
import { SIZES, sizesOf } from "../domain/catalog.js";
import { rm } from "../domain/money.js";
import { field } from "../http.js";
import { draftFromForm, draftOf, productFromDraft, SIZE_IDS, versionOf } from "./shared/menu.js";
import { withFlash } from "./shared/ui.js";

/** @typedef {import("./shared/menu.js").ProductDraft} ProductDraft */
/** @typedef {import("./app.js").AdminCtx} AdminCtx */
/** @typedef {import("./app.js").ActionResult} ActionResult */
/** @typedef {import("../domain/catalog.js").Product} Product */
/** @typedef {import("../domain/catalog.js").SizeId} SizeId */
/** @typedef {import("./shared/ui.js").FormError} FormError */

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

const blankPrices = () => /** @type {Record<SizeId, string>} */ (Object.fromEntries(SIZE_IDS.map((id) => [id, ""])));

/** "8" RM248, 9" RM320". @param {Product} p */
const priceLine = (p) =>
  SIZE_IDS.filter((id) => p.prices[id] !== undefined)
    .map((id) => `${SIZES[id].label} ${rm(/** @type {number} */ (p.prices[id]))}`)
    .join(", ") || "No prices set";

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
  if (product.active) return { why: "Hide this cake before deleting it." };
  if (await productOrdered(c.env.DB, product.slug))
    return {
      why: "This cake has existing orders and can't be deleted. It isn't visible to customers while hidden.",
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
const twinError = (name) => ({ field: "name", error: `A cake named ${name} already exists. Enter a different name.` });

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

const SHOWN = "This cake has been published. Reload the page to continue editing.";
const STALE = "This cake was updated elsewhere. Reload the page to see the latest version.";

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
  if (!product) return { error: "This cake has been deleted and can't be saved." };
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
