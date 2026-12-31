// @ts-check
// The cake page: size, plaque and quantity drive one button that names the next missing step, then adds to the box.

import { cleanMessage, MESSAGE_MAX, QTY_MAX, rm } from "./box.js";
import { pointerIntent } from "./details-form.js";
import { addToBox } from "./shell.js";

const form = /** @type {HTMLFormElement} */ (document.getElementById("buy"));
const cta = /** @type {HTMLButtonElement} */ (document.getElementById("buy-cta"));
const error = /** @type {HTMLElement} */ (document.getElementById("buy-error"));
const status = /** @type {HTMLElement} */ (document.getElementById("buy-status"));
const plaqueOn = /** @type {HTMLInputElement} */ (document.getElementById("plaque-on"));
const message = /** @type {HTMLInputElement} */ (document.getElementById("message"));
const used = /** @type {HTMLElement} */ (document.getElementById("message-used"));
const preview = /** @type {HTMLElement} */ (document.getElementById("plaque-text"));
const qty = /** @type {HTMLInputElement} */ (document.getElementById("qty"));
const amount = /** @type {HTMLElement} */ (document.getElementById("buy-amount"));
const detail = /** @type {HTMLElement} */ (document.getElementById("buy-detail"));
const plaqueSen = Number(form.dataset.plaqueSen);
const smooth = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The one thing to do next, or the line to add. */
function state() {
  const size = /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="size"]:checked'));
  const text = plaqueOn.checked ? cleanMessage(message.value) : "";
  const count = Math.min(QTY_MAX, Math.max(1, Math.round(Number(qty.value) || 1)));
  if (!size)
    return { missing: "Choose a size", focus: /** @type {HTMLElement} */ (form.querySelector('input[name="size"]')) };
  if (plaqueOn.checked && !text) return { missing: "Write your plaque message", focus: message };
  const unitPriceSen = Number(size.dataset.price) + (text ? plaqueSen : 0);
  return {
    line: {
      slug: form.dataset.slug ?? "",
      size: size.value,
      qty: count,
      message: text,
      name: form.dataset.name ?? "",
      sizeLabel: size.dataset.label ?? "",
      unitPriceSen,
      image: form.dataset.image ?? "",
    },
  };
}

function render() {
  if (!form.dataset.open) return;
  const s = state();
  cta.textContent = s.line ? "Add to box" : s.missing;
  if (s.line) {
    amount.textContent = rm(s.line.unitPriceSen * s.line.qty);
    detail.textContent = `${s.line.qty > 1 ? `${s.line.qty} × ` : ""}${s.line.sizeLabel}${s.line.message ? " and plaque" : ""}`;
  }
  used.textContent = String(message.value.length);
  preview.textContent = message.value.trim() || message.placeholder;
  preview.classList.toggle("is-empty", !message.value.trim());
  const value = Number(qty.value);
  // aria-disabled, not disabled: disabling the button just pressed would throw away its focus.
  for (const b of form.querySelectorAll("[data-step]")) {
    const step = Number(/** @type {HTMLElement} */ (b).dataset.step);
    b.setAttribute("aria-disabled", String(step < 0 ? value <= 1 : value >= QTY_MAX));
  }
}

form.addEventListener("input", () => {
  message.removeAttribute("aria-invalid");
  error.textContent = "";
  render();
});

form.addEventListener("click", (event) => {
  const idea = /** @type {HTMLElement} */ (event.target).closest("[data-idea]");
  if (idea instanceof HTMLElement) {
    message.value = idea.dataset.idea ?? "";
    message.focus();
    message.setSelectionRange(message.value.length, message.value.length);
    error.textContent = "";
    render();
    return;
  }
  const step = /** @type {HTMLElement} */ (event.target).closest("[data-step]");
  if (!(step instanceof HTMLElement) || step.getAttribute("aria-disabled") === "true") return;
  qty.value = String(Math.min(QTY_MAX, Math.max(1, (Number(qty.value) || 1) + Number(step.dataset.step))));
  render();
  // The price is in the button pinned to the screen's foot; say the new count and price where the tap was.
  const s = state();
  const n = Number(qty.value);
  status.textContent = `${n} ${n === 1 ? "cake" : "cakes"}${s.line ? `, ${rm(s.line.unitPriceSen * s.line.qty)}` : ""}`;
});

qty.addEventListener("change", () => {
  qty.value = String(Math.min(QTY_MAX, Math.max(1, Math.round(Number(qty.value) || 1))));
  render();
});

const byPointer = pointerIntent(form);
plaqueOn.addEventListener("change", () => {
  if (plaqueOn.checked && byPointer()) message.focus();
});

message.maxLength = MESSAGE_MAX;

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const s = state();
  if (!s.line) {
    if (s.focus === message) {
      message.setAttribute("aria-invalid", "true");
      error.textContent = "Write your plaque message, or untick the plaque.";
    }
    // The button is pinned to the bottom of a phone screen, far from what it asks for, so bring that into view.
    s.focus?.scrollIntoView({ block: "center", behavior: smooth() ? "smooth" : "auto" });
    s.focus?.focus({ preventScroll: true });
    return;
  }
  error.textContent = addToBox([s.line]) ?? "";
  // It sits in the page, which on a phone can be scrolled well away from the pinned button.
  if (error.textContent) error.scrollIntoView({ block: "center", behavior: smooth() ? "smooth" : "auto" });
});

const track = document.getElementById("gallery");
const thumbs = [...document.querySelectorAll(".thumb")];
/** @param {number} index */
function markThumb(index) {
  for (const [i, t] of thumbs.entries()) {
    if (i === index) t.setAttribute("aria-current", "true");
    else t.removeAttribute("aria-current");
  }
}
for (const [i, thumb] of thumbs.entries()) {
  thumb.addEventListener("click", () => {
    const slide = document.getElementById(`photo-${i + 1}`);
    if (!track || !slide) return;
    track.scrollTo({ left: slide.offsetLeft, behavior: smooth() ? "smooth" : "auto" });
    markThumb(i);
  });
}
// Settle on the photo once a swipe has been still for a moment; scroll events work in every browser, scrollend doesn't.
/** @type {ReturnType<typeof setTimeout> | undefined} */
let settle;
track?.addEventListener(
  "scroll",
  () => {
    clearTimeout(settle);
    settle = setTimeout(() => markThumb(Math.round(track.scrollLeft / track.clientWidth)), 90);
  },
  { passive: true },
);

render();
