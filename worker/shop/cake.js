// @ts-check
// GET /shop/:slug: gallery, then one decision column whose button names the next missing step.

import { icon } from "../../site/js/icons.js";
import { pointsFor, pointsText, worthSen } from "../../site/js/shop/points.js";
import { COLLECTIONS, fromPriceSen, MESSAGE_MAX, nutsIn, QTY_MAX, SIZES, serves, sizesOf } from "../domain/catalog.js";
import { rm } from "../domain/money.js";
import { daysAhead } from "../domain/settings.js";
import { html, raw } from "../http.js";
import { photo } from "./layout.js";
import { cakeCard, paused } from "./menu.js";

/** @typedef {import("../domain/catalog.js").Product} Product */
/** @typedef {import("../domain/settings.js").Settings} Settings */

export const POPULAR_SIZE = "9in";

/** One tap starts the message; the customer adds a name after it. */
const PLAQUE_IDEAS = ["Happy birthday", "Happy anniversary", "Congratulations", "Thank you"];

/** What the cake earns in points, at its smallest size. @param {Product} product @param {Settings} settings */
function earns(product, { points }) {
  const unitPriceSen = fromPriceSen(product);
  const n = pointsFor(
    { lines: [{ slug: product.slug, qty: 1, unitPriceSen }], paidSen: unitPriceSen, date: "" },
    points,
  );
  if (!n) return "";
  const amount = `${sizesOf(product).length > 1 ? "From " : ""}${pointsText(n)}`;
  return html`<li class="row">${raw(icon("sparkle"))}<span>${points.doubleCakes.includes(product.slug) ? html`<strong>Double points.</strong> ` : ""}Earns ${amount.toLowerCase()}, worth ${rm(worthSen(n))} on a future order</span></li>`;
}

/**
 * @param {object} p
 * @param {Product} p.product
 * @param {Product[]} p.related  Other cakes on sale.
 * @param {Settings} p.settings
 */
