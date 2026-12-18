// @ts-check
// The menu: every cake, shown or hidden, with its copy, photos and prices.

import { deleteUnorderedProduct, getProduct, listProducts, productOrdered, saveProduct, setMenuOrder } from "../db.js";
import { COLLECTIONS, isCollectionId, SIZES } from "../domain/catalog.js";
import { parseRm, rm } from "../domain/money.js";
import { field, html, raw, redirect } from "../http.js";
import { PHOTOS } from "./photos.js";
import { adminPage, formField, ICONS, moneyInput, notFound, photoLabel, withFlash } from "./ui.js";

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
 * @property {string[]} images  Photo stems; the first is the cover.
 * @property {Record<SizeId, string>} prices  Ringgit as typed; empty means not offered.
 * @property {boolean} active
 */

const SIZE_IDS = /** @type {SizeId[]} */ (Object.keys(SIZES));
const ON_FILE = new Set(PHOTOS);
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
 * The cover is a radio and the rest are ticks, so picking a cover also uses that photo. A radio can't be cleared, so
 * the form also carries the cover it was shown with: that cover with its tick removed is a photo taken off the cake.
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
  const chosen = field(form, "cover", 80);
  const cover = chosen && !picked.includes(chosen) && chosen === field(form, "coverWas", 80) ? "" : chosen;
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

/** The small photo is 3:4; the box crops it square. @param {string} stem @param {number} [size] */
const thumb = (stem, size = 56) =>
  html`<img src="/assets/img/${stem}_s.webp" alt="" width="${size}" height="${size}" loading="lazy" decoding="async">`;

/** "6" RM168 · 8" RM248". @param {Product} p */
const priceLine = (p) =>
  SIZE_IDS.filter((id) => p.prices[id] !== undefined)
    .map((id) => `${SIZES[id].label} ${rm(/** @type {number} */ (p.prices[id]))}`)
    .join(" · ") || "No prices yet";

/** @param {Product[]} products */
const productRows = (products) =>
  html`<ul class="rows card">${products.map(
    (p, i) => html`<li class="setup-menu-row" id="p-${p.slug}"><a class="row-link" href="/admin/menu/${p.slug}">
  ${p.images[0] ? thumb(p.images[0]) : html`<span class="thumb-empty"></span>`}
  <span class="row-text"><strong>${p.name}</strong><span class="muted">${priceLine(p)}</span></span>
  ${ICONS.chevron}
</a>${
      products.length > 1
        ? html`<form method="post" action="/admin/menu/${p.slug}/move" class="setup-moves">
  <input type="hidden" name="back" value="/admin/menu#p-${p.slug}">
  <button class="btn small soft" name="dir" value="up" aria-label="Move ${p.name} up"${i === 0 ? html` disabled` : ""}>↑</button>
  <button class="btn small soft" name="dir" value="down" aria-label="Move ${p.name} down"${i === products.length - 1 ? html` disabled` : ""}>↓</button>
</form>`
        : ""
    }</li>`,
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
${shown.length ? html`<p class="hint">In the order customers see them. Use the arrows to move a cake.</p>${productRows(shown)}` : html`<p class="calm">Every cake is hidden, so customers see an empty menu.</p>`}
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

/**
 * The cake's photos as tiles, in their order, then every other photo on file folded away. Saving untouched keeps
 * the photos and their order. A photo the cake uses that isn't on file shows as missing, ticked, until she unticks it.
 * @param {string[]} images @param {FormError} [error]
 */
function photoPicker(images, error) {
  const bad = error?.field === "images";
  const rest = PHOTOS.filter((s) => !images.includes(s));
  const tile = (/** @type {string} */ stem, /** @type {boolean} */ first) => {
    const missing = !ON_FILE.has(stem);
    return html`<li class="${missing ? "missing" : ""}">
    ${missing ? html`<span class="thumb-empty"></span><span class="setup-photo-name">Missing: ${stem}</span>` : thumb(stem, 96)}
    <label><input type="checkbox" name="photo" value="${stem}"${first ? html` id="f-images"` : ""}${images.includes(stem) ? html` checked` : ""}${first && bad ? html` autofocus` : ""}> Use<span class="sr-only"> ${photoLabel(stem)}</span></label>
    <label><input type="radio" name="cover" value="${stem}"${images[0] === stem ? html` checked` : ""}> Cover<span class="sr-only"> ${photoLabel(stem)}</span></label>
  </li>`;
  };
  return html`<fieldset class="field" aria-describedby="h-images${bad ? " e-images" : ""}"><legend>Photos</legend>
  <input type="hidden" name="coverWas" value="${images[0] ?? ""}">
  <p class="hint" id="h-images">Tick the photos to use and choose one as the cover.</p>
  ${bad ? html`<p class="field-error" id="e-images">${error.error}</p>` : ""}
  ${images.length ? html`<ul class="setup-photos">${images.map((s, i) => tile(s, i === 0))}</ul>` : ""}
  <details class="setup-library"${images.length ? "" : html` open`}>
    <summary>${images.length ? "More photos" : "Choose photos"} <span class="muted">${rest.length}</span></summary>
    <ul class="setup-photos">${rest.map((s, i) => tile(s, i === 0 && images.length === 0))}</ul>
  </details>
