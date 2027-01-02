// @ts-check
// The pop-up editor's logic, without React: what Marina is told while she types (the web address, how long the
// pop-up runs, the slices and takings, when ordering opens and closes, and the collection windows), which repeating
// rows show, and the typing kept on this device for a new pop-up. Pure, so tests run it without a page, and built on
// the rules the server saves with, so the summary and the saved pop-up agree.

import {
  cutoffFollowsDate,
  defaultCutoff,
  eventTimes,
  mytInstant,
  newPopupId,
  windowsOf,
} from "../../site/js/popup-rules.js";
import { format, shortTime, timeRange } from "../../site/js/schedule.js";
import { MIN_HOLD_MS } from "../../worker/domain/order.js";
import { accessKept, tooShort } from "../../worker/domain/popup.js";

// ---- The editor's state ----

/** The editor's single-value fields, each posted under its own name. */
export const SCALARS = /** @type {const} */ ([
  "title",
  "id",
  "venue",
  "area",
  "mapsQuery",
  "date",
  "start",
  "end",
  "cover",
  "price",
  "perPersonMax",
  "walkinReserve",
  "listReserve",
  "access",
  "earlyHours",
  "windowMinutes",
  "windowCapacity",
  "opensDate",
  "opensTime",
  "cutoffDate",
  "cutoffTime",
]);

/** @typedef {typeof SCALARS[number]} Scalar */
/** @typedef {{ slug: string, name: string, stock: string }} FlavourRow  Posted as flavourSlug, flavourName, flavourStock. */
/** @typedef {{ icon: string, text: string }} NoteRow  Posted as noteIcon, noteText. */
/** @typedef {{ icon: string, label: string, handle: string, url: string }} PartnerRow  Posted as partnerIcon, partnerLabel, partnerHandle, partnerUrl. */

/**
 * The editor's form as typed: one string per field, and the repeating rows in page order. `id` is the web address a
 * new pop-up asks for; a saved one's can't change.
 * @typedef {Record<Scalar, string> & { flavours: FlavourRow[], notes: NoteRow[], partners: PartnerRow[] }} PopupDraft
 */

/** Rows of notes and of partners the editor offers. */
export const NOTE_ROWS = 3;
export const PARTNER_ROWS = 3;

/** @returns {FlavourRow} */
const noFlavour = () => ({ slug: "", name: "", stock: "" });

/**
 * The draft with every row the editor offers: three notes, three partners, and three empty flavour rows past the
 * filled ones, at least six in all.
 * @param {PopupDraft} d @returns {PopupDraft}
 */
export function withRows(d) {
  const pad = (/** @type {number} */ have, /** @type {number} */ want) => Math.max(0, want - have);
  return {
    ...d,
    flavours: [
      ...d.flavours,
      ...Array.from({ length: pad(d.flavours.length, Math.max(d.flavours.length + 3, 6)) }, noFlavour),
    ],
    notes: [...d.notes, ...Array.from({ length: pad(d.notes.length, NOTE_ROWS) }, () => ({ icon: "slice", text: "" }))],
    partners: [
      ...d.partners,
      ...Array.from({ length: pad(d.partners.length, PARTNER_ROWS) }, () => ({
        icon: "coffee",
        label: "",
        handle: "",
        url: "",
      })),
    ],
  };
}

/**
 * A row with nothing typed in its boxes. An icon is a choice, not typing, so it doesn't count; a flavour's stored
 * slug does, so a saved flavour stays in view even with its name cleared.
 * @param {FlavourRow | NoteRow | PartnerRow} row
 */
export const isEmptyRow = (row) => Object.entries(row).every(([key, value]) => key === "icon" || value.trim() === "");

/**
 * Which rows show: the filled ones and one empty one to type in. The rest wait behind Add.
 * @param {(FlavourRow | NoteRow | PartnerRow)[]} rows @returns {boolean[]}
 */
export function foldRows(rows) {
  let offered = false;
  return rows.map((row) => {
    if (!isEmptyRow(row)) return true;
    const show = !offered;
    offered = true;
    return show;
  });
}

/**
 * Add: the next row waiting shows. `full` once that was the last, so the editor can say there's no more room.
 * @param {boolean[]} shown @returns {{ shown: boolean[], full: boolean }}
 */
export function revealRow(shown) {
  const next = shown.indexOf(false);
  if (next === -1) return { shown, full: true };
  const after = shown.map((s, i) => s || i === next);
  return { shown: after, full: !after.includes(false) };
}

