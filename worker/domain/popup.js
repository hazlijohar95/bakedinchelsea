// @ts-check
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
 * @property {string} mapsQuery
 * @property {string} startsAt  ISO instant with the Malaysia offset.
 * @property {string} endsAt
 * @property {{ icon: Icon, text: string }[]} notes
 * @property {Partner[]} partners
 * @property {string} cover  Asset stem in /assets/img, or "".
 * @property {number} priceSen  Per slice.
 * @property {number} perPersonMax  Slices one person may pre-order across all their passes.
 * @property {number} walkinReserve  Slices pre-orders may never take.
 * @property {string | null} opensAt  Pre-orders open; null opens them on publish.
 * @property {string | null} cutoffAt  Pre-orders close; null closes them at the start.
 * @property {number} earlyHours  Passport holders may pre-order this long before opensAt. 0 turns it off.
 * @property {0 | 15 | 20} windowMinutes  0: no collection windows.
 * @property {number} windowCapacity  Passes per window.
 * @property {Flavour[]} flavours
 *
 * @typedef {PopupFields & {
 *   id: string, status: PopupStatus, publishedAt: string | null, cancelledAt: string | null,
 *   changedAt: string | null, revision: number, createdAt: string, updatedAt: string
 * }} Popup
 *
 * @typedef {object} Usage  What passes and the tally already hold, from the store.
 * @property {Map<string, { held: number, tally: number }>} flavours  Per flavour slug.
 * @property {number} held  Slices on passes that hold stock.
 * @property {number} passes  Passes that hold stock, paid or within their hold.
 * @property {Map<string, number>} windows  Holding passes per window id.
 */

export const ICONS = /** @type {const} */ (["slice", "calendar", "clock", "pin", "coffee", "gelato"]);
export const WINDOW_LENGTHS = /** @type {const} */ ([0, 15, 20]);
export const STAMPS_FOR_REWARD = 5;
/** A pass can be handed over from this long before the start until this long after the end. */
export const DOOR_GRACE_MS = 2 * 60 * 60_000;
/** A checkout that would have less than this to pay before the cut-off is refused. */
export const MIN_HOLD_MS = 5 * 60_000;
export const ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

// Policy shown at purchase, on the pass and in emails. One place to change each. [Marina to confirm] the three marked.
export const NO_SHOW_POLICY =
  "Passes not collected by the end of the pop-up aren't refunded, and the slices go to walk-ins. [Marina to confirm]";
export const BEARER_NOTE =
  "This pass works like a ticket. Whoever shows it collects the slices, so to send a friend, forward them the link.";
export const REFUND_ON_CANCEL =
  "We're refunding {amount} in full to the card or account you paid with. It usually arrives within 7 working days. [Marina to confirm]";
export const REFUND_ON_CHANGE =
  "If the new time doesn't work for you, reply to this email and we'll refund you. [Marina to confirm]";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{3})?)?(Z|[+-]\d{2}:\d{2})$/;
const MYT_MS = 8 * 60 * 60_000;

/** @param {string} value @returns {value is Icon} */
export const isIcon = (value) => /** @type {readonly string[]} */ (ICONS).includes(value);

/** @param {string} iso */
const ms = (iso) => Date.parse(iso);

/** When pre-orders open for everyone: Marina's time, or the moment she published. @param {Popup} p */
export const opensAt = (p) => p.opensAt ?? p.publishedAt;

/** When pre-orders close: the cut-off, never later than the start. @param {Popup} p */
export const cutoffAt = (p) =>
  p.cutoffAt && ms(p.cutoffAt) < ms(p.startsAt) ? p.cutoffAt : new Date(ms(p.startsAt)).toISOString();

/** When passport holders may start, or null when early access doesn't apply. @param {Popup} p */
export function earlyFrom(p) {
  if (!p.opensAt || p.earlyHours <= 0) return null;
  return new Date(ms(p.opensAt) - p.earlyHours * 60 * 60_000).toISOString();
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
    const use = usage.flavours.get(f.slug) ?? { held: 0, tally: 0 };
    const left = Math.max(0, f.stock - use.held - use.tally);
    return { slug: f.slug, name: f.name, stock: f.stock, held: use.held, tally: use.tally, left, preorderable: 0 };
  });
  for (const f of flavours) f.preorderable = Math.min(f.left, poolLeft);
  return { flavours, stock, poolLeft, left: flavours.reduce((n, f) => n + f.left, 0) };
}

