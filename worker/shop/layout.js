// @ts-check
// The frame every shop page shares: head, header with the box button, footer and the box drawer.

import { SITE } from "../../site/content.js";
import { PWA_HEAD } from "../../site/js/app/head.js";
import { icon } from "../../site/js/icons.js";
import { serves, sizesOf } from "../domain/catalog.js";
import { isPoster } from "../domain/posters.js";
import { html, raw } from "../http.js";
import { cakeArt } from "./scene.js";

/** @typedef {import("../http.js").Html} Html */
/** @typedef {import("../domain/catalog.js").Product} Product */

// tools/page-frame.mjs copies these two, the header and the footer into the static pages.
export const ICON_LINKS = `<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">`;
export const FONT_LINKS = `<link rel="preload" href="/assets/fonts/dm-sans-opsz-latin.woff2?v=ab9f84d746" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/instrument-serif-latin.woff2?v=60c06664b5" as="font" type="font/woff2" crossorigin>`;

const LIGHT_HEAD = `<meta name="theme-color" content="#FFFFFF">
<meta name="color-scheme" content="light">`;
/** The browser's own bars, controls and scrollbars go dark with the page. The colours are --color-background's. */
const DARK_HEAD = `<meta name="theme-color" content="#FFFFFF" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#1A1622" media="(prefers-color-scheme: dark)">
<meta name="color-scheme" content="light dark">`;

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
 * @param {boolean} [p.dark]  The page has a dark design, so it follows the phone's dark mode (site/dark.css).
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
  dark = false,
}) {
  const canonical = `${url.origin}${url.pathname}`;
  return html`<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${description}">
${dark ? raw(DARK_HEAD) : raw(LIGHT_HEAD)}
${noindex ? raw('<meta name="robots" content="noindex">') : html`<link rel="canonical" href="${canonical}">`}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Baked in Chelsea">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${url.origin}${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
${raw(ICON_LINKS)}
${raw(FONT_LINKS)}
<link rel="stylesheet" href="/fonts.css">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/shop.css">
${dark ? raw('<link rel="stylesheet" href="/dark.css" media="(prefers-color-scheme: dark)">') : ""}
${preload.map((p) => html`<link rel="preload" as="image" href="${p.href}" media="${p.media}" fetchpriority="high">`)}
${raw(PWA_HEAD)}
${stylesheet ? html`<link rel="stylesheet" href="/${stylesheet}">` : ""}
</head>
<body class="shop ${bodyClass}" ${bodyAttrs}>
<a class="skip" href="#main">Skip to content</a>
${header({ shop: true })}
<main id="main" class="shop-main">
${body}
</main>
${footer()}
${drawer()}
<script type="module" src="/js/shop/shell.js"></script>
${script ? html`<script type="module" src="/js/shop/${script}"></script>` : ""}
${String(body).includes('class="cf-turnstile"') ? raw(BOT_CHECK_SCRIPT) : ""}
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
${header({ shop: true })}
<main id="main" class="shop-main"></main>
</body>
</html>`;
}

/**
 * The header on every page. On a phone the links are a full-screen menu behind a button; the menu is a popover, so it
 * opens without a script. tools/page-frame.mjs copies the header and footer into the static pages.
 * @param {{ shop?: boolean }} [options]  Shop pages carry the box; the others carry the way to the shop.
 */
export function header({ shop = false } = {}) {
  return html`<header class="nav">
  <a class="nav__brand" href="/"><img class="nav__logo" src="/assets/brand/logo.svg" width="163" height="39" alt="Baked in Chelsea, home"></a>
  <nav class="nav__menu" id="site-menu" popover aria-label="Main">
    <button class="nav__close icon-btn" type="button" popovertarget="site-menu" popovertargetaction="hide">${raw(icon("close"))}<span class="visually-hidden">Close the menu</span></button>
    <ul class="nav__links">
      <li class="${shop ? "nav__shop" : "nav__phone"}"><a href="/shop">Cakes</a></li>
      <li><a href="/#popups">Pop-ups</a></li>
      <li><a href="/custom">Custom cakes</a></li>
      <li><a href="/#story">Story</a></li>
      <li class="nav__quiet"><a href="/account">My account</a></li>
      <li class="nav__phone nav__quiet"><a href="/faq/">Questions</a></li>
      <li class="nav__phone nav__quiet"><a href="/contact/">Contact</a></li>
    </ul>
  </nav>
  <div class="nav__end">
    ${
      shop
        ? html`<a class="box-btn" href="/checkout" id="box-open" aria-haspopup="dialog" aria-controls="box">${raw(icon("box"))}<span class="box-btn__label">Your box</span><span class="box-btn__count" id="box-count" hidden>0</span></a>`
        : html`<a class="btn btn--ink btn--sm nav__cta" href="/shop">Order a cake</a>`
    }
    <button class="nav__toggle icon-btn" type="button" popovertarget="site-menu">${raw(icon("menu"))}<span class="visually-hidden">Menu</span></button>
  </div>
</header>`;
}

