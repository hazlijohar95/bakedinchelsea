// @ts-check
// The name, email and phone fields that checkout and the pop-up page share: errors shown when a field is left wrong,
// the email typo hint, the keyboard's Next key moving on to whatever still needs doing, and the details remembered
// from the last order on this device. Each page keeps its own steps and says what comes next through `missing`.

import { browserStorage } from "./box.js";
import { detailsError, forgetDetails, loadDetails, saveDetails, suggestEmail } from "./details.js";

/** @typedef {import("./details.js").Details} Details */
/** @typedef {keyof Details} DetailId */
/** @typedef {{ error: string, input?: DetailId, focus: () => HTMLElement | null }} Next */

/** @type {DetailId[]} */
export const DETAILS = ["name", "email", "phone"];
/** @param {string} id @returns {id is DetailId} */
const isDetail = (id) => /** @type {string[]} */ (DETAILS).includes(id);

const smooth = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

/** Bring a step into view and hand it focus, wherever on the page the customer is. @param {HTMLElement | null} el */
export function goTo(el) {
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: smooth() });
  el.focus({ preventScroll: true });
}

/** @param {string} s */
const esc = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/**
 * @param {HTMLFormElement} form  Holds #name, #email and #phone, each with a #<id>-error, plus #email-suggest, and
 *   #saved holding a #forget button.
 * @param {{ missing: () => Next | null, onChange: () => void }} page  The page's next step, and what to redraw.
 */
export function detailsForm(form, { missing, onChange }) {
  const storage = browserStorage();
  const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (form.querySelector(`#${id}`));
  const field = (/** @type {DetailId} */ id) => /** @type {HTMLInputElement} */ (el(id));
  const suggest = el("email-suggest");
  const saved = el("saved");

  /** Mark a field as wrong, or clear it with an empty message. @param {DetailId} id @param {string} message */
  function flag(id, message) {
    const error = el(`${id}-error`);
    error.textContent = message;
    error.hidden = !message;
    if (message) field(id).setAttribute("aria-invalid", "true");
    else field(id).removeAttribute("aria-invalid");
  }

  /** The first field that isn't right yet, in page order. @returns {{ input: DetailId, error: string, focus: () => HTMLElement } | null} */
  function firstProblem() {
    for (const id of DETAILS) {
      const error = detailsError(id, field(id).value);
      if (error) return { input: id, error, focus: () => field(id) };
    }
    return null;
  }

  /** @returns {Details} */
  const values = () => ({
    name: field("name").value.trim(),
    email: field("email").value.trim(),
    phone: field("phone").value.trim(),
  });

  /**
   * Put details in the fields: what was typed in this tab, else the details from the last order on this device.
   * @param {Partial<Details>} [typed]
   */
  function restore(typed) {
    const last = loadDetails(storage);
    const own = Boolean(typed?.name || typed?.email || typed?.phone);
    const details = own ? typed : last;
    for (const id of DETAILS) field(id).value = details?.[id] ?? "";
    saved.hidden = own || !last;
  }

  /** Keep these details for the next order on this device. */
  const remember = () => saveDetails(storage, values());

  form.addEventListener("input", (event) => {
    const { id } = /** @type {HTMLElement} */ (event.target);
    if (!isDetail(id)) return;
    flag(id, "");
    if (id === "email") suggest.hidden = true;
  });

  // Leaving a field that's filled in wrongly says so then, not only on Pay. An empty one is left alone.
  form.addEventListener("focusout", (event) => {
    const { id } = /** @type {HTMLElement} */ (event.target);
    if (!isDetail(id) || !field(id).value.trim()) return;
    flag(id, detailsError(id, field(id).value));
    if (id !== "email") return;
    const suggestion = suggestEmail(field("email").value);
    suggest.hidden = !suggestion;
    suggest.innerHTML = suggestion
      ? `Did you mean <button class="link-btn" type="button" data-email="${esc(suggestion)}">${esc(suggestion)}</button>?`
      : "";
  });

  suggest.addEventListener("click", (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest("[data-email]");
    if (!(button instanceof HTMLElement)) return;
    field("email").value = button.dataset.email ?? "";
    suggest.hidden = true;
    flag("email", "");
    onChange();
    field("email").focus();
  });

  // The keyboard's Next key moves to whatever still needs doing instead of submitting; once nothing does, it pays.
  form.addEventListener("keydown", (event) => {
    const target = /** @type {HTMLElement} */ (event.target);
    if (event.key !== "Enter" || event.isComposing || !isDetail(target.id)) return;
    event.preventDefault();
    const next = missing();
    if (!next) return form.requestSubmit();
    if (next.input === target.id) return flag(next.input, next.error);
    if (next.input) return goTo(field(next.input));
    target.blur();
    goTo(next.focus());
  });

  el("forget").addEventListener("click", () => {
    forgetDetails(storage);
    for (const id of DETAILS) field(id).value = "";
    saved.hidden = true;
    onChange();
    field("name").focus();
  });

  return { field, flag, firstProblem, values, restore, remember };
}
