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

const HERO_PHONE = "(max-width: 760px)";
export const HERO = { large: "/assets/img/shop_hero.webp", small: "/assets/img/shop_hero_m.webp" };

/** One preload per breakpoint, matching the hero's picture sources. */
export const HERO_PRELOAD = [
  { href: HERO.small, media: HERO_PHONE },
  { href: HERO.large, media: `not all and ${HERO_PHONE}` },
];

// Phones show two cards a row, each about 44vw wide. Asking for 38vw keeps every phone up to 440px wide, even at 3x,
// on the 520px file: about 2.6 pixels per point, sharp at this size and a fifth of the 1200px file's weight.
const CARD_SIZES = "(max-width: 640px) 38vw, (max-width: 960px) 46vw, 380px";

/** @param {Product} product @param {boolean} [hidden]  Filtered out of the collection being shown. */
export function cakeCard(product, hidden = false) {
  const href = `/shop/${product.slug}`;
  const servings = servesRange(product);
  return html`<li class="card" data-collection="${product.collection}" ${hidden ? raw("hidden") : ""}>
  <div class="card__tile">
    ${photo(product.images[0], "", CARD_SIZES, { className: "card__img" })}
    <span class="card__badge">${COLLECTIONS[product.collection].label}</span>
  </div>
  <h3 class="card__name">${product.name}</h3>
  <p class="card__tagline">${product.tagline}</p>
  ${servings ? html`<p class="card__stat">${raw(PEOPLE)}${servings}</p>` : ""}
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
  return html`<section class="shop-hero">
  <div class="shop-hero__copy">
    <h1 class="shop-title">Order a cake, <em>baked for your day</em>.</h1>
    <p class="shop-lede">Pick a cake and a collection day at least ${settings.leadDays} days ahead, then collect in ${settings.pickupArea}.</p>
    <div class="actions">
      <a class="btn btn--ink btn--icon shop-hero__jump" href="#menu"><span class="btn__ill" aria-hidden="true">${raw(glyphs.slice())}</span>Shop the menu</a>
      <a class="btn btn--card btn--icon" href="/custom"><span class="btn__ill" aria-hidden="true">${raw(glyphs.sparkle())}</span>Custom cakes</a>
    </div>
  </div>
  <picture class="shop-hero__photo">
    <source media="${HERO_PHONE}" srcset="${HERO.small}" width="1200" height="800">
    <img src="${HERO.large}" width="1536" height="1024" alt="" fetchpriority="high" decoding="async">
  </picture>
</section>
${settings.ordersOpen ? "" : paused()}

<div class="shop-browse" id="menu">
<nav class="chips" aria-label="Collections">
  ${chips.map(
    ({ id, label, blurb }) =>
      html`<a class="chip" href="${id ? `/shop?c=${id}#menu` : "/shop#menu"}" data-collection="${id ?? ""}" data-blurb="${blurb}" ${id === collection ? raw('aria-current="page"') : ""}>${label}</a>`,
  )}
</nav>
<p class="shop-blurb" id="menu-blurb" ${collection ? "" : raw("hidden")}>${collection ? COLLECTIONS[collection].blurb : ""}</p>

<section class="menu" aria-labelledby="menu-title">
  <h2 class="visually-hidden" id="menu-title">Cakes</h2>
  <ul class="cards">
    ${products.map((p) => cakeCard(p, outside(p)))}
    <li class="card card--custom">
      <div class="card__tile card__tile--custom" aria-hidden="true">${raw(mascot({ pose: "point", face: "wow" }))}</div>
      <h3 class="card__name">Something else in mind?</h3>
      <p class="card__tagline">Tell Marina about the occasion, the flavours and the look. She replies with a quote.</p>
      <a class="card__link btn btn--berry" href="/custom">Request a custom cake</a>
    </li>
  </ul>
  <p class="visually-hidden" role="status" id="menu-status"></p>
  <p class="muted" id="menu-empty" ${shown.length ? raw("hidden") : ""}>Nothing in this collection right now. <a href="/shop#menu" data-collection="">See every cake</a>.</p>
</section>
</div>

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
