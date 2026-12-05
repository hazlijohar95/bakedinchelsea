// @ts-check
// The menu: every cake, shown or hidden, with its copy, photos and prices.

import { getProduct, listProducts, saveProduct } from "../db.js";
import { COLLECTIONS, isCollectionId, SIZES } from "../domain/catalog.js";
import { parseRm, rm } from "../domain/money.js";
import { field, html, redirect } from "../http.js";
import { adminPage, formField, ICONS, moneyInput, notFound, withFlash } from "./ui.js";

/** @typedef {import("./app.js").Route} Route */
/** @typedef {import("./app.js").Ctx} Ctx */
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
 * @returns {{ ok: true, product: Product } | { ok: false, error: string, field: string }}
 */
export function productFromDraft(d, slug) {
  if (!d.name) return { ok: false, field: "name", error: "Give the cake a name." };
  if (!isCollectionId(d.collection)) return { ok: false, field: "collection", error: "Choose a collection." };
  const images = stemsOf(d.images);
  const badStem = images.find((s) => !STEM.test(s));
  if (badStem)
    return { ok: false, field: "images", error: `"${badStem}" isn't a photo name. Use names like 11_november17.` };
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
  if (d.active && images.length === 0)
    return { ok: false, field: "images", error: "A cake on the menu needs at least one photo." };
  const sort = d.sort === "" ? 0 : Number(d.sort);
  if (!Number.isInteger(sort) || sort < 0 || sort > 9999)
    return { ok: false, field: "sort", error: "Position on the menu is a whole number." };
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

/** "6" RM168 · 8" RM248". @param {Product} p */
const priceLine = (p) =>
  SIZE_IDS.filter((id) => p.prices[id] !== undefined)
    .map((id) => `${SIZES[id].label} ${rm(/** @type {number} */ (p.prices[id]))}`)
    .join(" · ") || "No prices yet";

/** @param {Product[]} products */
const productRows = (products) =>
  html`<ul class="rows card">${products.map(
    (p) => html`<li><a class="row-link" href="/admin/menu/${p.slug}">
  ${p.images[0] ? thumb(p.images[0]) : html`<span class="thumb-empty"></span>`}
  <span class="row-text"><strong>${p.name}</strong><span class="muted">${priceLine(p)}</span></span>
  ${ICONS.chevron}
</a></li>`,
  )}</ul>`;

/** @param {Product[]} products */
export function menuBody(products) {
  const shown = products.filter((p) => p.active);
  const hidden = products.filter((p) => !p.active);
  return html`<header class="page-head"><h1>Menu</h1><a class="btn primary" href="/admin/menu/new">Add a cake</a></header>
${
  products.length === 0
    ? html`<p class="calm">No cakes yet. Add the first one to open the shop.</p>`
    : html`<h2 class="section-head">On the menu <span class="muted">${shown.length}</span></h2>
${shown.length ? productRows(shown) : html`<p class="calm">Every cake is hidden, so customers see an empty menu.</p>`}
${hidden.length ? html`<h2 class="section-head">Hidden <span class="muted">${hidden.length}</span></h2>${productRows(hidden)}` : ""}`
}`;
}

/**
 * @param {{ label: string, name: string, value: string, rows?: number, max?: number, hint?: string, error?: FormError }} f
 */
const textField = ({ label, name, value, rows, max = 160, hint, error }) =>
  formField({
    label,
    name,
    hint,
    error,
    control: (a) =>
      rows
        ? html`<textarea rows="${rows}" maxlength="${max}"${a}>${value}</textarea>`
        : html`<input type="text" maxlength="${max}"${a} value="${value}">`,
  });

/** @param {{ draft: ProductDraft, action: string, title: string, isNew: boolean, error?: FormError }} v */
export function productFormBody({ draft, action, title, isNew, error }) {
  const stems = stemsOf(draft.images);
  return html`<p class="crumb"><a href="/admin/menu">Menu</a></p>
<h1>${title}</h1>
<form method="post" action="${action}" class="stack">
  <section class="card stack">
    ${formField({
      label: "Name",
      name: "name",
      hint: isNew ? "The web address is made from the name and can't change later." : undefined,
      error,
      control: (a) => html`<input type="text" maxlength="80" required${a} value="${draft.name}">`,
    })}
    ${formField({
      label: "Collection",
      name: "collection",
      cls: "narrow",
      hint: "Which group it sits in on the menu.",
      error,
      control: (a) => html`<select required${a}>
      ${draft.collection ? "" : html`<option value="">Choose…</option>`}
      ${Object.entries(COLLECTIONS).map(
        ([id, c]) => html`<option value="${id}"${id === draft.collection ? html` selected` : ""}>${c.label}</option>`,
      )}
    </select>`,
    })}
    <label class="toggle"><input type="checkbox" name="active"${draft.active ? html` checked` : ""}>
      <span>Show on the menu <span class="hint">Turn off to hide it without deleting anything.</span></span></label>
  </section>
  <section class="card stack">
    <h2>Prices</h2>
    <p class="hint">Leave a size empty if you don't sell it.</p>
    <div class="row top">${SIZE_IDS.map((id) =>
      formField({
        label: SIZES[id].label,
        name: `price_${id}`,
        cls: "price",
        error,
        control: (a) => moneyInput(a, draft.prices[id]),
      }),
    )}</div>
  </section>
  <section class="card stack">
    <h2>On the cake's page</h2>
    ${textField({ label: "Tagline", name: "tagline", value: draft.tagline, hint: "One line under the name." })}
    ${textField({ label: "Description", name: "description", value: draft.description, rows: 4, max: 2000 })}
    ${textField({ label: "What's inside", name: "inside", value: draft.inside, rows: 3, max: 1000 })}
    ${textField({ label: "Allergens", name: "allergens", value: draft.allergens, max: 300 })}
  </section>
  <section class="card stack">
    <h2>Photos</h2>
    ${stems.length ? html`<div class="thumbs">${stems.map(thumb)}</div>` : ""}
    ${formField({
      label: "Photo names",
      name: "images",
      hint: "Separate them with commas. The first one is the cover.",
      error,
      control: (a) =>
        html`<input type="text" maxlength="1000" autocapitalize="off" spellcheck="false"${a} value="${draft.images}">`,
    })}
  </section>
  <details class="card fold"${error?.field === "sort" ? html` open` : ""}>
    <summary>Position on the menu</summary>
    ${formField({
      label: "Position",
      name: "sort",
      cls: "narrow",
      hint: "Lower numbers come first.",
      error,
      control: (a) => html`<input type="number" min="0" max="9999" inputmode="numeric"${a} value="${draft.sort}">`,
    })}
  </details>
  <button class="btn primary big">${isNew ? "Add cake" : "Save"}</button>
</form>`;
}

/** @param {Ctx} c */
async function list(c) {
  const products = await listProducts(c.env.DB, { includeHidden: true });
  return adminPage({ title: "Menu", section: "menu", url: c.url, body: menuBody(products) });
}

/** @param {Ctx} c @param {{ draft: ProductDraft, action: string, title: string, isNew: boolean }} v @param {FormError} [error] */
const formPage = (c, v, error) =>
  adminPage(
    { title: v.title, section: "menu", url: c.url, error, body: productFormBody({ ...v, error }) },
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
  if (!slug) return formPage(c, view, { field: "name", error: "Give the cake a name with some letters in it." });
  if (slug === "new" || (await getProduct(c.env.DB, slug))) {
    return formPage(c, view, { field: "name", error: "There's already a cake with that name. Pick a different one." });
  }
  const parsed = productFromDraft(draft, slug);
  if (!parsed.ok) return formPage(c, view, parsed);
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
    return formPage(c, { draft, action: `/admin/menu/${product.slug}`, title: product.name, isNew: false }, parsed);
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