/**
 * What passes and the tally would hold without these passes: a buyer's own unpaid checkout, which a new checkout
 * replaces, so the new one is judged as if the old one had already let go.
 * @param {Usage} usage @param {{ lines: { slug: string, qty: number }[], slices: number, windowId: string }[]} passes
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
      if (use) use.held = Math.max(0, use.held - line.qty);
    }
    windows.set(pass.windowId, Math.max(0, (windows.get(pass.windowId) ?? 0) - 1));
    held = Math.max(0, held - pass.slices);
    count = Math.max(0, count - 1);
  }
  return { flavours, held, passes: count, windows };
}

/**
 * @typedef {"draft" | "upcoming" | "early" | "open" | "sold_out" | "closed" | "live" | "done" | "cancelled"} Phase
 */

/**
 * Where the pop-up stands now. Only draft and cancelled are stored; the rest follows from the clock and the stock.
 * @param {Popup} p @param {Inventory} inv @param {Date} now
 * @returns {Phase}
 */
export function phaseOf(p, inv, now) {
  if (p.status === "draft") return "draft";
  if (p.status === "cancelled") return "cancelled";
  const t = now.getTime();
  if (t >= ms(p.endsAt)) return "done";
  if (t >= ms(p.startsAt)) return "live";
  if (!offersPreorders(p)) return "upcoming";
  if (t >= ms(cutoffAt(p))) return "closed";
  const opens = opensAt(p);
  const early = earlyFrom(p);
  if (opens && t < ms(opens)) return early && t >= ms(early) ? "early" : "upcoming";
  if (inv.flavours.every((f) => f.preorderable === 0)) return "sold_out";
  return "open";
}

/** A pop-up with no flavours, or with every slice kept for walk-ins, takes no pre-orders. @param {PopupFields} p */
export const offersPreorders = (p) => p.flavours.reduce((n, f) => n + f.stock, 0) - p.walkinReserve > 0;

/** Pre-orders are being taken, by anyone or by passport holders. @param {Phase} phase */
export const selling = (phase) => phase === "open" || phase === "early";

/**
 * @typedef {object} CollectionWindow
 * @property {string} id  Minutes after the start, so moving the pop-up moves the window with it.
 * @property {string} startsAt
 * @property {string} endsAt
 */

/** @param {Pick<Popup, "startsAt" | "endsAt" | "windowMinutes">} p @returns {CollectionWindow[]} */
export function windowsOf(p) {
  if (!p.windowMinutes) return [];
  const start = ms(p.startsAt);
  const end = ms(p.endsAt);
  /** @type {CollectionWindow[]} */
  const out = [];
  for (let offset = 0; start + offset * 60_000 < end; offset += p.windowMinutes) {
    const from = start + offset * 60_000;
    out.push({
      id: String(offset),
      startsAt: new Date(from).toISOString(),
      endsAt: new Date(Math.min(end, from + p.windowMinutes * 60_000)).toISOString(),
    });
  }
  return out;
}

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
      return { error: `${name} can't be renamed: ${sold}. Add ${kept.name} on an empty row instead.`, field };
    if (kept.stock < used)
      return {
        error: `${name} can't go below ${used} slice${used === 1 ? "" : "s"}: that many are already sold or held.`,
        field,
      };
  }
  const stock = next.flavours.reduce((n, f) => n + f.stock, 0);
  if (stock - next.walkinReserve < usage.held)
    return {
      error: `Pre-orders already hold ${usage.held} slices, so total stock minus the walk-in reserve can't be less than that.`,
      field: "walkinReserve",
    };
  if (usage.passes > 0 && next.windowMinutes !== current.windowMinutes)
    return {
      error: "Collection windows can't be changed once passes are sold, because passes are booked into them.",
      field: "windowMinutes",
    };
  const kept = new Set(windowsOf(next).map((w) => w.id));
  for (const [id, count] of usage.windows) {
    if (count > 0 && id !== "any" && !kept.has(id))
      return {
        error: `That time would drop a collection window that ${count} pass${count === 1 ? " is" : "es are"} booked into.`,
        field: "end",
      };
    if (count > next.windowCapacity && id !== "any")
      return {
        error: `A collection window already has ${count} passes, so its capacity can't be less than that.`,
        field: "windowCapacity",
      };
  }
  return null;
}

// ---- Parsing what Marina types ----

/** @param {string} value */
export const slugify = (value) =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/**
 * A Malaysia date and wall-clock time to an ISO instant: "2026-12-05" + "15:00" → "2026-12-05T15:00:00+08:00".
 * @param {string} date @param {string} time
 */
export function mytInstant(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const iso = `${date}T${time}:00+08:00`;
  const t = Date.parse(iso);
  if (Number.isNaN(t) || new Date(t + MYT_MS).toISOString().slice(0, 16) !== `${date}T${time}`) return null;
  return iso;
}

