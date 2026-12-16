// @ts-check
// A pop-up as it stands right now: its stored record plus what is sold, what is left and its phase. Every page,
// API answer and alert reads this, so they never disagree about what's left.

import {
  cutoffAt,
  earlyFrom,
  inventory,
  offersPreorders,
  opensAt,
  phaseOf,
  selling,
  usageWithout,
  windowsOf,
} from "../domain/popup.js";
import { usageOf } from "./store.js";

/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").Inventory} Inventory */
/** @typedef {import("../domain/popup.js").Phase} Phase */
/** @typedef {import("../domain/popup.js").Usage} Usage */

/** @typedef {{ popup: Popup, usage: Usage, inv: Inventory, phase: Phase }} Live */

/** @param {D1Database} db @param {Popup} popup @param {Date} now @returns {Promise<Live>} */
export async function liveState(db, popup, now) {
  const usage = await usageOf(db, popup.id, now);
  const inv = inventory(popup, usage);
  return { popup, usage, inv, phase: phaseOf(popup, inv, now) };
}

/**
 * The pop-up as it would stand if these passes let go of their slices.
 * @param {Live} live @param {Parameters<typeof usageWithout>[1]} passes @param {Date} now @returns {Live}
 */
export function liveWithout(live, passes, now) {
  if (!passes.length) return live;
  const usage = usageWithout(live.usage, passes);
  const inv = inventory(live.popup, usage);
  return { popup: live.popup, usage, inv, phase: phaseOf(live.popup, inv, now) };
}

/**
 * What the website shows: the content.js pop-up shape the home page always used, plus the pre-order state.
 * Nothing personal, so it can be cached briefly.
 * @param {Live} live
 */
export function publicView({ popup: p, usage, inv, phase }) {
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
    preorders: offersPreorders(p),
    selling: selling(phase),
    priceSen: p.priceSen,
    perPersonMax: p.perPersonMax,
    opensAt: opensAt(p),
    earlyFrom: earlyFrom(p),
    cutoffAt: cutoffAt(p),
    flavours: inv.flavours.map((f) => ({ slug: f.slug, name: f.name, left: f.preorderable, atTable: f.left })),
    windows: windowsOf(p).map((w) => ({
      ...w,
      left: Math.max(0, p.windowCapacity - (usage.windows.get(w.id) ?? 0)),
    })),
    poolLeft: inv.poolLeft,
    atTable: inv.left,
  };
}

/** @typedef {ReturnType<typeof publicView>} PublicPopup */