/**
 * What summarise reads, from the draft. A saved pop-up's address is fixed, so only a new one has one to preview.
 * @param {PopupDraft} d @param {{ isNew: boolean, published: boolean, saved: Values["saved"] }} state
 * @returns {Values}
 */
export const valuesOfDraft = (d, state) =>
  valuesFrom(
    (key) => (isScalar(key) ? d[key].trim() : ""),
    (key) => (key === "flavourStock" ? d.flavours.map((f) => f.stock) : []),
    state,
  );

/** @param {string} key @returns {key is Scalar} */
const isScalar = (key) => SCALARS.some((s) => s === key);

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** @template {string} K @param {unknown} value @param {readonly K[]} keys @returns {Record<K, string> | null} */
function stringsOf(value, keys) {
  if (!isObject(value)) return null;
  /** @type {Partial<Record<K, string>>} */
  const out = {};
  for (const key of keys) {
    const v = value[key];
    if (typeof v !== "string") return null;
    out[key] = v;
  }
  return /** @type {Record<K, string>} */ (out);
}

/** @template {string} K @param {unknown} value @param {readonly K[]} keys @returns {Record<K, string>[] | null} */
function rowsOf(value, keys) {
  if (!Array.isArray(value)) return null;
  const rows = value.map((row) => stringsOf(row, keys));
  return rows.every(/** @returns {row is Record<K, string>} */ (row) => row !== null) ? rows : null;
}

/**
 * A draft kept on this device, or null when it isn't one: kept by an older version of the editor, say. One kept before
 * there was a choice of who can order was for everyone.
 * @param {unknown} value @returns {PopupDraft | null}
 */
export function keptDraft(value) {
  if (!isObject(value)) return null;
  const scalars = stringsOf({ access: "everyone", ...value }, SCALARS);
  const flavours = rowsOf(value.flavours, /** @type {const} */ (["slug", "name", "stock"]));
  const notes = rowsOf(value.notes, /** @type {const} */ (["icon", "text"]));
  const partners = rowsOf(value.partners, /** @type {const} */ (["icon", "label", "handle", "url"]));
  if (!scalars || !flavours || !notes || !partners) return null;
  return { ...scalars, flavours, notes, partners };
}

/** Whether two drafts say the same, whatever order their fields are in. @param {PopupDraft} a @param {PopupDraft} b */
export const sameDraft = (a, b) => JSON.stringify(keptDraft(a)) === JSON.stringify(keptDraft(b));

// ---- What the editor says ----

/**
 * The editor's fields as typed.
 * @typedef {object} Values
 * @property {boolean} isNew  A new pop-up, still to get its address.
 * @property {boolean} published  Already on the website: with no opening time, pre-orders opened when it went up.
 *   Until then an empty cut-off becomes 8pm the evening before, not the start.
 * @property {{ startsAt: string, cutoffAt: string | null, early?: import("../../worker/domain/popup.js").EarlyNow | null } | null} saved
 *   The pop-up as stored, for a cut-off that follows a new date, and for who can order already.
 * @property {string} title
 * @property {string} id
 * @property {string} date
 * @property {string} start
 * @property {string} end
 * @property {string} opensDate
 * @property {string} opensTime
 * @property {string} cutoffDate
 * @property {string} cutoffTime
 * @property {string} access  "invited" or "everyone".
 * @property {string} earlyHours
 * @property {string} windowMinutes
 * @property {string} windowCapacity
 * @property {string} perPersonMax
 * @property {string} price
 * @property {string} walkinReserve
 * @property {string} listReserve
 * @property {string[]} stocks  Slices typed for each flavour row, "" when empty.
 */

/**
 * @typedef {object} Summary
 * @property {string | null} address  The web address the pop-up will get, or null before there is a title.
 * @property {string | null} when  "Saturday 9 January 2027, 3–6pm, 3 hours", or null until the date and times are in.
 * @property {string | null} overnight  When an end before the start means it finishes the next day.
 * @property {string | null} passed  A date already gone, for a new pop-up or one being moved.
 * @property {{ text: string, warn: boolean }} slices
 * @property {{ label: string, text: string }[]} timeline  Ordering, from first to last; empty for walk-in only.
 * @property {string | null} order  Steps out of order that the save will refuse, said while she can still fix them.
 * @property {string | null} late  Pre-orders that would already have closed, which publishing refuses.
 * @property {boolean} opensNow  Saving opens a pop-up that is by invitation only to everyone, there and then.
 * @property {string | null} early  Why early access is off, when it's asked for but can't apply.
 * @property {{ text: string, warn: boolean } | null} list  How the slices are split until pre-orders open to everyone, when some are kept for the priority list.
 * @property {string | null} windows  How many collection windows and passes, when there are windows.
 */

