// @ts-check
// The waitlist in the admin: the ranked list with what people want, Marina's picks, invitations, "not this time",
// the settings and the export. Loaders and actions for app/routes/_shell/waitlist; see docs/waitlist.md.

import { returnPath, withFlash } from "../admin/ui.js";
import { getPopup, listPopups } from "../db/popups.js";
import {
  currentWaitlist,
  declineUninvited,
  entriesOf,
  entryKeys,
  getWaitlist,
  insertWaitlist,
  inviteEntries,
  listWaitlists,
  menuCakes,
  openInvitations,
  referredBy,
  revokeInvite,
  setNote,
  setPick,
  updateWaitlist,
  waitlistOfEntry,
} from "../db/waitlist.js";
import { dateTime } from "../domain/dates.js";
import { earlyFrom, leftForOthers, mytInstant, mytParts, opensAt } from "../domain/popup.js";
import {
  BEEN,
  byRank,
  expectedSlices,
  inviteSuggestion,
  offerOf,
  opensBeforeWaitlistCloses,
  SOURCES,
  scoreOf,
  waitlistPhase,
} from "../domain/waitlist.js";
import { inviteUrl } from "../emails/waitlist.js";
import { field } from "../http.js";
import { livePopup } from "../popups/live.js";
import { runWaitlistSchedules, sendInvitations } from "./notify.js";

/** @typedef {import("../admin/app.js").AdminCtx} AdminCtx */
/** @typedef {import("../admin/app.js").ActionResult} ActionResult */
/** @typedef {import("../admin/app.js").Ctx} Ctx */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../db/waitlist.js").Entry} Entry */
/** @typedef {import("../popups/live.js").Live} Live */

const ENTRY_ID = /^[0-9a-f-]{36}$/;
const WAITLIST_ID = /^waitlist-[0-9]{2,4}$/;
export const PAGE_SIZE = 50;
/** How many of the next to be invited the plan names. */
const NAMES = 10;

/** Which signups a list shows. */
export const SHOWS = /** @type {const} */ ({
  all: "Everyone",
  review: "To review",
  shortlist: "Shortlisted",
  invited: "Invited",
  bought: "Pre-ordered",
  passed: "Not this time",
});
/** @typedef {keyof typeof SHOWS} Show */
/** @param {string} v @returns {v is Show} */
const isShow = (v) => Object.hasOwn(SHOWS, v);

/** @typedef {"bought" | "paying"} PassState */

/**
 * A pass that holds slices or has been paid counts as pre-ordered; one still being paid is "paying".
 * @param {Entry} e @returns {PassState | null}
 */
export const passState = (e) =>
  !e.pass ? null : e.pass.status === "pending_payment" ? "paying" : e.pass.status === "cancelled" ? null : "bought";

/** @param {Entry} e @param {Show} show */
function shows(e, show) {
  const state = passState(e);
  switch (show) {
    case "all":
      return true;
    case "review":
      return e.pick === 0 && !e.inviteId && !state && !e.declinedAt;
    case "shortlist":
      return e.pick === 1 && !e.inviteId;
    case "invited":
      return Boolean(e.inviteId) && state !== "bought";
    case "bought":
      return state === "bought";
    case "passed":
      return e.pick === -1 || Boolean(e.declinedAt);
  }
}

/** Whether Marina can invite this signup: not invited, not set aside, hasn't bought. @param {Entry} e */
const invitable = (e) => !e.inviteId && e.pick !== -1 && !passState(e);
/**
 * Whether they come up when she invites the next few. Someone told "not this time" does only when she picks them
 * herself, and so does someone on the priority list: they already have a place, and an invitation would use up a slice
 * meant for someone who hasn't.
 * @param {Entry} e
 */
const nextUp = (e) => invitable(e) && !e.declinedAt && !e.priority;

/**
 * Every signup ranked, with its score and place. One ranking feeds the list, the invite buttons and the export.
 * @param {Entry[]} entries
 */
