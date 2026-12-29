// @ts-check
// The venues whose logo we show beside their name, square and in site/assets/venues. A logo is the venue's, so ask them
// before adding one.

const VENUES = [{ name: "Paolo Paolo", logo: "/assets/venues/paolo-paolo.webp" }];

/** The logo for a venue as Marina types it, such as "Paolo Paolo @ The Five", or "" when we have none. @param {string} venue */
export const venueLogo = (venue) =>
  VENUES.find(({ name }) => `${venue.trim().toLowerCase()} `.startsWith(`${name.toLowerCase()} `))?.logo ?? "";
