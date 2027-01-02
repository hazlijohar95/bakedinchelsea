// @ts-check
// The waitlist in the admin: the ranked list with what people want, Marina's picks, invitations, "not this time",
// the settings and the export. Loaders and actions for app/routes/_shell/waitlist; see docs/waitlist.md.

import { returnPath, withFlash } from "../admin/shared/ui.js";
import { PAGE_SIZE, SHOWS } from "../admin/shared/waitlist.js";
import { getPopup, listPopups, setRelease, startRounds, stopRounds } from "../db/popups.js";
import { emailsAndSales, priorityTold } from "../db/priority.js";
import {
  closeWaitlistNow,
  countEntries,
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
  releaseToSend,
  revokeInvite,
  setNote,
  setPick,
  updateWaitlist,
  waitlistOfEntry,
} from "../db/waitlist.js";
import { dateTime, todayInMalaysia } from "../domain/dates.js";
import { earlyFrom, earlyUntil, inviteOnly, mytInstant, mytParts } from "../domain/popup.js";
import { daytime, EACH, KEEP, keepAfter, listTurnEnds, nextDaytime, toOpen } from "../domain/rounds.js";
import { BEEN, offerOf, opensBeforeWaitlistCloses, SOURCES, waitlistPhase } from "../domain/waitlist.js";
import { inviteUrl } from "../emails/waitlist.js";
import { field } from "../http.js";
import { livePopup } from "../popups/live.js";
import { broughtOf, insightsOf, referrersOf, salesInsightsOf } from "./insights.js";
import { runWaitlistSchedules, sendInvitations } from "./notify.js";
import {
  emailsFrom,
  invitable,
  invitePlan,
  inviteProblem,
  nextUp,
  passState,
  rank,
  roundsProblem,
  scheduled,
} from "./plan.js";

/** @typedef {import("../admin/shared/waitlist.js").Show} Show */
/** @typedef {import("../admin/app.js").AdminCtx} AdminCtx */
/** @typedef {import("../admin/app.js").ActionResult} ActionResult */
/** @typedef {import("../admin/app.js").Ctx} Ctx */
/** @typedef {import("../domain/waitlist.js").Waitlist} Waitlist */
/** @typedef {import("../db/waitlist.js").Entry} Entry */
/** @typedef {import("./plan.js").Ranked} Ranked */
/** @typedef {import("../domain/popup.js").Live} Live */

const ENTRY_ID = /^[0-9a-f-]{36}$/;
const WAITLIST_ID = /^waitlist-[0-9]{2,4}$/;
/** How many of the next to be invited the plan names. */
const NAMES = 10;
/** The most people a waitlist's limit can be set to. */
const LIMIT_MAX = 100_000;

/** @param {string} v @returns {v is Show} */
const isShow = (v) => Object.hasOwn(SHOWS, v);

/** Whether a tab lists this signup. Referrers has an order of its own, from referrersOf. @param {Entry} e @param {Exclude<Show, "referrers">} show @param {Live | null} live */
function shows(e, show, live) {
  const state = passState(e);
  switch (show) {
    case "all":
      return true;
    case "review":
      return e.pick === 0 && !e.inviteId && !state && !e.declinedAt;
    case "shortlist":
      return e.pick === 1 && !e.inviteId;
    case "scheduled":
      return scheduled(e, live) && state !== "bought";
    case "invited":
      return Boolean(e.inviteId) && !scheduled(e, live) && state !== "bought";
    case "bought":
      return state === "bought";
    case "passed":
      return e.pick === -1 || Boolean(e.declinedAt);
  }
}

/** Whether someone invited for early access can be invited to order now instead. @param {Entry} e @param {Live | null} live */
const canOpen = (e, live) => scheduled(e, live) && !passState(e);

/** Whether someone's written answer has every word searched for, in any order. @param {string} q @param {Entry} e */
function saysIt(q, e) {
  const why = e.why.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((word) => why.includes(word));
}