export function rank(entries) {
  return entries
    .map((e) => {
      const score = scoreOf({
        priority: e.priority,
        stamps: e.stamps,
        customer: e.customer,
        confirmed: e.confirmedAt !== null,
        referrals: e.referrals,
        whyLength: e.why.length,
      });
      return { ...e, score: score.total, parts: score.parts, rank: 0 };
    })
    .sort(byRank)
    .map((e, i) => ({ ...e, rank: i + 1 }));
}
/** @typedef {ReturnType<typeof rank>[number]} Ranked */

/** @param {string} q @param {Entry} e */
function matches(q, e) {
  const words = q.toLowerCase();
  const digits = q.replace(/\D/g, "");
  return (
    e.name.toLowerCase().includes(words) ||
    e.email.includes(words) ||
    e.code === q.toUpperCase() ||
    (digits.length >= 4 && e.phone.replace(/\D/g, "").includes(digits.replace(/^0/, "")))
  );
}

/** @param {Map<string, number>} m @param {string} k */
const bump = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);

/** What everyone together said: flavours wanted, slices, who they are and how they found us. @param {Entry[]} entries */
function demandOf(entries) {
  const flavours = new Map();
  const been = new Map();
  const sources = new Map();
  for (const e of entries) {
    for (const f of e.flavours) bump(flavours, f);
    bump(been, e.been);
    if (e.source) bump(sources, e.source);
  }
  const share = (/** @type {number} */ n) => (entries.length ? Math.round((n / entries.length) * 100) : 0);
  const listOf = (/** @type {Map<string, number>} */ m, /** @type {(k: string) => string} */ label) =>
    [...m]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([k, n]) => ({ label: label(k), count: n, share: share(n) }));
  return {
    flavours: listOf(flavours, (k) => k),
    been: listOf(been, (k) => BEEN[/** @type {keyof typeof BEEN} */ (k)] ?? k),
    sources: listOf(sources, (k) => SOURCES[/** @type {keyof typeof SOURCES} */ (k)] ?? k),
    slices: entries.reduce((n, e) => n + e.slices, 0),
  };
}

/**
 * Whether invitations to this pop-up would mean anything now, and why not. An invitation is early access, so the
 * pop-up must be published, have an early window, and not have opened to everyone or sold out.
 * @param {Live | null} live @param {Date} now @returns {string | null}
 */
export function inviteProblem(live, now) {
  if (!live) return "Choose the pop-up these invitations are for, in the waitlist's settings.";
  const p = live.popup;
  if (p.status !== "published") return `Publish ${p.title} first, so its page is there when the invitations arrive.`;
  const from = earlyFrom(p);
  const until = opensAt(p);
  if (!from || !until)
    return `${p.title} has no early access, so an invitation couldn't get anyone in before everyone else. In the pop-up, set when pre-orders open and the early access hours.`;
  if (now.getTime() >= Date.parse(until)) return `Pre-orders for ${p.title} are already open to everyone.`;
  if (live.phase === "sold_out") return `${p.title} is sold out.`;
  if (live.kept && !leftForOthers(live))
    return `The only slices left are the ${live.kept} kept for the priority list. To invite more people, add slices or keep fewer for the list, in the pop-up.`;
  if (["closed", "live", "done", "cancelled"].includes(live.phase)) return `${p.title} isn't taking pre-orders.`;
  return null;
}

/**
 * The waitlist screen: the ranked signups (one page of a filter or search), what they want, and the invitation plan.
 * @param {AdminCtx} c @param {{ w?: string, show?: string, q?: string, page?: string }} query
 */
