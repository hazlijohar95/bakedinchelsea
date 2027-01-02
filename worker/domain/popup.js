// @ts-check

import { isLink, isMapsLink } from "../../site/js/maps.js";
import {
  cutoffFollowsDate,
  defaultCutoff,
  eveningBefore,
  eventTimes,
  ID,
  MYT_MS,
  mytInstant,
  mytParts,
  newPopupId,
  slugify,
  windowsOf,
} from "../../site/js/popup-rules.js";
import { format, timeRange } from "../../site/js/schedule.js";
import { shortMoment } from "./dates.js";
import { MIN_HOLD_MS } from "./order.js";

export {
  cutoffFollowsDate,
  defaultCutoff,
  eveningBefore,
  ID,
  MYT_MS,
  mytInstant,
  mytParts,
  newPopupId,
  slugify,
  windowsOf,
};
// Pop-ups as data: what Marina stores, and everything derived from it and the clock. No I/O. Stored state is only
// Marina's decisions (draft, published, cancelled) plus stock and passes; the phase and slices left are computed here.

/** @typedef {import("../../site/content.js").Icon} Icon */

/** @typedef {"draft" | "published" | "cancelled"} PopupStatus */

/**
 * @typedef {object} Flavour
 * @property {string} slug  Stable id within the pop-up; order lines refer to it.
 * @property {string} name
 * @property {number} stock  Slices cut.
 *
 * @typedef {object} Partner
 * @property {Icon} icon
 * @property {string} label
 * @property {string} handle
 * @property {string} url
 *
 * @typedef {object} PopupFields  Everything Marina edits.
 * @property {string} title
 * @property {string} venue
 * @property {string} area
 * @property {string} mapsQuery  What to search Google Maps for, or a link from it. "" searches for the venue and area.
 * @property {string} startsAt  ISO instant with the Malaysia offset.
 * @property {string} endsAt
 * @property {{ icon: Icon, text: string }[]} notes
 * @property {Partner[]} partners
 * @property {string} cover  Asset stem in /assets/img, or "".
 * @property {number} priceSen  Per slice.
 * @property {number} perPersonMax  Slices one person may pre-order across all their passes.
 * @property {number} walkinReserve  Slices pre-orders may never take.
 * @property {number} listReserve  Slices only the priority list may take until pre-orders open to everyone.
 * @property {boolean} invitedOnly  Only people Marina lets in may ever pre-order: the priority list, waitlist invitees and passport holders.
 * @property {string | null} opensAt  Pre-orders open, to everyone or with `invitedOnly` to the people let in; null opens them on publish.
 * @property {string | null} cutoffAt  Pre-orders close; null closes them at the start.
 * @property {number} earlyHours  Waitlist invitees, passport holders and the priority list may pre-order this long before opensAt. 0 turns it off. Unused with `invitedOnly`. Someone on the list may from when Marina tells them (see phaseOf).
 * @property {0 | 15 | 20} windowMinutes  0: no collection windows.
 * @property {number} windowCapacity  Passes per window.
 * @property {Flavour[]} flavours
 *
 * @typedef {PopupFields & {
 *   id: string, status: PopupStatus, publishedAt: string | null, cancelledAt: string | null,
 *   changedAt: string | null, revision: number, createdAt: string, updatedAt: string, listOpen: boolean,
 *   invitesOpen: boolean, rounds: import("./rounds.js").Rounds | null
 * }} Popup  `listOpen`: Marina has told the whole priority list, so all of it may pre-order from then on.
 *   `invitesOpen`: she has invited someone from the waitlist to pre-order now, before early access.
 *   `rounds`: she has started its automatic invitations.
 *
 * @typedef {object} Usage  What passes and the tally already hold, from the store.
 * @property {Map<string, { held: number, tally: number, released: number }>} flavours  Per flavour slug. `released`:
 *   those held that came from the slices opened to the whole waitlist at once.
 * @property {number} held  Slices on passes that hold stock.
 * @property {number} listHeld  Those of them on passes that used a place on the priority list.
 * @property {number} passes  Passes that hold stock, paid or within their hold.
 * @property {Map<string, number>} windows  Holding passes per window id.
 */

export const ICONS = /** @type {const} */ (["slice", "calendar", "clock", "pin", "coffee", "gelato"]);
/** The longest Google Maps search or link a pop-up keeps. */
export const MAPS_MAX = 1000;
export const WINDOW_LENGTHS = /** @type {const} */ ([0, 15, 20]);
export const STAMPS_FOR_REWARD = 5;
/**
 * Unpaid pop-up checkouts one network may hold at once in the general sale. A phone company puts many customers behind
 * one address, and a sale brings them all in the same minute, so it is well above a household's. A checkout that uses a
 * place on the priority list or an invitation isn't counted: each place holds only one.
 */
