// @ts-check
// The waitlist as data: the questions and the answers they accept, the window it's open in, and how signups are
// ranked for invitations. No I/O. worker/waitlist/ stores and serves it; docs/waitlist.md explains the choices.

import { DRAWN } from "./catalog.js";
import { emailKey, offersPreorders } from "./popup.js";

/** @typedef {"before" | "open" | "closed"} WaitlistPhase */

/**
 * @typedef {object} Waitlist
 * @property {string} id
 * @property {string} title
 * @property {string} opensAt  ISO instant with the Malaysia offset.
 * @property {string} closesAt  Moved to the moment it fills up, when that comes first.
 * @property {number | null} limit  How many people it takes, or null for as many as join while it's open.
 * @property {string | null} popupId  The pop-up invitations are for.
 * @property {string[]} flavours  Choices Marina set; [] offers the pop-up's cakes, or the menu until it is published.
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/** Have they had the cake? A known customer is also found from past orders, so this is what they say, not proof. */
export const BEEN = /** @type {const} */ ({
  popup: "Yes, at a pop-up",
  cake: "Yes, I ordered a whole cake",
  both: "Yes, both",
  new: "Not yet",
});

/** How they found us, for Marina's marketing. Optional. */
export const SOURCES = /** @type {const} */ ({
  instagram: "Instagram",
  threads: "Threads",
  friend: "Friend",
  popup: "Pop-up event",
  press: "News or blog",
  other: "Other",
});

/** Slices they would want, as far as the pop-up lets one person buy. 4 stands for "4 or more" where it allows more. */
export const SLICES = /** @type {const} */ ([1, 2, 3, 4]);

/** The free-text answer Marina reads most closely. Long enough for a reason, short enough to read a thousand. */
export const WHY_MAX = 280;
/** Flavours one person may pick, so the votes mean something. */
export const FLAVOURS_MAX = 3;
/** The choice for someone who'd take anything. */
export const SURPRISE = "Surprise me";
/** Below this, a count of signups reads as nobody's interested, so the page doesn't show it. */
export const SHOW_COUNT_FROM = 25;

/** @typedef {keyof typeof BEEN} Been */
/** @typedef {keyof typeof SOURCES} Source */

/** @param {string} value @returns {value is Been} */
export const isBeen = (value) => Object.hasOwn(BEEN, value);
/** @param {string} value @returns {value is Source} */
export const isSource = (value) => Object.hasOwn(SOURCES, value);

/** @param {string} iso */
const ms = (iso) => Date.parse(iso);

/** @param {Pick<Waitlist, "opensAt" | "closesAt">} w @param {Date} now @returns {WaitlistPhase} */
export function waitlistPhase(w, now) {
  const t = now.getTime();
  if (t < ms(w.opensAt)) return "before";
  return t < ms(w.closesAt) ? "open" : "closed";
}

/**
 * A waitlist in the middle of a sentence: "the Pop-up №2 waitlist", but "The Secret Pop Up waitlist", whose title brings
 * its own "the". @param {string} title
 */
export const theWaitlist = (title) => `${/^the\s/i.test(title) ? "" : "the "}${title} waitlist`;

/** Where a button that says "Join the waitlist" leads: straight to the questions, once there are any to answer. @param {WaitlistPhase} phase */
export const joinUrl = (phase) => (phase === "open" ? "/waitlist#join" : "/waitlist");

/**
 * A pop-up's waitlist, as its page and the home page show it while pre-orders aren't open to everyone.
 * @typedef {{ id: string, phase: WaitlistPhase, opensAt: string, closesAt: string, url: string }} PopupWaitlist
 */

/**
 * This waitlist as the pop-up's page shows it, when its invitations are for this pop-up. Null when they're for another,
 * so a pop-up never sends people to the wrong list.
 * @param {Waitlist | null} w @param {string} popupId @param {Date} now @returns {PopupWaitlist | null}
 */
export function popupWaitlist(w, popupId, now) {
  if (w?.popupId !== popupId) return null;
  const phase = waitlistPhase(w, now);
  return { id: w.id, phase, opensAt: w.opensAt, closesAt: w.closesAt, url: joinUrl(phase) };
}

/**
 * Whether everyone could pre-order while the waitlist is still taking names, which would leave an invitation worth
 * nothing. No opening time means the moment it's published.
 * @param {Pick<import("./popup.js").PopupFields, "invitedOnly" | "opensAt" | "flavours" | "walkinReserve">} p
 * @param {Pick<Waitlist, "closesAt"> | null} w @param {Date} now
 */