export async function loadWaitlist(c, query) {
  const all = await listWaitlists(c.env.DB);
  const w =
    (query.w && all.find((x) => x.id === query.w)) || (await currentWaitlist(c.env.DB, c.now)) || all[0] || null;
  if (!w) return { section: /** @type {const} */ ("waitlist"), waitlist: null, waitlists: [] };
  const [entries, live] = await Promise.all([
    entriesOf(c.env.DB, w, c.now),
    w.popupId ? livePopup(c.env.DB, w.popupId, c.now) : null,
  ]);
  const ranked = rank(entries);
  const show = query.show && isShow(query.show) ? query.show : "all";
  const q = (query.q ?? "").trim().slice(0, 100);
  const listed = ranked.filter((e) => (q ? matches(q, e) : shows(e, show)));
  const pages = Math.max(1, Math.ceil(listed.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1));

  const perPersonMax = live?.popup.perPersonMax ?? 0;
  const outstanding = ranked.filter((e) => e.inviteId && !passState(e));
  const expectedOutstanding = outstanding.reduce((n, e) => n + expectedSlices(e.slices, perPersonMax), 0);
  // An invitation can't take a slice kept for the priority list.
  const poolLeft = live ? leftForOthers(live) : 0;
  const next = ranked.filter(nextUp);
  const shortlisted = next.filter((e) => e.pick === 1);
  const unclaimed = Math.max(0, poolLeft - expectedOutstanding);
  const now = c.now.getTime();

  /** @type {Record<Show, number>} */
  const counts = { all: 0, review: 0, shortlist: 0, invited: 0, bought: 0, passed: 0 };
  for (const e of ranked) for (const s of /** @type {Show[]} */ (Object.keys(SHOWS))) if (shows(e, s)) counts[s]++;

  return {
    section: /** @type {const} */ ("waitlist"),
    waitlist: w,
    waitlists: all.map((x) => ({ id: x.id, title: x.title })),
    phase: waitlistPhase(w, c.now),
    show,
    query: q,
    page,
    pages,
    counts,
    total: listed.length,
    rows: listed.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((e) => ({
      id: e.id,
      rank: e.rank,
      name: e.name,
      phone: e.phone,
      email: e.email,
      been: BEEN[e.been] ?? e.been,
      flavours: e.flavours,
      slices: e.slices,
      why: e.why,
      score: e.score,
      pick: e.pick,
      priority: e.priority,
      stamps: e.stamps,
      customer: e.customer,
      hints: e.hints,
      confirmed: e.confirmedAt !== null,
      referrals: e.referrals,
      invited: e.inviteId !== null,
      inviteSent: e.inviteSent,
      declined: e.declinedAt !== null,
      pass: e.pass ? { id: e.pass.id, state: passState(e) } : null,
      canInvite: invitable(e),
    })),
    stats: {
      joined: ranked.length,
      today: ranked.filter((e) => now - Date.parse(e.createdAt) < 24 * 60 * 60_000).length,
      confirmed: ranked.filter((e) => e.confirmedAt).length,
      invited: ranked.filter((e) => e.inviteId).length,
      inviteSent: ranked.filter((e) => e.inviteId && e.inviteSent).length,
      /** Their invitation email failed. The cron tries again, less and less often. */
      inviteFailed: ranked.filter((e) => e.inviteId && !e.inviteSent && e.inviteFailed).map((e) => e.name),
      bought: ranked.filter((e) => passState(e) === "bought").length,
      declined: ranked.filter((e) => e.declinedAt).length,
      declineSent: ranked.filter((e) => e.declinedAt && e.declineSent).length,
      /** Who "not this time" would go to now. */
      undecided: ranked.filter((e) => !e.inviteId && !passState(e) && !e.declinedAt && !e.priority).length,
    },
    demand: demandOf(ranked),
    popup: live
      ? {
          id: live.popup.id,
          title: live.popup.title,
          status: live.popup.status,
          phase: live.phase,
          earlyFrom: earlyFrom(live.popup),
          opensAt: opensAt(live.popup),
          poolLeft,
          kept: live.kept,
          perPersonMax,
        }
      : null,
    plan: {
      problem: inviteProblem(live, c.now),
      unclaimed,
      left: next.length,
      /** Who the next few are, in the order they'd be invited, and where among them an address isn't confirmed. */
      names: next.slice(0, NAMES).map((e) => e.name),
      unconfirmed: next.flatMap((e, i) => (e.confirmedAt ? [] : [i])),
      shortlisted: shortlisted.length,
      suggestion: inviteSuggestion(
        next.map((e) => e.slices),
        unclaimed,
        perPersonMax,
      ),
      /** Inviting everyone left wouldn't take every slice, so there is nothing to choose between. */
      spare: next.reduce((n, e) => n + expectedSlices(e.slices, perPersonMax), 0) < unclaimed,
    },
  };
}