export const OPEN_PASSES_PER_CLIENT = 12;
/** How long a checkout nobody paid for still counts, at half, towards what its network may hold. */
export const LAPSED_COUNTS_MS = 2 * 60 * 60_000;
/**
 * Slices one network may hold on unpaid checkouts at a pop-up: a third of those for pre-order, and always enough for
 * one person. Without it, twelve checkouts nobody pays for could empty a small pop-up, over and over.
 * @param {Pick<PopupFields, "flavours" | "walkinReserve" | "perPersonMax">} p
 */
export const unpaidSlicesMax = (p) =>
  Math.max(p.perPersonMax, Math.ceil((p.flavours.reduce((n, f) => n + f.stock, 0) - p.walkinReserve) / 3));
/** A pass can be handed over from this long before the start until this long after the end. */
export const DOOR_GRACE_MS = 2 * 60 * 60_000;

// Policy shown at purchase, on the pass and in emails, one place to change each. Customers read these word for word, so
// keep notes to Marina out of the text. Marina still has to confirm the no-show rule and the refund after a change; the
// days a refund takes are the refunds page's (site/refunds/index.html).
export const NO_SHOW_POLICY = "Passes not collected by the end of the pop-up aren’t refunded.";
export const BEARER_NOTE = "Anyone presenting this pass can collect. To send someone else, forward them the link.";
export const REFUND_TIMING = "The money usually reaches you within 7 to 14 days, depending on your bank.";
export const REFUND_ON_CHANGE = "If the new details don't work for you, reply to this email and we'll refund you.";

/** @param {string} value @returns {value is Icon} */
export const isIcon = (value) => /** @type {readonly string[]} */ (ICONS).includes(value);

/** @param {string} iso */
const ms = (iso) => Date.parse(iso);
const HOUR_MS = 60 * 60_000;

/** When pre-orders open to everyone: Marina's time, or the moment she published. Null when they never do. @param {Popup} p */
export const opensAt = (p) => (p.invitedOnly ? null : (p.opensAt ?? p.publishedAt));

/** Whether two pop-ups are on at the same moment. One ending as the other starts doesn't count.
 * @param {Pick<PopupFields, "startsAt" | "endsAt">} a @param {Pick<PopupFields, "startsAt" | "endsAt">} b */
export const overlaps = (a, b) => ms(a.startsAt) < ms(b.endsAt) && ms(b.startsAt) < ms(a.endsAt);

/** When pre-orders close: the cut-off, never later than the start. @param {Pick<PopupFields, "cutoffAt" | "startsAt">} p */
export const cutoffAt = (p) =>
  p.cutoffAt && ms(p.cutoffAt) < ms(p.startsAt) ? p.cutoffAt : new Date(ms(p.startsAt)).toISOString();

/** When early access starts, or null when it doesn't apply. By invitation only, that is when pre-orders open. @param {Popup} p */
export function earlyFrom(p) {
  if (p.invitedOnly) {
    const from = p.opensAt ?? p.publishedAt;
    return from && offersPreorders(p) ? new Date(ms(from)).toISOString() : null;
  }
  if (!p.opensAt || p.earlyHours <= 0) return null;
  return new Date(ms(p.opensAt) - p.earlyHours * HOUR_MS).toISOString();
}

/** When early access ends: as pre-orders open to everyone, or when they close if they never do. @param {Popup} p */
export const earlyUntil = (p) => opensAt(p) ?? cutoffAt(p);

/**
 * Whether only people with early access can ever pre-order, so nothing may promise a sale to everyone: Marina said so,
 * or pre-orders close as they would open to everyone, with no time left to pay. The second is how it was done before
 * there was a setting.
 * @param {Popup} p
 */
export const inviteOnly = (p) =>
  offersPreorders(p) &&
  (p.invitedOnly || (earlyFrom(p) !== null && ms(cutoffAt(p)) - ms(opensAt(p) ?? p.startsAt) < MIN_HOLD_MS));

/** Why invited people would have no time to order, or null. A checkout is refused without time left to pay. */
export const tooShort = (/** @type {string} */ opensAt, /** @type {string} */ closesAt) =>
  ms(closesAt) - ms(opensAt) < MIN_HOLD_MS
    ? `Invited customers need at least ${MIN_HOLD_MS / 60_000} minutes to order before pre-orders close.`
    : null;

/** The longest early access can be, in hours: 60 days. */
export const EARLY_HOURS_MAX = 60 * 24;

/** Who can order before a pop-up opens to everyone, if it ever does, and from when. @typedef {{ invitedOnly: boolean, from: string }} EarlyNow */

/** The early access a published pop-up has now, for accessKept. @param {Popup} p @returns {EarlyNow | null} */
export function earlyNow(p) {
  const from = p.status === "published" ? earlyFrom(p) : null;
  return from ? { invitedOnly: p.invitedOnly, from } : null;
}

