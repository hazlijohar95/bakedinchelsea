// @ts-check
// The installed app's small pieces of interface: the dock of quiet notes along the bottom, and the bottom sheet.

import { icon } from "../icons.js";

/** @param {string} s */
export const esc = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/**
 * One stack along the bottom, so the offline note, the update note and the install card never overlap. Notes go in
 * its live region, which must exist before the first one for screen readers to announce it.
 */
export function dock() {
  let el = document.getElementById("app-dock");
  if (!el) {
    el = document.createElement("div");
    el.id = "app-dock";
    el.className = "app-dock";
    el.innerHTML = '<div class="app-dock__notes" id="app-notes" role="status"></div>';
    document.body.append(el);
  }
  return el;
}

/**
 * A note in the dock. `id` makes it a singleton: showing it again replaces the text in place, which screen readers
 * announce through the live region.
 * @param {object} p
 * @param {string} p.id
 * @param {string} p.text
 * @param {{ label: string, run: () => void }} [p.action]
 * @param {boolean} [p.dismissible]
 * @returns {HTMLElement}
 */
export function note({ id, text, action, dismissible = false }) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement("div");
    el.id = id;
    el.className = "app-note";
    rememberEntry(el);
    dock().querySelector("#app-notes")?.append(el);
  }
  el.innerHTML = `<p class="app-note__text">${esc(text)}</p>${action ? `<button class="app-note__action" type="button">${esc(action.label)}</button>` : ""}${dismissible ? '<button class="icon-btn app-note__close" type="button" aria-label="Dismiss">' + icon("close") + "</button>" : ""}`;
  const self = el;
  if (action) self.querySelector(".app-note__action")?.addEventListener("click", action.run);
  self.querySelector(".app-note__close")?.addEventListener("click", () => dismiss(self));
  return self;
}

/** @param {string} id */
export const dropNote = (id) => dismiss(document.getElementById(id));

/** Where the focus was before it entered each note or card, so taking one away can hand the focus back. */
const cameFrom = new WeakMap();

/** @param {HTMLElement} el */
export function rememberEntry(el) {
  el.addEventListener("focusin", (event) => {
    const from = event.relatedTarget;
    if (from instanceof HTMLElement && !el.contains(from)) cameFrom.set(el, from);
  });
}

/**
 * Take a note or card away. If it held the focus, the focus goes back where it was before it entered, or to the page's
 * main content, instead of falling to the top of the page.
 * @param {Element | null} el
 */
export function dismiss(el) {
  if (!el) return;
  const held = el.contains(document.activeElement);
  el.remove();
  if (!held) return;
  /** @type {HTMLElement | undefined} */
  const back = cameFrom.get(el);
  const main = document.querySelector("main");
  if (back?.isConnected) back.focus();
  else if (main) {
    main.tabIndex = -1;
    main.focus();
  }
}

/**
 * A modal bottom sheet built on <dialog>, so focus is trapped and Escape closes it. Focus returns to whatever
 * opened it. The first element with [autofocus] in `body` gets focus.
 * @param {object} p
 * @param {string} p.title
 * @param {string} p.body  Trusted HTML.
 * @param {(sheet: HTMLDialogElement) => void} [p.wire]
 */
export function openSheet({ title, body, wire }) {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const sheet = document.createElement("dialog");
  sheet.className = "sheet";
  const titleId = `sheet-title-${Date.now()}`;
  sheet.setAttribute("aria-labelledby", titleId);
  sheet.innerHTML = `<div class="sheet__head"><h2 class="h3" id="${titleId}">${esc(title)}</h2><form method="dialog"><button class="icon-btn" type="submit" aria-label="Close">${icon("close")}</button></form></div><div class="sheet__body">${body}</div>`;
  document.body.append(sheet);
  // A tap on the backdrop closes the sheet. The dialog's own padding is the dialog too, so check where it landed.
  sheet.addEventListener("click", (event) => {
    if (event.target !== sheet) return;
    const box = sheet.getBoundingClientRect();
    const inside =
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom;
    if (!inside) sheet.close();
  });
  sheet.addEventListener("close", () => {
    sheet.remove();
    opener?.focus();
  });
  wire?.(sheet);
  sheet.showModal();
  return sheet;
}
