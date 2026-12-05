// @ts-check
// Everything on the site that changes lives in this file. Edit it, run `npm run check`, then `npm run deploy`.
// An empty string hides whatever it belongs to, so the page never shows a blank.

/**
 * @typedef {"slice" | "calendar" | "clock" | "pin" | "coffee" | "gelato"} Icon
 *
 * @typedef {object} Site
 * @property {string} name
 * @property {{ instagram: string, threads: string }} links
 * @property {{ email: string, whatsapp: string }} contact  WhatsApp in international format, digits only: "60123456789".
 * @property {string} orderUrl  When online ordering opens, an "Order a cake" button appears.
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
 * @property {string} image  File stem in assets/img. Each photo needs <stem>.webp (1200px) and <stem>_s.webp (520px).
 * @property {string} name
 * @property {string} price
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
  contact: {
    email: "",
    whatsapp: "",
  },
  orderUrl: "/shop",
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

/** @type {Cake[]} */
export const CAKES = [
  { image: "01_december01", name: "", price: "" },
  { image: "02_december01", name: "", price: "" },
  { image: "03_december01", name: "", price: "" },
  { image: "04_december01", name: "", price: "" },
  { image: "05_december01", name: "", price: "" },
  { image: "06_december01", name: "", price: "" },
  { image: "08_november17", name: "", price: "" },
  { image: "11_november17", name: "", price: "" },
  { image: "12_november17", name: "", price: "" },
  { image: "07_november17", name: "", price: "" },
  { image: "10_november17", name: "", price: "" },
  { image: "18_october27", name: "", price: "" },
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
