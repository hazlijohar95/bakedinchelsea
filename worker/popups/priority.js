// @ts-check
// The priority list in the admin: people who signed up at a pop-up table to be served first. Each may pre-order once in
// the next pop-up, from when Marina tells them until it opens to everyone. See docs/popups.md, "The
// priority list". Loaders and actions for the admin app's screens (app/routes/_shell/priority).

import { suggestEmail } from "../../site/js/shop/email-hint.js";
import { KEEP_EMAIL, withFlash } from "../admin/shared/ui.js";
import { popupsForList } from "../db/popups.js";
import {
  deletePriorityEntry,
  getPriorityEntry,
  insertPriorityEntry,
  listPriority,
  priorityTold,
  startPriorityEmails,
  updatePriorityEntry,
} from "../db/priority.js";
import { liveOf } from "../domain/live.js";
import { earlyFrom, earlyUntil, inviteOnly } from "../domain/popup.js";
import { placeMessage } from "../emails/priority.js";
import { placeUrl } from "../emails/waitlist.js";
import { field, isEmail, normalisePhone } from "../http.js";
import { errorName, logEvent } from "../security/log.js";
import { sendPriorityEmail, sendPriorityEmails } from "./notify.js";

/** @typedef {import("../admin/app.js").AdminCtx} AdminCtx */
/** @typedef {import("../admin/app.js").ActionResult} ActionResult */
/** @typedef {import("../admin/shared/ui.js").FormError} FormError */
/** @typedef {import("../db/priority.js").PriorityEntry} PriorityEntry */
/** @typedef {import("../db/priority.js").PriorityFields} PriorityFields */
/** @typedef {import("../db/priority.js").PriorityTold} PriorityTold */
/** @typedef {import("../domain/popup.js").Popup} Popup */
/** @typedef {import("../domain/popup.js").Live} Live */

/** An entry's id: a UUID. */
const ENTRY = /^[0-9a-f-]{36}$/;

/** @param {FormData} form @returns {PriorityFields} */
const draftFromForm = (form) => ({
  name: field(form, "name", 100),
  phone: field(form, "phone", 30),
  email: field(form, "email", 254).toLowerCase(),
  note: field(form, "note", 200),
});

/**
 * An entry as it will be stored, or why it can't be. The email or phone is how their personal link reaches them, so one
 * that can't be read is better left empty, but not both.
 * @param {PriorityFields} d @returns {{ ok: true, fields: PriorityFields } | { ok: false, error: FormError }}
 */
export function priorityFields(d) {
  if (!d.name) return { ok: false, error: { error: "Enter a name.", field: "name" } };
  const phone = d.phone ? normalisePhone(d.phone) : "";
  if (phone === null)
    return { ok: false, error: { error: "Enter a valid phone number, e.g. 012 345 6789.", field: "phone" } };
  if (d.email && !isEmail(d.email))
    return { ok: false, error: { error: "Enter a valid email address.", field: "email" } };
  if (!phone && !d.email)
    return {
      ok: false,
      error: { error: "Enter a phone number or an email address.", field: "phone" },
    };
  return { ok: true, fields: { name: d.name, phone, email: d.email, note: d.note } };
}

/**
 * Ask before keeping an address that looks like a slip, since saving it can email it at once. Pressing again keeps it:
 * the form then sends back the address it was asked about.
 * @param {PriorityFields} f @param {FormData} form @returns {FormError | null}
 */
function typo(f, form) {
  const meant = f.email && field(form, KEEP_EMAIL, 254).toLowerCase() !== f.email ? suggestEmail(f.email) : null;
  return meant ? { error: `Did you mean ${meant}? To keep ${f.email}, submit again.`, field: "email" } : null;
}

/**
 * The pop-up, if someone on the list could use their own link to it: it's on the website, and its early access is still
 * to come or still on.
 * @param {Popup | null} p @param {Date} now
 */
const linkable = (p, now) =>
  p?.status === "published" && earlyFrom(p) && now.getTime() < Date.parse(earlyUntil(p)) ? p : null;

/**
 * The pop-up the list is for, as it stands: the next one its places would work at, or else the next on the website or
 * in draft, so the page can say what is missing.
 * @param {AdminCtx} c @returns {Promise<Live | null>}
 */
async function nextPopup(c) {
  const { current } = await popupsForList(c.env.DB, c.now, 0);
  const next =
    current.find((x) => linkable(x.popup, c.now)) ??
    current.find((x) => x.popup.status === "published") ??
    current.find((x) => x.popup.status === "draft");
  return next ? liveOf(next.popup, next.usage, c.now) : null;
}

