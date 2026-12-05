// @ts-check
// The frame every shop page shares: head, header with the box button, footer and the box drawer.

import { mascot, spots } from "../../site/js/illustrations.js";
import { SIZES, sizesOf } from "../domain/catalog.js";
import { html, raw } from "../http.js";

/** @typedef {import("../http.js").Html} Html */
/** @typedef {import("../domain/catalog.js").Product} Product */

export const INSTAGRAM = "https://www.instagram.com/bakedinchelsea";

const FONTS =
  "https://fonts.googleapis.com/css2?family=Caveat:wght@500&family=DM+Mono:wght@400;500&family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,700&family=Fraunces:ital,opsz,wght,SOFT@0,9..144,400..800,100;1,9..144,400..800,100&display=swap";

/**
 * @param {object} p
 * @param {string} p.title
 * @param {string} p.description
 * @param {Html} p.body
 * @param {URL} p.url
 * @param {string} [p.script]  Module under /js/shop/ for this page.
 * @param {string} [p.image]  Absolute share image.
 * @param {boolean} [p.noindex]
 * @param {string} [p.bodyClass]
 * @param {Html} [p.bodyAttrs]
 */
export function shell({ title, description, body, url, script, image, noindex, bodyClass = "", bodyAttrs }) {
  const canonical = `${url.origin}${url.pathname}`;
  return html`<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#FAF7F0">
<meta name="color-scheme" content="light">
${noindex ? raw('<meta name="robots" content="noindex">') : html`<link rel="canonical" href="${canonical}">`}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Baked in Chelsea">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${image ?? `${url.origin}/assets/og.jpg`}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${FONTS}" rel="stylesheet">
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/shop.css">
</head>
<body class="shop ${bodyClass}" ${bodyAttrs}>
<a class="skip" href="#main">Skip to content</a>
${header()}
<main id="main" class="shop-main">
${body}
</main>
${footer()}
${drawer()}
<script type="module" src="/js/shop/shell.js"></script>
${script ? html`<script type="module" src="/js/shop/${script}"></script>` : ""}
</body>
</html>`;
}

const BOX_ICON = raw(
  `<svg class="box-btn__icon" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 12h22v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" fill="#F6B7C6"/><path d="M4 12h24M5 12v14.5h22V12M8 12l3-6h10l3 6M16 6v6" fill="none" stroke="#1A1714" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
);

function header() {
  return html`<header class="nav shop-nav">
  <a class="nav__brand" href="/" aria-label="Baked in Chelsea, home">
    <span class="nav__mark" aria-hidden="true">${raw(spots.slice())}</span>
    <span class="nav__name">Baked in Chelsea</span>
  </a>
  <nav aria-label="Shop">
    <ul class="nav__links shop-nav__links">
      <li><a href="/shop">Menu</a></li>
      <li class="shop-nav__custom"><a href="/custom">Custom cakes</a></li>
      <li>
        <a class="box-btn" href="/checkout" id="box-open" aria-haspopup="dialog" aria-controls="box">
          ${BOX_ICON}<span class="box-btn__label">Your box</span><span class="box-btn__count" id="box-count" hidden>0</span>
        </a>
      </li>
    </ul>
  </nav>
</header>`;
}

function footer() {
  return html`<footer class="foot shop-foot">
  <div class="foot__mascot" aria-hidden="true">${raw(mascot({ pose: "rest", face: "sleep" }))}</div>
  <p class="foot__name">Baked in Chelsea</p>
  <p class="muted">Layer cakes by Marina Malek · Kuala Lumpur</p>
  <p class="muted small"><a href="/shop">Menu</a> · <a href="/custom">Custom cakes</a> · <a href="${INSTAGRAM}" target="_blank" rel="noopener">Instagram ↗</a></p>
</footer>`;
}

function drawer() {
  return html`<dialog class="box" id="box" aria-labelledby="box-title">
  <div class="box__head">
    <h2 class="box__title" id="box-title">Your box</h2>
    <form method="dialog"><button class="box__close" type="submit" aria-label="Close your box">×</button></form>
  </div>
  <div class="box__body" id="box-body"></div>
  <div class="box__foot" id="box-foot" hidden>
    <p class="box__total"><span>Subtotal</span><span id="box-subtotal"></span></p>
    <p class="box__note">Choose a collection day and pay on the next page.</p>
    <a class="btn btn--ink btn--block" href="/checkout">Choose collection day</a>
  </div>
</dialog>`;
}

/** @param {string} stem */
export const imageUrl = (stem) => `/assets/img/${stem}.webp`;

/**
 * Pixel sizes of a photo's two files. Studio shots are square; Marina's own photos are 3:4.
 * @param {string} stem
 */
export const photoSize = (stem) =>
  stem.endsWith("_studio") ? { small: 520, large: 1200, height: 1200 } : { small: 390, large: 900, height: 1200 };

/**
 * A cake photo, cropped to its frame by CSS.
 * @param {string | undefined} stem
 * @param {string} alt
 * @param {string} sizes
 * @param {{ eager?: boolean, className?: string }} [options]
 */
export function photo(stem, alt, sizes, { eager = false, className = "" } = {}) {
  if (!stem) return html`<span class="photo-none ${className}" aria-hidden="true">${raw(spots.slice())}</span>`;
  const { small, large, height } = photoSize(stem);
  return html`<img class="${className}" src="/assets/img/${stem}_s.webp" srcset="/assets/img/${stem}_s.webp ${small}w, /assets/img/${stem}.webp ${large}w" sizes="${sizes}" width="${large}" height="${height}" alt="${alt}" ${eager ? raw('fetchpriority="high"') : raw('loading="lazy"')} decoding="async">`;
}

/** "Serves 8–18" across every size a cake comes in. @param {Product} product */
export function servesRange(product) {
  const sizes = sizesOf(product).map((s) => SIZES[s.id]);
  if (!sizes.length) return "";
  return `Serves ${Math.min(...sizes.map((s) => s.servesMin))}–${Math.max(...sizes.map((s) => s.servesMax))}`;
}

/** Sellable: active with at least one price. @param {Product} product */
export const onSale = (product) => product.active && sizesOf(product).length > 0;