</fieldset>`;
}

/**
 * @param {{ draft: ProductDraft, action: string, title: string, isNew: boolean, error?: FormError, copiedFrom?: string, removable?: { slug: string } | { why: string }, slug?: string }} v
 */
export function productFormBody({ draft, action, title, isNew, error, copiedFrom, removable, slug }) {
  return html`<p class="crumb"><a href="/admin/menu">Menu</a></p>
<h1>${title}</h1>
${copiedFrom ? html`<p class="lede">Copied from ${copiedFrom}. Give it its own name; it stays hidden until you turn it on.</p>` : ""}
<form method="post" action="${action}" class="stack" data-guard${error ? raw(" data-dirty") : ""}>
  ${copiedFrom ? html`<input type="hidden" name="copiedFrom" value="${copiedFrom}">` : ""}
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
    ${textField({ label: "Allergens", name: "allergens", value: draft.allergens, max: 300, rows: 2 })}
  </section>
  <section class="card stack">
    ${photoPicker(draft.images, error)}
  </section>
  <div class="save-bar"><button class="btn primary big">${isNew ? "Add cake" : "Save"}</button></div>
</form>
${
  isNew || !slug
    ? ""
    : html`<section class="card stack no-print">
  <h2>More</h2>
  <p><a class="btn soft" href="/admin/menu/new?from=${slug}">Duplicate</a>
  <span class="hint">Starts a new hidden cake with this one's copy, prices and photos.</span></p>
  ${
    removable && "slug" in removable
      ? html`<p><a class="btn danger" href="/admin/menu/${removable.slug}/delete">Delete this cake</a></p>`
      : removable
        ? html`<p class="hint">${removable.why}</p>`
        : ""
  }
</section>`
}`;
}

/** @param {Ctx} c */
async function list(c) {
  const products = await listProducts(c.env.DB, { includeHidden: true });
  return adminPage({ title: "Menu", section: "menu", url: c.url, badges: c.badges, body: menuBody(products) });
}

/** @param {Ctx} c @param {Parameters<typeof productFormBody>[0]} v */
const formPage = (c, v) =>
  adminPage(
    { title: v.title, section: "menu", url: c.url, badges: c.badges, error: v.error, body: productFormBody(v) },
    v.error ? { status: 400 } : undefined,
  );

const NEW = { action: "/admin/menu/new", title: "Add a cake", isNew: true };

/** @param {Ctx} c */
async function newForm(c) {
  const from = c.url.searchParams.get("from");
  const source = from ? await getProduct(c.env.DB, from) : null;
  /** @type {ProductDraft} */
  const draft = source
    ? { ...draftOf(source), name: "", active: false }
    : {
        name: "",
        tagline: "",
        description: "",
        inside: "",
        allergens: "",
        collection: "",
        images: [],
        prices: blankPrices(),
        active: false,
      };
  return formPage(c, { ...NEW, draft, copiedFrom: source?.name });
}

/** @param {Ctx} c */
async function create(c) {
  const draft = draftFromForm(c.form);
  const products = await listProducts(c.env.DB, { includeHidden: true });
  const view = { ...NEW, draft, copiedFrom: field(c.form, "copiedFrom", 80) || undefined };
  const twin = products.find((p) => sameName(p.name) === sameName(draft.name));
  if (draft.name && twin) {
    return formPage(c, {
      ...view,
      error: { field: "name", error: `There's already a cake called ${twin.name}. Pick a different name.` },
    });
  }
  const slug = newSlug(draft.name, new Set(products.map((p) => p.slug)));
  const parsed = productFromDraft(draft, slug, Math.max(0, ...products.map((p) => p.sort)) + 1);
  if (!parsed.ok) return formPage(c, { ...view, error: parsed });
  await saveProduct(c.env.DB, parsed.product);
  return redirect(withFlash(`/admin/menu/${slug}`, parsed.product.active ? "added" : "added_hidden"));
}