/** One signup, with why it ranks where it does and who it brought. @param {AdminCtx} c @param {string} id */
export async function loadWaitlistEntry(c, id) {
  if (!ENTRY_ID.test(id)) return null;
  const waitlistId = await waitlistOfEntry(c.env.DB, id);
  const w = waitlistId ? await getWaitlist(c.env.DB, waitlistId) : null;
  if (!w) return null;
  const [entries, friends, live] = await Promise.all([
    entriesOf(c.env.DB, w, c.now),
    referredBy(c.env.DB, id),
    w.popupId ? livePopup(c.env.DB, w.popupId, c.now) : null,
  ]);
  const ranked = rank(entries);
  const e = ranked.find((x) => x.id === id);
  if (!e) return null;
  const referrer = e.referredBy ? ranked.find((x) => x.id === e.referredBy) : undefined;
  const keys = e.invitePopupId ? await entryKeys(c.env.DB, e.id) : null;
  const link = keys && e.invitePopupId ? inviteUrl(c.env.SITE_URL, keys, e.invitePopupId) : null;
  return {
    section: /** @type {const} */ ("waitlist"),
    waitlist: { id: w.id, title: w.title },
    of: ranked.length,
    entry: {
      ...e,
      beenLabel: BEEN[e.been] ?? e.been,
      sourceLabel: e.source ? (SOURCES[/** @type {keyof typeof SOURCES} */ (e.source)] ?? e.source) : "",
      passState: passState(e),
      canInvite: invitable(e),
    },
    friends,
    referrer: referrer ? { id: referrer.id, name: referrer.name } : null,
    /** Other signups on this phone: a family sharing one, or one person trying twice. */
    samePhone: ranked.filter((x) => x.id !== e.id && x.phone === e.phone).map((x) => ({ id: x.id, name: x.name })),
    /** Signups from the same network. Many from one can be a household, an office, or someone gaming the list. */
    sameNetwork: e.clientKey ? ranked.filter((x) => x.clientKey === e.clientKey).length : 0,
    inviteProblem: inviteProblem(live, c.now),
    /** Their own invitation link, for Marina to send again by hand. Whoever has it can use the invitation. */
    invite: link
      ? {
          url: link,
          message: `Hi ${e.name}, here's your invitation to pre-order at ${live?.popup.title ?? "our pop-up"}: ${link} Please keep the link to yourself: whoever opens it can use it.`,
        }
      : null,
  };
}

/** The settings form: the waitlist, the pop-ups it can invite to, and the menu it offers by default. @param {AdminCtx} c @param {string} [id] */
export async function loadWaitlistSettings(c, id) {
  const all = await listWaitlists(c.env.DB);
  const w = id ? all.find((x) => x.id === id) : ((await currentWaitlist(c.env.DB, c.now)) ?? all[0]);
  const [coming, menu, chosen] = await Promise.all([
    listPopups(c.env.DB, { statuses: ["draft", "published"], endedAfter: c.now.toISOString() }),
    menuCakes(c.env.DB),
    w?.popupId ? getPopup(c.env.DB, w.popupId) : null,
  ]);
  // The one already chosen stays in the list once it's over or cancelled, so saving something else doesn't unset it.
  const popups = chosen && !coming.some((p) => p.id === chosen.id) ? [chosen, ...coming] : coming;
  const at = (/** @type {string} */ iso) => mytParts(iso);
  return {
    section: /** @type {const} */ ("waitlist"),
    waitlist: w
      ? {
          id: w.id,
          title: w.title,
          opens: at(w.opensAt),
          closes: at(w.closesAt),
          popupId: w.popupId ?? "",
          flavours: w.flavours.join("\n"),
        }
      : null,
    popups: popups.map((p) => ({ id: p.id, title: p.title, status: p.status, startsAt: p.startsAt })),
    /** What the form asks about when she lists nothing here, and the pop-up those cakes are from, if they are. */
    offered: offerOf({ flavours: [] }, chosen, menu).cakes.map((cake) => cake.name),
    offeredAt: chosen?.status === "published" && chosen.flavours.length ? chosen.title : null,
    waitlists: all.map((x) => ({ id: x.id, title: x.title, opensAt: x.opensAt, closesAt: x.closesAt })),
  };
}

// ---- Actions ----