/** @param {string} q @param {Entry} e */
function matches(q, e) {
  const words = q.toLowerCase();
  const digits = q.replace(/\D/g, "");
  return (
    e.name.toLowerCase().includes(words) ||
    e.email.includes(words) ||
    saysIt(q, e) ||
    e.code === q.toUpperCase() ||
    (digits.length >= 4 && e.phone.replace(/\D/g, "").includes(digits.replace(/^0/, "")))
  );
}

/**
 * What a tab or a search lists, in its order. A search looks through everyone, whatever the tab.
 * @param {Ranked[]} ranked @param {Live | null} live @param {{ show?: string, q?: string }} query
 */
function listing(ranked, live, query) {
  const show = query.show && isShow(query.show) ? query.show : "all";
  const q = (query.q ?? "").trim().slice(0, 100);
  const referrers = referrersOf(ranked);
  const listed = q
    ? ranked.filter((e) => matches(q, e))
    : show === "referrers"
      ? referrers.map((r) => r.entry)
      : ranked.filter((e) => shows(e, show, live));
  return { show, q, referrers, listed };
}

/** The waitlist asked for, or the one running now, or the newest. @param {AdminCtx} c @param {string} [id] */
async function chosenWaitlist(c, id) {
  const all = await listWaitlists(c.env.DB);
  const w = (id && all.find((x) => x.id === id)) || (await currentWaitlist(c.env.DB, c.now)) || all[0] || null;
  return { all, w };
}

/**
 * Automatic invitations as the page shows them: what starting would do, or how they stand. Null without a pop-up.
 * @param {AdminCtx} c @param {Live | null} live @param {ReturnType<typeof invitePlan>} plan
 */
async function roundsView(c, live, plan) {
  if (!live) return null;
  const { rounds } = live.popup;
  const [told, everyone] = await Promise.all([
    live.popup.listOpen ? priorityTold(c.env.DB, live.popup.id, c.now).then((m) => [...m.values()]) : [],
    rounds ? releaseToSend(c.env.DB, live.popup.id, c.now) : null,
  ]);
  const keep = rounds ? keepAfter(live, rounds) : Math.min(KEEP, live.kept);
  return {
    on: rounds !== null,
    problem: roundsProblem(live, c.now),
    keep,
    kept: live.kept,
    /** When the list's turn ends, or would if she started now. */
    listUntil: rounds?.listUntil ?? listTurnEnds(c.now),
    openedAt: rounds?.openedAt ?? null,
    /** How many slices open to the waitlist then. */
    opens: toOpen(live, keep),
    /** Opening some of every cake to the whole waitlist at once instead: how many, to how many people, and from what. */
    release: everyone && {
      each: rounds?.each ?? null,
      suggested: EACH,
      people: everyone.people.length,
      told: everyone.told,
      stock: {
        poolLeft: live.inv.poolLeft,
        flavours: live.inv.flavours.map(({ slug, preorderable, released }) => ({ slug, preorderable, released })),
      },
    },
    answering: plan.answering,
    expected: plan.expected,
    inviting: plan.invite.length,
    /** When invitations go on, if they have stopped for the night. */
    resting: daytime(c.now) ? null : nextDaytime(c.now).toISOString(),
    /** On the priority list and told, but without a pass, and those no email has reached. */
    list: {
      waiting: told.filter((e) => e.sentAt && !e.bought).length,
      unreached: told.filter((e) => !e.sentAt && !e.bought).length,
    },
  };
}

/**
 * The waitlist screen: the ranked signups (one page of a filter or search), and the invitation plan.
 * @param {AdminCtx} c @param {{ w?: string, show?: string, q?: string, page?: string }} query
 */
