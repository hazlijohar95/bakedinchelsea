// @ts-check
// Writes /brands and the colour files it offers: node tools/brand/brands-page.mjs
// The pictures come from kit-files.mjs, the logos from build.py and the colours from site/tokens.css, so the page can't
// list a file that isn't there or a colour the site no longer uses. tests/brand-kit.test.js fails when it is stale.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { withFrame } from "../page-frame.mjs";
import { KIT_FILES, kitPath, previewPath, previewSize } from "./kit-files.mjs";

const site = new URL("../../site/", import.meta.url);
const LOGO = "/assets/brand-kit/logo/baked-in-chelsea-";

/** @typedef {import("./kit-files.mjs").KitFile} KitFile */

const COLOURS = /** @type {const} */ ([
  ["Blackberry", "blackberry", "Every word"],
  ["Label", "label", "The logo’s ground"],
  ["Raspberry", "raspberry", "The profile picture"],
  ["Butter", "butter", "The house room"],
  ["Blush", "blush", "A room"],
  ["Sky", "room-sky", "A room"],
  ["Sage", "room-sage", "A room"],
  ["Parchment", "parchment", "Behind photos"],
  ["Icing", "icing", "Words on dark"],
  ["Oat", "oat", "Edges"],
]);
const DARK = ["blackberry", "label"];

const tokens = readFileSync(new URL("tokens.css", site), "utf8");

/** @param {string} token */
function hex(token) {
  const value = new RegExp(`--color-${token}: (#[0-9a-f]{6});`).exec(tokens)?.[1];
  if (!value) throw new Error(`--color-${token} is not a plain colour in tokens.css`);
  return value.toUpperCase();
}

/** The palette as files people can load into their own project. */
export function colourFiles() {
  const names = COLOURS.map(([name, token]) => ({ name: name.toLowerCase(), hex: hex(token) }));
  return {
    "assets/brand-kit/colour/baked-in-chelsea-colours.css": `/* Baked in Chelsea. bakedinchelsea.com/brands */\n:root {\n${names.map((c) => `  --chelsea-${c.name}: ${c.hex.toLowerCase()};`).join("\n")}\n}\n`,
    "assets/brand-kit/colour/baked-in-chelsea-colours.json": `${JSON.stringify(Object.fromEntries(names.map((c) => [c.name, c.hex])), null, 2)}\n`,
  };
}

/** @param {string} id */
function pick(id) {
  const file = KIT_FILES.find((f) => f.id === id);
  if (!file) throw new Error(`No ${id} in kit-files.mjs`);
  return file;
}

/** @param {string} href @param {string} text @param {string} name */
const download = (href, text, name) =>
  `<a class="get" href="${href}" download><span class="visually-hidden">Download ${name}, </span>${text}</a>`;

/** @param {KitFile} file */
const formats = (file) =>
  [file.type, ...(file.pdf ? ["pdf"] : [])]
    .map((type) => download(kitPath(file, type), type.toUpperCase(), file.name.replace(/\.$/, "")))
    .join("");

/** @param {KitFile} file @param {{ safe?: string, caption?: string }} [options]  `safe` is a CSS inset. */
function picture(file, { safe, caption = file.name } = {}) {
  const { width, height } = previewSize(file);
  const guide = safe ? `<span class="safe" style="inset:${safe}"></span>` : "";
  return `<li class="file">
        <div class="file__art"><img src="${previewPath(file)}" width="${width}" height="${height}" alt="${file.alt}" loading="lazy" decoding="async">${guide}</div>
        <p class="file__row"><span>${caption}</span><span class="file__get">${formats(file)}</span></p>
      </li>`;
}

/** @param {string} id @param {string} title @param {string} lede @param {string} body @param {{ zip?: string, extra?: string }} [options] */
const section = (
  id,
  title,
  lede,
  body,
  { zip, extra = "" } = {},
) => `<section class="kit" id="${id}" aria-labelledby="${id}-h">
    <div class="kit__head">
      <div>
        <h2 class="h2" id="${id}-h">${title}</h2>
        <p>${lede}</p>
      </div>
      ${extra}${zip ? `<button class="btn" type="button" data-zip="${id}" hidden>${zip}</button>` : ""}
    </div>
    ${body}
  </section>`;

