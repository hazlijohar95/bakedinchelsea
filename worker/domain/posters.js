// @ts-check
// The posters a pop-up can use as its cover, drawn in the Paper file on the page "Pop-up No. 2 · launch set". They say
// no date or place, because the pop-up's page does. Each is 4:5 and has its two sizes in site/assets/img, like a photo.

/** `words` is what the poster says: its name in the admin and its alternative text on the page. */
export const POSTERS = [
  { stem: "poster_candle", words: "Our second pop-up." },
  { stem: "poster_no_2", words: "Pop-up No. 2." },
  { stem: "poster_next", words: "Our next pop-up." },
  { stem: "poster_again", words: "We’re popping up again." },
];

/** A cover that is a poster, whose words must not be cropped. @param {string} stem */
export const isPoster = (stem) => stem.startsWith("poster_");

/** What a poster says, or "" for a photo. @param {string} stem */
export const posterWords = (stem) => POSTERS.find((p) => p.stem === stem)?.words ?? "";
