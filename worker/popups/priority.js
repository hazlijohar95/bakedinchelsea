// @ts-check
// The priority list in the admin: people who signed up at a pop-up table to be served first. Each may pre-order once in
// the next pop-up, from when Marina tells them until it opens to everyone. See docs/popups.md, "The
// priority list". Loaders and actions for the admin app's screens (app/routes/_shell/priority).

import { withFlash } from "../admin/ui.js";
import { popupsForList } from "../db/popups.js";
import {
  deletePriorityEntry,
  getPriorityEntry,
  insertPriorityEntry,
  listPriority,
  priorityEmails,
  startPriorityEmails,
  updatePriorityEntry,
} from "../db/priority.js";
import { earlyFrom } from "../domain/popup.js";
import { placeMessage, placeUrl } from "../emails/priority.js";
import { field, isEmail, normalisePhone } from "../http.js";
import { sendPriorityEmails } from "./notify.js";

/** @typedef {import("../admin/app.js").AdminCtx} AdminCtx */
/** @typedef {import("../admin/app.js").ActionResult} ActionResult */
/** @typedef {import("../admin/ui.js").FormError} FormError */
/** @typedef {import("../db/priority.js").PriorityEntry} PriorityEntry */
/** @typedef {import("../db/priority.js").PriorityFields} PriorityFields */
/** @typedef {import("../domain/popup.js").Popup} Popup */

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
  if (!d.name) return { ok: false, error: { error: "Add their name.", field: "name" } };
  const phone = d.phone ? normalisePhone(d.phone) : "";
  if (phone === null)
    return { ok: false, error: { error: "Check the phone number, for example 012 345 6789.", field: "phone" } };
  if (d.email && !isEmail(d.email)) return { ok: false, error: { error: "Check the email address.", field: "email" } };
  if (!phone && !d.email)
    return {
      ok: false,
      error: { error: "Add a phone number or an email, so their link can be sent to them.", field: "phone" },
    };
  return { ok: true, fields: { name: d.name, phone, email: d.email, note: d.note } };
}

/**
 * The pop-up, if someone on the list could use their own link to it: it's on the website, and its early access is still
 * to come or still on.
 * @param {Popup | null} p @param {Date} now
 */
const linkable = (p, now) =>
  p?.status === "published" && earlyFrom(p) && p.opensAt && now.getTime() < Date.parse(p.opensAt) ? p : null;

/**
 * The pop-up the list is for: the next one its places would work at, or else the next on the website or in draft, so
 * the page can say what is missing.
 * @param {AdminCtx} c
 */
async function nextPopup(c) {
  const { current } = await popupsForList(c.env.DB, c.now, 0);
  const popups = current.map((x) => x.popup);
  return (
    popups.find((p) => linkable(p, c.now)) ??
    popups.find((p) => p.status === "published") ??
    popups.find((p) => p.status === "draft") ??
    null
  );
}

/**
 * The list, with the next pop-up: the list only matters before it opens to everyone, and needs it to have an opening
 * time and early access hours. Then `emails` says how telling them they can pre-order is going, and whoever can only be
 * told by WhatsApp has the `message` to send.
 * @param {AdminCtx} c
 */
export async function loadPriorityList(c) {
  const [list, next] = await Promise.all([listPriority(c.env.DB, c.now), nextPopup(c)]);
  const reachable = linkable(next, c.now);
  const { started, startedOne, told, failed } = reachable
    ? await priorityEmails(c.env.DB, reachable.id)
    : { started: false, startedOne: new Set(), told: new Set(), failed: new Set() };
  const letIn = (/** @type {PriorityEntry} */ e) => started || startedOne.has(e.id);
  const entries = list.map((e) => ({
    ...e,
    told: told.has(e.id),
    letIn: letIn(e),
    /** The last email to them failed, and the cron will try again. */
    failed: failed.has(e.id) && !told.has(e.id) && !e.usedBy,
    message:
      reachable && !e.email && e.phone && !e.usedBy
        ? placeMessage(e, reachable, c.env.SITE_URL, c.now, letIn(e))
        : null,
  }));
  const byEmail = entries.filter((e) => e.email && (e.told || !e.usedBy));
  return {
    now: c.now.toISOString(),
    entries,
    next: next
      ? {
          id: next.id,
          title: next.title,
          published: next.status === "published",
          earlyFrom: earlyFrom(next),
          opensAt: next.opensAt,
          listOpen: next.listOpen,
          /** Slices kept for the list until then. */
          listReserve: next.listReserve,
        }
      : null,
    emails: reachable ? { started, told: byEmail.filter((e) => e.told).length, of: byEmail.length } : null,
  };
}