/**
 * The ordering times to store when Marina changes who can order. Whoever could order early already still can: opened to
 * everyone at a later time, early access runs from when it was by invitation until then; made by invitation only, it
 * stays open rather than waiting for the time it would have opened to everyone.
 * @param {EarlyNow | null} before @param {Pick<PopupFields, "invitedOnly" | "opensAt" | "earlyHours">} next @param {Date} now
 * @returns {Pick<PopupFields, "opensAt" | "earlyHours">}
 */
export function accessKept(before, { invitedOnly, opensAt, earlyHours }, now) {
  const t = now.getTime();
  if (!before || before.invitedOnly === invitedOnly || ms(before.from) > t || !opensAt || ms(opensAt) <= t)
    return { opensAt, earlyHours };
  if (invitedOnly) return { opensAt: asMyt(before.from), earlyHours };
  const since = Math.ceil((ms(opensAt) - ms(before.from)) / HOUR_MS);
  return { opensAt, earlyHours: Math.min(EARLY_HOURS_MAX, Math.max(earlyHours, since)) };
}

/**
 * Whether anyone can order, or could until it sold out, so there are pre-orders to end. Before early access opens, only
 * people Marina has let in already can.
 * @param {Pick<Live, "popup" | "phase">} live
 */
export const ordering = ({ popup, phase }) =>
  selling(phase) || phase === "sold_out" || (phase === "upcoming" && (popup.listOpen || popup.invitesOpen));

/**
 * The ordering times of a pop-up whose pre-orders end now. One that hadn't opened to everyone yet never will: it becomes
 * by invitation only, so closing later again lets in the people already invited and nobody else.
 * @param {Popup} p @param {Date} now @returns {Pick<PopupFields, "invitedOnly" | "opensAt" | "cutoffAt">}
 */
export function endedNow(p, now) {
  const end = asMyt(now.toISOString());
  const opens = opensAt(p);
  const invitedOnly = opens === null || now.getTime() < ms(opens);
  const from = invitedOnly && !p.invitedOnly ? earlyFrom(p) : p.opensAt;
  // A time too close to the end would have the next save of the pop-up refused.
  const keep = from && (invitedOnly ? !tooShort(from, end) : ms(from) < ms(end));
  return { invitedOnly, opensAt: keep ? asMyt(from) : null, cutoffAt: end };
}

/** The Malaysia date the pop-up starts on: its collection day. @param {Pick<Popup, "startsAt">} p */
export const eventDate = (p) => new Date(ms(p.startsAt) + MYT_MS).toISOString().slice(0, 10);

/**
 * @typedef {object} FlavourLeft
 * @property {string} slug
 * @property {string} name
 * @property {number} stock
 * @property {number} held
 * @property {number} tally
 * @property {number} released  Of those held, from the slices opened to the whole waitlist at once (domain/rounds.js).
 * @property {number} left  Physically uncommitted: stock minus passes minus the tally. Never below 0 by construction.
 * @property {number} preorderable  What a pre-order could take now: left, capped by the pre-order pool.
 *
 * @typedef {object} Inventory
 * @property {FlavourLeft[]} flavours
 * @property {number} stock
 * @property {number} poolLeft  Slices pre-orders may still take.
 * @property {number} left  Uncommitted slices of any flavour: what walk-ins can still buy.
 */

/** @param {Popup} p @param {Usage} usage @returns {Inventory} */
export function inventory(p, usage) {
  const stock = p.flavours.reduce((n, f) => n + f.stock, 0);
  const poolLeft = Math.max(0, stock - p.walkinReserve - usage.held);
  const flavours = p.flavours.map((f) => {
    const use = usage.flavours.get(f.slug) ?? { held: 0, tally: 0, released: 0 };
    const left = Math.max(0, f.stock - use.held - use.tally);
    return { slug: f.slug, name: f.name, stock: f.stock, ...use, left, preorderable: 0 };
  });
  for (const f of flavours) f.preorderable = Math.min(f.left, poolLeft);
  return { flavours, stock, poolLeft, left: flavours.reduce((n, f) => n + f.left, 0) };
}

/**
 * Slices still kept for the priority list, which nobody else may take: the reserve less what the list has. None once
 * pre-orders open to everyone, so what the list leaves is never wasted, and none without early access to use them in.
 * By invitation only they stay kept until pre-orders close, unless Marina keeps fewer.
 * @param {Popup} p @param {Inventory} inv @param {Usage} usage @param {Date} now
 */
export function keptForList(p, inv, usage, now) {
  if (!earlyFrom(p) || now.getTime() >= ms(earlyUntil(p))) return 0;
  return Math.min(inv.poolLeft, Math.max(0, p.listReserve - usage.listHeld));
}

/** What someone off the priority list could still pre-order. @param {Pick<Live, "inv" | "kept">} live */
export const leftForOthers = ({ inv, kept }) => inv.poolLeft - kept;