export async function loadWaitlist(c, query) {
  const { all, w } = await chosenWaitlist(c, query.w);
  if (!w) return { section: /** @type {const} */ ("waitlist"), waitlist: null, waitlists: [] };
  const [entries, live] = await Promise.all([
    entriesOf(c.env.DB, w, c.now),
    w.popupId ? livePopup(c.env.DB, w.popupId, c.now) : null,
  ]);
  const ranked = rank(entries);
  const { show, q, referrers, listed } = listing(ranked, live, query);
  /** What each one's link has brought, for the tab about that. */
  const brought = new Map(show === "referrers" && !q ? referrers.map((r) => [r.entry.id, r.brought]) : []);
  const pages = Math.max(1, Math.ceil(listed.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1));

  const planned = invitePlan(ranked, live, c.now);
  const { next, poolLeft, invite: _, ...plan } = planned;
  const waiting = ranked.filter((e) => scheduled(e, live));
  /** Those whose invitation works now, or will as soon as the email arrives. */
  const open = ranked.filter((e) => e.inviteId && !scheduled(e, live));
  const now = c.now.getTime();

  /** @type {Record<Show, number>} */
  const counts = {
    all: 0,
    review: 0,
    shortlist: 0,
    referrers: referrers.length,
    scheduled: 0,
    invited: 0,
    bought: 0,
    passed: 0,
  };
  for (const s of /** @type {Show[]} */ (Object.keys(SHOWS)))
    if (s !== "referrers") counts[s] = ranked.filter((e) => shows(e, s, live)).length;

  return {
    section: /** @type {const} */ ("waitlist"),
    now: c.now.toISOString(),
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
      been: e.been && BEEN[e.been],
      flavours: e.flavours,
      slices: e.slices,
      why: e.why,
      /** The search found it in their answer, so the list shows the whole of it. */
      whyFound: q !== "" && saysIt(q, e),
      score: e.score,
      pick: e.pick,
      priority: e.priority,
      stamps: e.stamps,
      customer: e.customer,
      missed: e.missed,
      hints: e.hints,
      confirmed: e.confirmedAt !== null,
      referrals: e.referrals,
      brought: brought.get(e.id) ?? null,
      invited: e.inviteId !== null,
      inviteSent: e.inviteSentAt !== null,
      scheduled: scheduled(e, live),
      declined: e.declinedAt !== null,
      pass: e.pass ? { id: e.pass.id, state: passState(e) } : null,
      canInvite: invitable(e),
      canOpen: !plan.problem && canOpen(e, live),
    })),
    stats: {
      joined: ranked.length,
      today: ranked.filter((e) => now - Date.parse(e.createdAt) < 24 * 60 * 60_000).length,
      byLink: ranked.filter((e) => e.referredBy).length,
      invited: waiting.length + open.length,
      /** How many of those wait for early access to open, their emails too. */
      scheduled: waiting.length,
      /** Of the rest, how many have been emailed. */
      inviteSent: open.filter((e) => e.inviteSentAt).length,
      /** Their invitation email failed. The cron tries again, less and less often. */
      inviteFailed: open.filter((e) => !e.inviteSentAt && e.inviteFailed).map((e) => e.name),
      bought: ranked.filter((e) => passState(e) === "bought").length,
      declined: ranked.filter((e) => e.declinedAt).length,
      declineSent: ranked.filter((e) => e.declinedAt && e.declineSent).length,
      /** Who "not this time" would go to now. */
      undecided: ranked.filter((e) => !e.inviteId && !passState(e) && !e.declinedAt && !e.priority).length,
    },
    popup: live
      ? {
          id: live.popup.id,
          title: live.popup.title,
          status: live.popup.status,
          phase: live.phase,
          earlyFrom: earlyFrom(live.popup),
          earlyUntil: earlyUntil(live.popup),
          inviteOnly: inviteOnly(live.popup),
          listOpen: live.popup.listOpen,
          invitesOpen: live.popup.invitesOpen,
          poolLeft,
          kept: live.kept,
          perPersonMax: live.popup.perPersonMax,
        }
      : null,
    rounds: await roundsView(c, live, planned),
    plan: {
      ...plan,
      left: next.length,
      /** Who the next few are, in the order they'd be invited, and where among them an address isn't confirmed. */
      names: next.slice(0, NAMES).map((e) => e.name),
      unconfirmed: next.flatMap((e, i) => (e.confirmedAt ? [] : [i])),
      /** Everyone left, in the same order, so the page invites the people it named and nobody else. */
      ids: next.map((e) => e.id),
      shortlist: next.filter((e) => e.pick === 1).map((e) => e.id),
      /** Invited for when early access opens, whom she can invite to order now instead. */
      scheduled: waiting.filter((e) => canOpen(e, live)).map((e) => e.id),
    },
  };
}

