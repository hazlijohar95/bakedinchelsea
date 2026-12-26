// @ts-check
// A drawn room with a cake on its table and a headline on its wall: the site's posters. The files come from
// tools/art/build.mjs, and .scene in site/styles.css puts them together.

import { html, raw } from "../http.js";

/** The cakes that have a drawing in site/assets/art/cakes/. A new cake borrows the first until it's drawn. */
export const DRAWN = [
  "triple-chocolate",
  "red-velvet-rose",
  "mango-cream",
  "black-forest",
  "vanilla-meringue",
  "caramel-popcorn",
  "chocolate-berries",
  "chocolate-meringue",
  "pandan-berries",
  "caramel-walnut",
];

/** A cake's drawing, on its own or beside its main ingredient. @param {string} slug @param {boolean} [table] */
export const cakeArt = (slug, table = false) =>
  `/assets/art/cakes/${DRAWN.includes(slug) ? slug : DRAWN[0]}${table ? "-table" : ""}.svg`;

/** The drawing for a cake known only by its name, such as a waitlist flavour, or null. @param {string} name */
export function drawingFor(name) {
  const words = new Set(name.toLowerCase().match(/[a-z]+/g));
  const slug = DRAWN.find((s) => s.split("-").every((word) => words.has(word)));
  return slug ? cakeArt(slug) : null;
}

/**
 * @param {object} p
 * @param {"butter" | "blush"} p.room
 * @param {string} p.cake  A cake's slug.
 * @param {string[]} p.title  One entry a line.
 * @param {string | import("../http.js").Html} [p.line]
 * @param {"post" | "story"} [p.format]  How tall it stands on a phone.
 * @param {boolean} [p.wide]  Whether a wide screen gets the landscape room, as a page's main scene does.
 * @param {"h1" | "h2" | "p"} [p.heading]
 * @param {boolean} [p.lazy]
 */
export function scene({ room, cake, title, line, format = "post", wide = true, heading = "h1", lazy = false }) {
  const load = raw(lazy ? 'loading="lazy"' : 'fetchpriority="high"');
  return html`<div class="scene scene--${room} scene--${format} ${wide ? "scene--wide" : ""}">
  <picture class="scene__room">
    ${wide ? html`<source media="(min-width: 641px)" srcset="/assets/art/room-${room}-hero.svg">` : ""}
    <img src="/assets/art/room-${room}-${format}.svg" alt="" ${load}>
  </picture>
  <img class="scene__cake" src="${cakeArt(cake, true)}" width="310" height="326" alt="" ${load}>
  <div class="scene__words">
    <${raw(heading)} class="scene__title">${title.map((t, i) => (i ? html`<br>${t}` : t))}</${raw(heading)}>
    ${line ? html`<p class="scene__line">${line}</p>` : ""}
  </div>
</div>`;
}