/**
 * What passes and the tally would hold without these passes: a buyer's own unpaid checkout, which a new checkout
 * replaces, so the new one is judged as if the old one had already let go.
 * @param {Usage} usage
 * @param {{ lines: { slug: string, qty: number }[], slices: number, windowId: string, releasedTo: string | null }[]} passes
 * @returns {Usage}
 */
export function usageWithout(usage, passes) {
  const flavours = new Map(Array.from(usage.flavours, ([slug, use]) => [slug, { ...use }]));
  const windows = new Map(usage.windows);
  let held = usage.held;
  let count = usage.passes;
  for (const pass of passes) {
    for (const line of pass.lines) {
      const use = flavours.get(line.slug);
      if (!use) continue;
      use.held = Math.max(0, use.held - line.qty);
      if (pass.releasedTo) use.released = Math.max(0, use.released - line.qty);
    }
    windows.set(pass.windowId, Math.max(0, (windows.get(pass.windowId) ?? 0) - 1));
    held = Math.max(0, held - pass.slices);
    count = Math.max(0, count - 1);
  }
  return { flavours, held, listHeld: Math.min(held, usage.listHeld), passes: count, windows };
}

/**
 * @typedef {"draft" | "upcoming" | "early" | "open" | "sold_out" | "closed" | "live" | "done" | "cancelled"} Phase
 */

/**
 * A pop-up as it stands right now: its record, what is held, what is left, how much of that is `kept` for the priority
 * list (see keptForList), and its phase, for everyone and for someone Marina has let in already. popups/live.js builds it.
 * @typedef {{ popup: Popup, usage: Usage, inv: Inventory, kept: number, phase: Phase, listPhase: Phase }} Live
 */

/**
 * Where the pop-up stands now. Only draft and cancelled are stored; the rest follows from the clock and the stock.
 * `list`: as it stands for someone Marina has let in already, whose early access starts there and then, without waiting
 * for everyone else's. On the priority list that is `listOpen`, or for one person db/priority.js's STARTED; for someone
 * from the waitlist it is their invitation's `opened_at`.
 * @param {Popup} p @param {Inventory} inv @param {Date} now @param {{ list?: boolean }} [who]
 * @returns {Phase}
 */
export function phaseOf(p, inv, now, { list = false } = {}) {
  if (p.status === "draft") return "draft";
  if (p.status === "cancelled") return "cancelled";
  const t = now.getTime();
  if (t >= ms(p.endsAt)) return "done";
  if (t >= ms(p.startsAt)) return "live";
  if (!offersPreorders(p)) return "upcoming";
  if (t >= ms(cutoffAt(p))) return "closed";
  const opens = opensAt(p);
  const early = earlyFrom(p);
  const waiting = p.invitedOnly || (opens && t < ms(opens));
  if (waiting && !(early && (t >= ms(early) || list))) return "upcoming";
  // Early access can take every slice, and then nothing is left to open to everyone.
  if (inv.flavours.every((f) => f.preorderable === 0)) return "sold_out";
  return waiting ? "early" : "open";
}

/** A pop-up with no flavours, or with every slice kept for walk-ins, takes no pre-orders. @param {PopupFields} p */
export const offersPreorders = (p) => p.flavours.reduce((n, f) => n + f.stock, 0) - p.walkinReserve > 0;

/**
 * Whether the website and emails may say walk-ins are welcome: only when Marina keeps slices for them, or sells nothing
 * ahead. With no reserve, pre-orders can take every slice, so nobody is told to turn up for one. @param {PopupFields} p
 */
export const welcomesWalkins = (p) => p.walkinReserve > 0 || !offersPreorders(p);

/** What follows "Pre-orders are closed." and the like. @param {boolean} walkins  See welcomesWalkins. */
export const walkinsToo = (walkins) => (walkins ? " Walk-ins are welcome while slices last." : "");

/**
 * The last call goes in the last hours of early access, to whoever was told at least a few hours before: the priority
 * list and waitlist invitees alike.
 */
export const LAST_CALL_MS = 12 * 60 * 60_000;
export const LAST_CALL_AGE_MS = 3 * 60 * 60_000;

/** Whether a pop-up's early access is in its last hours. @param {Popup} p @param {Date} now */
export const lastHours = (p, now) => ms(earlyUntil(p)) - now.getTime() <= LAST_CALL_MS;

/** Pre-orders are being taken, by anyone or by passport holders. @param {Phase} phase */
export const selling = (phase) => phase === "open" || phase === "early";

/**
 * The key a person is matched on for limits and the passport: lower case, no "+tag", and no dots for Gmail, which
 * ignores them. So "Aisha.R+popup@Gmail.com" and "aishar@gmail.com" are the same person.
 * @param {string} email
 */