/**
 * Everyone on all the pages of a list, in its order, for going from one person to the next.
 * @param {AdminCtx} c @param {{ w?: string, show?: string, q?: string }} query
 */
export async function loadWaitlistOrder(c, query) {
  const { w } = await chosenWaitlist(c, query.w);
  if (!w) return [];
  const [entries, live] = await Promise.all([
    entriesOf(c.env.DB, w, c.now),
    w.popupId ? livePopup(c.env.DB, w.popupId, c.now) : null,
  ]);
  return listing(rank(entries), live, query).listed.map((e) => e.id);
}

/** The Insights screen: what everyone on a waitlist adds up to, and what its pop-up has sold. @param {AdminCtx} c @param {string} [id] */
export async function loadWaitlistInsights(c, id) {
  const { w } = await chosenWaitlist(c, id);
  if (!w) return null;
  const [entries, popup, from] = await Promise.all([
    entriesOf(c.env.DB, w, c.now),
    w.popupId ? getPopup(c.env.DB, w.popupId) : null,
    w.popupId ? emailsAndSales(c.env.DB, w.popupId) : null,
  ]);
  const ranked = rank(entries);
  return {
    section: /** @type {const} */ ("waitlist"),
    waitlist: { id: w.id, title: w.title },
    joined: ranked.length,
    ...insightsOf(ranked, w, c.now),
    /** Null until the waitlist has a pop-up. */
    sales: popup &&
      from && {
        popup: { id: popup.id, title: popup.title },
        ...salesInsightsOf(from, popup, c.now),
        /** People here who pre-ordered some other way, such as by a place on the priority list. */
        otherWays: Math.max(
          0,
          ranked.filter((e) => passState(e) === "bought").length -
            from.sales.filter((s) => s.way === "waitlist").length,
        ),
      },
  };
}

