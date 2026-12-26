// @ts-check
// A drawn room with a cake on its table and a headline on its wall: the site's posters. The files come from
// tools/art/build.mjs, and .scene in site/styles.css puts them together.

import { DRAWN } from "../domain/catalog.js";
import { BUILDS, coloursOf, HOME_WINDOW, INK, LABEL, linen, WINDOWS } from "../domain/rooms.js";
import { html, raw } from "../http.js";

/** A cake's drawing, on its own or beside its main ingredient. @param {string} slug @param {boolean} [table] */
export const cakeArt = (slug, table = false) =>
  `/assets/art/cakes/${DRAWN.includes(slug) ? slug : DRAWN[0]}${table ? "-table" : ""}.svg`;

/** A cake we haven't drawn, still under its cover. */
export const COVERED = "/assets/art/cakes/covered.svg";

/**
 * @param {object} p
 * @param {keyof typeof HOME_WINDOW} p.room
 * @param {string} p.cake  A cake's slug.
 * @param {string[]} p.title  One entry a line.
 * @param {string | import("../http.js").Html} [p.line]
 * @param {"post" | "tall"} [p.format]  On a phone: a fixed shape, or as tall as leaves its button on the screen.
 * @param {boolean} [p.wide]  Whether a wide screen gets the landscape room, as a page's main scene does.
 * @param {"h1" | "h2" | "p"} [p.heading]
 * @param {boolean} [p.lazy]
 * @param {boolean} [p.evening]  Go dark with the phone, on a page that does (`dark` in shell()).
 */
export function scene({
  room,
  cake,
  title,
  line,
  format = "post",
  wide = true,
  heading = "h1",
  lazy = false,
  evening = false,
}) {
  const NIGHT = "(prefers-color-scheme: dark)";
  const load = raw(lazy ? 'loading="lazy"' : 'fetchpriority="high"');
  return html`<div class="scene scene--${room} scene--${format} ${wide ? "scene--wide" : ""}">
  <picture class="scene__room">
    ${evening && wide ? html`<source media="(min-width: 641px) and ${NIGHT}" srcset="/assets/art/room-${room}-hero-evening.svg">` : ""}
    ${wide ? html`<source media="(min-width: 641px)" srcset="/assets/art/room-${room}-hero.svg">` : ""}
    ${evening ? html`<source media="${NIGHT}" srcset="/assets/art/room-${room}-${format}-evening.svg">` : ""}
    <img src="/assets/art/room-${room}-${format}.svg" alt="" ${load}>
  </picture>
  <img class="scene__cake" src="${cakeArt(cake, true)}" width="310" height="326" alt="" ${load}>
  <div class="scene__words">
    <${raw(heading)} class="scene__title">${title.map((t, i) => (i ? html`<br>${t}` : t))}</${raw(heading)}>
    ${line ? html`<p class="scene__line">${line}</p>` : ""}
  </div>
</div>`;
}

/** How far the wood runs past the cake on each side, so it reaches the edge of any screen. */
const FAR = 4000;

/** A shape's colour in a room on the page: site/waitlist.css reads the day's or the evening's. @param {import("../domain/rooms.js").Part} part */
const paint = (part) => `style="fill:var(--room-${part})"`;

/**
 * Both sets of a room's colours, as the style of whatever holds it. With the class `wl-room` the holder's own background
 * is the wall, and everything in the room follows the phone's dark mode.
 * @param {string} cake
 */
export const roomStyle = (cake) =>
  /** @type {const} */ (["day", "evening"])
    .flatMap((time) =>
      Object.entries(coloursOf(BUILDS[cake].room, time)).map(([part, colour]) => `--${time}-${part}:${colour}`),
    )
    .join(";");

/** The cloth carries on past its drawing, so its edge never shows while the room moves. */
const HEM = `<path d="M0 636H314L330 1116H-16Z" ${paint("drop")}/>
<path d="M273.8 636H314L330 1116H298Z" ${paint("turn")}/>
<path d="M273.8 636L298 1116" fill="none" stroke="${INK}" stroke-width="1.5"/>
<path d="M.1 636L-16 1116M313.9 636L330 1116" fill="none" stroke="${INK}" stroke-width="2.4"/>`;

/**
 * A cake's home room as one drawing the page can move. Its holder gives it the wall and its colours (roomStyle), and
 * everything is placed from the cake, which fills the drawing's box. The rest spills out of the box and the page crops it.
 * site/js/shop/waitlist-room.js moves it and builds the cake in `.room__cake`; with `finished` the whole cake is there.
 * @param {string} cake @param {boolean} finished
 */
export function room(cake, finished) {
  const { room: home, tops } = BUILDS[cake];
  const [panes, bars] = WINDOWS[HOME_WINDOW[home]];
  return html`<svg class="room" viewBox="0 64 310 326" width="310" height="326" aria-hidden="true" focusable="false">
  <g class="room__light"><path d="${panes}" ${raw(paint("light"))}/>${bars ? html`<path d="${bars}" fill="none" style="stroke:var(--room-wall)" stroke-width="5"/>` : ""}</g>
  <path class="room__shade" style="fill:var(--room-shade);transform:translateY(${shadeAt(tops[finished ? 7 : 0])}px)" d="M178 400V54Q182 4 228 0Q282 2 293 54V400Z"/>
  <path d="M-${FAR} 268H${FAR}V402H-${FAR}Z" ${raw(paint("top"))}/>
  <path class="room__lit" d="M-810 402L-160 336L120 330L40 364L-40 402Z" ${raw(paint("lit"))}/>
  <path class="room__lit room__lit--near" d="M-1031 402L52 286L120 330L40 364L-40 402Z" ${raw(paint("lit"))}/>
  <path d="M-${FAR} 402H${FAR}V${FAR}H-${FAR}Z" ${raw(paint("front"))}/>
  <path d="M-${FAR} 268H${FAR}M-${FAR} 402H${FAR}" fill="none" stroke="${INK}" stroke-width="2.4"/>
  ${raw(linen(paint))}
  ${raw(HEM)}
  <image class="room__label" href="/assets/brand/logo.svg" x="${LABEL.x}" y="${LABEL.y}" width="${LABEL.width}" height="${LABEL.height}"/>
  <g class="room__cake">${finished ? html`<image href="${cakeArt(cake, true)}" y="64" width="310" height="326"/>` : ""}</g>
</svg>`;
}

/** How far down the cake's shadow on the wall starts, from the cake's top edge. The table hides what is below y 268. @param {number} top */
export const shadeAt = (top) => Math.round((top + (48 * (268 - top)) / 190) * 10) / 10;