export function emailKey(email) {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  const base = local.split("+")[0];
  const gmail = domain === "gmail.com" || domain === "googlemail.com";
  return `${gmail ? base.replaceAll(".", "") : base}@${gmail ? "gmail.com" : domain}`;
}

/**
 * An address without its "+tag": the mailbox that key belongs to, wherever the tag would have sent it.
 * @param {string} email
 */
export function mailbox(email) {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  return `${local.split("+")[0]}@${domain}`;
}

/**
 * The pop-up passport: a stamp per pop-up collected, and an early-access pass for every five.
 * @param {number} stamps @param {number} used  Early-access passes already bought.
 */
export function passport(stamps, used) {
  const earned = Math.floor(stamps / STAMPS_FOR_REWARD);
  return {
    stamps,
    /** Stamps on the current card, 0 to 4, after the full cards. */
    onCard: stamps % STAMPS_FOR_REWARD,
    toNext: STAMPS_FOR_REWARD - (stamps % STAMPS_FOR_REWARD),
    rewards: Math.max(0, earned - used),
  };
}

/**
 * The fields of a published pop-up that its pass holders were told, so a change to any of them sends a notice.
 * @param {PopupFields} a @param {PopupFields} b
 */
export const scheduleChanged = (a, b) =>
  a.startsAt !== b.startsAt ||
  a.endsAt !== b.endsAt ||
  a.venue !== b.venue ||
  a.area !== b.area ||
  a.mapsQuery !== b.mapsQuery;

/**
 * Why an edit can't be saved, and the field to say it beside, or null when it can. `field` is a form field's name, or
 * "flavour:<slug>" for a flavour's row. Sold slices and passes can't be edited away, and a flavour with slices sold
 * keeps its name: the passes say what they bought.
 * @param {Popup} current @param {PopupFields} next @param {Usage} usage
 * @returns {{ error: string, field: string } | null}
 */
export function editProblem(current, next, usage) {
  for (const [slug, use] of usage.flavours) {
    const used = use.held + use.tally;
    if (used === 0) continue;
    const name = current.flavours.find((f) => f.slug === slug)?.name ?? slug;
    const kept = next.flavours.find((f) => f.slug === slug);
    const field = `flavour:${slug}`;
    const sold = `${used} slice${used === 1 ? " is" : "s are"} already sold or held`;
    if (!kept) return { error: `${name} can't be removed: ${sold}.`, field };
    if (kept.name !== name)
      return { error: `${name} can't be renamed: ${sold}. Add ${kept.name} as a new flavour instead.`, field };
    if (kept.stock < used)
      return {
        error: `${name} stock can't be less than ${used}: ${sold}.`,
        field,
      };
  }
  const stock = next.flavours.reduce((n, f) => n + f.stock, 0);
  if (stock - next.walkinReserve < usage.held)
    return {
      error: `Total stock minus the walk-in reserve can't be less than the ${usage.held} slices already pre-ordered.`,
      field: "walkinReserve",
    };
  const others = usage.held - usage.listHeld;
  // Only when she keeps more: once the list's slices open to everyone, others may hold them, and that mustn't stop a save.
  if (next.listReserve > current.listReserve && stock - next.walkinReserve - next.listReserve < others)
    return {
      error: `The priority list reserve can't exceed ${Math.max(0, stock - next.walkinReserve - others)}: other customers already hold ${slicesText(others)}.`,
      field: "listReserve",
    };
  if (usage.passes > 0 && next.windowMinutes !== current.windowMinutes)
    return {
      error: "Collection windows can't be changed once passes are sold.",
      field: "windowMinutes",
    };
  const kept = new Set(windowsOf(next).map((w) => w.id));
  for (const [id, count] of usage.windows) {
    if (count > 0 && id !== "any" && !kept.has(id))
      return {
        error: `This change removes a collection window with ${count} booked pass${count === 1 ? "" : "es"}.`,
        field: "end",
      };
    if (count > next.windowCapacity && id !== "any")
      return {
        error: `Passes per window can't be less than ${count}: a window already has that many booked.`,
        field: "windowCapacity",
      };
  }
  return null;
}

// ---- Parsing what Marina types ----

/** @param {string} iso  Re-express an instant with the Malaysia offset. */
export const asMyt = (iso) => {
  const { date, time } = mytParts(iso);
  return `${date}T${time}:00+08:00`;
};

/**
 * @typedef {(key: string) => string} Read  A form field, trimmed; "" when missing.
 * @typedef {(key: string) => string[]} ReadAll
 */

/**
 * Parse the admin form into fields. Times are Malaysia wall-clock. An end time at or before the start time means the
 * pop-up runs past midnight. Returns field errors keyed by input name.
 * @param {Read} read @param {ReadAll} readAll
 * @returns {{ ok: true, value: PopupFields } | { ok: false, errors: Record<string, string> }}
 */
