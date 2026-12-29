// @ts-check
// The account: the code box, slice counts that stay fresh, copying the share link, and printing a receipt.

import "./code.js";

const REFRESH_MS = 20_000;

/** @typedef {{ phase: string, flavours: { slug: string, left: number, forOthers: number }[] }} Live  GET /api/popups/:id */

/** The pop-up's counts as they are now, or a new page once it has moved on. @param {HTMLElement} card */
async function refresh(card) {
  /** @type {Live} */
  let live;
  try {
    const response = await fetch(`/api/popups/${card.dataset.popup}`, { headers: { accept: "application/json" } });
    if (!response.ok) return;
    live = await response.json();
  } catch {
    return;
  }
  if (live.phase !== card.dataset.phase) {
    location.reload();
    return;
  }
  const onList = card.hasAttribute("data-on-list");
  for (const f of live.flavours) {
    const left = card.querySelector(`[data-slug="${CSS.escape(f.slug)}"]`);
    const n = onList ? f.left : f.forOthers;
    if (left) left.textContent = n ? `${n} left` : "None left";
  }
}

const cards = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("[data-popup]"));
if (cards.length) {
  const all = () => {
    if (!document.hidden) for (const card of cards) refresh(card);
  };
  setInterval(all, REFRESH_MS);
  document.addEventListener("visibilitychange", all);
}

for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll("[data-copy]")))
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy ?? "");
      button.textContent = "Copied";
    } catch {
      button.textContent = "Couldn’t copy";
    }
    setTimeout(() => {
      button.textContent = "Copy link";
    }, 2500);
  });

for (const button of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("[data-print]"))) {
  button.closest("[hidden]")?.removeAttribute("hidden");
  button.addEventListener("click", () => print());
}