/** The header while the website shows just the pop-up: the home page is the pop-up, and its questions are on it. */
const popupHeader = () => html`<header class="nav">
  <a class="nav__brand" href="/"><img class="nav__logo" src="/assets/brand/logo.svg" width="163" height="39" alt="Baked in Chelsea, home"></a>
  <nav class="nav__menu" id="site-menu" popover aria-label="Main">
    <button class="nav__close icon-btn" type="button" popovertarget="site-menu" popovertargetaction="hide">${raw(icon("close"))}<span class="visually-hidden">Close the menu</span></button>
    <ul class="nav__links">
      <li><a href="/">The pop-up</a></li>
      <li><a href="/#questions">Questions</a></li>
      <li><a href="/contact/">Contact</a></li>
      <li class="nav__quiet"><a href="/account">My account</a></li>
    </ul>
  </nav>
  <div class="nav__end">
    <button class="nav__toggle icon-btn" type="button" popovertarget="site-menu">${raw(icon("menu"))}<span class="visually-hidden">Menu</span></button>
  </div>
</header>`;

const FOOT_LINKS = [
  [
    ["/shop", "Order a cake"],
    ["/custom", "Custom cakes"],
    ["/account", "My account"],
  ],
  [
    ["/#popups", "Pop-ups"],
    ["/#story", "Story"],
    ["/brands/", "Brand kit"],
  ],
  [
    ["/faq/", "Questions"],
    ["/allergens/", "Allergens"],
    ["/contact/", "Contact"],
  ],
];
/** The same three columns while the website shows just the pop-up. */
const POPUP_FOOT_LINKS = [
  [
    ["/", "The pop-up"],
    ["/#questions", "Questions"],
  ],
  [
    ["/allergens/", "Allergens"],
    ["/contact/", "Contact"],
  ],
  [["/account", "My account"]],
];
const LEGAL_LINKS = [
  ["/terms/", "Terms"],
  ["/refunds/", "Refunds"],
  ["/privacy/", "Privacy"],
];