export const opensBeforeWaitlistCloses = (p, w, now) =>
  w !== null &&
  !p.invitedOnly &&
  offersPreorders(/** @type {import("./popup.js").PopupFields} */ (p)) &&
  now.getTime() < ms(w.closesAt) &&
  (p.opensAt ? ms(p.opensAt) : now.getTime()) < ms(w.closesAt);

/** @typedef {{ slug: string, name: string }} Cake */

/** A cake's name without what changes from list to list: capitals, punctuation and a leading "The". @param {string} name */
const plain = (name) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^the /, "");

/**
 * The one a name means, however Marina writes it: "The Black Forest" is the menu's "Black Forest", and "The Red Velvet"
 * is the only cake there that starts that way. Undefined when none is, or when it could be more than one.
 * @template {Cake} C @param {string} name @param {C[]} cakes
 */
function named(name, cakes) {
  const same = cakes.find((c) => plain(c.name) === plain(name));
  if (same) return same;
  const longer = cakes.filter((c) => plain(c.name).startsWith(`${plain(name)} `));
  return longer.length === 1 ? longer[0] : undefined;
}

/** A cake on the menu, or hidden from it, with its photos and what Marina wrote about it. @typedef {Pick<import("./catalog.js").Product, "slug" | "name" | "images" | "description" | "inside" | "allergens" | "active">} Listing */

/**
 * What the menu says about a flavour, or null when it says nothing. A cake on sale comes before a hidden one, which
 * is there so that a flavour sold only by the slice, like the Vamp, can have its words too.
 * @param {Cake} flavour @param {Listing[]} menu
 */
export function listingOf({ slug, name }, menu) {
  for (const cakes of [menu.filter((c) => c.active), menu]) {
    const found = cakes.find((c) => c.slug === slug) ?? named(name, cakes);
    if (found) return found;
  }
  return null;
}

/**
 * Which drawing shows a cake, or "" when none does. The menu's names lead to them.
 * One that isn't on the menu, like the Vamp, goes by its drawing's own name.
 * @param {Cake} cake @param {Cake[]} menu
 */
export function drawingOf({ slug, name }, menu) {
  if (DRAWN.includes(slug)) return slug;
  const drawn = menu.filter((c) => DRAWN.includes(c.slug));
  return named(name, drawn)?.slug ?? DRAWN.find((d) => plain(d) === plain(name)) ?? "";
}

/**
 * What the form asks about, so it never offers what the pop-up won't sell: the cakes, each with its drawing, and how many
 * slices someone may want. The cakes are Marina's list when she set one, else the published pop-up's, else the menu.
 * @typedef {{ cakes: { name: string, drawing: string }[], slices: number[], more: boolean }} Offer
 *   more: the last number means "or more".
 * @param {Pick<Waitlist, "flavours">} w
 * @param {Pick<import("./popup.js").Popup, "status" | "flavours" | "perPersonMax"> | null} popup  The one it's for.
 * @param {Cake[]} menu @returns {Offer}
 */
export function offerOf(w, popup, menu) {
  const sold = popup?.status === "published" ? popup : null;
  const set = w.flavours.filter((name) => name !== SURPRISE).map((name) => ({ slug: "", name }));
  const cakes = set.length ? set : sold?.flavours.length ? sold.flavours : menu;
  const max = sold?.perPersonMax || Infinity;
  const names = new Map(cakes.map((c) => [c.name, drawingOf(c, menu)]));
  return {
    cakes: Array.from(names, ([name, drawing]) => ({ name, drawing })),
    slices: SLICES.filter((n) => n <= max),
    more: max > SLICES[SLICES.length - 1],
  };
}

/** Every answer the cake question takes. @param {Offer} offer */
export const flavourChoices = (offer) => [...offer.cakes.map((c) => c.name), SURPRISE];

/** Collapse runs of spaces and keep line breaks to one blank line. @param {string} s */
const tidy = (s) =>
  s
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** The short web addresses: one character, a full stop and one of these. "A.Lim" and "J.R." are names. */
const SHORT_LINK =
  /(?<![\p{L}\p{N}])[\p{L}\p{N}]\.(?:com?|me|io|net|org|gg|ly|app|link|xyz|page|site|my)(?![\p{L}\p{N}])/iu;