/** 8pm Malaysia time the evening before a start. @param {string} startsAt @returns {string | null} */
export function eveningBefore(startsAt) {
  const day = new Date(ms(`${mytParts(startsAt).date}T00:00:00+08:00`) - 24 * 60 * 60_000);
  return mytInstant(new Date(day.getTime() + MYT_MS).toISOString().slice(0, 10), "20:00");
}

/**
 * The cut-off a new pop-up gets when Marina leaves it empty: 8pm the evening before, so the prep list reaches her the
 * night before rather than as she opens. Null, meaning "at the start", when that evening has already gone or comes
 * before pre-orders open.
 * @param {Pick<PopupFields, "startsAt" | "opensAt">} p @param {Date} now
 */
export function defaultCutoff(p, now) {
  const evening = eveningBefore(p.startsAt);
  if (!evening) return null;
  const opens = p.opensAt ? ms(p.opensAt) : now.getTime();
  return ms(evening) > Math.max(opens, now.getTime()) ? evening : null;
}

/**
 * Whether an edit moves the pop-up while its cut-off is still the default, 8pm the evening before, left as it was: then
 * the cut-off follows the new date, so moving the pop-up doesn't leave pre-orders closing on the old evening, or fail
 * as a cut-off after the start when it moves earlier. One Marina set herself stays put.
 * @param {Popup} before @param {{ date: string, start: string, cutoffDate: string, cutoffTime: string }} posted
 */
export function cutoffFollowsDate(before, posted) {
  if (!before.cutoffAt || before.cutoffAt !== eveningBefore(before.startsAt)) return false;
  const cutoff = mytParts(before.cutoffAt);
  const start = mytParts(before.startsAt);
  return (
    posted.cutoffDate === cutoff.date &&
    posted.cutoffTime === cutoff.time &&
    (posted.date !== start.date || posted.start !== start.time)
  );
}

/** The Malaysia date and time of an instant, for form fields. @param {string} iso */
export function mytParts(iso) {
  const local = new Date(ms(iso) + MYT_MS).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/** @param {string} iso @param {number} days */
const plusDays = (iso, days) => new Date(ms(iso) + days * 24 * 60 * 60_000).toISOString();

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
  const text = (/** @type {string} */ key, /** @type {number} */ max, required = true) => {
    const v = read(key).slice(0, max);
    if (required && !v) errors[key] = "Required.";
    return v;
  };
  const whole = (/** @type {string} */ key, /** @type {number} */ min, /** @type {number} */ max) => {
    const raw = read(key);
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < min || n > max) {
      errors[key] = `A whole number from ${min} to ${max}.`;
      return min;
    }
    return n;
  };
  const title = text("title", 80);
  const venue = text("venue", 120);
  const area = text("area", 120);
  const mapsQuery = text("mapsQuery", 200, false);
  const date = read("date");
  const startsAt = mytInstant(date, read("start"));
  let endsAt = mytInstant(date, read("end"));
  if (!startsAt) errors.start = "Choose a date and start time.";
  if (!endsAt) errors.end = "Choose an end time.";
  if (startsAt && endsAt && ms(endsAt) <= ms(startsAt)) endsAt = asMyt(plusDays(endsAt, 1));
  if (startsAt && endsAt && ms(endsAt) - ms(startsAt) > 16 * 60 * 60_000) errors.end = "That's over 16 hours.";

  const price = read("price").replace(/rm|,|\s/gi, "");
  const priceSen = /^\d+(\.\d{1,2})?$/.test(price) ? Math.round(Number(price) * 100) : 0;
  if (priceSen < 100 || priceSen > 100_000) errors.price = "A price from RM1 to RM1,000.";
  const perPersonMax = whole("perPersonMax", 1, 20);
  const walkinReserve = whole("walkinReserve", 0, 2000);
  const earlyHours = whole("earlyHours", 0, 168);
  const windowRaw = Number(read("windowMinutes"));
  const windowMinutes = /** @type {0 | 15 | 20} */ (
    /** @type {readonly number[]} */ (WINDOW_LENGTHS).includes(windowRaw) ? windowRaw : 0
  );
  const windowCapacity = windowMinutes ? whole("windowCapacity", 1, 500) : 0;

  const opensAt = read("opensDate") || read("opensTime") ? mytInstant(read("opensDate"), read("opensTime")) : null;
  if ((read("opensDate") || read("opensTime")) && !opensAt)
    errors.opens = "Choose a date and time, or leave both empty.";
  const cutoffAt = read("cutoffDate") || read("cutoffTime") ? mytInstant(read("cutoffDate"), read("cutoffTime")) : null;
  if ((read("cutoffDate") || read("cutoffTime")) && !cutoffAt)
    errors.cutoff = "Choose a date and time, or leave both empty.";
  if (startsAt && cutoffAt && ms(cutoffAt) > ms(startsAt)) errors.cutoff = "The cut-off must be before the start.";
  if (opensAt && (cutoffAt ?? startsAt) && ms(opensAt) >= ms(cutoffAt ?? startsAt ?? opensAt))
    errors.opens = "Pre-orders must open before they close.";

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
    if (!name || !slug) errors[row] = "Give this flavour a name.";
    else if (!/^\d+$/.test(stockRaw) || stock > 2000)
      errors[row] = `${name}: slices must be a whole number up to 2000.`;
    else if (flavours.some((f) => f.slug === slug)) errors[row] = `${name} is listed twice.`;
    else flavours.push({ slug, name, stock });
  });
  const stock = flavours.reduce((n, f) => n + f.stock, 0);
  if (!errors.walkinReserve && !Object.keys(errors).some((k) => k.startsWith("flavour-")) && walkinReserve > stock)
    errors.walkinReserve = "The walk-in reserve can't be more than the slices you have.";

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
    const url = (readAll("partnerUrl")[i] ?? "").trim();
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
  if (cover && !/^[A-Za-z0-9_-]{1,80}$/.test(cover)) errors.cover = "Choose a photo from the list.";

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
      opensAt,
      cutoffAt,
      earlyHours,
      windowMinutes,
      windowCapacity,
      flavours,
    },
  };
}

