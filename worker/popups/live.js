// @ts-check
// A pop-up as it stands right now: its stored record plus what is sold, what is left and its phase. Every page,
// API answer and alert reads this, so they never disagree about what's left.

import { getPopup, usageOf } from "../db/popups.js";
import {
  cutoffAt,
  earlyFrom,
  inventory,
  keptForList,
  leftForOthers,
  offersPreorders,
  opensAt,
  phaseOf,
  selling,
  usageWithout,
  windowsOf,
} from "../domain/popup.js";

/** @typedef {import("../database.js").Database} Database */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").Inventory} Inventory */
/** @typedef {import("../domain/popup.js").Phase} Phase */
/** @typedef {import("../domain/popup.js").Usage} Usage */

/** @typedef {import("../domain/popup.js").Live} Live */
/** @typedef {import("../domain/waitlist.js").PopupWaitlist} PopupWaitlist */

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

/** @param {Database} db @param {Popup} popup @param {Date} now @returns {Promise<Live>} */
export async function liveState(db, popup, now) {
  return liveOf(popup, await usageOf(db, popup.id, now), now);
}

/**
 * A pop-up and what's left of it, by id. The record and its usage are read at the same time, not one after the other.
 * Null when there's no such pop-up.
 * @param {Database} db @param {string} id @param {Date} now @returns {Promise<Live | null>}
 */
export async function livePopup(db, id, now) {
  const [popup, usage] = await Promise.all([getPopup(db, id), usageOf(db, id, now)]);
  return popup ? liveOf(popup, usage, now) : null;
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
export function publicView({ popup: p, usage, inv, kept, phase, listPhase }, waitlist) {
  const forOthers = leftForOthers({ inv, kept });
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
    selling: selling(phase),
    priceSen: p.priceSen,
    perPersonMax: p.perPersonMax,
    opensAt: opensAt(p),
    earlyFrom: earlyFrom(p),
    cutoffAt: cutoffAt(p),
    /** `forOthers`: what someone off the priority list could take, while slices are kept for the list. */
    flavours: inv.flavours.map((f) => ({
      slug: f.slug,
      name: f.name,
      left: f.preorderable,
      forOthers: Math.min(f.left, forOthers),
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
 * The same, as someone Marina has let in already sees it: told on the priority list, or invited from the waitlist to
 * order now. site/js/shop/popup.js and account.js read the counts the same way.
 * @param {PublicPopup} v @returns {PublicPopup}
 */
export const forList = (v) => ({ ...v, phase: v.listPhase, selling: selling(v.listPhase), asList: true });