export function cakePage({ product, related, settings }) {
  const sizes = sizesOf(product);
  const collection = COLLECTIONS[product.collection];
  const images = product.images.length ? product.images : [undefined];
  const plaque = rm(settings.plaquePriceSen);
  const nuts = nutsIn(product);
  return html`<nav class="crumbs" aria-label="Breadcrumb">
  <ol>
    <li><a href="/shop">Cakes</a></li>
    <li><a href="/shop?c=${product.collection}">${collection.label}</a></li>
    <li><span aria-current="page">${product.name}</span></li>
  </ol>
</nav>
${settings.ordersOpen ? "" : paused()}

<div class="pdp">
  <div class="gallery-strip">
    <div class="gallery-strip__track" id="gallery" tabindex="-1">
      ${images.map(
        (stem, i) =>
          html`<figure class="gallery-strip__slide" id="photo-${i + 1}">${photo(stem, i === 0 ? product.name : `${product.name}, photo ${i + 1}`, "(max-width: 899px) 100vw, 680px", { eager: i === 0, slug: product.slug })}</figure>`,
      )}
    </div>
    ${
      images.length > 1
        ? html`<div class="gallery-strip__thumbs" role="group" aria-label="Photos">
      ${images.map(
        (stem, i) =>
          html`<button class="thumb" type="button" data-photo="${i + 1}" aria-label="Show photo ${i + 1}" ${i === 0 ? raw('aria-current="true"') : ""}><img src="/assets/img/${stem}_s.webp" width="120" height="120" alt="" loading="lazy"></button>`,
      )}
    </div>`
        : ""
    }
  </div>

  <div class="pdp__info">
    <h1 class="h1">${product.name}</h1>
    <p class="lede">${product.tagline}</p>
    <p class="pdp__desc">${product.description}</p>

    <form class="buy" id="buy" novalidate
      data-slug="${product.slug}" data-name="${product.name}" data-image="${product.images[0] ?? ""}"
      data-plaque-sen="${settings.plaquePriceSen}" data-open="${settings.ordersOpen ? "1" : ""}">
      <fieldset class="buy__group">
        <legend class="field__label">Size</legend>
        <div class="sizes">
          ${sizes.map(
            (s) => html`<label class="size">
            <input class="size__input" type="radio" name="size" value="${s.id}" data-price="${s.priceSen}" data-label="${SIZES[s.id].label}" required ${sizes.length === 1 ? raw("checked") : ""}>
            <span class="size__body">
              <span class="size__row"><span>${SIZES[s.id].label}</span><span>${rm(s.priceSen)}</span></span>
              <span class="size__more">${[serves([s.id]), s.id === POPULAR_SIZE && sizes.length > 1 ? "Most popular" : ""].filter(Boolean).join(" · ")}</span>
            </span>
          </label>`,
          )}
        </div>
      </fieldset>

      <div class="plaque">
        <div class="plaque__top">
          <label class="check"><input type="checkbox" id="plaque-on" name="plaque"><span>Chocolate plaque</span></label>
          <span class="muted">+${plaque}</span>
        </div>
        <div class="plaque__field">
          <div class="plaque__preview" aria-hidden="true"><span class="plaque__chocolate" id="plaque-text"></span></div>
          <div class="plaque__ideas" role="group" aria-label="Start your message with">
            ${PLAQUE_IDEAS.map((idea) => html`<button class="chip" type="button" data-idea="${idea}">${idea}</button>`)}
          </div>
          <label class="field__label" for="message">Plaque message</label>
          <input class="input" id="message" name="message" maxlength="${MESSAGE_MAX}" autocomplete="off" placeholder="Happy birthday, Aisha" aria-describedby="message-count">
          <p class="field__hint" id="message-count"><span id="message-used">0</span> of ${MESSAGE_MAX}</p>
        </div>
      </div>

      <div class="qty-row">
        <span class="field__label" id="qty-label">Quantity</span>
        <div class="stepper" role="group" aria-labelledby="qty-label">
          <button class="stepper__btn" type="button" data-step="-1" aria-label="Decrease quantity">${raw(icon("minus"))}</button>
          <input class="stepper__value" id="qty" name="qty" type="number" inputmode="numeric" min="1" max="${QTY_MAX}" value="1" aria-labelledby="qty-label">
          <button class="stepper__btn" type="button" data-step="1" aria-label="Increase quantity">${raw(icon("plus"))}</button>
        </div>
      </div>

      <div class="bar buy__bar">
        <p class="bar__amount"><strong id="buy-amount">${sizes.length > 1 ? "From " : ""}${sizes.length ? rm(fromPriceSen(product)) : ""}</strong><span id="buy-detail">${sizes.map((s) => SIZES[s.id].label).join(" or ")}</span></p>
        <button class="btn btn--ink" id="buy-cta" type="submit" ${settings.ordersOpen ? "" : raw("disabled")}>${settings.ordersOpen ? "Select a size" : "Ordering paused"}</button>
      </div>
      <p class="step__error" id="buy-error" role="alert"></p>
      <p class="visually-hidden" role="status" id="buy-status"></p>
    </form>

    <ul class="rows">
      <li class="row">${raw(icon("info"))}<span><span class="visually-hidden">Allergens: </span>${nuts ? html`<strong>Contains nuts: ${nuts}.</strong> ` : ""}${product.allergens}</span></li>
      ${earns(product, settings)}
      ${settings.leadDays ? html`<li class="row">${raw(icon("calendar"))}<span>Order ${daysAhead(settings)}</span></li>` : ""}
      <li class="row">${raw(icon("pin"))}<span>Collect in ${settings.pickupArea}</span></li>
    </ul>
    <details class="acc">
      <summary>Ingredients</summary>
      <p>${product.inside}</p>
    </details>
    <details class="acc">
      <summary>Storage and serving</summary>
      <p>Keep the cake in the fridge in its box. Take it out about 30 minutes before serving so the cream softens. It’s best on the day you collect it and keeps in the fridge for up to two days.</p>
    </details>
    <details class="acc">
      <summary>Collection</summary>
      <p>Collect from ${settings.pickupArea} in the time slot selected at checkout. The full address is sent after payment. Carry the box flat, ideally on the car floor, and keep it cool.</p>
    </details>
  </div>
</div>

${
  related.length
    ? html`<section class="related" aria-labelledby="related-title">
  <h2 class="h2" id="related-title">More cakes</h2>
  <ul class="cards cards--shop">${related.map((p) => cakeCard(p))}</ul>
</section>`
    : ""
}`;
}

/** Same collection first, then the rest, in menu order. @param {Product} product @param {Product[]} products @param {number} [count] */
export function relatedTo(product, products, count = 4) {
  const others = products.filter((p) => p.slug !== product.slug);
  const same = others.filter((p) => p.collection === product.collection);
  return [...same, ...others.filter((p) => p.collection !== product.collection)].slice(0, count);
}
