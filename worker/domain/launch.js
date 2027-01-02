// @ts-check
// The run-up to a pop-up: the moments still to come, from its waitlist opening to the doors.

import { cutoffAt, earlyFrom, inviteOnly, offersPreorders } from "./popup.js";

/** @typedef {import("./popup.js").Popup} Popup */
/** @typedef {import("./waitlist.js").Waitlist} Waitlist */
/** @typedef {{ what: string, at: string }} Moment */

/**
 * What is still to come before a published pop-up, soonest first, ending with the pop-up itself.
 * @param {Popup} popup @param {Pick<Waitlist, "opensAt" | "closesAt"> | null} waitlist @param {Date} now
 * @returns {Moment[]}
 */
export function momentsAhead(popup, waitlist, now) {
  /** @type {{ what: string, at: string | null }[]} */
  const moments = [];
  if (waitlist)
    moments.push({ what: "Waitlist opens", at: waitlist.opensAt }, { what: "Waitlist closes", at: waitlist.closesAt });
  if (offersPreorders(popup)) {
    const closes = cutoffAt(popup);
    moments.push(
      { what: inviteOnly(popup) ? "Pre-orders open by invitation" : "Early access opens", at: earlyFrom(popup) },
      { what: "Pre-orders open to everyone", at: inviteOnly(popup) ? null : popup.opensAt },
      // With no cut-off of its own, pre-orders close as the pop-up starts, which the last line already says.
      { what: "Pre-orders close", at: Date.parse(closes) < Date.parse(popup.startsAt) ? closes : null },
    );
  }
  moments.push({ what: "Pop-up starts", at: popup.startsAt });
  return moments
    .flatMap(({ what, at }) => (at && Date.parse(at) > now.getTime() ? [{ what, at }] : []))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