// Phosphor "regular" logos (MIT), the same marks the static pages' footers use.
const LOGOS = {
  instagram:
    "M128,80a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160ZM176,24H80A56.06,56.06,0,0,0,24,80v96a56.06,56.06,0,0,0,56,56h96a56.06,56.06,0,0,0,56-56V80A56.06,56.06,0,0,0,176,24Zm40,152a40,40,0,0,1-40,40H80a40,40,0,0,1-40-40V80A40,40,0,0,1,80,40h96a40,40,0,0,1,40,40ZM192,76a12,12,0,1,1-12-12A12,12,0,0,1,192,76Z",
  threads:
    "M186.42,123.65a63.81,63.81,0,0,0-11.13-6.72c-4-29.89-24-39.31-33.1-42.07-19.78-6-42.51,1.19-52.85,16.7a8,8,0,0,0,13.32,8.88c6.37-9.56,22-14.16,34.89-10.27,9.95,3,16.82,10.3,20.15,21a81.05,81.05,0,0,0-15.29-1.43c-13.92,0-26.95,3.59-36.67,10.1C94.3,127.57,88,139,88,152c0,20.58,15.86,35.52,37.71,35.52a48,48,0,0,0,34.35-14.81c6.44-6.7,14-18.36,15.61-37.1.38.26.74.53,1.1.8C186.88,144.05,192,154.68,192,168c0,19.36-20.34,48-64,48-26.73,0-45.48-8.65-57.34-26.44C60.93,175,56,154.26,56,128s4.93-47,14.66-61.56C82.52,48.65,101.27,40,128,40c32.93,0,54,13.25,64.53,40.52a8,8,0,1,0,14.93-5.75C194.68,41.56,167.2,24,128,24,96,24,72.19,35.29,57.34,57.56,45.83,74.83,40,98.52,40,128s5.83,53.17,17.34,70.44C72.19,220.71,96,232,128,232c30.07,0,48.9-11.48,59.4-21.1C200.3,199.08,208,183,208,168,208,149.66,200.54,134.32,186.42,123.65Zm-37.89,38a31.94,31.94,0,0,1-22.82,9.9c-10.81,0-21.71-6-21.71-19.52,0-12.63,12-26.21,38.41-26.21A63.88,63.88,0,0,1,160,128.24C160,142.32,156,153.86,148.53,161.62Z",
  whatsapp:
    "m187.58 144.84l-32-16a8 8 0 0 0-8 .5l-14.69 9.8a40.55 40.55 0 0 1-16-16l9.8-14.69a8 8 0 0 0 .5-8l-16-32A8 8 0 0 0 104 64a40 40 0 0 0-40 40a88.1 88.1 0 0 0 88 88a40 40 0 0 0 40-40a8 8 0 0 0-4.42-7.16M152 176a72.08 72.08 0 0 1-72-72a24 24 0 0 1 19.29-23.54l11.48 23L101 118a8 8 0 0 0-.73 7.51a56.47 56.47 0 0 0 30.15 30.15A8 8 0 0 0 138 155l14.61-9.74l23 11.48A24 24 0 0 1 152 176M128 24a104 104 0 0 0-91.82 152.88l-11.35 34.05a16 16 0 0 0 20.24 20.24l34.05-11.35A104 104 0 1 0 128 24m0 192a87.87 87.87 0 0 1-44.06-11.81a8 8 0 0 0-6.54-.67L40 216l12.47-37.4a8 8 0 0 0-.66-6.54A88 88 0 1 1 128 216",
  link: "M165.66 90.34a8 8 0 0 1 0 11.32l-64 64a8 8 0 0 1-11.32-11.32l64-64a8 8 0 0 1 11.32 0M215.6 40.4a56 56 0 0 0-79.2 0l-30.06 30.05a8 8 0 0 0 11.32 11.32l30.06-30a40 40 0 0 1 56.57 56.56l-30.07 30.06a8 8 0 0 0 11.31 11.32l30.07-30.11a56 56 0 0 0 0-79.2m-77.26 133.82l-30.06 30.06a40 40 0 1 1-56.56-56.57l30.05-30.05a8 8 0 0 0-11.32-11.32L40.4 136.4a56 56 0 0 0 79.2 79.2l30.06-30.07a8 8 0 0 0-11.32-11.31",
};

/** An app's logo in the text's colour, always decorative. @param {keyof typeof LOGOS} name */
export const logo = (name) =>
  html`<svg viewBox="0 0 256 256" aria-hidden="true"><path fill="currentColor" d="${LOGOS[name]}"/></svg>`;

const SOCIAL = [
  { url: SITE.links.instagram, label: "Baked in Chelsea on Instagram", mark: logo("instagram") },
  { url: SITE.links.threads, label: "Marina Malek on Threads", mark: logo("threads") },
];

/** @param {string[][][]} [columns] */
export function footer(columns = FOOT_LINKS) {
  /** @param {string[]} link */
  const link = ([href, text]) => html`<a href="${href}">${text}</a>`;
  return html`<footer class="foot">
  <div class="foot__inner">
    <div>
      <img class="foot__logo" src="/assets/brand/wordmark-icing.svg" width="587" height="93" alt="Baked in Chelsea">
      <p class="foot__line">Layer cakes, baked by hand in Kuala Lumpur</p>
      <ul class="foot__social">
        ${SOCIAL.map((s) => html`<li><a href="${s.url}" target="_blank" rel="noopener">${s.mark}<span class="visually-hidden">${s.label}</span></a></li>`)}
      </ul>
    </div>
    <nav class="foot__links" aria-label="Footer">
      ${columns.map((column) => html`<ul>${column.map((l) => html`<li>${link(l)}</li>`)}</ul>`)}
    </nav>
    <div class="foot__legal">
      <p>© <span id="year">${new Date().getFullYear()}</span> Baked in Chelsea</p>
      ${LEGAL_LINKS.map(link)}
    </div>
  </div>
</footer>`;
}

/** The page's own link, marked so a screen reader and the header can say where it is. @param {string} markup @param {string} path */
export const markCurrent = (markup, path) =>
  path === "/" ? markup : markup.replaceAll(`href="${path}"`, `href="${path}" aria-current="page"`);

/**
 * A finished page, static or rendered, with the shop put away: the pop-up's header and footer, and no box. The mark on
 * <html> tells the page's scripts (site/js/app/chrome.js, app.js).
 * @param {string} markup @param {string} path
 */
