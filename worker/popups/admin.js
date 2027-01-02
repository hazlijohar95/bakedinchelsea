// @ts-check
// Pop-ups in the admin: create, edit, publish, unpublish, cancel, duplicate, and see what's sold, what's
// owed back and how the day went. Loaders and actions for the admin app's pop-up screens (app/routes/_shell/popups).

import { CAKES } from "../../site/content.js";
import { timeRange } from "../../site/js/schedule.js";
import { withFlash } from "../admin/shared/ui.js";
import { listProducts } from "../db/menu.js";
import { moveOrder } from "../db/orders.js";
import { getPass, passesOf, setPassRefunded } from "../db/passes.js";
import {
  deleteDraft,
  getPopup,
  insertPopup,
  listPopups,
  popupsForList,
  savedBy,
  setPopupStatus,
  setPreordersEnded,
  tallyCounts,
  updatePopup,
  usageOf,
} from "../db/popups.js";
import { waysIn } from "../db/priority.js";
import { waitlistForPopup } from "../db/waitlist.js";
import { dateTime } from "../domain/dates.js";
import {
  accessKept,
  asMyt,
  cutoffAt,
  cutoffFollowsDate,
  DOOR_GRACE_MS,
  defaultCutoff,
  earlyFrom,
  earlyNow,
  editProblem,
  endedNow,
  eventDate,
  ID,
  inventory,
  inviteOnly,
  leftForOthers,
  mytParts,
  newPopupId,
  offersPreorders,
  ordering,
  overlaps,
  parsePopupForm,
  phaseOf,
  scheduleChanged,
  slugify,
  whenText,
  windowsOf,
  windowText,
} from "../domain/popup.js";
import { opensBeforeWaitlistCloses, waitlistPhase } from "../domain/waitlist.js";
import { field } from "../http.js";
import { cancelUnpaid } from "../orders/checkout.js";
import { refundPayment } from "../orders/commands.js";
import { livePopup } from "./live.js";
import { sendCancellations, sendPassCancelled } from "./notify.js";

/** @typedef {import("../admin/app.js").AdminCtx} AdminCtx */
/** @typedef {import("../admin/app.js").ActionResult} ActionResult */
/** @typedef {import("../admin/shared/ui.js").FormError} FormError */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").PopupFields} PopupFields */
/** @typedef {import("../domain/popup.js").Phase} Phase */
/** @typedef {import("../../app/lib/popup-form.js").PopupDraft} PopupDraft */
/** @typedef {import("../db/passes.js").Pass} Pass */
/** @typedef {import("../domain/popup.js").Live} Live */
/** @typedef {Awaited<ReturnType<typeof tallyCounts>>} Tally */

/**
 * A refused save: the message at the top, linked to the first field that needs a look, and every field's own
 * complaint to show beside it.
 * @typedef {FormError & { errors: Record<string, string> }} EditorError
 */

/** @param {Pass} x */
const paidOrCollected = (x) => x.status === "paid" || x.status === "collected";

/** @param {Pass[]} passes */
const holdingAny = (passes) =>
  passes.some((x) => x.status === "paid" || x.status === "collected" || x.status === "pending_payment");

/** @param {{ slices: number }[]} xs */
const slicesOf = (xs) => xs.reduce((n, x) => n + x.slices, 0);

/** Slices of one flavour on these passes. @param {Pass[]} xs @param {string} slug */
const qtyOf = (xs, slug) =>
  xs.reduce((n, x) => n + x.lines.filter((l) => l.slug === slug).reduce((m, l) => m + l.qty, 0), 0);

/** "2 Black Forest, 1 Mango". @param {Pass} x */
const linesText = (x) => x.lines.map((l) => `${l.qty} ${l.name}`).join(", ");

/** @param {Pick<Popup, "startsAt" | "endsAt">} w */
const rangeOf = (w) => timeRange({ startAt: new Date(w.startsAt), endAt: new Date(w.endsAt) });

// ---- List ----

/** Past pop-ups shown before "Show all". */
const PAST_SHOWN = 10;

/**
 * The list: pop-ups to come (drafts included) with what is pre-ordered, then the most recent past ones.
 * @param {AdminCtx} c @param {{ all: boolean }} opts  `all`: every past pop-up, not only the last ten.
 */
export async function loadPopupList(c, { all }) {
  const { current, past, pastTotal } = await popupsForList(c.env.DB, c.now, all ? 1000 : PAST_SHOWN);
  return {
    all,
    current: current.map(({ popup, usage }) => {
      const inv = inventory(popup, usage);
      return {
        id: popup.id,
        title: popup.title,
        when: whenText(popup),
        venue: popup.venue,
        phase: phaseOf(popup, inv, c.now),
        preordered: inv.stock ? { held: usage.held, of: inv.stock - popup.walkinReserve } : null,
      };
    }),
    past: past.map((p) => ({
      id: p.id,
      title: p.title,
      when: whenText(p),
      venue: p.venue,
      /** @type {Phase} */
      phase: p.status === "cancelled" ? "cancelled" : "done",
    })),
    pastTotal,
  };
}

// ---- The editor ----

/** Form values as posted, so a refused save can name its fields. @typedef {Record<string, string | string[]>} Posted */