/**
 * Whether a name holds a web address, or something a mail app would turn into a link. The name goes in emails from our
 * address to whatever email was typed, so it can't carry one. "a/l" and "a/p" are part of many Malaysian names.
 * @param {string} name
 */
export const hasLink = (name) =>
  /:\/\/|www\.|@|[\p{L}\p{N}-]{2,}\.\p{L}{2,}|\d{1,3}(?:\.\d{1,3}){3}/iu.test(name) ||
  SHORT_LINK.test(name) ||
  name.replace(/(^|\s)[adsw]\/[lpo](?=\s|$)/gi, "").includes("/");

/**
 * @typedef {object} Signup  A signup as it will be stored.
 * @property {string} name
 * @property {string} email
 * @property {string} emailKey
 * @property {string} phone  Normalised.
 * @property {Been | ""} been  "" since the form stopped asking.
 * @property {string[]} flavours
 * @property {number} slices
 * @property {string} why
 * @property {Source | ""} source
 * @property {boolean} updates
 * @property {string} ref  A share code, or "".
 * @property {string} landing  "source / medium / campaign", or "".
 */

/**
 * Read what the form sent, from JSON or a posted form alike. Every answer is checked against what the page offers, so
 * the data holds only known codes and the offered flavours. Returns the first problem with the field to show it by.
 * @param {(key: string) => unknown} read  One value.
 * @param {(key: string) => unknown[]} readAll  Every value of a repeated field.
 * @param {{ flavours: string[], slices: number[], normalisePhone: (s: string) => string | null, isEmail: (s: string) => boolean }} rules
 * @returns {{ ok: true, value: Signup } | { ok: false, error: string, field: string }}
 */
export function parseSignup(read, readAll, rules) {
  const str = (/** @type {unknown} */ v, /** @type {number} */ max) =>
    typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : "";
  // Still sent by a page opened before the question went.
  const typedBeen = str(read("been"), 10);
  const been = isBeen(typedBeen) ? typedBeen : "";
  const offered = new Set(rules.flavours);
  const flavours = [...new Set(readAll("flavours").map((f) => str(f, 80)))].filter((f) => f);
  if (flavours.some((f) => !offered.has(f)))
    return {
      ok: false,
      error: "The cake options have changed. Refresh the page and select again.",
      field: "flavours",
    };
  if (flavours.length === 0) return { ok: false, error: "Select at least one option.", field: "flavours" };
  if (flavours.length > FLAVOURS_MAX)
    return { ok: false, error: `Select up to ${FLAVOURS_MAX} cakes.`, field: "flavours" };
  // With one each there is nothing to ask. A page opened before the limit came down can still send more than it.
  const most = Math.max(...rules.slices);
  const wanted = most === 1 ? 1 : Number(str(read("slices"), 2));
  if (!(/** @type {readonly number[]} */ (SLICES).includes(wanted)))
    return { ok: false, error: "Select a number of slices.", field: "slices" };
  const why = tidy(str(read("why"), WHY_MAX * 2)).slice(0, WHY_MAX);
  const typedSource = str(read("source"), 20);
  if (typedSource && !isSource(typedSource)) return { ok: false, error: "Select an option.", field: "source" };
  const source = isSource(typedSource) ? typedSource : "";
  const name = tidy(str(read("name"), 100)).replace(/\n/g, " ");
  if (!name) return { ok: false, error: "Enter your name.", field: "name" };
  if (hasLink(name)) return { ok: false, error: "Enter a valid name, without links.", field: "name" };
  const email = str(read("email"), 254).toLowerCase();
  if (!rules.isEmail(email)) return { ok: false, error: "Enter a valid email address.", field: "email" };
  const phone = rules.normalisePhone(str(read("phone"), 30));
  if (!phone) return { ok: false, error: "Enter a valid phone number, e.g. 012 345 6789.", field: "phone" };
  const updates =
    ["1", "on", "true", "yes"].includes(str(read("updates"), 5).toLowerCase()) || read("updates") === true;
  const ref = str(read("ref"), 12).toUpperCase();
  const landing = ["utm_source", "utm_medium", "utm_campaign"]
    .map((k) => str(read(k), 40).replace(/[^\w .@-]/g, ""))
    .join(" / ");
  return {
    ok: true,
    value: {
      name,
      email,
      emailKey: emailKey(email),
      phone,
      been,
      flavours,
      slices: Math.min(wanted, most),
      why,
      source,
      updates,
      ref: /^[2-9A-HJKMNP-Z]{6}$/.test(ref) ? ref : "",
      landing: landing === " /  / " ? "" : landing,
    },
  };
}