/** @param {string} id @param {string} name @param {string} ground @param {string} [size] */
function logo(id, name, ground, size = "") {
  const types = id.startsWith("watermark") ? ["svg", "png"] : ["svg", "png", "pdf"];
  const box = /viewBox="\S+ \S+ (\S+) (\S+)"/.exec(readFileSync(new URL(`.${LOGO}${id}.svg`, site), "utf8"));
  if (!box) throw new Error(`${id}.svg has no viewBox`);
  const [w, h] = [Number(box[1]), Number(box[2])];
  return `<li class="file ${size}">
        <div class="file__art file__art--logo ground-${ground}"><img src="${LOGO}${id}.svg" width="${Math.round(w)}" height="${Math.round(h)}" alt="" loading="lazy" decoding="async"></div>
        <p class="file__row"><span>${name}</span><span class="file__get">${types.map((t) => download(`${LOGO}${id}.${t}`, t.toUpperCase(), name)).join("")}</span></p>
      </li>`;
}

/** @param {string} photo @param {string} id @param {string} name @param {string} alt @param {string} place */
const watermark = (photo, id, name, alt, place) => `<li class="file">
        <div class="file__art file__art--marked"><img src="/assets/img/${photo}.webp" width="900" height="1200" alt="${alt}" loading="lazy" decoding="async"><img class="mark mark--${place}" src="${LOGO}${id}.svg" alt="" loading="lazy" decoding="async"></div>
        <p class="file__row"><span>${name}</span><span class="file__get">${download(`${LOGO}${id}.svg`, "SVG", name)}${download(`${LOGO}${id}.png`, "PNG", name)}</span></p>
      </li>`;

/** @param {string} name @param {string} note @param {string[]} ids @param {string} [safe] */
function platform(name, note, ids, safe) {
  const files = ids.map(pick);
  return `<section class="cover" aria-label="${name}">
      <div class="cover__head"><h3>${name}</h3><p>${files[0].width} × ${files[0].height}</p></div>
      <ul class="files files--2">${files.map((f) => picture(f, { safe })).join("")}</ul>
      <p class="cover__note">${note}</p>
    </section>`;
}

/** Insets that mark where a platform shows the whole picture. */
const pct = (/** @type {number} */ part, /** @type {number} */ whole) => `${((part / whole) * 100).toFixed(2)}%`;
const SAFE = {
  facebook: `${pct(151, 922)} 0`,
  x: `${pct(60, 500)} 0`,
  youtube: `${pct(509, 1440)} ${pct(508, 2560)}`,
  story: `14% 6% 35%`,
};

// Sizes marked * aren't on the page linked beside them. They're the ones in common use.
const PLATFORMS = [
  ["Instagram", "320 × 320*", "", "1080 × 1350", "1080 × 1920*", "https://help.instagram.com/1631821640426723"],
  [
    "Facebook",
    "320 × 320",
    "1640 × 922",
    "1080 × 1350*",
    "1080 × 1920*",
    "https://www.facebook.com/help/125379114252045",
  ],
  ["Threads", "320 × 320*", "", "1080 × 1350*", "", "https://developers.facebook.com/docs/threads/posts"],
  [
    "X",
    "400 × 400",
    "1500 × 500",
    "1080 × 1350*",
    "",
    "https://help.x.com/en/managing-your-account/common-issues-when-uploading-profile-photo",
  ],
  [
    "LinkedIn, page",
    "400 × 400",
    "3024 × 512",
    "1080 × 1350*",
    "",
    "https://www.linkedin.com/help/linkedin/answer/a563309",
  ],
  [
    "LinkedIn, personal",
    "400 × 400",
    "1584 × 396",
    "1080 × 1350*",
    "",
    "https://www.linkedin.com/help/linkedin/answer/a549049",
  ],
  ["TikTok", "200 × 200*", "", "", "1080 × 1920*", ""],
  ["YouTube", "800 × 800*", "2560 × 1440", "", "", "https://support.google.com/youtube/answer/10456525"],
  [
    "Pinterest",
    "165 × 165*",
    "1920 × 1080*",
    "1000 × 1500",
    "",
    "https://help.pinterest.com/en/business/article/pinterest-product-specs",
  ],
  ["WhatsApp Business", "1080 × 1080*", "1920 × 1080*", "", "1080 × 1920*", ""],
  ["Google Business", "720 × 720", "1920 × 1080*", "", "", "https://support.google.com/business/answer/6103862"],
];