export function parsePopupForm(read, readAll) {
  /** @type {Record<string, string>} */
  const errors = {};
  const text = (/** @type {string} */ key, /** @type {number} */ max, ifEmpty = "") => {
    const v = read(key).slice(0, max);
    if (ifEmpty && !v) errors[key] = ifEmpty;
    return v;
  };
  const whole = (/** @type {string} */ key, /** @type {number} */ min, /** @type {number} */ max) => {
    const raw = read(key);
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < min || n > max) {
      errors[key] = `Enter a whole number from ${min} to ${max}.`;
      return min;
    }
    return n;
  };
  const title = text("title", 80, "Enter a title.");
  const venue = text("venue", 120, "Enter a venue.");
  const area = text("area", 120, "Enter an area.");
  const place = read("mapsQuery");
  const mapsQuery = isMapsLink(`https://${place}`) ? `https://${place}` : place;
  // Cut short, a link opens the wrong place, so a long one is refused instead.
  if (mapsQuery.length > MAPS_MAX) errors.mapsQuery = "Link too long. In Google Maps, use Share, then Copy link.";
  else if (isLink(mapsQuery) && !isMapsLink(mapsQuery)) errors.mapsQuery = "Enter a Google Maps link or a place name.";
  const { startsAt, endsAt } = eventTimes(read("date"), read("start"), read("end"));
  if (!startsAt) errors.start = "Select a date and start time.";
  if (!endsAt) errors.end = "Select an end time.";
  if (startsAt && endsAt && ms(endsAt) - ms(startsAt) > 16 * 60 * 60_000)
    errors.end = "Duration can't exceed 16 hours.";

  const price = read("price").replace(/rm|,|\s/gi, "");
  const priceSen = /^\d+(\.\d{1,2})?$/.test(price) ? Math.round(Number(price) * 100) : 0;
  if (priceSen < 100 || priceSen > 100_000) errors.price = "Enter a price from RM1 to RM1,000.";
  const perPersonMax = whole("perPersonMax", 1, 20);
  const walkinReserve = whole("walkinReserve", 0, 2000);
  const listReserve = whole("listReserve", 0, 2000);
  const invitedOnly = read("access") === "invited";
  const earlyHours = whole("earlyHours", 0, EARLY_HOURS_MAX);
  // By invitation only it is neither used nor shown, so what was left there can't stop a save.
  if (invitedOnly) delete errors.earlyHours;
  const windowRaw = Number(read("windowMinutes"));
  const windowMinutes = /** @type {0 | 15 | 20} */ (
    /** @type {readonly number[]} */ (WINDOW_LENGTHS).includes(windowRaw) ? windowRaw : 0
  );
  const windowCapacity = windowMinutes ? whole("windowCapacity", 1, 500) : 0;

  const opensAt = read("opensDate") || read("opensTime") ? mytInstant(read("opensDate"), read("opensTime")) : null;
  if ((read("opensDate") || read("opensTime")) && !opensAt)
    errors.opens = "Select a date and time, or leave both blank.";
  const cutoffAt = read("cutoffDate") || read("cutoffTime") ? mytInstant(read("cutoffDate"), read("cutoffTime")) : null;
  if ((read("cutoffDate") || read("cutoffTime")) && !cutoffAt)
    errors.cutoff = "Select a date and time, or leave both blank.";
  if (startsAt && cutoffAt && ms(cutoffAt) > ms(startsAt))
    errors.cutoff = "Pre-orders must close before the pop-up starts.";
  if (opensAt && (cutoffAt ?? startsAt) && ms(opensAt) >= ms(cutoffAt ?? startsAt ?? opensAt))
    errors.opens = "Pre-orders must open before they close.";
  else if (invitedOnly && opensAt && (cutoffAt ?? startsAt)) {
    const short = tooShort(opensAt, cutoffAt ?? startsAt ?? opensAt);
    if (short) errors.opens = short;
  }

  const names = readAll("flavourName");
  const slugs = readAll("flavourSlug");
  const stocks = readAll("flavourStock");
  /** @type {Flavour[]} */
  const flavours = [];
  names.forEach((rawName, i) => {
    const name = rawName.trim().slice(0, 60);
    const stockRaw = (stocks[i] ?? "").trim();
    if (!name && !stockRaw) return;
    const slug = (slugs[i] ?? "").trim() || slugify(name);
    const stock = Number(stockRaw);
    const row = `flavour-${i}`;
    if (!name || !slug) errors[row] = "Enter a flavour name.";
    else if (!/^\d+$/.test(stockRaw) || stock > 2000) errors[row] = `${name}: stock must be a whole number up to 2000.`;
    else if (flavours.some((f) => f.slug === slug)) errors[row] = `${name} is listed twice.`;
    else flavours.push({ slug, name, stock });
  });
  const stock = flavours.reduce((n, f) => n + f.stock, 0);
  if (!errors.walkinReserve && !Object.keys(errors).some((k) => k.startsWith("flavour-"))) {
    if (walkinReserve > stock) errors.walkinReserve = "The walk-in reserve can't exceed total stock.";
    else if (!errors.listReserve && listReserve > stock - walkinReserve)
      errors.listReserve = `The priority list reserve can't exceed the ${slicesText(stock - walkinReserve)} available for pre-order.`;
  }

  /** @type {{ icon: Icon, text: string }[]} */
  const notes = [];
  readAll("noteText").forEach((t, i) => {
    const icon = readAll("noteIcon")[i] ?? "slice";
    if (t.trim()) notes.push({ icon: isIcon(icon) ? icon : "slice", text: t.trim().slice(0, 80) });
  });
  /** @type {Partner[]} */
  const partners = [];
  readAll("partnerHandle").forEach((h, i) => {
    const handle = h.trim().replace(/^@/, "").slice(0, 40);
    if (!handle) return;
    const icon = readAll("partnerIcon")[i] ?? "coffee";
    const typed = (readAll("partnerUrl")[i] ?? "").trim();
    // "kopibar.my" is how people write a link; the page needs it whole.
    const url = typed && !/^[a-z][a-z0-9+.-]*:/i.test(typed) ? `https://${typed.replace(/^\/+/, "")}` : typed;
    if (url && !/^https:\/\/[^\s"<>]+$/.test(url)) {
      errors.partners = `@${handle}: the link must start with https://`;
      return;
    }
    partners.push({
      icon: isIcon(icon) ? icon : "coffee",
      label: (readAll("partnerLabel")[i] ?? "").trim().slice(0, 30) || "With",
      handle,
      url: url || `https://www.instagram.com/${encodeURIComponent(handle)}`,
    });
  });
  const cover = read("cover");
  if (cover && !/^[A-Za-z0-9_-]{1,80}$/.test(cover)) errors.cover = "Select a photo from the list.";

  if (Object.keys(errors).length || !startsAt || !endsAt) return { ok: false, errors };
  return {
    ok: true,
    value: {
      title,
      venue,
      area,
      mapsQuery,
      startsAt,
      endsAt,
      notes,
      partners,
      cover,
      priceSen,
      perPersonMax,
      walkinReserve,
      listReserve,
      invitedOnly,
      opensAt,
      cutoffAt,
      earlyHours,
      windowMinutes,
      windowCapacity,
      flavours,
    },
  };
}