const HOUR = 60 * 60_000;

/**
 * The fields summarise reads, from the server's draft or the page's form. A saved pop-up's address is fixed, so only a
 * new one has one to preview.
 * @param {(key: string) => string} read @param {(key: string) => string[]} readAll
 * @param {{ isNew: boolean, published: boolean, saved: Values["saved"] }} state
 * @returns {Values}
 */
export const valuesFrom = (read, readAll, { isNew, published, saved }) => ({
  isNew,
  published,
  saved,
  title: isNew ? read("title") : "",
  id: isNew ? read("id") : "",
  date: read("date"),
  start: read("start"),
  end: read("end"),
  opensDate: read("opensDate"),
  opensTime: read("opensTime"),
  cutoffDate: read("cutoffDate"),
  cutoffTime: read("cutoffTime"),
  access: read("access"),
  earlyHours: read("earlyHours"),
  windowMinutes: read("windowMinutes"),
  windowCapacity: read("windowCapacity"),
  perPersonMax: read("perPersonMax"),
  price: read("price"),
  walkinReserve: read("walkinReserve"),
  listReserve: read("listReserve"),
  stocks: readAll("flavourStock"),
});

/** @param {string} raw */
const whole = (raw) => (/^\d+$/.test(raw.trim()) ? Number(raw.trim()) : 0);

/** @param {number} n @param {string} one @param {string} [many] */
const count = (n, one, many = `${one}s`) => `${n.toLocaleString("en-MY")} ${n === 1 ? one : many}`;

/** "Fri 8 Jan, 8pm". @param {string} iso */
const moment = (iso) => `${format.short.format(new Date(iso))}, ${shortTime(new Date(iso))}`;

/** "Saturday 9 January". @param {string} iso */
const day = (iso) => {
  const d = new Date(iso);
  return `${format.weekday.format(d)} ${format.dayOfMonth.format(d)} ${format.month.format(d)}`;
};

/** "3 hours", "1 hour 30 minutes". @param {number} minutes */
function length(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? count(h, "hour") : "", m ? count(m, "minute") : ""].filter(Boolean).join(" ");
}

