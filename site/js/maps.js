// @ts-check
// Where a pop-up's Directions go. The site, the emails and the admin's checks share these.

/** The addresses Google Maps gives a link: the app's Share button, and the browser's address bar in any country. */
const MAPS_LINK =
  /^https:\/\/(?:maps\.app\.goo\.gl\/|goo\.gl\/maps\/|maps\.google\.[a-z.]{2,6}\/|(?:www\.)?google\.[a-z.]{2,6}\/maps(?:[/?]|$))/i;

/** Whether this is a web address rather than the words to search for. @param {string} text */
export const isLink = (text) => /^[a-z][a-z0-9+.-]*:\/\/|^(?:www\.|maps\.app\.goo\.gl)/i.test(text);

/** @param {string} text */
export const isMapsLink = (text) => MAPS_LINK.test(text);

/**
 * The Google Maps page for a pop-up: the link Marina pasted, or a search for what she typed, or for the venue.
 * @param {{ mapsQuery: string, venue: string, area: string }} p
 */
export const mapsUrl = ({ mapsQuery, venue, area }) =>
  isMapsLink(mapsQuery)
    ? mapsQuery
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQuery || `${venue} ${area}`)}`;

/**
 * The same place as a map to show inside a page. A link can't be shown that way, so it looks for the venue instead.
 * @param {{ mapsQuery: string, venue: string, area: string }} p
 */
export const mapEmbedUrl = ({ mapsQuery, venue, area }) =>
  `https://www.google.com/maps?q=${encodeURIComponent(mapsQuery && !isLink(mapsQuery) ? mapsQuery : `${venue} ${area}`)}&output=embed`;