/** The editor's form for a saved pop-up. @param {Popup} p @returns {PopupDraft} */
function draftOf(p) {
  const start = mytParts(p.startsAt);
  const end = mytParts(p.endsAt);
  const opens = p.opensAt ? mytParts(p.opensAt) : { date: "", time: "" };
  const cutoff = p.cutoffAt ? mytParts(p.cutoffAt) : { date: "", time: "" };
  return {
    id: p.id,
    title: p.title,
    venue: p.venue,
    area: p.area,
    mapsQuery: p.mapsQuery,
    date: start.date,
    start: start.time,
    end: end.time,
    cover: p.cover,
    price: String(p.priceSen / 100),
    perPersonMax: String(p.perPersonMax),
    walkinReserve: String(p.walkinReserve),
    listReserve: String(p.listReserve),
    access: p.invitedOnly ? "invited" : "everyone",
    earlyHours: String(p.earlyHours),
    windowMinutes: String(p.windowMinutes),
    windowCapacity: String(p.windowCapacity || 10),
    opensDate: opens.date,
    opensTime: opens.time,
    cutoffDate: cutoff.date,
    cutoffTime: cutoff.time,
    flavours: p.flavours.map((f) => ({ slug: f.slug, name: f.name, stock: String(f.stock) })),
    notes: p.notes.map((n) => ({ icon: n.icon, text: n.text })),
    partners: p.partners.map((x) => ({ icon: x.icon, label: x.label, handle: x.handle, url: x.url })),
  };
}

/** A new pop-up's form before anything is typed. @type {PopupDraft} */
const NEW_DRAFT = {
  id: "",
  title: "",
  venue: "",
  area: "",
  mapsQuery: "",
  date: "",
  start: "",
  end: "",
  cover: "",
  price: "30",
  perPersonMax: "2",
  walkinReserve: "0",
  listReserve: "0",
  access: "invited",
  earlyHours: "24",
  windowMinutes: "0",
  windowCapacity: "10",
  opensDate: "",
  opensTime: "",
  cutoffDate: "",
  cutoffTime: "",
  flavours: [],
  notes: [],
  partners: [],
};

/** @param {FormData} form @returns {Posted} */
function postedOf(form) {
  /** @type {Posted} */
  const d = {};
  for (const key of new Set(form.keys())) {
    const all = form.getAll(key).map((v) => (typeof v === "string" ? v.slice(0, 300) : ""));
    d[key] =
      all.length > 1 || key.startsWith("flavour") || key.startsWith("note") || key.startsWith("partner")
        ? all
        : (all[0] ?? "");
  }
  return d;
}

