// @ts-check
// GET /shop/:slug: gallery, then one decision column whose button names the next missing step.

import { glyphs, motifs } from "../../site/js/illustrations.js";
import { COLLECTIONS, MESSAGE_MAX, QTY_MAX, SIZES, serves, sizesOf } from "../domain/catalog.js";
import { rm } from "../domain/money.js";
import { html, raw } from "../http.js";
import { photo, servesRange } from "./layout.js";
import { cakeCard, paused } from "./menu.js";

/** @typedef {import("../domain/catalog.js").Product} Product */
/** @typedef {import("../domain/settings.js").Settings} Settings */

export const POPULAR_SIZE = "9in";

/** One tap starts the message; the customer adds a name after it. */
const PLAQUE_IDEAS = ["Happy birthday", "Happy anniversary", "Congratulations", "Thank you"];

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
  const servings = servesRange(product);
  const plaque = rm(settings.plaquePriceSen);
  return html`<nav class="crumbs" aria-label="Breadcrumb">
  <ol>
    <li><a href="/shop">Menu</a></li>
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
          html`<figure class="gallery-strip__slide" id="photo-${i + 1}">${photo(stem, i === 0 ? product.name : `${product.name}, photo ${i + 1}`, "(max-width: 900px) 100vw, 640px", { eager: i === 0 })}</figure>`,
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
    <p class="label">${collection.label}</p>
    <h1 class="pdp__name">${product.name}</h1>
    <p class="pdp__tagline">${product.tagline}</p>
    <ul class="stat-chips">
      ${servings ? html`<li>${servings}</li>` : ""}
      <li>${sizes.map((s) => SIZES[s.id].label).join(" or ")}</li>
      <li>Order ${settings.leadDays} days ahead</li>
    </ul>
    <p class="pdp__desc">${product.description}</p>

    <form class="buy" id="buy" novalidate
      data-slug="${product.slug}" data-name="${product.name}" data-image="${product.images[0] ?? ""}"
      data-plaque-sen="${settings.plaquePriceSen}" data-open="${settings.ordersOpen ? "1" : ""}">
      <fieldset class="buy__group">
        <legend class="buy__legend">Choose a size</legend>
        <div class="sizes">
          ${sizes.map(
            (s) => html`<label class="size">
            <input class="size__input" type="radio" name="size" value="${s.id}" data-price="${s.priceSen}" data-label="${SIZES[s.id].label}" required>
            <span class="size__body">
              ${s.id === POPULAR_SIZE && sizes.length > 1 ? html`<span class="size__badge">Most popular</span>` : ""}
              <span class="size__check" aria-hidden="true">${raw(glyphs.check())}</span>
              <span class="size__label">${SIZES[s.id].label}</span>
              ${serves([s.id]) ? html`<span class="size__serves">${serves([s.id])}</span>` : ""}
              <span class="size__price">${rm(s.priceSen)}</span>
            </span>
          </label>`,
          )}
        </div>
      </fieldset>

      <div class="plaque">
        <label class="plaque__toggle">
          <input type="checkbox" id="plaque-on" name="plaque">
          <span>Add a chocolate plaque with a message</span>
          <span class="plaque__price">+${plaque}</span>
        </label>
        <div class="plaque__field">
          <label class="field__label" for="message">Your message</label>
          <div class="plaque__ideas" role="group" aria-label="Start your message with">
            ${PLAQUE_IDEAS.map((idea) => html`<button class="idea" type="button" data-idea="${idea}">${idea}</button>`)}
          </div>
          <input class="input" id="message" name="message" maxlength="${MESSAGE_MAX}" autocomplete="off" placeholder="Happy birthday, Aisha" aria-describedby="message-count">
          <p class="plaque__count" id="message-count"><span id="message-used">0</span>/${MESSAGE_MAX} characters</p>
        </div>
      </div>

      <div class="qty-row">
        <span class="field__label" id="qty-label">Quantity</span>
        <div class="stepper" role="group" aria-labelledby="qty-label">
          <button class="stepper__btn" type="button" data-step="-1" aria-label="One fewer">−</button>
          <input class="stepper__value" id="qty" name="qty" type="number" inputmode="numeric" min="1" max="${QTY_MAX}" value="1" aria-labelledby="qty-label">
          <button class="stepper__btn" type="button" data-step="1" aria-label="One more">+</button>
        </div>
      </div>

      <div class="buy__bar">
        <button class="btn btn--ink btn--block buy__cta is-waiting" id="buy-cta" type="submit" ${settings.ordersOpen ? "" : raw("disabled")}>${settings.ordersOpen ? "Choose a size" : "Ordering is paused"}</button>
      </div>
      <p class="buy__error" id="buy-error" role="alert"></p>
      <p class="visually-hidden" role="status" id="buy-status"></p>
    </form>

    <ul class="assure">
      <li><span class="assure__ill" aria-hidden="true">${raw(glyphs.slice())}</span>Baked for the day you collect</li>
      <li><span class="assure__ill" aria-hidden="true">${raw(glyphs.pin())}</span>Collect in ${settings.pickupArea}</li>
      <li><span class="assure__ill" aria-hidden="true">${raw(glyphs.lock())}</span>Pay by FPX, card or e-wallet through CHIP</li>
    </ul>

    <div class="accordions">
      <details class="acc" open>
        <summary>What’s inside</summary>
        <p>${product.inside}</p>
      </details>
      <details class="acc">
        <summary>Allergens</summary>
        <p>${product.allergens}</p>
      </details>
      <details class="acc">
        <summary>Storage and serving</summary>
        <p>Keep the cake in the fridge in its box. Take it out about 30 minutes before serving so the cream softens. It’s best on the day you collect it and keeps in the fridge for up to two days. <mark class="tbc">[Marina to confirm]</mark></p>
      </details>
      <details class="acc">
        <summary>Collection</summary>
        <p>Collect from ${settings.pickupArea} in the slot you choose at checkout. We send the exact address once you’ve paid. Carry the box flat, ideally on the car floor, and keep it cool.</p>
      </details>
    </div>
  </div>
</div>

${
  related.length
    ? html`<section class="related" aria-labelledby="related-title">
  <div class="related__rule" aria-hidden="true">${raw(motifs.cherryRule())}</div>
  <h2 class="related__title" id="related-title">More from the menu</h2>
  <ul class="cards cards--row">${related.map((p) => cakeCard(p))}</ul>
</section>`
    : ""
}`;
}

/** Same collection first, then the rest, in menu order. @param {Product} product @param {Product[]} products @param {number} [count] */
export function relatedTo(product, products, count = 3) {
  const others = products.filter((p) => p.slug !== product.slug);
  const same = others.filter((p) => p.collection === product.collection);
  return [...same, ...others.filter((p) => p.collection !== product.collection)].slice(0, count);
}
