// @ts-check
// What the whole waitlist is offered when some slices of every cake open to all of it at once, as the email pictures it.
// The rules are worker/domain/rounds.js's. No I/O.

import { inEmails, photoOf } from "../domain/photos.js";
import { leftForOthers, slicesText } from "../domain/popup.js";
import { EACH, releasedLeft, releaseSize, releasing } from "../domain/rounds.js";
import { drawingOf } from "../domain/waitlist.js";

/** @typedef {import("../domain/popup.js").Live} Live */
/** @typedef {import("../domain/waitlist.js").Listing} Listing */

/**
 * The cakes with some left, and how many. Until they open it is what would if they did now.
 * @param {Live} live @param {Listing[]} menu
 * @returns {{ cakes: import("./layout.js").Cake[], each: number | null, slices: number }}  `each`: the same number
 *   of every cake, or null when some have fewer.
 */
export function releaseOffer(live, menu) {
  const each = live.popup.rounds?.each ?? EACH;
  const offered = live.inv.flavours.map((f) => ({ f, left: releasedLeft(f, each) })).filter(({ left }) => left > 0);
  const size = releaseSize(live, each);
  const slices = releasing(live.popup) ? Math.min(size, leftForOthers(live)) : size;
  const same = offered.every(({ left }) => left === offered[0].left) && slices === offered.length * offered[0]?.left;
  return {
    cakes: offered.map(({ f, left }) => {
      const photo = photoOf(f, menu);
      return {
        name: f.name,
        detail: slicesText(left),
        photo: photo && inEmails(photo) ? photo : null,
        art: drawingOf(f, menu),
      };
    }),
    each: same ? offered[0].left : null,
    slices,
  };
}
