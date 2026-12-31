// @ts-check
// The account: asking for a code, the code box, a count of slices that stays fresh, copying the share link, ordering a
// cake again, and printing a receipt.

import { forgetDevice } from "../app/forget.js";
import { parseBox } from "./box.js";
import "./code.js";
import { sessionStore } from "./details.js";
import { onSend, sayAt } from "./post-form.js";

const REFRESH_MS = 20_000;

/** @typedef {{ phase: string, listPhase: string, flavours: { slug: string, left: number, forOthers: number }[] }} Live  GET /api/popups/:id */

/** What the pop-up has left now, or a new page once it has moved on. @param {HTMLElement} card */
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
  // Someone on the priority list who has been told is choosing already, before it opens to anyone else.
  if ((card.hasAttribute("data-for-list") ? live.listPhase : live.phase) !== card.dataset.phase) {
    location.reload();
    return;
  }
  const onList = card.hasAttribute("data-on-list");
  const left = card.querySelector("[data-left]");
  const n = live.flavours.reduce((sum, f) => sum + (onList ? f.left : f.forOthers), 0);
  if (left) left.textContent = `${n || "none"} left`;
}

const cards = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("[data-popup]"));
if (cards.length) {
  const all = () => {
    if (!document.hidden) for (const card of cards) refresh(card);
  };
  setInterval(all, REFRESH_MS);
  document.addEventListener("visibilitychange", all);
}

const signIn = /** @type {HTMLFormElement | null} */ (document.querySelector(".acct__sign-in"));
if (signIn)
  onSend(signIn, ({ error }) => {
    const email = /** @type {HTMLInputElement} */ (signIn.elements.namedItem("email"));
    sayAt(email, error);
    if (error) email.focus();
  });

/** localStorage, which throws where storage is blocked. */
const localStore = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

// Signing out leaves nothing of theirs here: the details, order links and passes would still open for whoever is next.
for (const out of /** @type {NodeListOf<HTMLFormElement>} */ (
  document.querySelectorAll('form[action^="/account/sign-out"]')
))
  out.addEventListener("submit", async (event) => {
    event.preventDefault();
    await forgetDevice({ local: localStore(), session: sessionStore(), caches: globalThis.caches });
    out.submit();
  });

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

for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll("[data-again]"))) {
  button.hidden = false;
  button.addEventListener("click", async () => {
    const error = /** @type {HTMLElement} */ (button.nextElementSibling);
    let message = "";
    try {
      // Loaded on demand: the box isn't on this page while the website shows just the pop-up.
      const { addToBox } = await import("./shell.js");
      message = addToBox(parseBox(JSON.parse(button.dataset.again ?? "[]")), button.dataset.note) ?? "";
    } catch {
      message = "We couldn’t reach the shop. Check your connection and try again.";
    }
    error.textContent = message;
    error.hidden = !message;
  });
}

for (const button of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll("[data-print]"))) {
  button.closest("[hidden]")?.removeAttribute("hidden");
  button.addEventListener("click", () => print());
}
