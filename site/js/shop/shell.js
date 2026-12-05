// @ts-check
// On every shop page: the box count in the header, and the "Your box" drawer.

import { scenes } from "../illustrations.js";
import {
  addLine,
  boxTotals,
  browserStorage,
  clearIfPlaced,
  lineKey,
  loadBox,
  QTY_MAX,
  removeLine,
  rm,
  saveBox,
  setQty,
} from "./box.js";

/** @typedef {import("./box.js").BoxLine} BoxLine */

const storage = browserStorage();
const dialog = /** @type {HTMLDialogElement} */ (document.getElementById("box"));
const body = /** @type {HTMLElement} */ (document.getElementById("box-body"));
const foot = /** @type {HTMLElement} */ (document.getElementById("box-foot"));
const count = /** @type {HTMLElement} */ (document.getElementById("box-count"));
const opener = /** @type {HTMLAnchorElement} */ (document.getElementById("box-open"));
const status = /** @type {HTMLElement} */ (document.getElementById("box-status"));

/** The line just removed and where it sat, kept until the box next changes or closes so it can be put back. */
/** @type {{ line: BoxLine, index: number } | null} */
let removed = null;

/** @param {string} s */
const esc = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

count.addEventListener("animationend", () => count.classList.remove("is-popping"));
let shownCakes = -1;

/** @param {BoxLine[]} lines */
function renderCount(lines) {
  const { cakes } = boxTotals(lines);
  if (shownCakes >= 0 && cakes > shownCakes) count.classList.add("is-popping");
  shownCakes = cakes;
  count.textContent = String(cakes);
  count.hidden = cakes === 0;
  opener.setAttribute("aria-label", cakes ? `Your box, ${cakes} cake${cakes === 1 ? "" : "s"}` : "Your box, empty");
}

/** @param {BoxLine} l */
function lineHtml(l) {
  const key = esc(lineKey(l));
  const thumb = l.image
    ? `<img src="/assets/img/${esc(l.image)}_s.webp" width="120" height="120" alt="" loading="lazy">`
    : "";
  return `<li class="line" data-key="${key}">
  <div class="line__thumb">${thumb}</div>
  <div class="line__main">
    <p class="line__name"><a href="/shop/${esc(l.slug)}">${esc(l.name)}</a></p>
    <p class="line__meta">${esc(l.sizeLabel)}${l.message ? ` · Plaque: “${esc(l.message)}”` : ""}</p>
    <div class="line__row">
      <div class="stepper stepper--sm" role="group" aria-label="Quantity of ${esc(l.name)}">
        <button class="stepper__btn" type="button" data-dir="-1" aria-label="One fewer" ${l.qty <= 1 ? "disabled" : ""}>−</button>
        <span class="stepper__value" aria-live="polite">${l.qty}</span>
        <button class="stepper__btn" type="button" data-dir="1" aria-label="One more" ${l.qty >= QTY_MAX ? "disabled" : ""}>+</button>
      </div>
      <button class="line__remove" type="button" data-remove>Remove<span class="visually-hidden"> ${esc(l.name)}</span></button>
    </div>
  </div>
  <p class="line__price">${rm(l.unitPriceSen * l.qty)}</p>
</li>`;
}

/** @param {BoxLine[]} lines */
function renderDrawer(lines) {
  foot.hidden = lines.length === 0;
  status.innerHTML = removed
    ? `<span>${esc(removed.line.name)} removed.</span><button class="link-btn" type="button" data-undo>Undo<span class="visually-hidden"> removing ${esc(removed.line.name)}</span></button>`
    : "";
  if (!lines.length) {
    body.innerHTML = `<div class="box__empty"><div class="box__empty-art" aria-hidden="true">${scenes.emptyBox()}</div><p class="box__empty-title">Your box is empty.</p><p>Every cake is baked to order for the day you collect.</p><a class="btn btn--ink" href="/shop">See the menu</a></div>`;
    return;
  }
  body.innerHTML = `<ul class="lines">${lines.map(lineHtml).join("")}</ul>`;
  /** @type {HTMLElement} */ (document.getElementById("box-subtotal")).textContent = rm(boxTotals(lines).subtotalSen);
}

/** @param {BoxLine[]} lines */
function commit(lines) {
  saveBox(storage, lines);
  render();
  document.dispatchEvent(new CustomEvent("box:change"));
}

function render() {
  const lines = loadBox(storage);
  renderCount(lines);
  renderDrawer(lines);
}

export function openBox() {
  render();
  if (!dialog.open) dialog.showModal();
}

/**
 * Add a line and show the box. Returns an error message when it can't be added.
 * @param {BoxLine} line
 */
export function addToBox(line) {
  const result = addLine(loadBox(storage), line);
  if (!result.ok) return result.error;
  removed = null;
  commit(result.lines);
  openBox();
  return null;
}

/** For checkout: the box as it is now. */
export const currentBox = () => loadBox(storage);

opener.addEventListener("click", (event) => {
  event.preventDefault();
  openBox();
});

dialog.addEventListener("click", (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  if (target === dialog) {
    dialog.close();
    return;
  }
  if (target.closest('a[href="/checkout"]') && location.pathname === "/checkout") {
    event.preventDefault();
    dialog.close();
    return;
  }
  const button = target.closest("button");
  if (button?.hasAttribute("data-undo")) {
    restoreRemoved();
    return;
  }
  const key = button?.closest("li")?.dataset.key;
  if (!button || !key) return;
  const lines = loadBox(storage);
  const dir = Number(button.dataset.dir ?? 0);
  const index = lines.findIndex((l) => lineKey(l) === key);
  const line = lines[index];
  if (!line) return;
  if (dir) {
    removed = null;
    commit(setQty(lines, key, line.qty + dir));
  } else if (button.hasAttribute("data-remove")) {
    removed = { line, index };
    commit(removeLine(lines, key));
  }
  // Re-rendering replaces the buttons, so put focus back where the customer was.
  const row = body.querySelector(`li[data-key="${CSS.escape(key)}"]`);
  const same = row?.querySelector(`[data-dir="${dir}"]:not(:disabled)`) ?? row?.querySelector("button:not(:disabled)");
  /** @type {HTMLElement | null} */ (
    (removed ? status.querySelector("button") : same) ?? body.querySelector("button, a")
  )?.focus();
});

function restoreRemoved() {
  if (!removed) return;
  const { line, index } = removed;
  const lines = loadBox(storage);
  removed = null;
  commit([...lines.slice(0, index), line, ...lines.slice(index)]);
  /** @type {HTMLElement | null} */ (
    body.querySelector(`li[data-key="${CSS.escape(lineKey(line))}"] [data-remove]`)
  )?.focus();
}

dialog.addEventListener("close", () => {
  removed = null;
});

window.addEventListener("storage", () => {
  render();
  document.dispatchEvent(new CustomEvent("box:change"));
});

const paidOrder = document.body.dataset.paidOrder;
if (paidOrder) clearIfPlaced(storage, paidOrder);
render();