/** The waitlist a form names, or null. @param {AdminCtx} c @param {FormData} form */
async function waitlistOf(c, form) {
  const id = field(form, "waitlistId", 20);
  return WAITLIST_ID.test(id) ? getWaitlist(c.env.DB, id) : null;
}

/** Where to land after acting on the list: the page she was on, if it's an admin page. @param {FormData} form @param {string} fallback */
const back = (form, fallback) => returnPath(field(form, "back", 300), fallback);

/** Shortlist, set aside, or clear a signup. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function pickEntry(c, form) {
  const w = await waitlistOf(c, form);
  const id = field(form, "id", 36);
  const raw = Number(field(form, "pick", 2));
  const pick = raw === 1 ? 1 : raw === -1 ? -1 : 0;
  if (!w || !ENTRY_ID.test(id)) return { to: "/admin/waitlist" };
  if (!(await setPick(c.env.DB, w.id, id, pick, c.now)))
    return {
      error: (await waitlistOfEntry(c.env.DB, id))
        ? "They're invited, so they could still buy. Take back the invitation first."
        : "They're no longer on the waitlist.",
    };
  return { to: back(form, "/admin/waitlist") };
}

/** @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function saveEntryNote(c, form) {
  const w = await waitlistOf(c, form);
  const id = field(form, "id", 36);
  const note = field(form, "note", 300);
  if (!w || !ENTRY_ID.test(id)) return { to: "/admin/waitlist" };
  if (!(await setNote(c.env.DB, w.id, id, note, c.now))) return { error: "They're no longer on the waitlist." };
  return { to: withFlash(`/admin/waitlist/${id}`, note ? "noted" : "note_cleared") };
}

/**
 * Invite signups: the next `count` in ranking order, or the ones ticked (`ids`), or the shortlist (`which=shortlist`).
 * Refused while invitations would mean nothing (see inviteProblem). The first emails go at once; the cron sends the rest.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function invite(c, form) {
  const w = await waitlistOf(c, form);
  if (!w) return { to: "/admin/waitlist" };
  const live = w.popupId ? await livePopup(c.env.DB, w.popupId, c.now) : null;
  const problem = inviteProblem(live, c.now);
  if (problem || !live) return { error: problem ?? "Choose the pop-up first." };
  const ranked = rank(await entriesOf(c.env.DB, w, c.now));
  const which = field(form, "which", 20);
  const ticked = new Set(form.getAll("ids").filter((v) => typeof v === "string"));
  /** @type {string[]} */
  let ids;
  if (ticked.size) ids = ranked.filter((e) => ticked.has(e.id) && invitable(e)).map((e) => e.id);
  else if (which === "shortlist") ids = ranked.filter((e) => e.pick === 1 && nextUp(e)).map((e) => e.id);
  else {
    const count = Number(field(form, "count", 5));
    if (!Number.isInteger(count) || count < 1 || count > 2000)
      return { error: "Invite a whole number of people, from 1.", field: "count" };
    ids = ranked
      .filter(nextUp)
      .slice(0, count)
      .map((e) => e.id);
  }
  if (!ids.length)
    return {
      error: ticked.size
        ? "Those people are already invited, set aside, or have pre-ordered."
        : which === "shortlist"
          ? "Nobody on the shortlist is waiting for an invitation."
          : "Everyone is already invited, set aside, or has pre-ordered.",
    };
  await inviteEntries(c.env.DB, w.id, ids, live.popup.id, c.now);
  c.waitUntil(sendInvitations(c.env, c.now));
  return { to: withFlash(back(form, `/admin/waitlist?w=${w.id}`), "invited") };
}