/**
 * How telling someone let in by email is going: it went to the address they have now, it failed, they have a pass
 * already, no slice is free to choose, or it is waiting to go. Null when no email is due: they have no address, or
 * Marina hasn't let them in.
 * @typedef {"sent" | "failed" | "bought" | "no_slices" | "waiting"} Telling
 * @param {PriorityEntry} e @param {PriorityTold | undefined} told @param {Live} live @returns {Telling | null}
 */
function tellingOf(e, told, live) {
  if (!told || !e.email) return null;
  if (told.sentAt) return "sent";
  if (!told.letIn) return null;
  if (told.bought) return "bought";
  if (told.failed) return "failed";
  return live.listPhase === "early" ? "waiting" : "no_slices";
}

/**
 * The list, with the next pop-up: the list only matters before it opens to everyone, and needs it to have an opening
 * time and early access hours. Then `emails` says how telling them they can pre-order is going, and whoever has no email,
 * or one that didn't get through, has the `message` to send by WhatsApp.
 * @param {AdminCtx} c
 */
export async function loadPriorityList(c) {
  const [list, live] = await Promise.all([listPriority(c.env.DB, c.now), nextPopup(c)]);
  const next = live?.popup ?? null;
  const reachable = linkable(next, c.now);
  /** @type {Map<string, PriorityTold>} */
  const told = reachable ? await priorityTold(c.env.DB, reachable.id, c.now) : new Map();
  const entries = list.map((e) => {
    const its = told.get(e.id);
    const telling = live && tellingOf(e, its, live);
    return {
      ...e,
      telling,
      letIn: its?.letIn ?? false,
      /** For her to send on WhatsApp, when no email can tell them. */
      message:
        reachable && e.phone && !e.usedBy && (!e.email || telling === "failed")
          ? placeMessage(e, reachable, c.env.SITE_URL, c.now, its?.letIn ?? false)
          : null,
    };
  });
  // Everyone emailed, or still to be: the people the button and the cron email.
  const byEmail = entries.filter((e) => e.email && (e.telling === "sent" || !told.get(e.id)?.bought));
  return {
    now: c.now.toISOString(),
    entries,
    next: next
      ? {
          id: next.id,
          title: next.title,
          published: next.status === "published",
          earlyFrom: earlyFrom(next),
          earlyUntil: earlyUntil(next),
          inviteOnly: inviteOnly(next),
          listOpen: next.listOpen,
          invitesOpen: next.invitesOpen,
          /** Slices kept for the list until then. */
          listReserve: next.listReserve,
        }
      : null,
    emails: reachable
      ? {
          started: reachable.listOpen,
          told: byEmail.filter((e) => e.telling === "sent").length,
          of: byEmail.length,
        }
      : null,
  };
}

/**
 * One entry to edit, with their own link to the next pop-up while it would let them in early, whether it does yet and
 * how telling them is going, or null when there is no such entry.
 * @param {AdminCtx} c @param {string} id
 */
export async function loadPriorityEntry(c, id) {
  if (!ENTRY.test(id)) return null;
  const [entry, live] = await Promise.all([getPriorityEntry(c.env.DB, id, c.now), nextPopup(c)]);
  if (!entry) return null;
  const popup = entry.usedBy ? null : linkable(live?.popup ?? null, c.now);
  if (!live || !popup) return { ...entry, link: null };
  const told = (await priorityTold(c.env.DB, popup.id, c.now, id)).get(id);
  const letIn = told?.letIn ?? false;
  return {
    ...entry,
    link: {
      url: placeUrl(c.env.SITE_URL, id, popup.id),
      message: placeMessage(entry, popup, c.env.SITE_URL, c.now, letIn),
      popup: { id: popup.id, title: popup.title },
      /** Marina has let them in, on their own or with the whole list. */
      letIn,
      /** The link works, because she has or because early access is on. */
      works: letIn || c.now.getTime() >= Date.parse(earlyFrom(popup) ?? ""),
      telling: tellingOf(entry, told, live),
      sentAt: told?.sentAt ?? null,
      /** There are slices to choose, so an email can go. */
      canSend: live.listPhase === "early",
    },
  };
}

/**
 * The pop-up to tell the list about, if it is still the one the page showed her, or why it can't be.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ popup: Popup } | { error: string }>}
 */
async function popupToTell(c, form) {
  const next = (await nextPopup(c))?.popup;
  if (!next || next.id !== field(form, "popupId", 40))
    return { error: "The next pop-up has changed. Reload the page and review it before sending." };
  if (next.status !== "published") return { error: `Publish ${next.title} before sending invitations.` };
  if (!linkable(next, c.now)) return { error: `Early access for ${next.title} has ended or isn't configured.` };
  return { popup: next };
}