// ---- A buyer's pre-order ----

/**
 * @typedef {object} PreorderLine
 * @property {string} slug
 * @property {string} name
 * @property {number} qty
 *
 * @typedef {object} Preorder
 * @property {PreorderLine[]} lines
 * @property {number} slices
 * @property {string} windowId  "any" when the pop-up has no windows.
 */

/**
 * Check a buyer's flavour picks against the pop-up's menu and limit. Stock is checked again, atomically, on insert.
 * @param {unknown} rawLines @param {unknown} rawWindow @param {Popup} p
 * @returns {{ ok: true, value: Preorder } | { ok: false, error: string }}
 */
export function parsePreorder(rawLines, rawWindow, p) {
  if (!Array.isArray(rawLines)) return { ok: false, error: "Select at least one slice." };
  /** @type {PreorderLine[]} */
  const lines = [];
  for (const raw of rawLines.slice(0, 20)) {
    const line = raw !== null && typeof raw === "object" ? /** @type {Record<string, unknown>} */ (raw) : {};
    const flavour = p.flavours.find((f) => f.slug === line.slug);
    const qty = line.qty;
    if (!flavour) return { ok: false, error: "A selected flavour is no longer available. Refresh the page." };
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 0 || qty > p.perPersonMax)
      return { ok: false, error: `Select up to ${p.perPersonMax} slices.` };
    if (qty === 0) continue;
    if (lines.some((l) => l.slug === flavour.slug)) return { ok: false, error: `${flavour.name} is listed twice.` };
    lines.push({ slug: flavour.slug, name: flavour.name, qty });
  }
  const slices = lines.reduce((n, l) => n + l.qty, 0);
  if (slices === 0) return { ok: false, error: "Select at least one slice." };
  if (slices > p.perPersonMax) return { ok: false, error: `The limit is ${p.perPersonMax} slices per person.` };
  const windows = windowsOf(p);
  const windowId = windows.length ? (typeof rawWindow === "string" ? rawWindow : "") : "any";
  if (windows.length && !windows.some((w) => w.id === windowId))
    return { ok: false, error: "Select a collection time." };
  return { ok: true, value: { lines, slices, windowId } };
}

/** "1 slice", "3 slices". @param {number} n */
export const slicesText = (n) => `${n} ${sliceWord(n)}`;
/** "slice" or "slices", for how many one person may have as well as how many there are. @param {number} n */
export const sliceWord = (n) => (n === 1 ? "slice" : "slices");

