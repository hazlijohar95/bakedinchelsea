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
 * @property {string} image  File stem in assets/img. Each photo is 4:5 and needs <stem>.webp (1600×2000) and <stem>_s.webp (640×800).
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

// The site shows the next pop-up, marks it "Open now" while it runs and lists it under Past afterwards.
/** @type {PopUp[]} */
export const POPUPS = [
  {
    id: "popup-01",
    title: "Pop-up №1",
    start: "2026-12-05T15:00:00+08:00",
    end: "2026-12-05T17:00:00+08:00",
    venue: "Paolo Paolo @ The Five",
    area: "Damansara Heights, Kuala Lumpur",
    mapsQuery: "Paolo Paolo The Five Damansara Heights Kuala Lumpur",
    notes: [
      { icon: "slice", text: "Slices only" },
      { icon: "calendar", text: "No pre-orders" },
    ],
    partners: [
      { icon: "coffee", label: "Coffee by", handle: "collective.my", url: "https://www.instagram.com/collective.my" },
      {
        icon: "gelato",
        label: "Gelato by",
        handle: "paolopaologelato",
        url: "https://www.instagram.com/paolopaologelato",
      },
    ],
  },
];

// The lookbook on the home page, in reading order. The layout repeats every six photos: the first is the large frame.
/** @type {Cake[]} */
export const CAKES = [
  { image: "01_december01_editorial", name: "Black Forest", line: "Chocolate, cherries, cream", slug: "black-forest" },
  { image: "12_november17_editorial", name: "Mango & Cream", line: "Fresh mango, soft cream", slug: "mango-cream" },
  { image: "03_december01_editorial", name: "Red Velvet Rose", line: "Strawberries and rose", slug: "red-velvet-rose" },
  { image: "11_november17_editorial", name: "Triple Chocolate", line: "Dark, three ways", slug: "triple-chocolate" },
  {
    image: "02_december01_editorial",
    name: "Vanilla Burnt Meringue",
    line: "Vanilla, torched meringue",
    slug: "vanilla-meringue",
  },
  {
    image: "05_december01_editorial",
    name: "Salted Caramel Popcorn",
    line: "Caramel, popcorn, crunch",
    slug: "caramel-popcorn",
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