/** "RM720", "RM1,234.50". @param {number} sen */
const ringgit = (sen) =>
  `RM${(sen / 100).toLocaleString("en-MY", { minimumFractionDigits: sen % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** @param {string} raw @returns {number | null} */
function priceSen(raw) {
  const price = raw.replace(/rm|,|\s/gi, "");
  return /^\d+(\.\d{1,2})?$/.test(price) ? Math.round(Number(price) * 100) : null;
}

/** @param {Values} v @param {Date} now @returns {Summary} */
export function summarise(v, now) {
  const slug = v.isNew ? newPopupId(v.id, v.title) : null;
  const { startsAt, endsAt } = eventTimes(v.date, v.start, v.end);
  const times = startsAt && endsAt ? { startsAt, endsAt } : null;
  const minutes = times ? (Date.parse(times.endsAt) - Date.parse(times.startsAt)) / 60_000 : 0;

  const total = v.stocks.reduce((n, s) => n + whole(s), 0);
  const reserve = whole(v.walkinReserve);
  const price = priceSen(v.price);
  const preorder = Math.max(0, total - reserve);
  const slices =
    total === 0
      ? { text: "Walk-in only. Add flavours to enable pre-orders.", warn: false }
      : reserve > total
        ? { text: `The walk-in reserve (${reserve}) exceeds total stock (${total}).`, warn: true }
        : {
            text: [
              `${count(total, "slice")}: ${preorder} for pre-orders${reserve ? `, ${reserve} reserved for walk-ins` : ""}.`,
              price ? `Maximum revenue: ${ringgit(total * price)}.` : "",
              reserve ? "" : "With no walk-in reserve, the website says slices are by pre-order only.",
            ]
              .filter(Boolean)
              .join(" "),
            warn: false,
          };

  const invitedOnly = v.access === "invited";
  const typedOpens = mytInstant(v.opensDate, v.opensTime);
  const { opensAt, earlyHours } = accessKept(
    v.saved?.early ?? null,
    { invitedOnly, opensAt: typedOpens, earlyHours: whole(v.earlyHours) },
    now,
  );
  const opensNow = Boolean(
    v.saved?.early?.invitedOnly && !invitedOnly && (!opensAt || Date.parse(opensAt) <= now.getTime()),
  );

  const start = times ? Date.parse(times.startsAt) : null;
  const moved = !v.saved || (start !== null && start !== Date.parse(v.saved.startsAt));
  const passed =
    start !== null && moved && start <= now.getTime()
      ? `${day(times?.startsAt ?? "")} ${format.year.format(start)} is in the past. Check the date and year.`
      : null;

  // A saved cut-off still at its default moves with the date, as the save will move it.
  const follows = Boolean(
    v.saved &&
      cutoffFollowsDate(v.saved, { date: v.date, start: v.start, cutoffDate: v.cutoffDate, cutoffTime: v.cutoffTime }),
  );
  const typedCutoff = follows ? null : mytInstant(v.cutoffDate, v.cutoffTime);
  const cutoff =
    typedCutoff ?? ((!v.published || follows) && startsAt ? defaultCutoff({ startsAt, opensAt }, now) : null);
  const ends = cutoff ?? startsAt;
  /** By invitation only as it was done before there was a setting: it closes as it would open to everyone. */
  const never =
    !invitedOnly && opensAt && earlyHours > 0 && ends && Date.parse(ends) - Date.parse(opensAt) < MIN_HOLD_MS;

  const kept = whole(v.listReserve);
  const shared = `${kept} reserved for the priority list, ${preorder - kept} for waitlist invitees and five-stamp customers.`;
  const list =
    kept === 0 || total === 0 || reserve > total
      ? null
      : kept > preorder
        ? { text: `The priority list reserve (${kept}) exceeds pre-order stock (${preorder}).`, warn: true }
        : invitedOnly || never
          ? {
              text: `${shared} Reserved slices stay reserved until pre-orders close, unless you lower this.`,
              warn: false,
            }
          : !opensAt || !earlyHours
            ? {
                text: "The priority list reserve is inactive. Set the pre-order opening time and early access hours below.",
                warn: false,
              }
            : { text: `${shared} Remaining slices open to everyone ${moment(opensAt)}.`, warn: false };

  /** @type {{ label: string, text: string }[]} */
  const timeline = [];
  if (preorder > 0) {
    if (!invitedOnly && opensAt && earlyHours > 0)
      timeline.push({
        label: "Early access",
        text: `from ${moment(new Date(Date.parse(opensAt) - earlyHours * HOUR).toISOString())}`,
      });
    const opens = opensAt ? moment(opensAt) : v.published ? "since publishing" : "on publishing";
    timeline.push({
      label: "Pre-orders open",
      text: never
        ? "never to everyone: by invitation only"
        : opensNow
          ? "to everyone, as soon as you save"
          : invitedOnly
            ? `${opens}, by invitation only`
            : opens,
    });
    timeline.push({
      label: "Pre-orders close",
      text: cutoff
        ? moment(cutoff)
        : startsAt
          ? `when the pop-up starts, ${moment(startsAt)}`
          : "when the pop-up starts",
    });
  }
  if (times && timeline.length)
    timeline.push({
      label: "Pop-up",
      text: `${format.short.format(new Date(times.startsAt))}, ${timeRange({ startAt: new Date(times.startsAt), endAt: new Date(times.endsAt) })}`,
    });

  // The same checks the save makes (parsePopupForm), so the reason shows before she presses Create.
  const closes = typedCutoff ?? startsAt;
  const order =
    startsAt && typedCutoff && Date.parse(typedCutoff) > Date.parse(startsAt)
      ? passed
        ? "Pre-orders close after the pop-up starts because its date is in the past. Check the date and year above."
        : `Pre-orders must close before the pop-up starts (${moment(startsAt)}).`
      : opensAt && closes && Date.parse(opensAt) >= Date.parse(closes)
        ? "Pre-orders must open before they close."
        : invitedOnly && opensAt && closes
          ? tooShort(opensAt, closes)
          : null;

  const windowMinutes = whole(v.windowMinutes);
  const windows = times && windowMinutes ? windowsOf({ ...times, windowMinutes }).length : 0;
  const capacity = whole(v.windowCapacity);
  // Even if everyone buys as many as they may, the times can't take every slice for pre-order.
  const most = windows * capacity * whole(v.perPersonMax);
  const short =
    most > 0 && most < preorder
      ? ` Capacity is ${count(most, "slice")} at ${v.perPersonMax.trim()} per person, but ${preorder} are available for pre-order. Increase the passes per window.`
      : "";

  return {
    address: slug ? `bakedinchelsea.com/popups/${slug}` : null,
    when: times
      ? `${day(times.startsAt)} ${format.year.format(new Date(times.startsAt))}, ${timeRange({ startAt: new Date(times.startsAt), endAt: new Date(times.endsAt) })}, ${length(minutes)}`
      : null,
    overnight: times && day(times.endsAt) !== day(times.startsAt) ? `Ends the next day, ${day(times.endsAt)}.` : null,
    passed,
    slices,
    list,
    timeline,
    order,
    opensNow,
    late:
      preorder > 0 && !passed && cutoff && Date.parse(cutoff) <= now.getTime()
        ? `The pre-order closing time (${moment(cutoff)}) is in the past. Choose a later time.`
        : null,
    early:
      !invitedOnly && earlyHours > 0 && !opensAt
        ? `Inactive until you set a pre-order opening time. Early access starts ${count(earlyHours, "hour")} before it.`
        : null,
    windows: windows
      ? `${count(windows, "window")} of ${windowMinutes} minutes${capacity ? `, up to ${count(windows * capacity, "pass", "passes")}` : ""}.${short}`
      : null,
  };
}

/**
 * What stands between a draft and publishing it, in page order, each naming the field to go to. `must` stops it from
 * being published; the rest are worth a look, and fine to leave.
 * @param {PopupDraft} d @param {Summary} sum
 * @param {{ title: string, phase: import("../../worker/domain/waitlist.js").WaitlistPhase, closesAt: string } | null} [waitlist]  The one whose invitations are for this pop-up.
 * @returns {{ text: string, field?: string, must: boolean }[]}
 */
export function beforePublishing(d, sum, waitlist = null) {
  /** @type {{ text: string, field?: string, must: boolean }[]} */
  const todo = [];
  const must = (/** @type {string} */ text, /** @type {string} */ field) => todo.push({ text, field, must: true });
  const look = (/** @type {string} */ text, /** @type {string} */ field) => todo.push({ text, field, must: false });
  if (!d.title.trim()) must("Enter a title.", "title");
  if (!d.venue.trim()) must("Enter a venue.", "venue");
  if (!d.area.trim()) must("Enter an area.", "area");
  if (!sum.when) must("Select a date, start time and end time.", d.date ? (d.start ? "end" : "start") : "date");
  if (sum.passed) must(sum.passed, "date");
  if (!d.cover) look("No cover selected. The date is shown instead.", "cover");
  if (sum.slices.warn) must(sum.slices.text, "walkinReserve");
  else if (!sum.timeline.length)
    look("No pre-order stock. Walk-in only.", d.flavours.length ? "flavour-0" : "walkinReserve");
  if (sum.list?.warn) must(sum.list.text, "listReserve");
  if (priceSen(d.price) === null) must("Enter a price per slice.", "price");
  if (sum.order) must(sum.order, "opens");
  else if (sum.late) must(sum.late, "cutoff");
  else if (sum.timeline.length) {
    const opens = mytInstant(d.opensDate, d.opensTime);
    const joining = waitlist?.phase === "closed" ? null : waitlist;
    if (d.access === "invited") {
      if (!waitlist)
        look(
          "No waitlist is linked, so only the priority list and five-stamp customers can order. Link one in the waitlist's settings, or choose Everyone.",
          "access",
        );
      if (!opens) look("Invited customers can order as soon as it's published.", "opens");
    } else if (joining && (!opens || Date.parse(opens) < Date.parse(joining.closesAt)))
      must(`Pre-orders must open after the waitlist closes (${moment(joining.closesAt)}).`, "opens");
    else if (!opens) look("Pre-orders will open immediately on publishing.", "opens");
    else if (joining && !(Number(d.earlyHours) > 0))
      look("Early access is disabled, so waitlist invitations can't be sent.", "earlyHours");
  }
  return todo;
}

/**
 * Whether the edit changes what pass holders were told, so saving it emails them: the same fields as scheduleChanged
 * in worker/domain/popup.js.
 * @param {PopupDraft} before @param {PopupDraft} after
 */
export const movesTheDay = (before, after) =>
  /** @type {const} */ (["date", "start", "end", "venue", "area", "mapsQuery"]).some(
    (key) => before[key].trim() !== after[key].trim(),
  );
