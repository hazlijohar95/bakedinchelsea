// @ts-check
// A pop-up as it stands at a moment: its stored record plus what is sold, what is left and its phase. Every page, API
// answer and alert reads this, so they never disagree about what's left. popups/live.js reads the record and the sales.

import {
  cutoffAt,
  earlyFrom,
  earlyUntil,
  inventory,
  inviteOnly,
  keptForList,
  leftForOthers,
  offersPreorders,
  opensAt,
  phaseOf,
  selling,
  usageWithout,
  welcomesWalkins,
  windowsOf,
} from "./popup.js";
import { keepAfter, listsTurn, releasedLeft, releasing, toOpen } from "./rounds.js";

/** @typedef {import("./popup.js").Popup} Popup */
/** @typedef {import("./popup.js").Usage} Usage */
/** @typedef {import("./popup.js").Live} Live */
/** @typedef {import("./waitlist.js").PopupWaitlist} PopupWaitlist */

/** A pop-up already read with what it holds, as popupsForList reads them. @param {Popup} popup @param {Usage} usage @param {Date} now @returns {Live} */
export function liveOf(popup, usage, now) {
  const inv = inventory(popup, usage);
  return {
    popup,
    usage,
    inv,
    kept: keptForList(popup, inv, usage, now),
    phase: phaseOf(popup, inv, now),
    listPhase: phaseOf(popup, inv, now, { list: true }),
  };
}

/**
 * The pop-up as it would stand if these passes let go of their slices.
 * @param {Live} live @param {Parameters<typeof usageWithout>[1]} passes @param {Date} now @returns {Live}
 */
export function liveWithout(live, passes, now) {
  if (!passes.length) return live;
  return liveOf(live.popup, usageWithout(live.usage, passes), now);
}

/**
 * What the website shows: the content.js pop-up shape the home page always used, plus the pre-order state.
 * Nothing personal, so it can be cached briefly. Its waitlist only shows until pre-orders open to everyone.
 * @param {Live} live @param {PopupWaitlist | null} waitlist
 */
export function publicView(live, waitlist) {
  const { popup: p, usage, inv, kept, phase, listPhase } = live;
  const forOthers = leftForOthers({ inv, kept });
  const each = (releasing(p) && p.rounds?.each) || 0;
  return {
    id: p.id,
    title: p.title,
    start: p.startsAt,
    end: p.endsAt,
    venue: p.venue,
    area: p.area,
    mapsQuery: p.mapsQuery,
    notes: p.notes,
    partners: p.partners,
    cover: p.cover,
    url: `/popups/${p.id}`,
    phase,
    /** The phase for someone Marina has let in already. See forList. */
    listPhase,
    /** The whole priority list has been told and may choose, and nobody else yet. */
    listOnly: p.listOpen && phase === "upcoming" && listPhase !== "upcoming",
    /** Seen as someone Marina has let in already sees it. */
    asList: false,
    waitlist: phase === "upcoming" || phase === "early" ? waitlist : null,
    preorders: offersPreorders(p),
    /** Whether to say walk-ins are welcome. */
    walkins: welcomesWalkins(p),
    /** Nobody without early access will be able to pre-order. */
    inviteOnly: inviteOnly(p),
    selling: selling(phase),
    priceSen: p.priceSen,
    perPersonMax: p.perPersonMax,
    /** When everyone may pre-order, or null when they never may. */
    opensAt: inviteOnly(p) ? null : opensAt(p),
    /** When people with early access may, and until when it is only them. */
    earlyFrom: earlyFrom(p),
    earlyUntil: earlyUntil(p),
    cutoffAt: cutoffAt(p),
    /** When slices kept for the priority list open to waitlist invitees, if automatic invitations will open some. */
    othersFrom: p.rounds && listsTurn(p) && toOpen(live, keepAfter(live, p.rounds)) ? p.rounds.listUntil : null,
    /** Some of every cake are open to the whole waitlist, by the link in the email about it. */
    released: each > 0,
    /**
     * `forOthers`: what someone off the priority list could take, while slices are kept for the list. `forAll`: what
     * anyone on the waitlist could, of the slices opened to all of it at once.
     */
    flavours: inv.flavours.map((f) => ({
      slug: f.slug,
      name: f.name,
      left: f.preorderable,
      forOthers: Math.min(f.left, forOthers),
      forAll: Math.min(releasedLeft(f, each), forOthers),
      atTable: f.left,
    })),
    windows: windowsOf(p).map((w) => ({
      ...w,
      left: Math.max(0, p.windowCapacity - (usage.windows.get(w.id) ?? 0)),
    })),
    /** Every slice cut for the day, walk-ins' included. */
    slices: p.flavours.reduce((n, f) => n + f.stock, 0),
    poolLeft: inv.poolLeft,
    atTable: inv.left,
  };
}

/** @typedef {ReturnType<typeof publicView>} PublicPopup */

/**
 * Whether nothing can be bought any more, ahead or at the table: all that is left is for pass holders to collect.
 * @param {Pick<PublicPopup, "phase" | "walkins">} v
 */
export const onlyCollecting = (v) => !v.walkins && (v.phase === "closed" || v.phase === "live");

/**
 * The same, as someone Marina has let in already sees it: told on the priority list, or invited from the waitlist to
 * order now. site/js/shop/popup.js and account.js read the counts the same way.
 * @param {PublicPopup} v @returns {PublicPopup}
 */
export const forList = (v) => ({ ...v, phase: v.listPhase, selling: selling(v.listPhase), asList: true });
