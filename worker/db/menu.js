// @ts-check
// The cakes on the menu, their sizes and prices, and their order.

import { isCollectionId, isSizeId } from "../domain/catalog.js";
import { num, text } from "./rows.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/catalog.js").Product} Product */

/** @param {Record<string, unknown>} row @param {Record<string, unknown>[]} prices @returns {Product | null} */
function toProduct(row, prices) {
  const collection = text(row.collection);
  if (!isCollectionId(collection)) return null;
  /** @type {Product["prices"]} */
  const bySize = {};
  for (const p of prices) {
    const size = text(p.size);
    if (p.slug === row.slug && isSizeId(size)) bySize[size] = num(p.price_sen);
  }
  /** @type {unknown} */
  let images = [];
  try {
    images = JSON.parse(text(row.images));
  } catch {}
  return {
    slug: text(row.slug),
    name: text(row.name),
    tagline: text(row.tagline),
    description: text(row.description),
    collection,
    images: Array.isArray(images) ? images.filter((i) => typeof i === "string") : [],
    inside: text(row.inside),
    allergens: text(row.allergens),
    active: row.active === 1,
    sort: num(row.sort),
    prices: bySize,
  };
}

/**
 * @param {Database} db
 * @param {{ includeHidden?: boolean }} [options]
 * @returns {Promise<Product[]>}
 */
export async function listProducts(db, { includeHidden = false } = {}) {
  const [products, prices] = await db.batch([
    db.prepare(`SELECT * FROM products ${includeHidden ? "" : "WHERE active = 1"} ORDER BY sort, name`),
    db.prepare("SELECT * FROM product_prices"),
  ]);
  const priceRows = /** @type {Record<string, unknown>[]} */ (prices.results);
  return /** @type {Record<string, unknown>[]} */ (products.results)
    .map((row) => toProduct(row, priceRows))
    .filter((p) => p !== null);
}

/** @param {Database} db @param {string} slug */
export async function getProduct(db, slug) {
  const [products, prices] = await db.batch([
    db.prepare("SELECT * FROM products WHERE slug = ?").bind(slug),
    db.prepare("SELECT * FROM product_prices WHERE slug = ?").bind(slug),
  ]);
  const row = /** @type {Record<string, unknown> | undefined} */ (products.results[0]);
  return row ? toProduct(row, /** @type {Record<string, unknown>[]} */ (prices.results)) : null;
}

/** Insert or replace a product and its prices in one transaction. @param {Database} db @param {Product} p */
export async function saveProduct(db, p) {
  await db.batch([
    db
      .prepare(
        `INSERT INTO products (slug, name, tagline, description, collection, images, inside, allergens, active, sort)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (slug) DO UPDATE SET name = excluded.name, tagline = excluded.tagline,
           description = excluded.description, collection = excluded.collection, images = excluded.images,
           inside = excluded.inside, allergens = excluded.allergens, active = excluded.active, sort = excluded.sort`,
      )
      .bind(
        p.slug,
        p.name,
        p.tagline,
        p.description,
        p.collection,
        JSON.stringify(p.images),
        p.inside,
        p.allergens,
        p.active ? 1 : 0,
        p.sort,
      ),
    db.prepare("DELETE FROM product_prices WHERE slug = ?").bind(p.slug),
    ...Object.entries(p.prices).map(([size, sen]) =>
      db.prepare("INSERT INTO product_prices (slug, size, price_sen) VALUES (?, ?, ?)").bind(p.slug, size, sen),
    ),
  ]);
}

/**
 * Save a hidden cake's words, photos and prices, unless it went on the menu or was deleted meanwhile: a save sent as
 * she typed must not take it off again. Returns whether it was saved.
 * @param {Database} db @param {Product} p
 */
export async function saveHiddenProduct(db, p) {
  const hidden = "EXISTS (SELECT 1 FROM products WHERE slug = ?1 AND active = 0)";
  const [saved] = await db.batch([
    db
      .prepare(
        `UPDATE products SET name = ?2, tagline = ?3, description = ?4, collection = ?5, images = ?6, inside = ?7,
           allergens = ?8 WHERE slug = ?1 AND active = 0`,
      )
      .bind(p.slug, p.name, p.tagline, p.description, p.collection, JSON.stringify(p.images), p.inside, p.allergens),
    db.prepare(`DELETE FROM product_prices WHERE slug = ?1 AND ${hidden}`).bind(p.slug),
    ...Object.entries(p.prices).map(([size, sen]) =>
      db
        .prepare(`INSERT INTO product_prices (slug, size, price_sen) SELECT ?1, ?2, ?3 WHERE ${hidden}`)
        .bind(p.slug, size, sen),
    ),
  ]);
  return saved.meta.changes === 1;
}

/** Take a cake off the menu, keeping everything else about it. @param {Database} db @param {string} slug */
export async function hideProduct(db, slug) {
  await db.prepare("UPDATE products SET active = 0 WHERE slug = ?").bind(slug).run();
}

/** Menu order as listed: the first slug comes first. @param {Database} db @param {string[]} slugs */
export async function setMenuOrder(db, slugs) {
  await db.batch(slugs.map((slug, i) => db.prepare("UPDATE products SET sort = ? WHERE slug = ?").bind(i + 1, slug)));
}

/**
 * Delete a hidden cake nobody has ordered. Order lines keep their own copy of the name, but a cake that has been sold
 * stays so its history reads the same. Returns whether it was deleted.
 * @param {Database} db @param {string} slug
 */
export async function deleteUnorderedProduct(db, slug) {
  const unsold =
    "EXISTS (SELECT 1 FROM products WHERE slug = ?1 AND active = 0 AND NOT EXISTS (SELECT 1 FROM order_items WHERE slug = ?1))";
  const [, deleted] = await db.batch([
    db.prepare(`DELETE FROM product_prices WHERE slug = ?1 AND ${unsold}`).bind(slug),
    db.prepare(`DELETE FROM products WHERE slug = ?1 AND ${unsold}`).bind(slug),
  ]);
  return deleted.meta.changes === 1;
}

/** @param {Database} db @param {string} slug */
export async function productOrdered(db, slug) {
  return (await db.prepare("SELECT 1 AS hit FROM order_items WHERE slug = ? LIMIT 1").bind(slug).first("hit")) !== null;
}