/**
 * The people ticked in the list: invite them (`do=invite`, the default), shortlist them (`do=shortlist`) or set them
 * aside (`do=pass`), so a busy evening's reading can be triaged in one pass.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function actOnTicked(c, form) {
  const what = field(form, "do", 10);
  if (what !== "shortlist" && what !== "pass") return invite(c, form);
  const w = await waitlistOf(c, form);
  if (!w) return { to: "/admin/waitlist" };
  const ids = [...new Set(form.getAll("ids").filter((v) => typeof v === "string"))].filter((id) => ENTRY_ID.test(id));
  if (!ids.length) return { error: "Tick some people first." };
  // Someone invited since the page was drawn stays as they are: they could still buy.
  await Promise.all(ids.map((id) => setPick(c.env.DB, w.id, id, what === "pass" ? -1 : 1, c.now)));
  return { to: withFlash(back(form, `/admin/waitlist?w=${w.id}`), what === "pass" ? "set_aside" : "shortlisted") };
}

/** Take back an invitation nobody has used. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function revoke(c, form) {
  const id = field(form, "id", 36);
  if (!ENTRY_ID.test(id)) return { to: "/admin/waitlist" };
  const done = await revokeInvite(c.env.DB, id, c.now);
  if (!done) return { error: "That invitation has been used for a pass, so it stays." };
  return { to: withFlash(`/admin/waitlist/${id}`, "invite_revoked") };
}

/**
 * Tell everyone not invited "not this time". Only once the waitlist has closed, so nobody who joins later is missed.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function declineRest(c, form) {
  const w = await waitlistOf(c, form);
  if (!w) return { to: "/admin/waitlist" };
  if (waitlistPhase(w, c.now) !== "closed")
    return { error: "Wait until the waitlist closes, so nobody who joins after this is left out." };
  const n = await declineUninvited(c.env.DB, w.id, c.now);
  if (!n) return { error: "Everyone not invited has already been told." };
  c.waitUntil(runWaitlistSchedules(c.env, c.now));
  return { to: withFlash(`/admin/waitlist?w=${w.id}`, "declines_queued") };
}

/**
 * A waitlist's fields from the form, or why they can't be saved.
 * @param {FormData} form
 * @returns {{ ok: true, value: import("../db/waitlist.js").WaitlistFields } | { ok: false, error: string, field: string }}
 */
export function waitlistFields(form) {
  const title = field(form, "title", 60);
  if (!title) return { ok: false, error: "Give the waitlist a name, such as the pop-up's.", field: "title" };
  const opensAt = mytInstant(field(form, "opensDate", 10), field(form, "opensTime", 5));
  if (!opensAt) return { ok: false, error: "Choose when it opens: a date and a time.", field: "opensDate" };
  const closesAt = mytInstant(field(form, "closesDate", 10), field(form, "closesTime", 5));
  if (!closesAt) return { ok: false, error: "Choose when it closes: a date and a time.", field: "closesDate" };
  if (Date.parse(closesAt) <= Date.parse(opensAt))
    return { ok: false, error: "It has to close after it opens.", field: "closesDate" };
  const popupId = field(form, "popupId", 40) || null;
  const flavours = [
    ...new Set(
      field(form, "flavours", 2000)
        .split("\n")
        .map((f) => f.trim().slice(0, 60))
        .filter(Boolean),
    ),
  ].slice(0, 20);
  return { ok: true, value: { title, opensAt, closesAt, popupId, flavours } };
}

/**
 * Why these settings would leave the waitlist open after anyone can pre-order at its published pop-up. The pop-up's own
 * editor refuses the same from its side.
 * @param {AdminCtx} c @param {import("../db/waitlist.js").WaitlistFields} f
 */
async function opensTooSoon(c, f) {
  const popup = f.popupId ? await getPopup(c.env.DB, f.popupId) : null;
  if (popup?.status !== "published" || !opensBeforeWaitlistCloses(popup, f, c.now)) return null;
  return {
    error: `Pre-orders for ${popup.title} open to everyone ${popup.opensAt ? dateTime(popup.opensAt) : "already"}, before this waitlist closes. Close it sooner, or open pre-orders later.`,
    field: "closesDate",
  };
}

