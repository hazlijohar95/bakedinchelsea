// @ts-check
// The installed app's small pieces of interface: the dock of quiet notes along the bottom, and the bottom sheet.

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
    dock().querySelector("#app-notes")?.append(el);
  }
  el.innerHTML = `<p class="app-note__text">${esc(text)}</p>${action ? `<button class="app-note__action" type="button">${esc(action.label)}</button>` : ""}${dismissible ? '<button class="app-note__close" type="button" aria-label="Dismiss">×</button>' : ""}`;
  const self = el;
  if (action) self.querySelector(".app-note__action")?.addEventListener("click", action.run);
  self.querySelector(".app-note__close")?.addEventListener("click", () => self.remove());
  return self;
}

/** @param {string} id */
export const dropNote = (id) => document.getElementById(id)?.remove();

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
  sheet.innerHTML = `<div class="sheet__head"><h2 class="sheet__title" id="${titleId}">${esc(title)}</h2><form method="dialog"><button class="sheet__close" type="submit" aria-label="Close">×</button></form></div><div class="sheet__body">${body}</div>`;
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
