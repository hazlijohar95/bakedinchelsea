// @ts-check
// Everything on the site that changes lives in this file. Edit it, run `npm run check`, then `npm run deploy`.
// An empty string hides whatever it belongs to, so the page never shows a blank.

/**
 * @typedef {"slice" | "calendar" | "clock" | "pin" | "coffee" | "gelato"} Icon
 *
 * @typedef {object} Site
 * @property {string} name
 * @property {{ instagram: string, threads: string }} links  The footer icons on every page.
 *
 * A pop-up as the home page and the calendar file read it. Pop-ups are managed in the admin and served by
 * GET /api/popups; see docs/popups.md.
 * @typedef {object} PopUp
 * @property {string} id  Stable and unique, used for the calendar file: "popup-02".
 * @property {string} title
 * @property {string} start  ISO time with the Malaysia offset: "2026-12-05T15:00:00+08:00".
 * @property {string} end
 * @property {string} venue
 * @property {string} area
 * @property {string} mapsQuery  What to search on Google Maps for directions.
 * @property {{ icon: Icon, text: string }[]} notes
 * @property {{ icon: Icon, label: string, handle: string, url: string }[]} partners
 *
 * @typedef {object} Cake
 * @property {string} image  File stem in assets/img. Each photo is square and needs <stem>.webp (1200×1200) and <stem>_s.webp (520×520).
 * @property {string} name
 * @property {string} line  A few quiet words under the name.
 * @property {string} slug  The cake's page in the shop: /shop/<slug>.
 *
 * @typedef {object} Press
 * @property {string} outlet
 * @property {string} date
 * @property {string} quote  Keep it short: a single line from the piece.
 * @property {string} url
 */

/** @type {Site} */
export const SITE = {
  name: "Baked in Chelsea",
  links: {
    instagram: "https://www.instagram.com/bakedinchelsea",
    threads: "https://www.threads.com/@marinamalek",
  },
};

// The four cakes on the home page, in order. The shop has the whole menu. `image` is a studio photo in assets/img/,
// and `name` is the cake's name on the menu, so a cake renamed in the admin needs renaming here too.
/** @type {Cake[]} */
export const CAKES = [
  {
    image: "03_december01_studio",
    name: "The Red Velvet Rose",
    line: "Cream cheese and rose petals",
    slug: "red-velvet-rose",
  },
  { image: "12_november17_studio", name: "The Mango", line: "Fresh mango, soft cream", slug: "mango-cream" },
  { image: "08_november17_studio", name: "Black Forest", line: "Chocolate, cherries, cream", slug: "black-forest" },
  {
    image: "10_november17_studio",
    name: "The Geisha",
    line: "Matcha layers, tart berries",
    slug: "pandan-berries",
  },
];

/** @type {Press[]} */
export const PRESS = [
  {
    outlet: "Tatler Dining Malaysia",
    date: "Nov 2026",
    quote: "Baked in Chelsea, a home-baker, is hosting her first pop up",
    url: "https://www.instagram.com/tatlerdiningmy/",
  },
];