export const withoutShop = (markup, path) =>
  markup
    .replace('<html lang="en">', '<html lang="en" data-website="popup">')
    .replace(/<header class="nav"[\s\S]*?<\/header>/, () => markCurrent(popupHeader().value, path))
    .replace(/<footer class="foot"[\s\S]*?<\/footer>/, () => markCurrent(footer(POPUP_FOOT_LINKS).value, path))
    .replace(/<dialog class="box" id="box"[\s\S]*?<\/dialog>\n?/, "")
    .replace('<script type="module" src="/js/shop/shell.js"></script>\n', "");

function drawer() {
  return html`<dialog class="box" id="box" aria-labelledby="box-title">
  <div class="box__head">
    <h2 class="h3" id="box-title">Your box</h2>
    <form method="dialog"><button class="icon-btn" type="submit" aria-label="Close your box">${raw(icon("close"))}</button></form>
  </div>
  <div class="box__status" id="box-status" role="status"></div>
  <div class="box__body" id="box-body"></div>
  <div class="box__foot" id="box-foot" hidden>
    <p class="total"><span>Subtotal</span><span id="box-subtotal"></span></p>
    <p class="box__note">Choose a collection day and pay on the next page.</p>
    <a class="btn btn--ink btn--block" href="/checkout" id="box-checkout">Choose a collection day</a>
    <form class="box__more" method="dialog"><button class="link-btn" type="submit">Keep browsing</button></form>
  </div>
</dialog>`;
}

/**
 * Cloudflare Turnstile's check that a person is sending the form; guard.js verifies its answer. Nothing without a site
 * key. `quiet` shows it only when a box has to be ticked, for forms whose script waits for the answer
 * (site/js/shop/bot-check.js). A form the browser sends itself can't wait, so there it stays in view.
 * shell() adds Cloudflare's script to any page that has one. `dark` lets it follow the phone, on a page that does.
 * @param {string} siteKey @param {{ quiet?: boolean, dark?: boolean }} [options]
 */
export const botCheckWidget = (siteKey, { quiet = false, dark = false } = {}) =>
  siteKey &&
  html`<div class="cf-turnstile" data-sitekey="${siteKey}" data-theme="${dark ? "auto" : "light"}"${quiet ? raw(' data-appearance="interaction-only"') : ""}></div>`;

/**
 * Last on the page and `defer`, so it runs after the page's own scripts. The waitlist's moves its form when it starts,
 * and moving a check that has begun kills it, which would leave that visitor unable to join.
 */
const BOT_CHECK_SCRIPT = '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" defer></script>';

export const SHOP_SHARE_IMAGE = "/assets/og/shop.jpg";

/**
 * The share card of a cake or a pop-up. tools/brand/og.mjs renders one per studio cover and per poster; any other photo,
 * or none, gets the site card, because a square or portrait photo is cropped badly by the apps that show link previews.
 * @param {string | undefined} cover
 */
export const shareImage = (cover) =>
  cover && (isPoster(cover) || cover.endsWith("_studio")) ? `/assets/og/${cover}.jpg` : undefined;

/**
 * Pixel sizes of a photo's two files. Studio shots are square, pop-up posters 4:5 and Marina's own photos 3:4.
 * @param {string} stem
 */
export function photoSize(stem) {
  if (isPoster(stem)) return { small: 432, large: 1080, height: 1350 };
  if (stem.endsWith("_studio")) return { small: 520, large: 1200, height: 1200 };
  return { small: 390, large: 900, height: 1200 };
}

/**
 * A cake photo, cropped to its frame by CSS. A cake with no photo yet shows its drawing.
 * @param {string | undefined} stem
 * @param {string} alt
 * @param {string} sizes
 * @param {{ eager?: boolean, slug?: string }} [options]
 */
export function photo(stem, alt, sizes, { eager = false, slug = "" } = {}) {
  if (!stem)
    return html`<span class="photo-none"><img src="${cakeArt(slug)}" width="310" height="326" alt="${alt}"></span>`;
  const { small, large, height } = photoSize(stem);
  return html`<img src="/assets/img/${stem}_s.webp" srcset="/assets/img/${stem}_s.webp ${small}w, /assets/img/${stem}.webp ${large}w" sizes="${sizes}" width="${large}" height="${height}" alt="${alt}" ${eager ? raw('fetchpriority="high"') : raw('loading="lazy"')} decoding="async">`;
}

/** How many a cake serves across every size it comes in, or "" when that isn't known. @param {Product} product */
export const servesRange = (product) => serves(sizesOf(product).map((s) => s.id));

/** Sellable: active with at least one price. @param {Product} product */
export const onSale = (product) => product.active && sizesOf(product).length > 0;
