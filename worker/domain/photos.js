// @ts-check
// Which photo shows a cake: on a pop-up's page, and in the emails that picture them. No I/O.

import { drawingOf, listingOf } from "./waitlist.js";

/** @typedef {import("./waitlist.js").Cake} Cake */
/** @typedef {import("./waitlist.js").Listing} Listing */

/** Photos of the cakes sold only by the slice, which the menu has none of, by their drawing. @type {Record<string, string>} */
const OFF_MENU = { "the-vamp": "the-vamp_studio" };

/**
 * The photo that leads a cake's page on the menu, or null for one we have no photo of.
 * @param {Cake} cake @param {Listing[]} menu @returns {string | null}
 */
export const photoOf = (cake, menu) => listingOf(cake, menu)?.images[0] ?? OFF_MENU[drawingOf(cake, menu)] ?? null;

/** Whether tools/email-photos.mjs has made a photo ready for emails. @param {string} photo */
export const inEmails = (photo) => photo.endsWith("_studio");
