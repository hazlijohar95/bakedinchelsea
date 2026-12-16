// @ts-check
// The menu: collection chips filter the cards in place. Without this script they are plain links to /shop?c=.

const chips = /** @type {HTMLAnchorElement[]} */ ([...document.querySelectorAll(".chip[data-collection]")]);
const cards = /** @type {HTMLElement[]} */ ([...document.querySelectorAll(".menu .card[data-collection]")]);
const blurb = /** @type {HTMLElement} */ (document.getElementById("menu-blurb"));
const empty = /** @type {HTMLElement} */ (document.getElementById("menu-empty"));
const browse = /** @type {HTMLElement} */ (document.getElementById("menu"));
const status = /** @type {HTMLElement} */ (document.getElementById("menu-status"));

/** @param {string} collection  Empty for every cake. */
function show(collection) {
  let shown = 0;
  for (const card of cards) {
    card.hidden = collection !== "" && card.dataset.collection !== collection;
    if (!card.hidden) shown++;
  }
  for (const chip of chips) {
    if (chip.dataset.collection === collection) chip.setAttribute("aria-current", "page");
    else chip.removeAttribute("aria-current");
  }
  const chip = chips.find((c) => c.dataset.collection === collection);
  blurb.textContent = chip?.dataset.blurb ?? "";
  blurb.hidden = !blurb.textContent;
  empty.hidden = shown > 0;
  status.textContent = shown ? `${shown} ${shown === 1 ? "cake" : "cakes"}` : "Nothing in this collection right now";
  chip?.scrollIntoView({ block: "nearest", inline: "nearest" });
  history.replaceState(history.state, "", collection ? `/shop?c=${collection}#menu` : "/shop#menu");
  // Keep the chips where they are; only bring the grid's top back into view if it scrolled away.
  if (browse.getBoundingClientRect().top < 0) browse.scrollIntoView({ block: "start" });
}

document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const link = /** @type {HTMLElement} */ (event.target).closest("a[data-collection]");
  if (!(link instanceof HTMLAnchorElement)) return;
  event.preventDefault();
  show(link.dataset.collection ?? "");
});
