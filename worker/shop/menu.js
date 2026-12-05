// @ts-check
// GET /shop: collection chips, a uniform card grid, how it works, and the way to a custom cake.

import { mascot, spots } from "../../site/js/illustrations.js";
import { COLLECTIONS, fromPriceSen } from "../domain/catalog.js";
import { rm } from "../domain/money.js";
import { html, raw } from "../http.js";
import { INSTAGRAM, photo, servesRange } from "./layout.js";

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
  <a class="card__link btn" href="${href}">View cake<span class="visually-hidden">: ${product.name}</span></a>
</li>`;
}

const PEOPLE = `<svg class="card__icon" viewBox="0 0 20 20" aria-hidden="true"><circle cx="7" cy="7" r="3" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="14" cy="8" r="2.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M2 17c0-3 2.2-5 5-5s5 2 5 5M12.5 12.4c2.8-.6 5.5 1 5.5 4.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;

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
  <p class="label">Whole cakes · Self-pickup in ${settings.pickupArea}</p>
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
  const steps = [
    ["slice", "Choose your cake", "Pick a size, and add a chocolate plaque with your message if you like."],
    ["calendar", "Pick a collection day", `Choose a day at least ${settings.leadDays} days ahead and a time slot.`],
    ["pin", "Pay and collect", `Pay by FPX, card or e-wallet, then collect in ${settings.pickupArea}.`],
  ];
  return html`<section class="how" aria-labelledby="how-title">
  <h2 class="how__title" id="how-title">How it works</h2>
  <ol class="how__steps">
    ${steps.map(
      ([ill, title, body], i) => html`<li class="how__step">
      <span class="how__ill" aria-hidden="true">${raw(spots[/** @type {keyof typeof spots} */ (ill)]())}</span>
      <span class="how__num">${String(i + 1).padStart(2, "0")}</span>
      <h3 class="how__name">${title}</h3>
      <p>${body}</p>
    </li>`,
    )}
  </ol>
</section>`;
}

export function paused() {
  return html`<p class="notice" role="status"><strong>Ordering is paused right now.</strong> You can still browse the menu. New dates are shared on <a href="${INSTAGRAM}" target="_blank" rel="noopener">Instagram ↗</a></p>`;
}