/** Save the waitlist's settings. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function saveWaitlist(c, form) {
  const w = await waitlistOf(c, form);
  if (!w) return { to: "/admin/waitlist" };
  const parsed = waitlistFields(form);
  if (!parsed.ok) return { error: parsed.error, field: parsed.field };
  if (parsed.value.popupId !== w.popupId) {
    const popups = await listPopups(c.env.DB, { statuses: ["draft", "published"] });
    if (parsed.value.popupId && !popups.some((p) => p.id === parsed.value.popupId))
      return { error: "Choose a pop-up from the list.", field: "popupId" };
    // Changing it would hide people whose links still let them in at the pop-up they were invited to.
    const from = popups.find((p) => p.id === w.popupId && Date.parse(p.endsAt) > c.now.getTime());
    const held = from ? await openInvitations(c.env.DB, w.id, from.id, c.now) : 0;
    if (from && held)
      return {
        error: `${held === 1 ? "1 person holds an invitation" : `${held} people hold invitations`} to ${from.title}. Cancel that pop-up or take back the invitations before choosing another.`,
        field: "popupId",
      };
  }
  // Only when it's this change that does it, so the name of a waitlist already in that state can still be fixed.
  if (parsed.value.popupId !== w.popupId || parsed.value.closesAt !== w.closesAt) {
    const problem = await opensTooSoon(c, parsed.value);
    if (problem) return problem;
  }
  await updateWaitlist(c.env.DB, w.id, parsed.value, c.now);
  return { to: withFlash(`/admin/waitlist?w=${w.id}`, "saved") };
}

/** Start the next drop's waitlist. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function createWaitlist(c, form) {
  const parsed = waitlistFields(form);
  if (!parsed.ok) return { error: parsed.error, field: parsed.field };
  const problem = await opensTooSoon(c, parsed.value);
  if (problem) return problem;
  const all = await listWaitlists(c.env.DB);
  const n = Math.max(0, ...all.map((x) => Number(x.id.replace("waitlist-", "")) || 0)) + 1;
  const id = `waitlist-${String(n).padStart(2, "0")}`;
  if (!(await insertWaitlist(c.env.DB, id, parsed.value, c.now))) return { error: "Try that again." };
  return { to: withFlash(`/admin/waitlist?w=${id}`, "waitlist_created") };
}

// ---- The export ----

/** A spreadsheet cell: quoted, and never read as a formula. @param {unknown} v */
const cell = (v) => {
  const s = String(v ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replaceAll('"', '""')}"`;
};

/** Every signup, ranked, as CSV, with the answers and what the data knows. @param {Ranked[]} ranked */
export function waitlistCsv(ranked) {
  const head = [
    "Rank",
    "Score",
    "Name",
    "Email",
    "Phone",
    "Had our cake",
    "Flavours",
    "Slices",
    "Why",
    "Found us",
    "Future pop-ups",
    "Confirmed",
    "Priority list",
    "Pop-ups collected",
    "Cake customer",
    "Friends brought",
    "Marina's pick",
    "Invited",
    "Pre-ordered",
    "Pass",
    "Note",
    "Joined",
    "Landing",
  ];
  const rows = ranked.map((e) =>
    [
      e.rank,
      e.score,
      e.name,
      e.email,
      e.phone,
      BEEN[e.been] ?? e.been,
      e.flavours.join("; "),
      e.slices === 4 ? "4+" : e.slices,
      e.why,
      e.source ? (SOURCES[/** @type {keyof typeof SOURCES} */ (e.source)] ?? e.source) : "",
      e.updates ? "Yes" : "No",
      e.confirmedAt ? "Yes" : "No",
      e.priority ? "Yes" : "No",
      e.stamps,
      e.customer ? "Yes" : "No",
      e.referrals,
      e.pick === 1 ? "Shortlisted" : e.pick === -1 ? "Not this time" : "",
      e.invitedAt ?? "",
      passState(e) === "bought" ? "Yes" : passState(e) === "paying" ? "Paying" : "No",
      e.pass?.id ?? "",
      e.note,
      e.createdAt,
      e.landing,
    ]
      .map(cell)
      .join(","),
  );
  return `\ufeff${[head.map(cell).join(","), ...rows].join("\r\n")}\r\n`;
}

/** GET /admin/waitlist/<id>/export.csv. @param {Ctx} c */
async function exportCsv(c) {
  const w = await getWaitlist(c.env.DB, c.params[0] ?? "");
  if (!w) return new Response("Not found", { status: 404 });
  const body = waitlistCsv(rank(await entriesOf(c.env.DB, w, c.now)));
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${w.id}-${c.now.toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}

/** @type {import("../admin/app.js").Route[]} */
export const waitlistRawRoutes = [
  { method: "GET", path: /^\/admin\/waitlist\/(waitlist-[0-9]{2,4})\/export\.csv$/, handle: exportCsv },
];
