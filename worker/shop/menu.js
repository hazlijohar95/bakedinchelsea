// @ts-check
// GET /shop: collection chips, a uniform card grid, how it works, and the way to a custom cake.

import { glyphs, mascot, motifs, steps } from "../../site/js/illustrations.js";
import { COLLECTIONS, fromPriceSen } from "../domain/catalog.js";
import { rm } from "../domain/money.js";
import { html, raw } from "../http.js";
import { photo, servesRange } from "./layout.js";

/** @typedef {import("../domain/catalog.js").Product} Product */
/** @typedef {import("../domain/catalog.js").CollectionId} CollectionId */
/** @typedef {import("../domain/settings.js").Settings} Settings */

const CARD_SIZES = "(max-width: 600px) 92vw, (max-width: 960px) 46vw, 380px";

/** @param {Product} product */
export function cakeCard(product) {
  const href = `/shop/${product.slug}`;
  return html`<li class="card">
  <div class="card__tile">
    ${photo(product.images[0], "", CARD_SIZES, { className: "card__img" })}
    <span class="card__badge">${COLLECTIONS[product.collection].label}</span>
  </div>
  <h3 class="card__name">${product.name}</h3>
  <p class="card__tagline">${product.tagline}</p>
  <p class="card__stat">${raw(PEOPLE)}${servesRange(product)}</p>
  <p class="card__price"><span>From</span> ${rm(fromPriceSen(product))}</p>
  <a class="card__link" href="${href}">View cake<span class="visually-hidden">: ${product.name}</span><span class="card__arrow" aria-hidden="true">→</span></a>
</li>`;
}

const PEOPLE = glyphs.people().replace('class="glyph glyph--people"', 'class="glyph glyph--people card__icon"');

/**
 * @param {object} p
 * @param {Product[]} p.products  On sale, in menu order.
 * @param {Settings} p.settings
 * @param {CollectionId | null} p.collection
 */
export function menuPage({ products, settings, collection }) {
  const shown = collection ? products.filter((p) => p.collection === collection) : products;
  /** @type {{ id: CollectionId | null, label: string }[]} */
  const chips = [
    { id: null, label: "All" },
    ...Object.entries(COLLECTIONS).map(([id, c]) => ({ id: /** @type {CollectionId} */ (id), label: c.label })),
  ];
  return html`<section class="shop-head">
  <p class="label">Whole cakes · Collect in ${settings.pickupArea}</p>
  <h1 class="shop-title">Order a cake, <em>baked for your day</em>.</h1>
  <p class="shop-lede">Choose a cake and a size, pick a collection day at least ${settings.leadDays} days ahead, and pay online.</p>
  ${settings.ordersOpen ? "" : paused()}
  <nav class="chips" aria-label="Collections">
    ${chips.map(
      ({ id, label }) =>
        html`<a class="chip" href="${id ? `/shop?c=${id}` : "/shop"}" ${id === collection ? raw('aria-current="page"') : ""}>${label}</a>`,
    )}
  </nav>
  ${collection ? html`<p class="shop-blurb">${COLLECTIONS[collection].blurb}</p>` : ""}
</section>

<section class="menu" aria-label="Cakes">
  <ul class="cards">
    ${shown.map(cakeCard)}
    <li class="card card--custom">
      <div class="card__tile card__tile--custom" aria-hidden="true">${raw(mascot({ pose: "point", face: "wow" }))}</div>
      <h3 class="card__name">Something else in mind?</h3>
      <p class="card__tagline">Tell Marina about the occasion, the flavours and the look. She replies with a quote.</p>
      <a class="card__link btn btn--berry" href="/custom">Request a custom cake</a>
    </li>
  </ul>
  ${shown.length ? "" : html`<p class="muted">Nothing in this collection right now. <a href="/shop">See every cake</a>.</p>`}
</section>

${howItWorks(settings)}`;
}

/** @param {Settings} settings */
export function howItWorks(settings) {
  const rows = [
    ["cake", "Choose your cake", "Pick a size, and add a chocolate plaque with your message if you like."],
    ["day", "Pick a collection day", `Choose a day at least ${settings.leadDays} days ahead and a time slot.`],
    ["bag", "Pay and collect", `Pay by FPX, card or e-wallet, then collect in ${settings.pickupArea}.`],
  ];
  return html`<section class="how" aria-labelledby="how-title">
  <h2 class="how__title" id="how-title">How it works</h2>
  <div class="how__piping" aria-hidden="true">${raw(motifs.piping())}</div>
  <ol class="how__steps">
    ${rows.map(
      ([ill, title, body]) => html`<li class="how__step">
      <span class="how__ill" aria-hidden="true">${raw(steps[/** @type {keyof typeof steps} */ (ill)]())}</span>
      <h3 class="how__name">${title}</h3>
      <p>${body}</p>
    </li>`,
    )}
  </ol>
</section>`;
}

export function paused() {
  return html`<p class="notice" role="status"><strong>Ordering is paused for now.</strong> The menu is still here to browse. Check back soon, or <a href="/contact/">get in touch</a>.</p>`;
}