// ---- Ranking ----

/**
 * What the data already knows about a signup, read from the database rather than asked. Each feeds the score.
 * @typedef {object} Signals
 * @property {boolean} priority  On the hand-written priority list from the last pop-up, by the email they confirmed.
 * @property {number} stamps  Pop-ups they collected a pass at.
 * @property {boolean} customer  They've paid for a whole cake.
 * @property {boolean} confirmed  They opened the confirmation email.
 * @property {number} referrals  Confirmed signups who joined with their link.
 * @property {number} whyLength  Characters in their answer.
 * @property {boolean} missed  They joined an earlier waitlist and weren't invited.
 */

/**
 * Points for each signal. The priority list is a promise from the last pop-up, so it outweighs everything else put
 * together; the rest are small nudges, and Marina's own pick always outranks the score.
 */
export const WEIGHTS = /** @type {const} */ ({
  priority: 100,
  stamp: 15,
  stampsCounted: 2,
  customer: 10,
  confirmed: 15,
  referral: 5,
  referralsCounted: 3,
  missed: 15,
  /** [characters, points]: a considered answer gets a little. Marina reads them; this only sorts the pile. */
  why: [
    [120, 10],
    [40, 5],
  ],
});

/**
 * A signup's score and where it came from, so the admin can say why someone ranks where they do.
 * @param {Signals} s @returns {{ total: number, parts: { label: string, points: number }[] }}
 */
export function scoreOf(s) {
  /** @type {{ label: string, points: number }[]} */
  const parts = [];
  if (s.priority) parts.push({ label: "Priority list", points: WEIGHTS.priority });
  const stamps = Math.min(s.stamps, WEIGHTS.stampsCounted);
  if (stamps)
    parts.push({
      label: `Attended ${stamps === 1 ? "1 pop-up" : `${s.stamps} pop-ups`}`,
      points: stamps * WEIGHTS.stamp,
    });
  if (s.customer) parts.push({ label: "Cake customer", points: WEIGHTS.customer });
  if (s.confirmed) parts.push({ label: "Email confirmed", points: WEIGHTS.confirmed });
  const referrals = Math.min(s.referrals, WEIGHTS.referralsCounted);
  if (referrals)
    parts.push({
      label: `${s.referrals} referral${s.referrals === 1 ? "" : "s"}`,
      points: referrals * WEIGHTS.referral,
    });
  if (s.missed) parts.push({ label: "Missed out before", points: WEIGHTS.missed });
  const why = WEIGHTS.why.find(([chars]) => s.whyLength >= chars);
  if (why) parts.push({ label: "Reason given", points: why[1] });
  return { total: parts.reduce((n, p) => n + p.points, 0), parts };
}

/**
 * Ranking order: Marina's shortlist first and her "not this time" last, then the score, then who joined first.
 * Joining early only breaks ties, so the page can truthfully say it isn't first come, first served.
 * @param {{ pick: number, score: number, createdAt: string, id: string }} a
 * @param {{ pick: number, score: number, createdAt: string, id: string }} b
 */
export const byRank = (a, b) =>
  b.pick - a.pick || b.score - a.score || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/**
 * Slices an invitee is expected to buy: what they asked for, within the pop-up's limit.
 * @param {number} wanted @param {number} perPersonMax
 */
export const expectedSlices = (wanted, perPersonMax) => Math.max(1, Math.min(wanted, perPersonMax || wanted));

/**
 * How many of the next people in ranking order to invite so their expected slices cover what's still unclaimed.
 * Over-inviting is safe, because checkout takes slices atomically and the first to pay get them; under-inviting
 * leaves slices for the general sale. Returns at least 1 when anyone is left and there are slices to cover.
 * @param {number[]} nextWanted  Slices wanted by each uninvited person, best ranked first.
 * @param {number} unclaimed  Slices left to pre-order, less what outstanding invitations are expected to take.
 * @param {number} perPersonMax
 */
export function inviteSuggestion(nextWanted, unclaimed, perPersonMax) {
  let covered = 0;
  let n = 0;
  while (n < nextWanted.length && covered < unclaimed) {
    covered += expectedSlices(nextWanted[n], perPersonMax);
    n++;
  }
  return n;
}
