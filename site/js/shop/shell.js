// @ts-check
// On every shop page: the box count in the header, and the "Your box" drawer.

import { icon } from "../icons.js";
import {
  addLine,
  boxTotals,
  browserStorage,
  clearIfPlaced,
  lineKey,
  loadBox,
  QTY_MAX,
  removeLine,
  reprice,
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

/**
 * The line last added, the line just removed and where it sat so it can be put back, or a line whose quantity changed
 * (said only to screen readers). Cleared when the box next changes or closes.
 * @type {{ kind: "added", lines: BoxLine[], note: string } | { kind: "removed", line: BoxLine, index: number } | { kind: "qty", line: BoxLine } | null}
 */
let notice = null;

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
        <button class="stepper__btn" type="button" data-dir="-1" aria-label="One fewer" ${l.qty <= 1 ? "disabled" : ""}>${icon("minus")}</button>
        <span class="stepper__value">${l.qty}</span>
        <button class="stepper__btn" type="button" data-dir="1" aria-label="One more" ${l.qty >= QTY_MAX ? "disabled" : ""}>${icon("plus")}</button>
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
  status.innerHTML =
    notice?.kind === "removed"
      ? `<span>${esc(notice.line.name)} removed.</span><button class="link-btn" type="button" data-undo>Undo<span class="visually-hidden"> removing ${esc(notice.line.name)}</span></button>`
      : notice?.kind === "added"
        ? `<span class="box__added is-ticked">Added ${notice.lines.map((l) => `${esc(l.name)}, ${esc(l.sizeLabel)}`).join("; ")}. ${esc(notice.note)}</span>`
        : notice?.kind === "qty"
          ? `<span class="visually-hidden">${esc(notice.line.name)}, ${notice.line.qty} ${notice.line.qty === 1 ? "cake" : "cakes"}. Subtotal ${rm(boxTotals(lines).subtotalSen)}.</span>`
          : "";
  if (!lines.length) {
    body.innerHTML =
      '<div class="empty"><img src="/assets/art/story/boxes.svg" width="260" height="200" alt=""><p class="h3">Your box is empty</p><p>Every cake is baked to order for the day you collect.</p><a class="btn btn--ink" href="/shop">See the cakes</a></div>';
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
  if (dialog.open) return;
  dialog.showModal();
  // The status was written while the dialog was closed, which screen readers skip; write it again now it is open.
  const said = status.innerHTML;
  status.textContent = "";
  requestAnimationFrame(() => {
    status.innerHTML = said;
  });
}

/**
 * Add lines, all or none, and show the box. Returns an error message when they can't be added.
 * @param {BoxLine[]} added @param {string} [note]  Said after what was added.
 */
export function addToBox(added, note = "") {
  let lines = loadBox(storage);
  for (const line of added) {
    const result = addLine(lines, line);
    if (!result.ok) return result.error;
    lines = result.lines;
  }
  notice = { kind: "added", lines: added, note };
  commit(lines);
  openBox();
  return null;
}

/** For checkout: put the shop's prices of now on the box. @param {Parameters<typeof reprice>[1]} prices */
export const repriceBox = (prices) => commit(reprice(loadBox(storage), prices));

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
    const next = setQty(lines, key, line.qty + dir);
    const changed = next.find((l) => lineKey(l) === key);
    notice = changed ? { kind: "qty", line: changed } : null;
    commit(next);
  } else if (button.hasAttribute("data-remove")) {
    notice = { kind: "removed", line, index };
    commit(removeLine(lines, key));
  }
  // Re-rendering replaces the buttons, so put focus back where the customer was.
  const row = body.querySelector(`li[data-key="${CSS.escape(key)}"]`);
  const same = row?.querySelector(`[data-dir="${dir}"]:not(:disabled)`) ?? row?.querySelector("button:not(:disabled)");
  /** @type {HTMLElement | null} */ (
    (notice?.kind === "removed" ? status.querySelector("button") : same) ?? body.querySelector("button, a")
  )?.focus();
});

function restoreRemoved() {
  if (notice?.kind !== "removed") return;
  const { line, index } = notice;
  const lines = loadBox(storage);
  notice = null;
  commit([...lines.slice(0, index), line, ...lines.slice(index)]);
  /** @type {HTMLElement | null} */ (
    body.querySelector(`li[data-key="${CSS.escape(lineKey(line))}"] [data-remove]`)
  )?.focus();
}

dialog.addEventListener("close", () => {
  notice = null;
});

// On checkout the box is opened to edit it, so its button just closes it.
if (location.pathname === "/checkout") {
  /** @type {HTMLElement} */ (document.getElementById("box-checkout")).textContent = "Done";
}

/* A phone shows the box as a sheet: dragging its top edge down past a third of its height, or flicking it, closes it. */
const handle = /** @type {HTMLElement} */ (dialog.querySelector(".box__head"));
const SETTLE_MS = 200;
/** @type {{ y: number, t: number } | null} */
let drag = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let settling;
function resetSheet() {
  clearTimeout(settling);
  dialog.style.transition = "";
  dialog.style.transform = "";
}
handle.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "touch" || !matchMedia("(max-width: 640px)").matches) return;
  if (/** @type {HTMLElement} */ (event.target).closest("button")) return;
  resetSheet();
  drag = { y: event.clientY, t: event.timeStamp };
  handle.setPointerCapture(event.pointerId);
  dialog.style.transition = "none";
});
handle.addEventListener("pointermove", (event) => {
  if (!drag) return;
  dialog.style.transform = `translateY(${Math.max(0, event.clientY - drag.y)}px)`;
});
/** @param {PointerEvent} event */
function endDrag(event) {
  if (!drag) return;
  const moved = Math.max(0, event.clientY - drag.y);
  const fast = moved / Math.max(1, event.timeStamp - drag.t) > 0.5;
  drag = null;
  const close = event.type === "pointerup" && (moved > dialog.offsetHeight / 3 || (fast && moved > 24));
  const instant = moved === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches;
  dialog.style.transition = `transform ${SETTLE_MS}ms cubic-bezier(0.23, 1, 0.32, 1)`;
  dialog.style.transform = close ? "translateY(100%)" : "";
  settling = setTimeout(
    () => {
      resetSheet();
      if (close) dialog.close();
    },
    instant ? 0 : SETTLE_MS,
  );
}
handle.addEventListener("pointerup", endDrag);
handle.addEventListener("pointercancel", endDrag);
dialog.addEventListener("close", resetSheet);

// A page's action bar is pinned to the bottom of a phone screen; share its height so the page and the notes clear it.
const bar = document.querySelector(".bar");
if (bar instanceof HTMLElement) {
  new ResizeObserver(() => {
    const pinned = getComputedStyle(bar).position === "fixed";
    document.documentElement.style.setProperty("--bar-h", pinned ? `${bar.offsetHeight}px` : "0px");
  }).observe(bar);
}

window.addEventListener("storage", () => {
  render();
  document.dispatchEvent(new CustomEvent("box:change"));
});

const paidOrder = document.body.dataset.paidOrder;
if (paidOrder) clearIfPlaced(storage, paidOrder);
render();