const NOTHING = '<span class="none" aria-hidden="true">–</span><span class="visually-hidden">None</span>';

const WORDS = [
  ["The name", "Baked in Chelsea"],
  ["The line", "For the days you’ll remember."],
  ["In one sentence", "Baked in Chelsea makes layer cakes by hand in Kuala Lumpur."],
  ["The baker", "Marina Malek"],
];

const JUMPS = [
  ["logo", "Logo"],
  ["watermark", "Watermark"],
  ["colour", "Colour"],
  ["type", "Type"],
  ["profile", "Profile picture"],
  ["covers", "Covers"],
  ["posts", "Posts"],
  ["stories", "Stories"],
  ["posters", "Posters"],
  ["partners", "Partners"],
  ["extras", "Extras"],
  ["sizes", "Sizes"],
  ["words", "Words"],
  ["terms", "Terms"],
];

const POSTS = [
  "post-burnt-on-purpose",
  "post-for-the-days",
  "post-better-than-roses",
  "post-save-me-a-slice",
  "post-mostly-mango",
  "notice-orders-are-open",
  "post-save-the-cherries",
  "post-cake-after-dark",
  "post-chocolate-then-more",
  "post-breakfast-more-or-less",
  "notice-last-few-slices",
  "post-one-of-each",
  "post-small-occasions-count",
  "notice-sold-out",
  "pin-photo",
  "pin-drawn",
];

/** Where a partner's logo goes on each picture, in its own pixels: left, top, width, height. */
export const SLOTS = {
  "partner-post-photo": [583, 1217, 406, 96],
  "partner-post-drawn": [583, 1200, 406, 96],
  "partner-story": [583, 1488, 406, 96],
  "partner-poster-a3": [1231, 2920, 812, 192],
};

function partner() {
  const files = Object.entries(SLOTS).map(([id, slot]) => ({ file: pick(id), slot }));
  const first = files[0].file;
  const { width, height } = previewSize(first);
  return `<section class="partner" id="partners" aria-labelledby="partners-h">
    <div class="partner__in">
      <div class="partner__form">
        <h2 class="h1" id="partners-h">Put your logo next to ours</h2>
        <p class="lede">Baking with us? Add your logo and download the picture. Your logo stays on your device. We never see it.</p>
        <form id="partner" hidden>
          <fieldset class="chips">
            <legend class="visually-hidden">Picture</legend>
            ${files
              .map(
                ({ file, slot }, i) =>
                  `<label class="chip-radio"><input type="radio" name="picture" value="${file.id}" data-src="${kitPath(file)}" data-slot="${slot.join(" ")}" data-size="${file.width} ${file.height}"${i ? "" : " checked"}><span>${file.name}</span></label>`,
              )
              .join("\n            ")}
          </fieldset>
          <label class="drop" id="partner-drop"><input class="visually-hidden" type="file" id="partner-logo" accept="image/png,image/svg+xml,image/jpeg,image/webp"><b id="partner-name">Choose your logo</b><span>PNG, SVG, JPG or WebP. Or drop it here.</span></label>
          <button class="btn btn--ink btn--lg" type="submit" disabled>Download the picture</button>
          <p class="partner__status" id="partner-status" role="status"></p>
        </form>
        <p class="partner__blank"><span>Or take one with an empty space:</span> ${files.map(({ file }) => `<span class="file__get">${formats(file)} <span aria-hidden="true">${file.name}</span></span>`).join("")}</p>
      </div>
      <div class="partner__art"><img id="partner-still" src="${previewPath(first)}" width="${width}" height="${height}" alt="${first.alt}"><canvas id="partner-canvas" hidden></canvas></div>
    </div>
  </section>`;
}