/** What someone hears whose slices are all on a checkout they haven't paid for, which this browser can't replace. */
export const OPEN_ALREADY =
  "You already have an open checkout for this pop-up. Complete payment, or wait for it to expire before ordering again.";

/** What someone off the priority list hears once only its slices are left. */
export const LIST_ONLY = "Remaining slices are reserved for the priority list.";

/**
 * Why this pre-order can't be placed right now, or null if it fits. The store re-checks the same rules atomically;
 * this only finds the words.
 * @param {Popup} p @param {Pick<Live, "inv" | "usage" | "kept">} live @param {Preorder} order
 * @param {{ slices: number, unpaid: boolean }} person  Slices already on this person's passes for the pop-up, and
 *   whether a checkout they haven't paid for holds some of them.
 * @param {{ onList: boolean, each: number | null }} way  `onList`: the pass would use a place on the priority list, so the
 *   slices kept for the list are open to it. `each`: it would come from the slices opened to the whole waitlist at once,
 *   so many of every flavour.
 */
export function preorderProblem(p, { inv, usage, kept }, order, person, { onList, each }) {
  if (person.slices + order.slices > p.perPersonMax) {
    if (person.unpaid) return OPEN_ALREADY;
    const more = Math.max(0, p.perPersonMax - person.slices);
    return more === 0
      ? `You’ve reached the limit per person for this pop-up (${slicesText(person.slices)}).`
      : `You already have ${slicesText(person.slices)} for this pop-up. You can add up to ${more} more.`;
  }
  if (order.windowId !== "any" && (usage.windows.get(order.windowId) ?? 0) >= p.windowCapacity)
    return "This collection time is now full. Select another.";
  for (const line of order.lines) {
    const f = inv.flavours.find((x) => x.slug === line.slug);
    if (!f || f.left < line.qty)
      return !f || f.left === 0
        ? `${line.name} is sold out. Select another flavour.`
        : `Only ${slicesText(f.left)} of ${line.name} available. Reduce the quantity.`;
    if (each !== null && f.released + line.qty > each)
      return f.released >= each
        ? `${line.name} has just gone. Select another flavour.`
        : `Only ${slicesText(each - f.released)} of ${line.name} available. Reduce the quantity.`;
  }
  if (inv.poolLeft < order.slices)
    return inv.poolLeft === 0
      ? `Pre-orders are sold out.${walkinsToo(welcomesWalkins(p))}`
      : `Only ${slicesText(inv.poolLeft)} available to pre-order. Reduce the quantity.`;
  const forOthers = leftForOthers({ inv, kept });
  if (!onList && forOthers < order.slices)
    return forOthers === 0
      ? `${LIST_ONLY}${inviteOnly(p) ? "" : ` Unsold slices open to everyone ${shortMoment(opensAt(p) ?? p.startsAt)}.`}`
      : `Only ${slicesText(forOthers)} available. The rest are reserved for the priority list. Reduce the quantity.`;
  return null;
}

/** Where a pass stands for whoever holds it. @typedef {"pay" | "lapsed" | "ready" | "collected" | "missed" | "cancelled"} PassStage */

/**
 * @param {{ status: import("./order.js").Status, holdUntil: string | null }} pass
 * @param {Pick<Popup, "status" | "endsAt">} popup @param {Date} now @returns {PassStage}
 */
export function passStage(pass, popup, now) {
  if (pass.status === "collected") return "collected";
  if (pass.status === "cancelled" || popup.status === "cancelled") return "cancelled";
  if (pass.status === "pending_payment")
    return pass.holdUntil && Date.parse(pass.holdUntil) > now.getTime() ? "pay" : "lapsed";
  if (pass.status === "expired") return "lapsed";
  if (now.getTime() > Date.parse(popup.endsAt) + DOOR_GRACE_MS) return "missed";
  return "ready";
}

// ---- In words ----

/** "3–5pm". @param {string} startsAt @param {string} endsAt */
const hours = (startsAt, endsAt) => timeRange({ startAt: new Date(startsAt), endAt: new Date(endsAt) });

/** "Saturday 9 January, 3–5pm". @param {Pick<Popup, "startsAt" | "endsAt">} p */
export function whenText(p) {
  const start = new Date(p.startsAt);
  const day = `${format.weekday.format(start)} ${format.dayOfMonth.format(start)} ${format.month.format(start)}`;
  return `${day}, ${hours(p.startsAt, p.endsAt)}`;
}

/** The pass's collection window as text, or null when the pop-up has none. @param {Pick<Popup, "startsAt" | "endsAt" | "windowMinutes">} p @param {string} windowId */
export function windowText(p, windowId) {
  const w = windowsOf(p).find((x) => x.id === windowId);
  return w ? hours(w.startsAt, w.endsAt) : null;
}
