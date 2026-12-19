// @ts-check
// The priority list in the admin: people who signed up at a pop-up table to be served first. Each may pre-order once in
// the next pop-up's early window, before everyone else. See docs/popups.md, "The priority list". Loaders and actions
// for the admin app's screens (app/routes/_shell/priority).

import { withFlash } from "../admin/ui.js";
import { popupsForList } from "../db/popups.js";
import {
  deletePriorityEntry,
  getPriorityEntry,
  insertPriorityEntry,
  listPriority,
  updatePriorityEntry,
} from "../db/priority.js";
import { earlyFrom } from "../domain/popup.js";
import { field, isEmail, normalisePhone } from "../http.js";

/** @typedef {import("../admin/app.js").AdminCtx} AdminCtx */
/** @typedef {import("../admin/app.js").ActionResult} ActionResult */
/** @typedef {import("../admin/ui.js").FormError} FormError */
/** @typedef {import("../db/priority.js").PriorityEntry} PriorityEntry */
/** @typedef {import("../db/priority.js").PriorityFields} PriorityFields */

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
 * An entry as it will be stored, or why it can't be. Either a phone or an email is enough to match a buyer, so one
 * may be left empty, but not both.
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
      error: { error: "Add a phone number or an email, so their pre-order can be matched.", field: "phone" },
    };
  return { ok: true, fields: { name: d.name, phone, email: d.email, note: d.note } };
}

/**
 * The list, with the next pop-up that isn't cancelled: the list only matters in its early window, which needs an
 * opening time and early access hours.
 * @param {AdminCtx} c
 */
export async function loadPriorityList(c) {
  const [entries, { current }] = await Promise.all([listPriority(c.env.DB, c.now), popupsForList(c.env.DB, c.now, 0)]);
  const next = current.map((x) => x.popup).find((p) => p.status !== "cancelled");
  return {
    entries,
    next: next ? { id: next.id, title: next.title, earlyFrom: earlyFrom(next), opensAt: next.opensAt } : null,
    /** Entries yet to use their early access. */
    waiting: entries.filter((e) => !e.usedBy).length,
    /** Entries with a note, which is what Marina left herself to check. */
    toCheck: entries.filter((e) => e.note).length,
  };
}

/** One entry to edit, or null when there is no such entry. @param {AdminCtx} c @param {string} id */
export async function loadPriorityEntry(c, id) {
  return ENTRY.test(id) ? getPriorityEntry(c.env.DB, id, c.now) : null;
}

/** @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function addPriority(c, form) {
  const parsed = priorityFields(draftFromForm(form));
  if (!parsed.ok) return parsed.error;
  await insertPriorityEntry(c.env.DB, parsed.fields, c.now);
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
  await updatePriorityEntry(c.env.DB, e.id, parsed.fields);
  return { to: withFlash("/admin/priority", "saved") };
}

/** @param {AdminCtx} c @param {FormData} form @returns {Promise<ActionResult>} */
export async function removePriority(c, form) {
  const id = field(form, "id", 36);
  if (ENTRY.test(id)) await deletePriorityEntry(c.env.DB, id);
  return { to: withFlash("/admin/priority", "priority_removed") };
}