/** @param {Ctx} c @param {Product} product */
async function removableOf(c, product) {
  if (product.active) return { why: "To delete this cake, hide it first." };
  if (await productOrdered(c.env.DB, product.slug))
    return {
      why: "This cake has been ordered, so it stays in the menu's records. Customers can't see it while it's hidden.",
    };
  return { slug: product.slug };
}

/** @param {Ctx} c @param {Product} product @param {ProductDraft} draft @param {FormError} [error] */
const editPage = async (c, product, draft, error) =>
  formPage(c, {
    draft,
    action: `/admin/menu/${product.slug}`,
    title: product.name,
    isNew: false,
    error,
    slug: product.slug,
    removable: await removableOf(c, product),
  });

/** @param {Ctx} c */
async function editForm(c) {
  const product = await getProduct(c.env.DB, c.params[0]);
  if (!product) return notFound(c.url);
  return editPage(c, product, draftOf(product));
}

/** @param {Ctx} c */
async function update(c) {
  const product = await getProduct(c.env.DB, c.params[0]);
  if (!product) return notFound(c.url);
  const draft = draftFromForm(c.form);
  const products = await listProducts(c.env.DB, { includeHidden: true });
  const twin = products.find((p) => p.slug !== product.slug && sameName(p.name) === sameName(draft.name));
  if (draft.name && twin)
    return editPage(c, product, draft, {
      field: "name",
      error: `There's already a cake called ${twin.name}. Pick a different name.`,
    });
  const parsed = productFromDraft(draft, product.slug, product.sort);
  if (!parsed.ok) return editPage(c, product, draft, parsed);
  await saveProduct(c.env.DB, parsed.product);
  return redirect(withFlash(`/admin/menu/${product.slug}`, "saved"));
}

/** Swap a cake with its neighbour among the shown, or the hidden, cakes. @param {Ctx} c */
async function move(c) {
  const slug = c.params[0];
  const products = await listProducts(c.env.DB, { includeHidden: true });
  const at = products.findIndex((p) => p.slug === slug);
  if (at === -1) return notFound(c.url);
  const step = field(c.form, "dir", 4) === "up" ? -1 : 1;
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
  return redirect(`/admin/menu#p-${slug}`);
}

/** @param {Ctx} c */
async function confirmDelete(c) {
  const product = await getProduct(c.env.DB, c.params[0]);
  if (!product) return notFound(c.url);
  const removable = await removableOf(c, product);
  return adminPage({
    title: `Delete ${product.name}`,
    section: "menu",
    url: c.url,
    badges: c.badges,
    body: html`<p class="crumb"><a href="/admin/menu/${product.slug}">${product.name}</a></p>
<h1>Delete ${product.name}?</h1>
${
  "slug" in removable
    ? html`<p>It's hidden and nobody has ordered it. Deleting removes its copy, prices and photo choices. This can't be undone.</p>
<form method="post" action="/admin/menu/${product.slug}/delete" class="row">
  <button class="btn danger solid">Delete cake</button>
  <a class="btn soft" href="/admin/menu/${product.slug}">Keep it</a>
</form>`
    : html`<p>${removable.why}</p><p><a class="btn soft" href="/admin/menu/${product.slug}">Back to ${product.name}</a></p>`
}`,
  });
}

/** @param {Ctx} c */
async function remove(c) {
  const slug = c.params[0];
  if (await deleteUnorderedProduct(c.env.DB, slug)) return redirect(withFlash("/admin/menu", "cake_deleted"));
  return (await getProduct(c.env.DB, slug)) ? redirect(`/admin/menu/${slug}/delete`) : notFound(c.url);
}

const SLUG = "([a-z0-9-]{1,60})";

/** @type {Route[]} */
export const menuRoutes = [
  { method: "GET", path: /^\/admin\/menu$/, handle: list },
  { method: "GET", path: /^\/admin\/menu\/new$/, handle: newForm },
  { method: "POST", path: /^\/admin\/menu\/new$/, handle: create },
  { method: "GET", path: new RegExp(`^/admin/menu/${SLUG}$`), handle: editForm },
  { method: "POST", path: new RegExp(`^/admin/menu/${SLUG}$`), handle: update },
  { method: "POST", path: new RegExp(`^/admin/menu/${SLUG}/move$`), handle: move },
  { method: "GET", path: new RegExp(`^/admin/menu/${SLUG}/delete$`), handle: confirmDelete },
  { method: "POST", path: new RegExp(`^/admin/menu/${SLUG}/delete$`), handle: remove },
];
