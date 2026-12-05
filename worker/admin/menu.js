// @ts-check
// The menu: every cake, shown or hidden, with its copy, photos and prices.

import { getProduct, listProducts, saveProduct } from "../db.js";
import { COLLECTIONS, isCollectionId, SIZES } from "../domain/catalog.js";
import { parseRm, rm } from "../domain/money.js";
import { field, html, redirect } from "../http.js";
import { adminPage, notFound, withFlash } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("../domain/catalog.js").Product} Product */
/** @typedef {import("../domain/catalog.js").SizeId} SizeId */

/**
 * The edit form as typed, so a rejected save comes back exactly as Marina left it.
 * @typedef {object} ProductDraft
 * @property {string} name
 * @property {string} tagline
 * @property {string} description
 * @property {string} inside
 * @property {string} allergens
 * @property {string} collection
 * @property {string} images  Comma-separated stems.
 * @property {Record<SizeId, string>} prices  Ringgit as typed; empty means not offered.
 * @property {boolean} active
 * @property {string} sort
 */

const SIZE_IDS = /** @type {SizeId[]} */ (Object.keys(SIZES));
const STEM = /^[\w-]{1,80}$/;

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
  images: p.images.join(", "),
  prices: /** @type {Record<SizeId, string>} */ (
    Object.fromEntries(SIZE_IDS.map((id) => [id, p.prices[id] === undefined ? "" : ringgit(p.prices[id])]))
  ),
  active: p.active,
  sort: String(p.sort),
});

/** @param {FormData} form @returns {ProductDraft} */
export const draftFromForm = (form) => ({
  name: field(form, "name", 80),
  tagline: field(form, "tagline", 160),
  description: field(form, "description", 2000),
  inside: field(form, "inside", 1000),
  allergens: field(form, "allergens", 300),
  collection: field(form, "collection", 20),
  images: field(form, "images", 1000),
  prices: /** @type {Record<SizeId, string>} */ (
    Object.fromEntries(SIZE_IDS.map((id) => [id, field(form, `price_${id}`, 20)]))
  ),
  active: form.get("active") === "on",
  sort: field(form, "sort", 6),
});

/** @param {string} images */
export const stemsOf = (images) =>
  images
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * @param {ProductDraft} d @param {string} slug
 * @returns {{ ok: true, product: Product } | { ok: false, error: string }}
 */
export function productFromDraft(d, slug) {
  if (!d.name) return { ok: false, error: "Give the cake a name." };
  if (!isCollectionId(d.collection)) return { ok: false, error: "Choose a collection." };
  const images = stemsOf(d.images);
  const badStem = images.find((s) => !STEM.test(s));
  if (badStem) return { ok: false, error: `"${badStem}" isn't a photo name. Use names like 11_november17.` };
  /** @type {Product["prices"]} */
  const prices = {};
  for (const id of SIZE_IDS) {
    if (!d.prices[id]) continue;
    const sen = parseRm(d.prices[id]);
    if (sen === null)
      return { ok: false, error: `The ${SIZES[id].label} price should be an amount like 168 or 168.50.` };
    prices[id] = sen;
  }
  if (d.active && Object.keys(prices).length === 0)
    return { ok: false, error: "A shown cake needs at least one price." };
  if (d.active && images.length === 0) return { ok: false, error: "A shown cake needs at least one photo." };
  const sort = d.sort === "" ? 0 : Number(d.sort);
  if (!Number.isInteger(sort) || sort < 0 || sort > 9999)
    return { ok: false, error: "Order on the menu is a whole number." };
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
      images,
      prices,
      active: d.active,
      sort,
    },
  };
}

/** @param {string} stem */
const thumb = (stem) => html`<img src="/assets/img/${stem}_s.webp" alt="" width="64" height="64" loading="lazy">`;

/** @param {Product[]} products */
export function menuBody(products) {
  return html`<header class="page-head"><h1>Menu</h1><a class="btn primary" href="/admin/menu/new">Add a cake</a></header>
${
  products.length
    ? html`<ul class="menu-list">${products.map(
        (p) => html`<li><a class="card product-row${p.active ? "" : " hidden-cake"}" href="/admin/menu/${p.slug}">
    ${p.images[0] ? thumb(p.images[0]) : html`<span class="thumb-empty"></span>`}
    <span class="product-text">
      <strong>${p.name}</strong>
      <span class="muted">${COLLECTIONS[p.collection].label} · ${
        SIZE_IDS.filter((id) => p.prices[id] !== undefined)
          .map((id) => `${SIZES[id].label} ${rm(/** @type {number} */ (p.prices[id]))}`)
          .join(" · ") || "No prices"
      }</span>
    </span>
    ${p.active ? "" : html`<span class="pill off">Hidden</span>`}
  </a></li>`,
      )}</ul>`
    : html`<p class="empty">No cakes yet.</p>`
}`;
}

/** @param {string} label @param {string} name @param {string} value @param {{ rows?: number, max?: number, hint?: string }} [o] */
const textField = (label, name, value, { rows, max = 160, hint } = {}) =>
  html`<label class="field"><span>${label}${hint ? html` <span class="muted">${hint}</span>` : ""}</span>
  ${rows ? html`<textarea name="${name}" rows="${rows}" maxlength="${max}">${value}</textarea>` : html`<input type="text" name="${name}" maxlength="${max}" value="${value}">`}
</label>`;