const ICONS = [
  ["/favicon.svg", "SVG"],
  ["/favicon.ico", "ICO"],
  ["/assets/brand-kit/icon/icon-96.png", "96"],
  ["/assets/apple-touch-icon.png", "Apple 180"],
  ["/assets/brand-kit/icon/icon-192.png", "192"],
  ["/assets/brand-kit/icon/icon-512.png", "512"],
  ["/assets/brand-kit/icon/icon-maskable-512.png", "Maskable 512"],
];

const EXTRA = "/assets/brand-kit/extra/baked-in-chelsea-";

function body() {
  return `<main id="main" class="brands">
  <header class="hero-kit">
    <div class="hero-kit__in">
      <h1>Take what<br>you need.</h1>
      <div class="hero-kit__side">
        <p>Our logo, colours, covers, posts and posters. Every file is the right size already, and free to download.</p>
        <p class="hero-kit__get"><button class="btn btn--ink btn--lg" type="button" data-zip="" hidden>Download everything</button><span id="zip-status" role="status">%SUMMARY%</span></p>
      </div>
      <img class="hero-kit__logo" src="${LOGO}logo-label.svg" width="813" height="193" alt="Baked in Chelsea">
    </div>
  </header>

  <nav class="jump" aria-label="On this page">
    <ul>${JUMPS.map(([id, name]) => `<li><a href="#${id}">${name}</a></li>`).join("")}</ul>
  </nav>

  ${section(
    "logo",
    "The label is the logo",
    "Start with the label. It carries its own black ground, so it works on any colour and on photos. Where the name would be too small to read, use the symbol.",
    `<ul class="files files--logos">
      ${logo("logo-label", "Label", "blush", "file--wide")}
      ${logo("symbol-raspberry", "Symbol, raspberry", "parchment", "file--third")}
      ${logo("logo-lettering-blackberry", "Lettering, blackberry", "paper")}
      ${logo("logo-lettering-icing", "Lettering, icing", "blackberry")}
      ${logo("symbol-black", "Symbol, black", "butter")}
      ${logo("symbol-icing", "Symbol, icing", "raspberry")}
      ${logo("logo-lettering-black", "Lettering, all black", "paper")}
      ${logo("logo-lettering-white", "Lettering, all white", "label")}
      ${logo("symbol-one-colour-black", "Symbol, all black", "paper")}
      ${logo("symbol-one-colour-white", "Symbol, all white", "label")}
    </ul>
    <div class="rules">
      <div><h3 class="h4">Give it room</h3><p>Leave a gap around the label at least half its height. Keep it 120 px wide or more on a screen, and 30 mm in print. Smaller than that, use the symbol.</p></div>
      <div><h3 class="h4">Lettering needs a plain ground</h3><p>Put blackberry on white or a pale colour, and icing on blackberry. On a photo, use the label.</p></div>
      <div><h3 class="h4">Leave it as it is</h3><p>Don’t recolour it, tilt it, stretch it, add a shadow or type the name in another font.</p></div>
      <div><h3 class="h4">One colour is for making things</h3><p>Rubber stamps, foil, engraving, embroidery and tape. Send the PDF or the SVG.</p></div>
    </div>`,
    { zip: "Download the logos" },
  )}

  ${section(
    "watermark",
    "Sign your photos quietly",
    "Put it in a lower corner, about a third of the photo’s width. Light goes on dark photos and dark on pale ones. When you can’t tell, use the label. The pattern is for proofs you don’t want copied.",
    `<ul class="files files--4">
      ${watermark("11_november17", "watermark-light", "Light", "A chocolate cake with the light watermark in its lower left corner", "corner")}
      ${watermark("01_december01", "watermark-dark", "Dark", "Two black forest cakes with the dark watermark in its lower left corner", "corner")}
      ${watermark("03_december01", "watermark-label", "Label", "A red velvet cake with the see-through label in its lower left corner", "corner")}
      ${watermark("07_november17", "watermark-repeat-light", "Pattern", "A meringue cake with the name repeated across it", "all")}
    </ul>
    <p class="more"><span>Dark pattern</span> ${download(`${LOGO}watermark-repeat-dark.svg`, "SVG", "dark pattern")}${download(`${LOGO}watermark-repeat-dark.png`, "PNG", "dark pattern")}</p>`,
  )}

  ${section(
    "colour",
    "Tap a colour to copy it",
    "Blackberry does the writing. One room colour sits behind each piece, never two.",
    `<ul class="swatches">${COLOURS.map(
      ([name, token, use]) =>
        `<li><button type="button" class="${DARK.includes(token) ? "on-dark" : ""}" style="background:${hex(token)}" data-copy="${hex(token)}"><b>${name}</b><span>${use}</span><span data-copied>${hex(token)}</span></button></li>`,
    ).join("")}</ul>
    <p class="more"><span>All ten, for your code</span> ${Object.keys(colourFiles())
      .map((path) => download(`/${path}`, path.endsWith("css") ? "CSS" : "JSON", "the colours"))
      .join("")}</p>`,
  )}

  ${section(
    "type",
    "Two typefaces",
    "Both are free to use, under the SIL Open Font License. The logo is drawn, so there is no font for it.",
    `<div class="faces">
      <div class="face"><p class="face__big">Instrument Serif</p><p>Headlines only. Big, tight, and ending in a full stop.</p><a class="link" href="https://fonts.google.com/specimen/Instrument+Serif" target="_blank" rel="noopener">Get Instrument Serif</a></div>
      <div class="face"><p class="face__big face__big--sans">DM Sans</p><p>Everything else. Regular to read, semibold for buttons and labels.</p><a class="link" href="https://fonts.google.com/specimen/DM+Sans" target="_blank" rel="noopener">Get DM Sans</a></div>
    </div>`,
  )}

  ${section(
    "profile",
    "One face, every app",
    "Use the raspberry B on every account, so people know it’s us before they read the name. Raspberry stands out from a white app and from a black one: its contrast is 3 to 1 and 7 to 1. Label black vanishes in dark mode, at 1.2 to 1, so keep it for print.",
    `<div class="modes" aria-hidden="true">
      ${["light", "dark"].map((mode) => `<div class="mode mode--${mode}">${[120, 64, 40, 24].map((s) => `<img src="${previewPath(pick("avatar-raspberry"))}" width="${s}" height="${s}" alt="" loading="lazy">`).join("")}</div>`).join("\n      ")}
    </div>
    <ul class="files files--4">${["avatar-raspberry", "avatar-black"].map((id) => picture(pick(id), { caption: `${pick(id).name}, 1080 × 1080` })).join("")}</ul>
    <p class="cover__note">Upload the 1080 × 1080 file as it is. Each app shrinks it and cuts the circle, and the B sits well inside.</p>`,
  )}

  ${section(
    "covers",
    "Covers that survive the crop",
    "There are two looks, drawn and photo. Pick one and use it on every account. The words sit where no app cuts them off or covers them.",
    `${platform("Facebook", "A phone shows the middle band only. Your profile picture covers the lower left.", ["facebook-cover-drawn", "facebook-cover-photo"], SAFE.facebook)}
    ${platform("X", "X can cut 60 px off the top and the bottom. Your profile picture covers the lower left.", ["x-header-drawn", "x-header-photo"], SAFE.x)}
    ${platform("YouTube", "A television shows all of it. A phone shows only the small box in the middle.", ["youtube-banner-drawn", "youtube-banner-photo"], SAFE.youtube)}
    ${platform("LinkedIn, page", "Your logo covers the lower left, so the words start past it.", ["linkedin-page-cover-drawn", "linkedin-page-cover-photo"])}
    ${platform("LinkedIn, personal", "For anyone who works with us. Your photo covers the lower left.", ["linkedin-personal-cover-drawn", "linkedin-personal-cover-photo"])}
    ${platform("Google, Pinterest and WhatsApp", "One 16:9 picture does all three.", ["wide-cover-drawn", "wide-cover-photo"])}
    ${platform("Facebook event", "For a pop-up. The date goes in the event, not on the picture.", ["facebook-event"])}`,
    {
      zip: "Download the covers",
      extra: `<label class="switch"><input type="checkbox" id="safe-area"><span>Show the safe area</span></label>`,
    },
  )}

  ${section(
    "posts",
    "Posts, ready to post",
    "1080 × 1350 fits Instagram, Facebook, Threads, LinkedIn and X. The last two are 1000 × 1500, for Pinterest. None of them has a date or a price, so they never go stale. Mix drawn and photo, and leave two posts before a room colour comes back.",
    `<ul class="files files--4">${POSTS.map((id) => picture(pick(id))).join("")}</ul>`,
    { zip: "Download the posts" },
  )}

  ${section(
    "stories",
    "Stories, reels and highlights",
    "1080 × 1920. The words stay clear of the app’s own buttons. Use the icons as highlight covers: Instagram shows only the circle in the middle.",
    `<ul class="files files--4">${["story-burnt-on-purpose", "story-for-the-days", "story-save-the-cherries", "story-save-me-a-slice"].map((id) => picture(pick(id), { safe: SAFE.story })).join("")}</ul>
    <ul class="files files--6 files--round">${["cakes", "order", "pop-ups", "press", "collection", "questions"].map((id) => picture(pick(`highlight-${id}`))).join("")}</ul>`,
    { zip: "Download the stories" },
  )}

  ${section(
    "posters",
    "Posters for a real wall",
    "A3 with 3 mm of bleed on every side. Send the PDF to the printer as it is. The pink one has room to write in the day, the place and the cakes.",
    `<ul class="files files--3">${["poster-a3-drawn", "poster-a3-photo", "poster-a3-popup"].map((id) => picture(pick(id))).join("")}</ul>`,
    { zip: "Download the posters" },
  )}

  ${partner()}

  ${section(
    "extras",
    "The small things",
    "Link previews, browser icons, wallpapers and the rest.",
    `<ul class="files files--2">${["share-drawn", "share-photo"].map((id) => picture(pick(id), { caption: `Link preview, ${pick(id).name.toLowerCase()}. 1200 × 630` })).join("")}</ul>
    <ul class="files files--extras">${["video-call-background", "phone-wallpaper-blush", "phone-wallpaper-night"].map((id) => picture(pick(id))).join("")}
      <li class="file"><div class="file__art file__art--logo ground-parchment"><img src="${EXTRA}qr-code.svg" width="240" height="240" alt="A QR code to bakedinchelsea.com" loading="lazy"></div><p class="file__row"><span>QR code to this site</span><span class="file__get">${download(`${EXTRA}qr-code.svg`, "SVG", "QR code")}${download(`${EXTRA}qr-code.png`, "PNG", "QR code")}</span></p></li>
    </ul>
    <dl class="lines">
      <div><dt>Favicon and app icons</dt><dd class="file__get">${ICONS.map(([href, text]) => download(href, text, "icon")).join("")}</dd></div>
      <div><dt>Logo for an email signature, 600 px wide</dt><dd class="file__get">${download(`${EXTRA}email-signature.png`, "PNG", "email signature logo")}</dd></div>
    </dl>`,
    { zip: "Download the extras" },
  )}

  ${section(
    "sizes",
    "Every size in one place",
    "Checked in December 2026. A star means the app’s own page doesn’t give the number, so it’s the size in common use. Our Facebook and LinkedIn page covers are larger than those apps ask for, so they stay sharp. A dash means we have nothing for that place.",
    `<!-- biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard needs focus here to scroll it on a phone -->
    <section class="table" aria-label="Sizes by app" tabindex="0"><table>
      <thead><tr><th scope="col">App</th><th scope="col">Profile picture</th><th scope="col">Cover</th><th scope="col">Post</th><th scope="col">Story</th><th scope="col">Their page</th></tr></thead>
      <tbody>${PLATFORMS.map(
        ([name, profile, cover, post, story, href]) =>
          `<tr><th scope="row">${name}</th>${[profile, cover, post, story].map((v) => `<td>${v || NOTHING}</td>`).join("")}<td>${href ? `<a href="${href}" target="_blank" rel="noopener">Source<span class="visually-hidden"> for ${name}</span></a>` : NOTHING}</td></tr>`,
      ).join("")}</tbody>
    </table></section>`,
  )}

  ${section(
    "words",
    "Words to borrow",
    "Write the name in full, with a small “in”. We don’t use exclamation marks.",
    `<dl class="lines lines--words">${WORDS.map(([k, v]) => `<div><dt>${k}</dt><dd><span>${v}</span><button class="link-btn" type="button" data-copy="${v}" hidden><span class="visually-hidden">${k}: </span><span data-copied>Copy</span></button></dd></div>`).join("")}</dl>`,
  )}

  <section class="terms" id="terms" aria-labelledby="terms-h">
    <div class="terms__in">
      <h2 class="h2" id="terms-h">Yours to use, with one rule</h2>
      <div>
        <p>Write about us, sell our cake, bake with us or learn from the files. The colours, layouts and drawings are free to use and change, even in paid work, under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="license noopener">CC BY 4.0</a>. Credit Baked in Chelsea. The code is <a href="https://github.com/hazlijohar95/bakedinchelsea" target="_blank" rel="noopener">on GitHub</a>.</p>
        <p>The rule: the name, the logo and the cake photos stay ours. Use them to talk about Baked in Chelsea, not to look like us or to say we agreed to something we didn’t.</p>
        <p>Need something that isn’t here? <a href="https://www.instagram.com/bakedinchelsea" target="_blank" rel="noopener">Ask us on Instagram</a>.</p>
      </div>
    </div>
  </section>
</main>`;
}