/** @param {string} value */
export const isIso = (value) => ISO.test(value) && !Number.isNaN(Date.parse(value));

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
  if (!Array.isArray(rawLines)) return { ok: false, error: "Choose at least one slice." };
  /** @type {PreorderLine[]} */
  const lines = [];
  for (const raw of rawLines.slice(0, 20)) {
    const line = raw !== null && typeof raw === "object" ? /** @type {Record<string, unknown>} */ (raw) : {};
    const flavour = p.flavours.find((f) => f.slug === line.slug);
    const qty = line.qty;
    if (!flavour) return { ok: false, error: "One of those flavours isn't at this pop-up any more. Please refresh." };
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 0 || qty > p.perPersonMax)
      return { ok: false, error: `Choose up to ${p.perPersonMax} slices.` };
    if (qty === 0) continue;
    if (lines.some((l) => l.slug === flavour.slug)) return { ok: false, error: `${flavour.name} is listed twice.` };
    lines.push({ slug: flavour.slug, name: flavour.name, qty });
  }
  const slices = lines.reduce((n, l) => n + l.qty, 0);
  if (slices === 0) return { ok: false, error: "Choose at least one slice." };
  if (slices > p.perPersonMax)
    return { ok: false, error: `Each person can pre-order up to ${p.perPersonMax} slices for this pop-up.` };
  const windows = windowsOf(p);
  const windowId = windows.length ? (typeof rawWindow === "string" ? rawWindow : "") : "any";
  if (windows.length && !windows.some((w) => w.id === windowId))
    return { ok: false, error: "Choose a time to collect." };
  return { ok: true, value: { lines, slices, windowId } };
}

/** "1 slice", "3 slices". @param {number} n */
export const slicesText = (n) => `${n} slice${n === 1 ? "" : "s"}`;

/**
 * Why this pre-order can't be placed right now, or null if it fits. The store re-checks the same rules atomically;
 * this only finds the words.
 * @param {Popup} p @param {{ inv: Inventory, usage: Usage }} live @param {Preorder} order
 * @param {number} personSlices  Slices already on this person's holding passes for the pop-up.
 */
export function preorderProblem(p, { inv, usage }, order, personSlices) {
  if (personSlices + order.slices > p.perPersonMax) {
    const more = Math.max(0, p.perPersonMax - personSlices);
    return more === 0
      ? `You already have ${slicesText(personSlices)} on passes for this pop-up, which is the most one person can pre-order.`
      : `You already have ${slicesText(personSlices)} on passes for this pop-up, so you can add ${more} more.`;
  }
  if (order.windowId !== "any" && (usage.windows.get(order.windowId) ?? 0) >= p.windowCapacity)
    return "That collection time has just filled up. Please choose another.";
  for (const line of order.lines) {
    const f = inv.flavours.find((x) => x.slug === line.slug);
    if (!f || f.left < line.qty)
      return !f || f.left === 0
        ? `${line.name} has just sold out. Please choose another flavour.`
        : `Only ${slicesText(f.left)} of ${line.name} left. Please choose fewer.`;
  }
  if (inv.poolLeft < order.slices)
    return inv.poolLeft === 0
      ? "Pre-orders have just sold out. Walk-ins are welcome while slices last."
      : `Only ${slicesText(inv.poolLeft)} left to pre-order. Please choose fewer.`;
  return null;
}