/** One signup, with why it ranks where it does and who it brought. @param {AdminCtx} c @param {string} id */
export async function loadWaitlistEntry(c, id) {
  if (!ENTRY_ID.test(id)) return null;
  const waitlistId = await waitlistOfEntry(c.env.DB, id);
  const w = waitlistId ? await getWaitlist(c.env.DB, waitlistId) : null;
  if (!w) return null;
  const [entries, live] = await Promise.all([
    entriesOf(c.env.DB, w, c.now),
    w.popupId ? livePopup(c.env.DB, w.popupId, c.now) : null,
  ]);
  const ranked = rank(entries);
  const e = ranked.find((x) => x.id === id);
  if (!e) return null;
  const friends = ranked.filter((x) => x.referredBy === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const referrer = e.referredBy ? ranked.find((x) => x.id === e.referredBy) : undefined;
  const keys = e.invitePopupId ? await entryKeys(c.env.DB, e.id) : null;
  const link = keys && e.invitePopupId ? inviteUrl(c.env.SITE_URL, keys, e.invitePopupId) : null;
  return {
    section: /** @type {const} */ ("waitlist"),
    waitlist: { id: w.id, title: w.title },
    of: ranked.length,
    entry: {
      ...e,
      beenLabel: e.been && BEEN[e.been],
      sourceLabel: e.source ? (SOURCES[/** @type {keyof typeof SOURCES} */ (e.source)] ?? e.source) : "",
      passState: passState(e),
      scheduled: scheduled(e, live),
      canInvite: invitable(e),
      canOpen: canOpen(e, live),
    },
    /** Who joined by their link, in the order they did. */
    friends: friends.map((f) => ({ id: f.id, name: f.name, confirmed: f.confirmedAt !== null })),
    brought: friends.length ? broughtOf(friends) : null,
    referrer: referrer ? { id: referrer.id, name: referrer.name } : null,
    /** Other signups on this phone: a family sharing one, or one person trying twice. */
    samePhone: ranked.filter((x) => x.id !== e.id && x.phone === e.phone).map((x) => ({ id: x.id, name: x.name })),
    /** Signups from the same network. Many from one can be a household, an office, or someone gaming the list. */
    sameNetwork: e.clientKey ? ranked.filter((x) => x.clientKey === e.clientKey).length : 0,
    inviteProblem: inviteProblem(live, c.now),
    /** When an invitation is emailed, if it waits for early access to open. */
    emailsFrom: live && emailsFrom(live),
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
          limit: w.limit === null ? "" : String(w.limit),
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
        ? "This entry has an active invitation. Revoke it first."
        : "This entry is no longer on the waitlist.",
    };
  return { to: back(form, "/admin/waitlist") };
}

/** @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function saveEntryNote(c, form) {
  const w = await waitlistOf(c, form);
  const id = field(form, "id", 36);
  const note = field(form, "note", 300);
  if (!w || !ENTRY_ID.test(id)) return { to: "/admin/waitlist" };
  if (!(await setNote(c.env.DB, w.id, id, note, c.now))) return { error: "This entry is no longer on the waitlist." };
  return { to: withFlash(`/admin/waitlist/${id}`, note ? "noted" : "note_cleared") };
}

/**
 * Invite the signups the page showed her (`ids`): the ones she ticked, or with `which=next` the next few in ranking
 * order or the shortlist, which skip anyone who has got a place some other way since. The page names them, rather than
 * asking for "the next 10", so sending it again after a lost answer invites nobody new.
 * Refused while invitations would mean nothing (see inviteProblem).
 * `do=invite_now` lets them order without waiting for early access, and lets in anyone here invited to wait for it. The
 * first emails go at once and the cron sends the rest. Otherwise that happens when early access opens.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function invite(c, form) {
  const w = await waitlistOf(c, form);
  if (!w) return { to: "/admin/waitlist" };
  const live = w.popupId ? await livePopup(c.env.DB, w.popupId, c.now) : null;
  const problem = inviteProblem(live, c.now);
  if (problem || !live) return { error: problem ?? "Select a linked pop-up first." };
  const ranked = rank(await entriesOf(c.env.DB, w, c.now));
  const chosen = new Set(form.getAll("ids"));
  if (!chosen.size) return { error: "Select at least one entry to invite." };
  const people = ranked.filter((e) => chosen.has(e.id));
  const open = field(form, "do", 10) === "invite_now";
  const fresh = field(form, "which", 5) === "next" ? nextUp : invitable;
  const ids = people.filter((e) => fresh(e) || (open && canOpen(e, live))).map((e) => e.id);
  const to = back(form, `/admin/waitlist?w=${w.id}`);
  // Pressed again after an answer that never came: the page comes back as it now stands, and says so.
  if (!ids.length && people.length && people.every((e) => e.inviteId)) return { to: withFlash(to, "invited_already") };
  if (!ids.length) return { error: "The selected entries are already invited, excluded or pre-ordered." };
  await inviteEntries(c.env.DB, w.id, ids, live.popup.id, c.now, { open });
  c.waitUntil(sendInvitations(c.env, c.now));
  return { to: withFlash(to, !emailsFrom(live) ? "invited" : open ? "invited_now" : "invited_later") };
}

/**
 * The people ticked in the list: invite them (`do=invite`, the default, or `do=invite_now`), shortlist them
 * (`do=shortlist`) or set them aside (`do=pass`), so a busy evening's reading can be triaged in one pass.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function actOnTicked(c, form) {
  const what = field(form, "do", 10);
  if (what !== "shortlist" && what !== "pass") return invite(c, form);
  const w = await waitlistOf(c, form);
  if (!w) return { to: "/admin/waitlist" };
  const ids = [...new Set(form.getAll("ids").filter((v) => typeof v === "string"))].filter((id) => ENTRY_ID.test(id));
  if (!ids.length) return { error: "Select at least one entry." };
  // Someone holding an invitation isn't set aside: they could still buy.
  const done = await Promise.all(ids.map((id) => setPick(c.env.DB, w.id, id, what === "pass" ? -1 : 1, c.now)));
  if (!done.some(Boolean)) return { error: "The selected entries have active invitations. Revoke them first." };
  return { to: withFlash(back(form, `/admin/waitlist?w=${w.id}`), what === "pass" ? "set_aside" : "shortlisted") };
}

/** Take back an invitation nobody has used. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function revoke(c, form) {
  const id = field(form, "id", 36);
  if (!ENTRY_ID.test(id)) return { to: "/admin/waitlist" };
  const done = await revokeInvite(c.env.DB, id, c.now);
  if (!done) return { error: "This invitation has already been used and can't be revoked." };
  return { to: withFlash(`/admin/waitlist/${id}`, "invite_revoked") };
}

/**
 * Start a pop-up's automatic invitations (worker/domain/rounds.js), keeping `keep` slices for the priority list after
 * its turn. The form sends the end of the list's turn she was shown, which is what the list is told. A page open for
 * over an hour is refused, so the list always has about a day.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function startAutomatic(c, form) {
  const w = await waitlistOf(c, form);
  if (!w) return { to: "/admin/waitlist" };
  const live = w.popupId ? await livePopup(c.env.DB, w.popupId, c.now) : null;
  const problem = roundsProblem(live, c.now);
  if (problem || !live) return { error: problem ?? "Select a linked pop-up first." };
  const typed = field(form, "keep", 5);
  const keep = Number(typed);
  if (!/^\d+$/.test(typed) || keep > live.kept)
    return { error: `Enter a whole number from 0 to ${live.kept}.`, field: "keep" };
  const to = `/admin/waitlist?w=${w.id}`;
  const shown = field(form, "listUntil", 40);
  // A page up to an hour old will do, if the list still gets its day: one from just before the night wouldn't.
  const hour = 60 * 60_000;
  const ends = listTurnEnds(c.now);
  const current = [ends, listTurnEnds(new Date(c.now.getTime() - hour))].filter(
    (t) => Date.parse(ends) - Date.parse(t) <= hour,
  );
  if (live.kept > keep && !current.includes(shown))
    return { error: "The times have changed since this page loaded. Reload it and check them before starting." };
  const listUntil = live.kept > keep ? shown : c.now.toISOString();
  await startRounds(c.env.DB, live.popup.id, { keep, listUntil }, c.now);
  c.waitUntil(runWaitlistSchedules(c.env, c.now));
  return { to: withFlash(to, "rounds_started") };
}

/**
 * With automatic invitations on, open `each` slices of every cake to the whole waitlist at once when the list's turn
 * ends, or now if it has, instead of inviting people in order. Without a number, go back to that. The cron sends the
 * email: it has the time to reach everyone.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function openToEveryone(c, form) {
  const w = await waitlistOf(c, form);
  if (!w) return { to: "/admin/waitlist" };
  const live = w.popupId ? await livePopup(c.env.DB, w.popupId, c.now) : null;
  const problem = roundsProblem(live, c.now);
  if (problem || !live) return { error: problem ?? "Select a linked pop-up first." };
  if (!live.popup.rounds) return { error: "Start automatic invitations first." };
  const typed = field(form, "each", 5);
  if (typed && !/^[1-9]\d*$/.test(typed)) return { error: "Enter a whole number, 1 or more.", field: "each" };
  if (!(await setRelease(c.env.DB, live.popup.id, Number(typed) || null)))
    return { error: "Everyone has been emailed already. Stop automatic invitations to close their links." };
  return { to: withFlash(`/admin/waitlist?w=${w.id}`, typed ? "release_set" : "release_unset") };
}

/** Stop them. Whoever is invited stays invited. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function stopAutomatic(c, form) {
  const w = await waitlistOf(c, form);
  if (!w?.popupId) return { to: "/admin/waitlist" };
  await stopRounds(c.env.DB, w.popupId);
  return { to: withFlash(`/admin/waitlist?w=${w.id}`, "rounds_stopped") };
}

/**
 * Tell everyone not invited "not this time". Only once the waitlist has closed, so nobody who joins later is missed.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function declineRest(c, form) {
  const w = await waitlistOf(c, form);
  if (!w) return { to: "/admin/waitlist" };
  if (waitlistPhase(w, c.now) !== "closed")
    return { error: "“Not selected” emails can only be sent after the waitlist closes." };
  if (w.popupId && (await getPopup(c.env.DB, w.popupId))?.rounds)
    return { error: "Stop automatic invitations first. They may still invite anyone on the waitlist." };
  const n = await declineUninvited(c.env.DB, w.id, c.now);
  if (!n) return { error: "All remaining entries have already been notified." };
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
  if (!title) return { ok: false, error: "Enter a name.", field: "title" };
  const opensAt = mytInstant(field(form, "opensDate", 10), field(form, "opensTime", 5));
  if (!opensAt) return { ok: false, error: "Select an opening date and time.", field: "opensDate" };
  const closesAt = mytInstant(field(form, "closesDate", 10), field(form, "closesTime", 5));
  if (!closesAt) return { ok: false, error: "Select a closing date and time.", field: "closesDate" };
  if (Date.parse(closesAt) <= Date.parse(opensAt))
    return { ok: false, error: "The closing time must be after the opening time.", field: "closesDate" };
  const typed = field(form, "limit", 10).replace(/[,\s]/g, "");
  const limit = typed ? Number(typed) : null;
  if (limit !== null && !(Number.isInteger(limit) && limit >= 1 && limit <= LIMIT_MAX))
    return { ok: false, error: "Enter a whole number of people, or leave the limit blank.", field: "limit" };
  const popupId = field(form, "popupId", 40) || null;
  const flavours = [
    ...new Set(
      field(form, "flavours", 2000)
        .split("\n")
        .map((f) => f.trim().slice(0, 60))
        .filter(Boolean),
    ),
  ].slice(0, 20);
  return { ok: true, value: { title, opensAt, closesAt, limit, popupId, flavours } };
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
    error: `The waitlist must close before ${popup.title} pre-orders open to everyone (${popup.opensAt ? dateTime(popup.opensAt) : "already open"}).`,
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
      return { error: "Select a pop-up from the list.", field: "popupId" };
    // Changing it would hide people whose links still let them in at the pop-up they were invited to.
    const from = popups.find((p) => p.id === w.popupId && Date.parse(p.endsAt) > c.now.getTime());
    const held = from ? await openInvitations(c.env.DB, w.id, from.id, c.now) : 0;
    if (from && held)
      return {
        error: `${from.title} has ${held} active ${held === 1 ? "invitation" : "invitations"}. Revoke them or cancel the pop-up before linking another.`,
        field: "popupId",
      };
  }
  const { limit, closesAt } = parsed.value;
  if (limit !== null && Date.parse(closesAt) > c.now.getTime()) {
    const joined = await countEntries(c.env.DB, w.id);
    if (joined >= limit)
      return {
        error: `${joined.toLocaleString("en-GB")} people have joined already. Enter a higher limit, or leave it blank.`,
        field: "limit",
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

/**
 * Close a waitlist now, before its time. Everyone on it stays, and can still be invited. Pressed again once it has
 * closed, it has nothing left to do.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function closeWaitlist(c, form) {
  const w = await waitlistOf(c, form);
  if (!w) return { to: "/admin/waitlist" };
  if (waitlistPhase(w, c.now) === "before")
    return { error: "This waitlist hasn't opened yet. Change its dates in Settings." };
  await closeWaitlistNow(c.env.DB, w.id, c.now);
  return { to: withFlash(`/admin/waitlist?w=${w.id}`, "waitlist_closed") };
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
  if (!(await insertWaitlist(c.env.DB, id, parsed.value, c.now))) return { error: "Something went wrong. Try again." };
  return { to: withFlash(`/admin/waitlist?w=${id}`, "waitlist_created") };
}

// ---- The export ----

/**
 * A spreadsheet cell: quoted, and never read as a formula. A spreadsheet set to another separator starts a new cell
 * after a semicolon, a tab or a line break, so what follows one is made plain text too.
 * @param {unknown} v
 */
const cell = (v) => {
  const safe = String(v ?? "").replace(/(^|[;,\t\r\n]\s*)([=+\-@\t\r])/g, "$1'$2");
  return `"${safe.replaceAll('"', '""')}"`;
};

/** A moment as a spreadsheet reads it, in Malaysia: "2027-01-01 00:20". @param {string} iso */
function mytCell(iso) {
  const { date, time } = mytParts(iso);
  return `${date} ${time}`;
}

/** Every signup, ranked, as CSV, with the answers and what the data knows. @param {Ranked[]} ranked */
export function waitlistCsv(ranked) {
  const names = new Map(ranked.map((e) => [e.id, e.name]));
  const brought = new Map(referrersOf(ranked).map((r) => [r.entry.id, r.brought]));
  const head = [
    "Rank",
    "Score",
    "Name",
    "Email",
    "Phone",
    "Previous customer",
    "Flavours",
    "Slices",
    "Reason",
    "Source",
    "Pop-up emails",
    "Email confirmed",
    "Priority list",
    "Pop-ups attended",
    "Cake customer",
    "Missed out before",
    "Referrals",
    "Selection",
    "Invited",
    "Pre-ordered",
    "Pass",
    "Note",
    "Joined",
    "Campaign",
    "Referred by",
    "Friends joined",
    "Friends pre-ordered",
  ];
  const rows = ranked.map((e) =>
    [
      e.rank,
      e.score,
      e.name,
      e.email,
      e.phone,
      e.been && BEEN[e.been],
      e.flavours.join("; "),
      e.slices === 4 ? "4+" : e.slices,
      e.why,
      e.source ? (SOURCES[/** @type {keyof typeof SOURCES} */ (e.source)] ?? e.source) : "",
      // Only once confirmed: until then a stranger could have ticked it with this address.
      e.updates && e.confirmedAt ? "Yes" : "No",
      e.confirmedAt ? "Yes" : "No",
      e.priority ? "Yes" : "No",
      e.stamps,
      e.customer ? "Yes" : "No",
      e.missed ? "Yes" : "No",
      e.referrals,
      e.pick === 1 ? "Shortlisted" : e.pick === -1 ? "Excluded" : "",
      e.invitedAt ? mytCell(e.invitedAt) : "",
      passState(e) === "bought" ? "Yes" : passState(e) === "paying" ? "Payment pending" : "No",
      e.pass?.id ?? "",
      e.note,
      mytCell(e.createdAt),
      e.landing,
      e.referredBy ? (names.get(e.referredBy) ?? "") : "",
      brought.get(e.id)?.joined ?? 0,
      brought.get(e.id)?.bought ?? 0,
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
      "content-disposition": `attachment; filename="${w.id}-${todayInMalaysia(c.now)}.csv"`,
      "cache-control": "no-store",
    },
  });
}

/** @type {import("../admin/app.js").Route[]} */
export const waitlistRawRoutes = [
  { method: "GET", path: /^\/admin\/waitlist\/(waitlist-[0-9]{2,4})\/export\.csv$/, handle: exportCsv },
];