/**
 * One entry to edit, with their own link to the next pop-up while it would let them in early, and whether it does yet, or
 * null when there is no such entry.
 * @param {AdminCtx} c @param {string} id
 */
export async function loadPriorityEntry(c, id) {
  if (!ENTRY.test(id)) return null;
  const [entry, next] = await Promise.all([getPriorityEntry(c.env.DB, id, c.now), nextPopup(c)]);
  if (!entry) return null;
  const popup = entry.usedBy ? null : linkable(next, c.now);
  if (!popup) return { ...entry, link: null };
  const emails = await priorityEmails(c.env.DB, popup.id);
  const letIn = emails.started || emails.startedOne.has(id);
  const told = emails.told.has(id);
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
      told,
      failed: emails.failed.has(id) && !told,
    },
  };
}

/**
 * The pop-up to tell the list about, if it is still the one the page showed her, or why it can't be.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<{ popup: Popup } | { error: string }>}
 */
async function popupToTell(c, form) {
  const next = await nextPopup(c);
  if (!next || next.id !== field(form, "popupId", 40))
    return { error: "The next pop-up has changed. Refresh the page and check it first." };
  if (next.status !== "published")
    return { error: `Publish ${next.title} first, so its page is there when the emails arrive.` };
  if (!linkable(next, c.now))
    return { error: `${next.title} has no early access left, so there's nothing to tell them.` };
  return { popup: next };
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
 * The same for one person, named by the form's hidden `id`: they may pre-order from now on, and nobody else hears.
 * @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>}
 */
export async function emailPriorityOne(c, form) {
  const id = field(form, "id", 36);
  const e = ENTRY.test(id) ? await getPriorityEntry(c.env.DB, id, c.now) : null;
  // Removed in another tab, or given a new link: its address says it's gone.
  if (!e) return { to: ENTRY.test(id) ? `/admin/priority/${id}` : "/admin/priority" };
  if (e.usedBy) return { error: `${e.name} has already used their early access.` };
  const next = await popupToTell(c, form);
  if ("error" in next) return next;
  await startPriorityEmails(c.env.DB, next.popup.id, c.now, id);
  c.waitUntil(sendPriorityEmails(c.env, c.now));
  return { to: withFlash(`/admin/priority/${id}`, e.email ? "priority_emailed_one" : "priority_let_in") };
}

/** @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function addPriority(c, form) {
  const parsed = priorityFields(draftFromForm(form));
  if (!parsed.ok) return parsed.error;
  const id = field(form, "id", 36);
  await insertPriorityEntry(c.env.DB, parsed.fields, c.now, ENTRY.test(id) ? id : undefined);
  return { to: withFlash("/admin/priority", "priority_added", "add") };
}

/** Save an entry, named by the form's hidden `id`. @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function savePriority(c, form) {
  const id = field(form, "id", 36);
  const e = ENTRY.test(id) ? await getPriorityEntry(c.env.DB, id, c.now) : null;
  // Removed in another tab: its address says it's gone.
  if (!e) return { to: ENTRY.test(id) ? `/admin/priority/${id}` : "/admin/priority" };
  const parsed = priorityFields(draftFromForm(form));
  if (!parsed.ok) return parsed.error;
  await updatePriorityEntry(c.env.DB, e, parsed.fields);
  return { to: withFlash("/admin/priority", "saved") };
}

/** @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function removePriority(c, form) {
  const id = field(form, "id", 36);
  if (ENTRY.test(id)) await deletePriorityEntry(c.env.DB, id);
  return { to: withFlash("/admin/priority", "priority_removed") };
}
