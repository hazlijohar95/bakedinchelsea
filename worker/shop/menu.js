// @ts-check
// GET /shop: collection chips, a grid of cakes, how it works, and the way to a custom cake.

import { icon } from "../../site/js/icons.js";
import { COLLECTIONS, fromPriceSen } from "../domain/catalog.js";
import { rm } from "../domain/money.js";
import { daysAhead } from "../domain/settings.js";
import { html, raw } from "../http.js";
import { photo, servesRange } from "./layout.js";

/** @typedef {import("../domain/catalog.js").Product} Product */
/** @typedef {import("../domain/catalog.js").CollectionId} CollectionId */
/** @typedef {import("../domain/settings.js").Settings} Settings */

// Two cards a row on a phone, each about 44vw wide. Asking for 38vw keeps every phone up to 440px wide, even at 3x,
// on the 520px file: about 2.6 pixels per point, sharp at this size and a fifth of the 1200px file's weight.
const CARD_SIZES = "(max-width: 640px) 38vw, (max-width: 899px) 46vw, 400px";

/** @param {Product} product @param {{ hidden?: boolean, eager?: boolean }} [options]  `hidden`: outside the collection being shown. */
export function cakeCard(product, { hidden = false, eager = false } = {}) {
  const servings = servesRange(product);
  return html`<li class="card" data-collection="${product.collection}" ${hidden ? raw("hidden") : ""}>
  <div class="card__photo">${photo(product.images[0], "", CARD_SIZES, { eager, slug: product.slug })}</div>
  <h3 class="card__name"><a class="card__link" href="/shop/${product.slug}">${product.name}</a></h3>
  <p class="card__line">${product.tagline}</p>
  <p class="card__price"><span>From</span> ${rm(fromPriceSen(product))}${servings ? html`<span class="card__serves"> · ${servings}</span>` : ""}</p>
</li>`;
}

/**
 * @param {object} p
 * @param {Product[]} p.products  On sale, in menu order.
 * @param {Settings} p.settings
 * @param {CollectionId | null} p.collection
 */
export function menuPage({ products, settings, collection }) {
  /** Every cake is in the page so the chips can filter without a reload; the rest start hidden. @param {Product} p */
  const outside = (p) => collection !== null && p.collection !== collection;
  const shown = products.filter((p) => !outside(p));
  /** @type {{ id: CollectionId | null, label: string, blurb: string }[]} */
  const chips = [
    { id: null, label: "All", blurb: "" },
    ...Object.entries(COLLECTIONS).map(([id, c]) => ({
      id: /** @type {CollectionId} */ (id),
      label: c.label,
      blurb: c.blurb,
    })),
  ];
  return html`<header class="menu-head">
  <h1 class="h1">Pick a cake</h1>
  <p class="lede">Baked for the day you choose${settings.leadDays ? `, ${daysAhead(settings)}` : ""}. Collect in ${settings.pickupArea}.</p>
</header>
${settings.ordersOpen ? "" : paused()}

<div class="browse" id="menu">
<nav class="chips" aria-label="Collections">
  ${chips.map(
    ({ id, label, blurb }) =>
      html`<a class="chip" href="${id ? `/shop?c=${id}#menu` : "/shop#menu"}" data-collection="${id ?? ""}" data-blurb="${blurb}" ${id === collection ? raw('aria-current="page"') : ""}>${label}</a>`,
  )}
</nav>
<p class="browse__blurb" id="menu-blurb" ${collection ? "" : raw("hidden")}>${collection ? COLLECTIONS[collection].blurb : ""}</p>

<section class="menu" aria-labelledby="menu-title">
  <h2 class="visually-hidden" id="menu-title">Cakes</h2>
  <ul class="cards cards--shop">
    ${products.map((p) => cakeCard(p, { hidden: outside(p), eager: shown.indexOf(p) >= 0 && shown.indexOf(p) < 2 }))}
  </ul>
  <p class="visually-hidden" role="status" id="menu-status"></p>
  <p class="muted" id="menu-empty" ${shown.length ? raw("hidden") : ""}>Nothing in this collection right now. <a href="/shop#menu" data-collection="">See every cake</a>.</p>
</section>
</div>

<aside class="ask">
  <div>
    <h2 class="h2">Something else in mind?</h2>
    <p>Tell Marina about the occasion, the flavours and the look. She replies with a quote.</p>
  </div>
  <a class="btn" href="/custom">Request a custom cake</a>
</aside>

${howItWorks(settings)}`;
}

/** @param {Settings} settings */
function howItWorks(settings) {
  /** @type {[import("../../site/js/icons.js").IconName, string, string][]} */
  const steps = [
    ["cake", "Pick a cake", "Choose a size, and add a chocolate plaque with your message if you like."],
    ["calendar", "Pick a day", `Choose a day${settings.leadDays ? ` ${daysAhead(settings)}` : ""} and a time.`],
    ["bag", "Collect", `Pay by FPX, card or e-wallet, then collect in ${settings.pickupArea}.`],
  ];
  return html`<section class="how-section" aria-labelledby="how-title">
  <h2 class="visually-hidden" id="how-title">How it works</h2>
  <ol class="how">
    ${steps.map(([name, title, body]) => html`<li>${raw(icon(name))}<h3 class="how__name">${title}</h3><p class="how__text">${body}</p></li>`)}
  </ol>
</section>`;
}

export function paused() {
  return html`<p class="notice" role="status"><strong>Ordering is paused for now.</strong> The menu is still here to browse. Check back soon, or <a href="/contact/">get in touch</a>.</p>`;
}
