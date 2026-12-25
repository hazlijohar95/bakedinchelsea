// @ts-check
// The frame every shop page shares: head, header with the box button, footer and the box drawer.

import { SITE } from "../../site/content.js";
import { PWA_HEAD } from "../../site/js/app/head.js";
import { glyphs, mascot, spots } from "../../site/js/illustrations.js";
import { serves, sizesOf } from "../domain/catalog.js";
import { html, raw } from "../http.js";

/** @typedef {import("../http.js").Html} Html */
/** @typedef {import("../domain/catalog.js").Product} Product */

/**
 * @param {object} p
 * @param {string} p.title
 * @param {string} p.description
 * @param {Html} p.body
 * @param {URL} p.url
 * @param {string} [p.script]  Module under /js/shop/ for this page.
 * @param {string} [p.image]  Path of a 1200 by 630 share card. The site card when omitted.
 * @param {boolean} [p.noindex]
 * @param {{ href: string, media: string }[]} [p.preload]  Images the page paints first.
 * @param {string} [p.bodyClass]
 * @param {Html} [p.bodyAttrs]
 * @param {string} [p.stylesheet]  An extra stylesheet at the site root for this page.
 */
export function shell({
  title,
  description,
  body,
  url,
  script,
  image = "/assets/og.jpg",
  noindex,
  preload = [],
  bodyClass = "",
  bodyAttrs,
  stylesheet,
}) {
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
<meta property="og:image" content="${url.origin}${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/dm-sans-opsz-latin.woff2?v=ab9f84d746" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/fraunces-soft-latin.woff2?v=fea2ae34f1" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/fonts.css">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/shop.css">
${preload.map((p) => html`<link rel="preload" as="image" href="${p.href}" media="${p.media}" fetchpriority="high">`)}
${raw(PWA_HEAD)}
${stylesheet ? html`<link rel="stylesheet" href="/${stylesheet}">` : ""}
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

/**
 * The shop's page with nothing running and nothing to press, for the admin's previews: the header, an empty main to
 * draw in, and the shop's styles. `inert` keeps its links and buttons from doing anything.
 * @param {string} [stylesheet]  An extra stylesheet at the site root, as a page of its own would have.
 */
export function stillShell(stylesheet) {
  return html`<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Preview</title>
<link rel="stylesheet" href="/fonts.css">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/shop.css">
${stylesheet ? html`<link rel="stylesheet" href="/${stylesheet}">` : ""}
</head>
<body class="shop" inert>
${header()}
<main id="main" class="shop-main"></main>
</body>
</html>`;
}

const BOX_ICON = raw(glyphs.box().replace('class="glyph glyph--box"', 'class="glyph glyph--box box-btn__icon"'));

function header() {
  return html`<header class="nav shop-nav">
  <a class="nav__brand" href="/">
    <picture>
      <source media="(min-width: 900px)" srcset="/assets/brand/logo.svg" width="1064" height="96">
      <img class="nav__logo" src="/assets/brand/wordmark.svg" width="656" height="96" alt="Baked in Chelsea, home">
    </picture>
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

const FOOT_LINKS = [
  ["/shop", "Menu"],
  ["/custom", "Custom cakes"],
  ["/faq/", "FAQ"],
  ["/terms/", "Terms"],
  ["/refunds/", "Refunds"],
  ["/privacy/", "Privacy"],
  ["/allergens/", "Allergens"],
  ["/contact/", "Contact"],
];

// Phosphor "regular" logos (MIT), the same marks the static pages' footers use.
const SOCIAL = [
  {
    url: SITE.links.instagram,
    label: "Baked in Chelsea on Instagram",
    d: "M128,80a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160ZM176,24H80A56.06,56.06,0,0,0,24,80v96a56.06,56.06,0,0,0,56,56h96a56.06,56.06,0,0,0,56-56V80A56.06,56.06,0,0,0,176,24Zm40,152a40,40,0,0,1-40,40H80a40,40,0,0,1-40-40V80A40,40,0,0,1,80,40h96a40,40,0,0,1,40,40ZM192,76a12,12,0,1,1-12-12A12,12,0,0,1,192,76Z",
  },
  {
    url: SITE.links.threads,
    label: "Marina Malek on Threads",
    d: "M186.42,123.65a63.81,63.81,0,0,0-11.13-6.72c-4-29.89-24-39.31-33.1-42.07-19.78-6-42.51,1.19-52.85,16.7a8,8,0,0,0,13.32,8.88c6.37-9.56,22-14.16,34.89-10.27,9.95,3,16.82,10.3,20.15,21a81.05,81.05,0,0,0-15.29-1.43c-13.92,0-26.95,3.59-36.67,10.1C94.3,127.57,88,139,88,152c0,20.58,15.86,35.52,37.71,35.52a48,48,0,0,0,34.35-14.81c6.44-6.7,14-18.36,15.61-37.1.38.26.74.53,1.1.8C186.88,144.05,192,154.68,192,168c0,19.36-20.34,48-64,48-26.73,0-45.48-8.65-57.34-26.44C60.93,175,56,154.26,56,128s4.93-47,14.66-61.56C82.52,48.65,101.27,40,128,40c32.93,0,54,13.25,64.53,40.52a8,8,0,1,0,14.93-5.75C194.68,41.56,167.2,24,128,24,96,24,72.19,35.29,57.34,57.56,45.83,74.83,40,98.52,40,128s5.83,53.17,17.34,70.44C72.19,220.71,96,232,128,232c30.07,0,48.9-11.48,59.4-21.1C200.3,199.08,208,183,208,168,208,149.66,200.54,134.32,186.42,123.65Zm-37.89,38a31.94,31.94,0,0,1-22.82,9.9c-10.81,0-21.71-6-21.71-19.52,0-12.63,12-26.21,38.41-26.21A63.88,63.88,0,0,1,160,128.24C160,142.32,156,153.86,148.53,161.62Z",
  },
];

function footer() {
  return html`<footer class="foot shop-foot">
  <div class="foot__mascot" aria-hidden="true">${raw(mascot({ pose: "rest", face: "sleep" }))}</div>
  <img class="foot__logo" src="/assets/brand/logo-stacked.svg" width="336" height="239" alt="Baked in Chelsea by Marina Malek" loading="lazy">
  <p class="muted">Layer cakes, baked by hand in Kuala Lumpur</p>
  <nav aria-label="Footer">
    <ul class="foot__links">
      ${FOOT_LINKS.map(([href, text]) => html`<li><a href="${href}">${text}</a></li>`)}
    </ul>
  </nav>
  <ul class="foot__social">
    ${SOCIAL.map((s) => html`<li><a href="${s.url}" target="_blank" rel="noopener"><svg viewBox="0 0 256 256" aria-hidden="true"><path fill="currentColor" d="${s.d}"/></svg><span class="visually-hidden">${s.label}</span></a></li>`)}
  </ul>
  <p class="muted small">© ${new Date().getFullYear()} Baked in Chelsea · SSM No. <mark class="tbc">[Marina to confirm]</mark></p>
</footer>`;
}

function drawer() {
  return html`<dialog class="box" id="box" aria-labelledby="box-title">
  <div class="box__head">
    <h2 class="box__title" id="box-title">Your box</h2>
    <form method="dialog"><button class="box__close" type="submit" aria-label="Close your box">×</button></form>
  </div>
  <div class="box__status" id="box-status" role="status"></div>
  <div class="box__body" id="box-body"></div>
  <div class="box__foot" id="box-foot" hidden>
    <p class="box__total"><span>Subtotal</span><span id="box-subtotal"></span></p>
    <p class="box__note">Choose a collection day and pay on the next page.</p>
    <a class="btn btn--ink btn--block" href="/checkout" id="box-checkout">Choose a collection day</a>
    <form method="dialog"><button class="btn btn--card btn--block box__more" type="submit">Keep browsing</button></form>
  </div>
</dialog>`;
}

export const SHOP_SHARE_IMAGE = "/assets/og/shop.jpg";

/**
 * A cake's share card. tools/brand/og.mjs renders one per studio cover; a cake led by any other photo, or by none,
 * gets the site card, because a square or portrait photo is cropped badly by the apps that show link previews.
 * @param {string | undefined} cover
 */
export const shareImage = (cover) => (cover?.endsWith("_studio") ? `/assets/og/${cover}.jpg` : undefined);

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

/** How many a cake serves across every size it comes in, or "" when that isn't known. @param {Product} product */
export const servesRange = (product) => serves(sizesOf(product).map((s) => s.id));

/** Sellable: active with at least one price. @param {Product} product */
export const onSale = (product) => product.active && sizesOf(product).length > 0;
