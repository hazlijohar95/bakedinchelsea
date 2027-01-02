// Writes site/assets/email/<photo>.jpg from every studio photo's small webp: the cakes in the email that opens slices to
// the whole waitlist. They are JPEGs because Outlook doesn't show webp. Run it after adding a studio photo; npm test
// fails until you do.
//
//   node tools/email-photos.mjs
//
// Needs magick on the path (brew install imagemagick).

import { execFileSync } from "node:child_process";
import { PHOTOS } from "../worker/admin/shared/photos.js";
import { inEmails } from "../worker/domain/photos.js";

const site = new URL("../site/", import.meta.url).pathname;
for (const stem of PHOTOS.filter(inEmails)) {
  const to = `assets/email/${stem}.jpg`;
  execFileSync("magick", [
    `${site}assets/img/${stem}_s.webp`,
    ...["-strip", "-interlace", "Plane", "-quality", "82"],
    `${site}${to}`,
  ]);
  console.log(`site/${to}`);
}