/** @param {{ draft: ProductDraft, action: string, title: string, isNew: boolean }} v */
export function productFormBody({ draft, action, title, isNew }) {
  const stems = stemsOf(draft.images);
  return html`<p class="crumb"><a href="/admin/menu">Menu</a></p>
<header class="page-head"><h1>${title}</h1></header>
<form method="post" action="${action}" class="stack card">
  <label class="field"><span>Name</span><input type="text" name="name" maxlength="80" required value="${draft.name}"></label>
  ${isNew ? html`<p class="muted">The web address is made from the name and can't change later.</p>` : ""}
  <label class="toggle"><input type="checkbox" name="active"${draft.active ? html` checked` : ""}> <span>Shown on the menu</span></label>
  <fieldset class="field">
    <legend>Prices in RM <span class="muted">(leave empty if not offered)</span></legend>
    <div class="row">${SIZE_IDS.map(
      (id) => html`<label class="field price"><span>${SIZES[id].label}</span>
      <input type="text" name="price_${id}" inputmode="decimal" placeholder="—" value="${draft.prices[id]}"></label>`,
    )}</div>
  </fieldset>
  ${textField("Tagline", "tagline", draft.tagline, { hint: "(one line on the card)" })}
  ${textField("Description", "description", draft.description, { rows: 4, max: 2000 })}
  ${textField("What's inside", "inside", draft.inside, { rows: 3, max: 1000 })}
  ${textField("Allergens", "allergens", draft.allergens, { max: 300 })}
  <label class="field"><span>Collection</span>
    <select name="collection" required>
      ${draft.collection ? "" : html`<option value="">Choose…</option>`}
      ${Object.entries(COLLECTIONS).map(
        ([id, c]) => html`<option value="${id}"${id === draft.collection ? html` selected` : ""}>${c.label}</option>`,
      )}
    </select>
  </label>
  <label class="field"><span>Photos <span class="muted">(names separated by commas, cover first)</span></span>
    <input type="text" name="images" maxlength="1000" autocapitalize="off" spellcheck="false" value="${draft.images}">
  </label>
  ${stems.length ? html`<div class="thumbs">${stems.map(thumb)}</div>` : ""}
  <label class="field narrow"><span>Order on the menu <span class="muted">(lower comes first)</span></span>
    <input type="number" name="sort" min="0" max="9999" inputmode="numeric" value="${draft.sort}">
  </label>
  <button class="btn primary big">${isNew ? "Add cake" : "Save"}</button>
</form>`;
}

/** @param {Ctx} c */
async function list(c) {
  const products = await listProducts(c.env.DB, { includeHidden: true });
  return adminPage({ title: "Menu", section: "menu", url: c.url, body: menuBody(products) });
}

/** @param {Ctx} c @param {{ draft: ProductDraft, action: string, title: string, isNew: boolean }} v @param {string} [error] */
const formPage = (c, v, error) =>
  adminPage(
    { title: v.title, section: "menu", url: c.url, error, body: productFormBody(v) },
    error ? { status: 400 } : undefined,
  );

/** @param {Ctx} c */
async function newForm(c) {
  const products = await listProducts(c.env.DB, { includeHidden: true });
  const sort = String(Math.max(0, ...products.map((p) => p.sort)) + 1);
  /** @type {ProductDraft} */
  const draft = {
    name: "",
    tagline: "",
    description: "",
    inside: "",
    allergens: "",
    collection: "",
    images: "",
    prices: /** @type {Record<SizeId, string>} */ (Object.fromEntries(SIZE_IDS.map((id) => [id, ""]))),
    active: false,
    sort,
  };
  return formPage(c, { draft, action: "/admin/menu/new", title: "Add a cake", isNew: true });
}

/** @param {Ctx} c */
async function create(c) {
  const draft = draftFromForm(c.form);
  const view = { draft, action: "/admin/menu/new", title: "Add a cake", isNew: true };
  const slug = slugify(draft.name);
  if (!slug) return formPage(c, view, "Give the cake a name with some letters in it.");
  if (slug === "new" || (await getProduct(c.env.DB, slug))) {
    return formPage(c, view, "There's already a cake with that name. Pick a different one.");
  }
  const parsed = productFromDraft(draft, slug);
  if (!parsed.ok) return formPage(c, view, parsed.error);
  await saveProduct(c.env.DB, parsed.product);
  return redirect(withFlash("/admin/menu", "added"));
}

/** @param {Ctx} c */
async function editForm(c) {
  const product = await getProduct(c.env.DB, c.params[0]);
  if (!product) return notFound(c.url);
  return formPage(c, {
    draft: draftOf(product),
    action: `/admin/menu/${product.slug}`,
    title: product.name,
    isNew: false,
  });
}

/** @param {Ctx} c */
async function update(c) {
  const product = await getProduct(c.env.DB, c.params[0]);
  if (!product) return notFound(c.url);
  const draft = draftFromForm(c.form);
  const parsed = productFromDraft(draft, product.slug);
  if (!parsed.ok) {
    return formPage(
      c,
      { draft, action: `/admin/menu/${product.slug}`, title: product.name, isNew: false },
      parsed.error,
    );
  }
  await saveProduct(c.env.DB, parsed.product);
  return redirect(withFlash("/admin/menu", "saved"));
}

/** @type {Route[]} */
export const menuRoutes = [
  { method: "GET", path: /^\/admin\/menu$/, handle: list },
  { method: "GET", path: /^\/admin\/menu\/new$/, handle: newForm },
  { method: "POST", path: /^\/admin\/menu\/new$/, handle: create },
  { method: "GET", path: /^\/admin\/menu\/([a-z0-9-]{1,60})$/, handle: editForm },
  { method: "POST", path: /^\/admin\/menu\/([a-z0-9-]{1,60})$/, handle: update },
];