/** The whole page, as site/brands/index.html should be. */
export function brandsPage() {
  const main = body();
  const files = new Set([...main.matchAll(/href="([^"]+)" download/g)].map((m) => m[1]));
  let bytes = 0;
  for (const href of files) {
    const file = new URL(`.${href}`, site);
    if (!existsSync(file)) throw new Error(`${href} is missing. Run tools/brand/build.py and tools/brand/kit.mjs.`);
    bytes += statSync(file).size;
  }
  const summary = `${files.size} files, ${Math.round(bytes / 1024 / 1024)} MB`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Brand kit · Baked in Chelsea</title>
<meta name="description" content="Download the Baked in Chelsea logo, colours, social covers, posts, stories and posters, each at the right size.">
<meta name="theme-color" content="#FFFFFF">
<meta name="color-scheme" content="light">
<meta property="og:title" content="Brand kit · Baked in Chelsea">
<meta property="og:description" content="Our logo, colours, covers, posts and posters, free to download.">
<meta property="og:type" content="website">
<meta property="og:url" content="https://bakedinchelsea.com/brands/">
<meta property="og:image" content="https://bakedinchelsea.com/assets/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The Baked in Chelsea logo beside a layer cake">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico">
<link rel="canonical" href="https://bakedinchelsea.com/brands/">
<link rel="preload" href="/assets/fonts/x" as="font">
<link rel="stylesheet" href="/fonts.css">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/styles.css">
<link rel="stylesheet" href="/brands.css">
</head>
<!-- Written by tools/brand/brands-page.mjs. Edit that, not this. -->
<body>
<a class="skip" href="#main">Skip to content</a>

<header class="nav"></header>

${main.replace("%SUMMARY%", summary)}

<footer class="foot"></footer>

<script type="module" src="/js/pages.js"></script>
<script type="module" src="/js/brands/page.js"></script>
</body>
</html>
`;
  return withFrame(html, "brands/index.html");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync(new URL("assets/brand-kit/colour/", site), { recursive: true });
  mkdirSync(new URL("brands/", site), { recursive: true });
  for (const [path, text] of Object.entries(colourFiles())) writeFileSync(new URL(path, site), text);
  writeFileSync(new URL("brands/index.html", site), brandsPage());
  console.log("site/brands/index.html");
}