/**
 * Email one person that they can pre-order, if Marina has let them in and they haven't heard, and say how it went:
 * "sent", "failed", or null when nothing was due. What she saved first stands whatever happens here, so it never throws:
 * the page shows how things stand, and the cron sends what this didn't.
 * @param {AdminCtx} c @param {string} id @param {string} [again]  She asked for it: see sendPriorityEmail.
 * @returns {Promise<"sent" | "failed" | null>}
 */
async function tellNow(c, id, again) {
  try {
    const popup = linkable((await nextPopup(c))?.popup ?? null, c.now);
    if (!popup || !(await sendPriorityEmail(c.env, popup, id, c.now, again))) return null;
    return (await priorityTold(c.env.DB, popup.id, c.now, id)).get(id)?.sentAt ? "sent" : "failed";
  } catch (error) {
    logEvent("email_failed", { ref: id, error: errorName(error) });
    return null;
  }
}

/**
 * Open a pop-up to the list and tell them: everyone on it may pre-order from now on, and hears so by email.
 * The first batch goes at once and the cron sends the rest, to people added later too.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function emailPriority(c, form) {
  const next = await popupToTell(c, form);
  if ("error" in next) return next;
  await startPriorityEmails(c.env.DB, next.popup.id, c.now);
  c.waitUntil(sendPriorityEmails(c.env, c.now));
  return { to: withFlash("/admin/priority", "priority_emailed") };
}

/**
 * The same for one person, named by the form's hidden `id`: they may pre-order from now on, and nobody else hears. Also
 * how she emails someone again, or tries a failed one now: `sentAt` is when the page said the last one went, if it did.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function emailPriorityOne(c, form) {
  const id = field(form, "id", 36);
  const e = ENTRY.test(id) ? await getPriorityEntry(c.env.DB, id, c.now) : null;
  // Removed in another tab, or given a new link: its address says it's gone.
  if (!e) return { to: ENTRY.test(id) ? `/admin/priority/${id}` : "/admin/priority" };
  if (e.usedBy) return { error: `${e.name} has already used early access.` };
  const next = await popupToTell(c, form);
  if ("error" in next) return next;
  const sentAt = field(form, "sentAt", 40);
  await startPriorityEmails(c.env.DB, next.popup.id, c.now, id);
  const went = await tellNow(c, id, sentAt);
  const page = `/admin/priority/${id}`;
  if (went === "sent") return { to: withFlash(page, sentAt ? "resent" : "priority_emailed_one") };
  if (went === "failed") return { to: withFlash(page, "priority_email_failed") };
  // Nothing went. Without an email she sends the link; otherwise the page says why, or that it had gone already.
  return { to: withFlash(page, e.email ? "priority_not_emailed" : "priority_let_in") };
}

/** @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function addPriority(c, form) {
  const parsed = priorityFields(draftFromForm(form));
  if (!parsed.ok) return parsed.error;
  const asked = typo(parsed.fields, form);
  if (asked) return asked;
  const given = field(form, "id", 36);
  const id = await insertPriorityEntry(c.env.DB, parsed.fields, c.now, ENTRY.test(given) ? given : undefined);
  const went = await tellNow(c, id);
  if (went === "failed") return { to: withFlash(`/admin/priority/${id}`, "priority_added_unsent") };
  return { to: withFlash("/admin/priority", went ? "priority_added_emailed" : "priority_added", "add") };
}

/**
 * Save an entry, named by the form's hidden `id`. A corrected address is emailed its own link at once, if Marina has let
 * them in.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function savePriority(c, form) {
  const id = field(form, "id", 36);
  const e = ENTRY.test(id) ? await getPriorityEntry(c.env.DB, id, c.now) : null;
  // Removed in another tab: its address says it's gone.
  if (!e) return { to: ENTRY.test(id) ? `/admin/priority/${id}` : "/admin/priority" };
  const parsed = priorityFields(draftFromForm(form));
  if (!parsed.ok) return parsed.error;
  const asked = parsed.fields.email === e.email ? null : typo(parsed.fields, form);
  if (asked) return asked;
  const now = await updatePriorityEntry(c.env.DB, e, parsed.fields);
  const went = await tellNow(c, now);
  if (went === "failed") return { to: withFlash(`/admin/priority/${now}`, "priority_saved_unsent") };
  return { to: withFlash("/admin/priority", went ? "priority_saved_emailed" : "saved") };
}

/** @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function removePriority(c, form) {
  const id = field(form, "id", 36);
  if (ENTRY.test(id)) await deletePriorityEntry(c.env.DB, id);
  return { to: withFlash("/admin/priority", "priority_removed") };
}
