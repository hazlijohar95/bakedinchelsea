// @ts-check
// The waitlist's lists of signups, by name, and how many fit a page.

export const PAGE_SIZE = 50;

/** Which signups a list shows. */
export const SHOWS = /** @type {const} */ ({
  all: "All",
  review: "To review",
  shortlist: "Shortlisted",
  referrers: "Referrers",
  scheduled: "Scheduled",
  invited: "Invited",
  bought: "Pre-ordered",
  passed: "Excluded",
});
/** @typedef {keyof typeof SHOWS} Show */