/** @param {Posted} d @param {string} key */
const one = (d, key) => {
  const v = d[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
};
/** @param {Posted} d @param {string} key */
const many = (d, key) => {
  const v = d[key];
  return Array.isArray(v) ? v : v ? [v] : [];
};

/** @param {Posted} d @param {string} key @param {number} i */
const at = (d, key, i) => many(d, key)[i] ?? "";

/**
 * The editor's fields in page order, so the message at the top links to the first one that needs a look.
 * Flavour rows are "flavour-<row>".
 * @param {Posted} d
 */
const fieldOrder = (d) => [
  "title",
  "id",
  "venue",
  "area",
  "mapsQuery",
  "date",
  "start",
  "end",
  "cover",
  "partners",
  ...many(d, "flavourName").map((_, i) => `flavour-${i}`),
  "price",
  "perPersonMax",
  "walkinReserve",
  "listReserve",
  "access",
  "opens",
  "cutoff",
  "earlyHours",
  "windowMinutes",
  "windowCapacity",
];

/**
 * The refused save: the first problem at the top, linked to its field, and every problem for its own field.
 * @param {Posted} d @param {Record<string, string>} errors @returns {EditorError}
 */
export function editorError(d, errors) {
  const keys = Object.keys(errors);
  const first = fieldOrder(d).find((k) => errors[k]) ?? keys[0];
  const more = keys.length - 1;
  return {
    error: `${errors[first]}${more ? ` ${more} more ${more === 1 ? "error" : "errors"} below.` : ""}`,
    field: first,
    errors,
  };
}

/** A problem from editProblem, keyed to the row of the flavour it names. @param {Posted} d @param {{ error: string, field: string }} problem */
function problemErrors(d, { error, field }) {
  if (!field.startsWith("flavour:")) return { [field]: error };
  const slug = field.slice("flavour:".length);
  const row = many(d, "flavourSlug").findIndex(
    (s, i) => (s || slugify(at(d, "flavourName", i))) === slug && (s || at(d, "flavourName", i)),
  );
  return { [row >= 0 ? `flavour-${row}` : "flavour-0"]: error };
}

/** Photos Marina already has: the menu's and the lookbook's. @param {AdminCtx} c */
async function coverChoices(c) {
  const products = await listProducts(c.env.DB, { includeHidden: true });
  return {
    covers: [...new Set([...CAKES.map((k) => k.image), ...products.flatMap((p) => p.images)])],
    flavourNames: products.map((p) => p.name),
    /** Cakes on the menu now, to add with a tap. */
    onMenu: products.filter((p) => p.active).map((p) => p.name),
    /** For the preview, which finds each flavour's photo and words by the menu's names, as the page does. */
    menu: products.map(({ slug, name, images, description, inside, allergens, active }) => ({
      slug,
      name,
      images,
      description,
      inside,
      allergens,
      active,
    })),
  };
}

/** The new pop-up screen: an empty editor with its defaults, and the last pop-up to start from instead. @param {AdminCtx} c */
export async function loadNewPopup(c) {
  const [choices, { current, past }] = await Promise.all([coverChoices(c), popupsForList(c.env.DB, c.now, 1)]);
  const last = current.at(-1)?.popup ?? past[0];
  return {
    draft: NEW_DRAFT,
    now: c.now.toISOString(),
    last: last ? { id: last.id, title: last.title, venue: last.venue } : null,
    ...choices,
  };
}

// ---- A pop-up's page ----

/** A pass as the page lists it. @param {Popup} p @param {Pass} x */
const passRow = (p, x) => ({
  id: x.id,
  accessKey: x.accessKey,
  status: x.status,
  handovers: x.handovers,
  name: x.name,
  phone: x.phone,
  email: x.email,
  slices: x.slices,
  lines: linesText(x),
  window: p.windowMinutes ? (windowText(p, x.windowId) ?? "") : null,
  totalSen: x.totalSen,
  paymentId: x.paymentId,
  paidAt: x.paidAt,
  paidAfterCancel: x.paidAfterCancel,
  refundedAt: x.refundedAt,
});

/** @typedef {ReturnType<typeof passRow>} PassRow */

/**
 * What has sold, on every page but a draft's. Slices are `paid` on passes paid for (collected ones too), or `held` by
 * a checkout still being paid.
 * @param {Live} l @param {Pass[]} passes
 */
function salesOf(l, passes) {
  const p = l.popup;
  const paid = passes.filter(paidOrCollected);
  return {
    paid: paid.length,
    collected: passes.filter((x) => x.status === "collected").length,
    paidSlices: slicesOf(paid),
    heldSlices: Math.max(0, l.usage.held - slicesOf(paid)),
    preorderStock: Math.max(0, l.inv.stock - p.walkinReserve),
    /** Slices kept for the priority list now, and what others can take. */
    kept: l.kept ? { list: l.kept, others: leftForOthers(l) } : null,
    takenSen: paid.reduce((n, x) => n + x.totalSen, 0),
    flavours: l.inv.flavours.map((f) => ({
      name: f.name,
      stock: f.stock,
      paid: qtyOf(paid, f.slug),
      held: Math.max(0, f.held - qtyOf(paid, f.slug)),
      tally: f.tally,
      left: f.left,
    })),
    windows: windowsOf(p).map((w) => ({ label: rangeOf(w), passes: l.usage.windows.get(w.id) ?? 0 })),
    capacity: p.windowCapacity,
  };
}

/**
 * Each group of buyers from joining to collecting, side by side. `null` is a step a group doesn't have. Nothing to
 * compare without a priority list or a waitlist.
 * @param {Awaited<ReturnType<typeof waysIn>>} ways @param {Awaited<ReturnType<typeof waitlistForPopup>>} waitlist
 */
function groupsOf(ways, waitlist) {
  if (!ways.listed && !waitlist) return [];
  return [
    { name: "Priority list", joined: ways.listed, invited: ways.told, ...ways.list },
    ...(waitlist ? [{ name: "Waitlist", joined: waitlist.total, invited: waitlist.invited, ...ways.waitlist }] : []),
    { name: "General", joined: null, invited: null, ...ways.open },
  ];
}

/**
 * What ending pre-orders now would mean, for the question the button asks. Null while there are none to end.
 * @param {Live} l @param {Pass[]} passes @param {Awaited<ReturnType<typeof waysIn>>} ways
 * @param {Awaited<ReturnType<typeof waitlistForPopup>>} waitlist
 */
function endingOf(l, passes, ways, waitlist) {
  if (!ordering(l)) return null;
  return {
    paid: passes.filter(paidOrCollected).length,
    paying: passes.filter((x) => x.status === "pending_payment").length,
    /** Invited, from the waitlist or the priority list, and not paid. */
    unused: Math.max(0, (waitlist?.invited ?? 0) - ways.waitlist.paid) + Math.max(0, ways.told - ways.list.paid),
  };
}

/**
 * How the day went, once it has started: passes collected and not, walk-ins at the slice price, swaps and takings.
 * Walk-ins are counted at the pre-order price, which is what the table charges. Null before it starts.
 * @param {Live} l @param {Pass[]} passes @param {Tally} tally @param {Date} now
 */
function dayEndOf(l, passes, tally, now) {
  const p = l.popup;
  if (p.status !== "published" || Date.parse(p.startsAt) > now.getTime()) return null;
  const paid = passes.filter(paidOrCollected);
  const collected = paid.filter((x) => x.status === "collected");
  const waiting = paid.filter((x) => x.status === "paid");
  const walkins = tally.filter((t) => t.kind === "walkin").reduce((n, t) => n + t.count, 0);
  const preorderSen = paid.reduce((n, x) => n + x.totalSen, 0);
  return {
    over: l.phase === "done",
    paidPasses: paid.length,
    collectedPasses: collected.length,
    collectedSlices: slicesOf(collected),
    waitingPasses: waiting.length,
    waitingSlices: slicesOf(waiting),
    walkins,
    swaps: tally.filter((t) => t.kind === "replacement").reduce((n, t) => n + t.count, 0),
    priceSen: p.priceSen,
    preorderSen,
    walkinSen: walkins * p.priceSen,
  };
}

/** Cancelled passes that were paid: refunds still to make, and those made. Null when nothing is owed. @param {Popup} p @param {Pass[]} passes */
function refundsOf(p, passes) {
  const owed = passes.filter((x) => x.status === "cancelled" && (x.paidAt || x.paidAfterCancel));
  if (!owed.length) return null;
  const toDo = owed.filter((x) => !x.refundedAt);
  return {
    owedSen: toDo.reduce((n, x) => n + x.totalSen, 0),
    toDo: toDo.map((x) => passRow(p, x)),
    done: owed.filter((x) => x.refundedAt).map((x) => passRow(p, x)),
  };
}

/** Window order, then name: the order Marina meets them at the table. @param {Pass} a @param {Pass} b */
const tableOrder = (a, b) =>
  (a.windowId === "any" ? -1 : Number(a.windowId)) - (b.windowId === "any" ? -1 : Number(b.windowId)) ||
  a.name.localeCompare(b.name);

/**
 * Passes, filtered by a search (name, code, or four or more digits of the phone) and by "not collected yet". Null
 * when there are none to list.
 * @param {Popup} p @param {Pass[]} passes @param {{ q: string, show: string }} filter @param {Date} now
 */
function passListOf(p, passes, filter, now) {
  const live = passes.filter((x) => x.status !== "cancelled");
  if (!live.length) return null;
  const q = filter.q.trim().slice(0, 60);
  const waitingOnly = filter.show === "waiting";
  const lower = q.toLowerCase();
  const digits = q.replace(/\D/g, "");
  const shown = live
    .filter((x) => !waitingOnly || x.status === "paid")
    .filter(
      (x) =>
        !q ||
        x.name.toLowerCase().includes(lower) ||
        x.id.toLowerCase().includes(lower) ||
        (digits.length >= 4 && x.phone.replace(/\D/g, "").includes(digits)),
    )
    .sort(tableOrder);
  return {
    total: live.length,
    q,
    waitingOnly,
    // One pass can be cancelled, usually because its holder asked, until the pop-up ends.
    cancellable: cancellable(p, now),
    shown: shown.map((x) => passRow(p, x)),
  };
}

/**
 * Other drafts and published pop-ups on at the same time as this one, while it is still to come or on. Nothing stops
 * two at once, but it is usually a wrong date, so the page says so. `others` are those still on when it starts, read
 * by its id alongside the pop-up itself.
 * @param {AdminCtx} c @param {Popup} popup @param {Popup[]} others @returns {Popup[]}
 */
function clashesWith(c, popup, others) {
  if (popup.status === "cancelled" || Date.parse(popup.endsAt) <= c.now.getTime()) return [];
  return others.filter((o) => overlaps(o, popup));
}

/**
 * A pop-up's page: its buttons, sales, the end of the day, refunds, passes and the editor. Null when there is no such
 * pop-up.
 * @param {AdminCtx} c @param {string} id @param {{ q?: string, show?: string }} [filter]  The passes' search.
 */
export async function loadPopup(c, id, { q = "", show = "" } = {}) {
  // Everything is read by the id she asked for, in one trip, rather than finding the pop-up first.
  const [l, choices, passes, tally, others, waitlist, ways] = await Promise.all([
    livePopup(c.env.DB, id, c.now),
    coverChoices(c),
    passesOf(c.env.DB, id, c.now),
    tallyCounts(c.env.DB, id),
    listPopups(c.env.DB, { statuses: ["draft", "published"], onAfterStartOf: id }),
    waitlistForPopup(c.env.DB, id),
    waysIn(c.env.DB, id),
  ]);
  if (!l) return null;
  const { popup } = l;
  const clashes = clashesWith(c, popup, others);
  return {
    popup,
    phase: l.phase,
    when: whenText(popup),
    now: c.now.toISOString(),
    clashes: clashes.map((o) => ({ id: o.id, title: o.title, draft: o.status === "draft", when: whenText(o) })),
    doorOpen: popup.status === "published" && Date.parse(popup.endsAt) + DOOR_GRACE_MS > c.now.getTime(),
    waitlist,
    ending: endingOf(l, passes, ways, waitlist),
    holding: holdingAny(passes),
    hasPasses: passes.length > 0,
    dayEnd: dayEndOf(l, passes, tally, c.now),
    sales: popup.status === "draft" ? null : salesOf(l, passes),
    groups: popup.status === "draft" ? [] : groupsOf(ways, waitlist),
    refunds: refundsOf(popup, passes),
    passes: passListOf(popup, passes, { q, show }, c.now),
    editor:
      popup.status === "cancelled"
        ? null
        : {
            draft: draftOf(popup),
            ...choices,
            /** What passes and the table hold, so the preview shows what buyers see left. */
            usage: l.usage,
            /** Its waitlist, so the preview shows Join the waitlist and the checks know when it closes. */
            waitlist: waitlist && {
              id: waitlist.id,
              title: waitlist.title,
              phase: waitlistPhase(waitlist, c.now),
              opensAt: waitlist.opensAt,
              closesAt: waitlist.closesAt,
              url: "/waitlist",
            },
            /** People emailed if its time or place changes. */
            holders: passes.filter((x) => x.status === "paid").length,
          },
  };
}

/** Whether it can still be cancelled: published, and not over. @param {Popup} p @param {Date} now */
const cancellable = (p, now) => p.status === "published" && Date.parse(p.endsAt) > now.getTime();

/**
 * The confirmation before a pop-up is cancelled: who hears about it and what goes back to them. One that can't be
 * cancelled any more goes back to its page.
 * @param {AdminCtx} c @param {string} id
 */
export async function loadCancelPopup(c, id) {
  if (!ID.test(id)) return null;
  const [popup, passes] = await Promise.all([getPopup(c.env.DB, id), passesOf(c.env.DB, id, c.now)]);
  if (!popup) return null;
  if (!cancellable(popup, c.now)) return { redirect: `/admin/popups/${popup.id}` };
  const paid = passes.filter((x) => x.status === "paid");
  return {
    popup: { id: popup.id, title: popup.title, when: whenText(popup) },
    holders: paid.length,
    slices: slicesOf(paid),
    owedSen: paid.reduce((n, x) => n + x.totalSen, 0),
    /** Handed over already, so they keep their slices and get nothing back. */
    collected: passes.filter((x) => x.status === "collected").length,
    paying: passes.filter((x) => x.status === "pending_payment").length,
  };
}

// ---- Actions ----

/** The pop-up a form acts on, from its hidden `id`. @param {AdminCtx} c @param {FormData} form */
async function namedPopup(c, form) {
  const id = field(form, "id", 40);
  return { id, popup: ID.test(id) ? await getPopup(c.env.DB, id) : null };
}

/**
 * Where an action goes when its pop-up isn't there (deleted in another tab, say): its address, which says so.
 * @param {string} id @returns {{ to: string }}
 */
const gone = (id) => ({ to: ID.test(id) ? `/admin/popups/${id}` : "/admin/popups" });

/** @param {Posted} d */
const readers = (d) => ({
  read: (/** @type {string} */ k) => one(d, k),
  readAll: (/** @type {string} */ k) => many(d, k),
});

/**
 * Create a draft. An address she typed is hers to change; one made from the title takes the next free number, as
 * Duplicate does. With no cut-off, pre-orders close at 8pm the evening before.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string } | EditorError>}
 */
export async function createPopup(c, form) {
  const draft = postedOf(form);
  const { read, readAll } = readers(draft);
  const parsed = parsePopupForm(read, readAll);
  const id = newPopupId(one(draft, "id"), one(draft, "title"));
  /** @type {Record<string, string>} */
  const errors = parsed.ok ? {} : { ...parsed.errors };
  // Without a title there is nothing to make an address from, and the title's own complaint says so.
  if (!id && (one(draft, "id").trim() || one(draft, "title").trim()))
    errors.id = "Use lowercase letters, numbers and hyphens, e.g. popup-02.";
  if (!id || !parsed.ok || Object.keys(errors).length) return editorError(draft, errors);
  const fields = { ...parsed.value, cutoffAt: parsed.value.cutoffAt ?? defaultCutoff(parsed.value, c.now) };
  const typed = Boolean(one(draft, "id").trim());
  for (let n = 1; n <= (typed ? 1 : 20); n++) {
    const tried = n === 1 ? id : `${id.slice(0, 36).replace(/-+$/, "")}-${n}`;
    if (ID.test(tried) && (await insertPopup(c.env.DB, tried, fields, c.now)))
      return { to: withFlash(`/admin/popups/${tried}`, "popup_created") };
  }
  return editorError(draft, { id: "This URL is already in use." });
}

/** @param {string} error @returns {{ ok: false, refused: EditorError }} */
const refusedAll = (error) => ({ ok: false, refused: { error, errors: {} } });
const STALE = "This pop-up was updated elsewhere. Reload the page to see the latest version.";

/**
 * Store what the editor sent. Sold slices and passes can't be edited away, a default cut-off follows a new date, and
 * pass holders get a change notice when the time or place of a published pop-up changes. The form's `base` is the
 * version she was editing: a save over a newer one is refused, unless that one came from this same open editor (`editor`)
 * and its answer was lost. The editor then still shows the times it knew, `wasStartsAt` and `wasCutoffAt`. `check` can refuse the fields before anything is stored.
 * @param {AdminCtx} c @param {Popup} popup @param {FormData} form @param {(f: PopupFields) => FormError | null} [check]
 * @returns {Promise<{ ok: true, fields: PopupFields, updatedAt: string } | { ok: false, refused: EditorError }>}
 */
async function store(c, popup, form, check) {
  const draft = postedOf(form);
  const editor = one(draft, "editor").slice(0, 40);
  const sent = one(draft, "base");
  const behind = Boolean(sent) && sent !== popup.updatedAt;
  if (behind && !(await savedBy(c.env.DB, popup.id, editor))) return refusedAll(STALE);
  const base = sent && popup.updatedAt;
  const known = { startsAt: one(draft, "wasStartsAt"), cutoffAt: one(draft, "wasCutoffAt") };
  const before = behind && Date.parse(known.startsAt) && Date.parse(known.cutoffAt) ? known : popup;
  const follows = cutoffFollowsDate(before, {
    date: one(draft, "date"),
    start: one(draft, "start"),
    cutoffDate: one(draft, "cutoffDate"),
    cutoffTime: one(draft, "cutoffTime"),
  });
  // A default cut-off that follows the date is left out of the parse, so the old evening isn't checked against the
  // new start, and is worked out again from it.
  const { read, readAll } = readers(follows ? { ...draft, cutoffDate: "", cutoffTime: "" } : draft);
  const parsed = parsePopupForm(read, readAll);
  if (!parsed.ok) return { ok: false, refused: editorError(draft, parsed.errors) };
  // A draft treats an empty cut-off as a new pop-up does, so fixing a past date still gets the evening before.
  const unset = popup.status === "draft" && !one(draft, "cutoffDate") && !one(draft, "cutoffTime");
  const typed = follows || unset ? { ...parsed.value, cutoffAt: defaultCutoff(parsed.value, c.now) } : parsed.value;
  const fields = { ...typed, ...accessKept(earlyNow(popup), typed, c.now) };
  const [usage, passes] = await Promise.all([usageOf(c.env.DB, popup.id, c.now), passesOf(c.env.DB, popup.id, c.now)]);
  const problem = editProblem(popup, fields, usage);
  if (problem) return { ok: false, refused: editorError(draft, problemErrors(draft, problem)) };
  const no = check?.(fields);
  if (no) return { ok: false, refused: { ...no, errors: no.field ? { [no.field]: no.error } : {} } };
  const notify =
    popup.status === "published" &&
    Date.parse(popup.endsAt) > c.now.getTime() &&
    scheduleChanged(popup, fields) &&
    passes.some((x) => x.status === "paid");
  if (!(await updatePopup(c.env.DB, popup.id, fields, { notify, base, editor }, c.now))) {
    const [current, held] = await Promise.all([getPopup(c.env.DB, popup.id), usageOf(c.env.DB, popup.id, c.now)]);
    if (base && current?.updatedAt !== base) return refusedAll(STALE);
    // Passes were bought while she edited. Ask again with today's counts, so the message sits by what no longer fits.
    const late = editProblem(popup, fields, held);
    return {
      ok: false,
      refused: editorError(
        draft,
        late
          ? problemErrors(draft, { ...late, error: `New passes were sold while you were editing. ${late.error}` })
          : {
              title:
                "New passes were sold while you were editing and conflict with your changes. Review and save again.",
            },
      ),
    };
  }
  return { ok: true, fields, updatedAt: c.now.toISOString() };
}

/** Save the editor. See `store`. @param {AdminCtx} c @param {FormData} form @returns {Promise<{ to: string } | EditorError>} */
export async function savePopup(c, form) {
  const { id, popup } = await namedPopup(c, form);
  if (!popup) return gone(id);
  if (popup.status === "cancelled") return { to: `/admin/popups/${popup.id}` };
  // On the website, a save can't open pre-orders ahead of the waitlist either, unless they already were.
  const waitlist = popup.status === "published" ? await waitlistForPopup(c.env.DB, popup.id) : null;
  const guarded = waitlist && !waitlistProblem(c, popup, waitlist);
  const saved = await store(c, popup, form, (fields) => (guarded ? waitlistProblem(c, fields, waitlist) : null));
  return saved.ok ? { to: withFlash(`/admin/popups/${popup.id}`, "saved") } : saved.refused;
}

/**
 * What an autosave stored, for the editor to carry on from: the version its next save is based on, and the cut-off,
 * which moves with the date.
 * @typedef {{ saved: { updatedAt: string, title: string, startsAt: string, cutoffAt: string | null } }} Autosaved
 */

/**
 * Save a draft as she types. Only a draft: a published pop-up is on the website and its pass holders hear about
 * changes, so that one waits for her to press Save.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<Autosaved | EditorError>}
 */
export async function autosavePopup(c, form) {
  const { popup } = await namedPopup(c, form);
  if (!popup) return { error: "This draft has been deleted.", errors: {} };
  if (popup.status !== "draft") return { error: STALE, errors: {} };
  const saved = await store(c, popup, form);
  if (!saved.ok) return saved.refused;
  const { title, startsAt, cutoffAt } = saved.fields;
  return { saved: { updatedAt: saved.updatedAt, title, startsAt, cutoffAt } };
}

/**
 * Why these fields can't go on the website, naming the editor's field to change.
 * @param {AdminCtx} c @param {PopupFields} f @param {Awaited<ReturnType<typeof waitlistForPopup>>} waitlist
 */
function publishProblem(c, f, waitlist) {
  if (Date.parse(f.endsAt) <= c.now.getTime())
    return { error: "The pop-up date is in the past. Update the date before publishing.", field: "date" };
  if (offersPreorders(f) && Date.parse(cutoffAt(f)) <= c.now.getTime())
    return {
      error: `The pre-order closing time (${dateTime(cutoffAt(f))}) is in the past. Update or clear it before publishing.`,
      field: "cutoff",
    };
  return waitlistProblem(c, f, waitlist);
}

/**
 * Why a pop-up can't be on the website while its waitlist is still open: anyone could buy before invitations go out.
 * @param {AdminCtx} c @param {PopupFields} f @param {Awaited<ReturnType<typeof waitlistForPopup>>} waitlist
 */
const waitlistProblem = (c, f, waitlist) =>
  waitlist && opensBeforeWaitlistCloses(f, waitlist, c.now)
    ? {
        error: `Pre-orders must open after the ${waitlist.title} waitlist closes (${dateTime(waitlist.closesAt)}).`,
        field: "opens",
      }
    : null;

/**
 * Put a draft on the website, unless its time or its cut-off has passed. The editor sends what is on her screen with
 * it, which is saved first, so what goes up is what she sees.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function publishPopup(c, form) {
  const { id, popup } = await namedPopup(c, form);
  if (!popup) return gone(id);
  const waitlist = await waitlistForPopup(c.env.DB, popup.id);
  if (form.has("title")) {
    // Published or cancelled in another tab: what she typed here isn't what would be up.
    if (popup.status !== "draft") return { error: STALE };
    const saved = await store(c, popup, form, (fields) => publishProblem(c, fields, waitlist));
    if (!saved.ok) return saved.refused;
  } else {
    const problem = publishProblem(c, popup, waitlist);
    if (problem) return problem;
  }
  // Already published in another tab is what she asked for; cancelled there isn't.
  if (!(await setPopupStatus(c.env.DB, popup.id, ["draft"], "published", c.now)) && popup.status === "cancelled")
    return { error: "Cancelled pop-ups can't be published. Duplicate the pop-up instead." };
  return { to: withFlash(`/admin/popups/${popup.id}`, "published") };
}

/** @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function unpublishPopup(c, form) {
  const { id, popup } = await namedPopup(c, form);
  if (!popup) return gone(id);
  if (!(await setPopupStatus(c.env.DB, popup.id, ["published"], "draft", c.now)))
    return { error: "Pop-ups with sold passes can't be unpublished. Cancel the pop-up instead." };
  return { to: withFlash(`/admin/popups/${popup.id}`, "unpublished") };
}

/**
 * End pre-orders now, before their time. Paid passes stay, and so does a checkout being paid: nobody else can order,
 * invited or not. The cron sends the prep list, as when they close by themselves. Pressed again, it has nothing to do.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function endPreorders(c, form) {
  const id = field(form, "id", 40);
  const live = ID.test(id) ? await livePopup(c.env.DB, id, c.now) : null;
  if (!live) return gone(id);
  const to = withFlash(`/admin/popups/${id}`, "preorders_ended");
  if (live.phase === "closed") return { to };
  if (!ordering(live)) return { error: "Nobody can pre-order from this pop-up now, so there is nothing to end." };
  const { popup } = live;
  return (await setPreordersEnded(c.env.DB, id, endedNow(popup, c.now), popup.updatedAt, c.now))
    ? { to }
    : { error: STALE };
}

/**
 * Cancel the pop-up and every pass. Unpaid checkouts are cancelled at CHIP so they can't be paid; paid passes are
 * cancelled and their holders emailed. The refund list on the page comes from the same passes. A pop-up that has
 * ended can't be cancelled: its uncollected passes are no-shows, not refunds. Sending it again for a cancelled
 * pop-up finishes any pass a failed first try left behind.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function cancelPopup(c, form) {
  const { id, popup } = await namedPopup(c, form);
  if (!popup) return gone(id);
  if (popup.status !== "cancelled" && Date.parse(popup.endsAt) <= c.now.getTime())
    return { error: "This pop-up has ended and can't be cancelled. Uncollected passes are recorded as no-shows." };
  await setPopupStatus(c.env.DB, popup.id, ["draft", "published"], "cancelled", c.now);
  for (const pass of await passesOf(c.env.DB, popup.id, c.now)) {
    if (pass.status === "pending_payment") await cancelUnpaid(c.env, pass, c.admin, c.now);
    if (pass.status === "paid") await moveOrder(c.env.DB, pass.id, ["paid"], "cancelled", c.admin, c.now);
  }
  const cancelled = await getPopup(c.env.DB, popup.id);
  if (cancelled) await sendCancellations(c.env, cancelled, c.now);
  return { to: withFlash(`/admin/popups/${popup.id}`, "popup_cancelled") };
}

/** Delete a draft that has no passes. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function deletePopup(c, form) {
  const id = field(form, "id", 40);
  if (!ID.test(id) || !(await deleteDraft(c.env.DB, id))) return gone(id);
  return { to: withFlash("/admin/popups", "deleted") };
}

/** A refund she made in the CHIP portal, marked done. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function markPassRefunded(c, form) {
  const { id, popup } = await namedPopup(c, form);
  if (!popup) return gone(id);
  const order = field(form, "order", 20);
  if (order) await setPassRefunded(c.env.DB, popup.id, order, c.admin, c.now);
  return { to: withFlash(`/admin/popups/${popup.id}`, "refunded") };
}

/** The pass a form names, if it belongs to this pop-up. @param {AdminCtx} c @param {Popup} popup @param {FormData} form */
async function namedPass(c, popup, form) {
  const order = field(form, "order", 20);
  const found = order ? await getPass(c.env.DB, order) : null;
  return found && found.popupId === popup.id ? found.pass : null;
}

/**
 * Cancel one paid pass that hasn't been collected, and email its holder: its slices go back on sale, and its refund
 * waits in "Refunds to make". Compare-and-set, so a pass handed over at the door a moment before stays collected.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function cancelPass(c, form) {
  const { id, popup } = await namedPopup(c, form);
  if (!popup) return gone(id);
  const pass = await namedPass(c, popup, form);
  if (!pass) return { to: `/admin/popups/${popup.id}` };
  if (Date.parse(popup.endsAt) <= c.now.getTime())
    return {
      error: `${pass.id} can't be cancelled because the pop-up has ended. Uncollected passes are recorded as no-shows.`,
    };
  if (!(await moveOrder(c.env.DB, pass.id, ["paid"], "cancelled", c.admin, c.now)))
    return {
      error:
        pass.status === "collected"
          ? `${pass.id} has already been collected and can't be cancelled.`
          : `${pass.id} isn't an active paid pass and can't be cancelled.`,
    };
  await sendPassCancelled(c.env, popup, c.now, pass.id);
  return { to: withFlash(`/admin/popups/${popup.id}`, "pass_cancelled", "refunds") };
}

/**
 * Send all of a cancelled pass's money back through CHIP. Its holder heard a refund was coming when it was cancelled.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function refundPass(c, form) {
  const { id, popup } = await namedPopup(c, form);
  if (!popup) return gone(id);
  const pass = await namedPass(c, popup, form);
  if (!pass?.paymentId || !(pass.paidAt || pass.paidAfterCancel))
    return { error: "This pass has no payment to refund." };
  const refunds = { to: `/admin/popups/${popup.id}#refunds` };
  if (pass.status !== "cancelled" || pass.refundedAt) return refunds;
  const sent = await refundPayment(
    c.env,
    { id: pass.id, paymentId: pass.paymentId, amountSen: pass.totalSen },
    { actor: c.admin, now: c.now },
  );
  if (sent.ok)
    return { to: withFlash(`/admin/popups/${popup.id}`, sent.pending ? "refund_pending" : "refund_sent", "refunds") };
  // Refunded from another tab a moment ago: the list shows it done.
  return sent.code === "conflict" ? refunds : { error: sent.error };
}

/**
 * The same pop-up again as a new draft, a whole number of weeks later so the weekday and times stay: at least a
 * week on, and never in the past. Passes and sales stay with the original. One made by invitation only by closing as it
 * opened gets the setting instead, with the same early access.
 * @param {Popup} p @param {Date} now @returns {PopupFields}
 */
export function duplicateFields(p, now) {
  const week = 7 * 24 * 60 * 60_000;
  const weeks = Math.max(1, Math.ceil((now.getTime() - Date.parse(p.startsAt)) / week));
  const shift = (/** @type {string} */ iso) => asMyt(new Date(Date.parse(iso) + weeks * week).toISOString());
  const invitedOnly = p.invitedOnly || inviteOnly(p);
  const opens = invitedOnly && !p.invitedOnly ? earlyFrom(p) : p.opensAt;
  const opensAt = opens ? shift(opens) : null;
  return {
    title: p.title,
    venue: p.venue,
    area: p.area,
    mapsQuery: p.mapsQuery,
    startsAt: shift(p.startsAt),
    endsAt: shift(p.endsAt),
    notes: p.notes,
    partners: p.partners,
    cover: p.cover,
    priceSen: p.priceSen,
    perPersonMax: p.perPersonMax,
    walkinReserve: p.walkinReserve,
    listReserve: p.listReserve,
    invitedOnly,
    opensAt,
    cutoffAt: p.cutoffAt ? shift(p.cutoffAt) : defaultCutoff({ startsAt: shift(p.startsAt), opensAt }, now),
    earlyHours: p.earlyHours,
    windowMinutes: p.windowMinutes,
    windowCapacity: p.windowCapacity,
    flavours: p.flavours,
  };
}

/** @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function duplicatePopup(c, form) {
  const { id, popup } = await namedPopup(c, form);
  if (!popup) return gone(id);
  const fields = duplicateFields(popup, c.now);
  const base = `${slugify(`${popup.title} ${eventDate(fields)}`).slice(0, 36)}`.replace(/-+$/, "");
  for (let n = 1; n <= 20; n++) {
    const tried = n === 1 ? base : `${base}-${n}`;
    if (ID.test(tried) && (await insertPopup(c.env.DB, tried, fields, c.now)))
      return { to: withFlash(`/admin/popups/${tried}`, "duplicated") };
  }
  return { to: `/admin/popups/${popup.id}` };
}

// ---- The prep list ----

/** @param {Pass} x */
const prepRow = (x) => ({ id: x.id, name: x.name, lines: linesText(x) });

/**
 * The prep list, to print: slices to set aside per flavour, and with collection windows, each window's passes. Null
 * when there is no such pop-up.
 * @param {AdminCtx} c @param {string} id
 */
export async function loadPrep(c, id) {
  const [l, all] = await Promise.all([livePopup(c.env.DB, id, c.now), passesOf(c.env.DB, id, c.now)]);
  if (!l) return null;
  const { popup } = l;
  const passes = all.filter(paidOrCollected).sort(tableOrder);
  const unpaid = all.filter((x) => x.status === "pending_payment");
  const windows = windowsOf(popup);
  return {
    popup: { id: popup.id, title: popup.title, venue: popup.venue },
    when: whenText(popup),
    unpaid: unpaid.length > 0,
    flavours: l.inv.flavours.map((f) => ({
      name: f.name,
      paid: qtyOf(passes, f.slug),
      unpaid: qtyOf(unpaid, f.slug),
      stock: f.stock,
      left: f.left,
    })),
    /** With collection windows, each window that has passes; null without windows. */
    windows: windows.length
      ? windows.flatMap((w) => {
          const xs = passes.filter((x) => x.windowId === w.id);
          if (!xs.length) return [];
          const flavours = popup.flavours.map((f) => ({ name: f.name, qty: qtyOf(xs, f.slug) })).filter((f) => f.qty);
          return [
            {
              label: rangeOf(w),
              flavours: flavours.map((f) => `${f.qty} ${f.name}`).join(", "),
              passes: xs.map(prepRow),
            },
          ];
        })
      : null,
    passes: passes.map(prepRow),
  };
}
