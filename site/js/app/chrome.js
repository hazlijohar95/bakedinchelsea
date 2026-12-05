// @ts-check
// Runs before first render (the pages load it with blocking="render"): marks the installed app, draws its tab bar,
// names the shared cake photo for cross-page view transitions, and keeps Chromium's install prompt for later.
// Everything else loads afterwards from app.js.

import { glyphs } from "../illustrations.js";
import { boxTotals, browserStorage, loadBox } from "../shop/box.js";

const INK = "#1A1714";

/** A receipt, on the 32-unit glyph grid. */
const RECEIPT = `<svg class="glyph glyph--receipt" viewBox="0 0 32 32" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><g transform="translate(1.3 1)"><path d="M8 5 h16 v22 l-2.7 -2 l-2.6 2 l-2.7 -2 l-2.7 2 l-2.6 -2 l-2.7 2 Z" fill="#FFF6EA"/><circle cx="16" cy="17" r="4.2" fill="#B9CDB0"/></g><g fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5 h16 v22 l-2.7 -2 l-2.6 2 l-2.7 -2 l-2.7 2 l-2.6 -2 l-2.7 2 Z"/><path d="M12 10 h8 M14 17.5 l1.6 1.6 l3 -3.4"/></g></svg>`;

export const standalone =
  matchMedia("(display-mode: standalone)").matches ||
  /** @type {Navigator & { standalone?: boolean }} */ (navigator).standalone === true;

/** @type {(Event & { prompt: () => Promise<void>, userChoice: Promise<{ outcome: string }> }) | null} */
export let installEvent = null;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installEvent = /** @type {typeof installEvent} */ (event);
  document.dispatchEvent(new CustomEvent("app:installable"));
});
/** The prompt can be used once. */
export const useInstallEvent = () => {
  const event = installEvent;
  installEvent = null;
  return event;
};

/* ---------- the installed app's tab bar ---------- */

/** @param {string} path @returns {"menu" | "box" | "orders" | null} */
export function currentTab(path) {
  if (path === "/shop" || path.startsWith("/shop/")) return "menu";
  if (path === "/checkout") return "box";
  if (path === "/orders" || path.startsWith("/order/")) return "orders";
  return null;
}

function tabBar() {
  const here = currentTab(location.pathname);
  const tab = (
    /** @type {string} */ id,
    /** @type {string} */ href,
    /** @type {string} */ icon,
    /** @type {string} */ label,
    extra = "",
  ) =>
    `<a class="tabbar__tab" href="${href}" data-tab="${id}"${here === id ? ' aria-current="page"' : ""}><span class="tabbar__icon">${icon}${extra}</span><span class="tabbar__label">${label}</span></a>`;
  const nav = document.createElement("nav");
  nav.className = "tabbar";
  nav.setAttribute("aria-label", "App");
  nav.innerHTML = [
    tab("menu", "/shop", glyphs.slice(), "Menu"),
    tab("box", "/checkout", glyphs.box(), "Box", '<span class="tabbar__count" hidden></span>'),
    tab("orders", "/orders", RECEIPT, "Orders"),
  ].join("");
  return nav;
}

function renderBoxCount() {
  const link = document.querySelector('.tabbar [data-tab="box"]');
  const count = link?.querySelector(".tabbar__count");
  if (!link || !(count instanceof HTMLElement)) return;
  const { cakes } = boxTotals(loadBox(browserStorage()));
  count.textContent = String(cakes);
  count.hidden = cakes === 0;
  link.setAttribute("aria-label", cakes ? `Box, ${cakes} cake${cakes === 1 ? "" : "s"}` : "Box, empty");
}

if (standalone) {
  document.documentElement.classList.add("is-standalone");
  document.body.append(tabBar());
  renderBoxCount();
  document.addEventListener("box:change", renderBoxCount);
  window.addEventListener("storage", renderBoxCount);
  document.querySelector(".tabbar")?.addEventListener("click", (event) => {
    const link = /** @type {HTMLElement} */ (event.target).closest('[data-tab="box"]');
    const opener = document.getElementById("box-open");
    // Shop pages have the box drawer; elsewhere the tab goes to checkout.
    if (link && opener && location.pathname !== "/checkout") {
      event.preventDefault();
      opener.click();
    }
  });
}

/* ---------- cross-page view transitions: the cake photo morphs from its menu card to its page ---------- */

const COVER = "cake-cover";
/** @param {string} path */
const cakeSlug = (path) => path.match(/^\/shop\/([a-z0-9-]{1,80})$/)?.[1] ?? null;

/** @type {HTMLAnchorElement | null} */
let lastLink = null;
document.addEventListener("click", (event) => {
  lastLink = /** @type {HTMLElement} */ (event.target).closest("a");
});

/** @param {Element} el */
const onScreen = (el) => {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < innerHeight && r.width > 0;
};

/** The photo on this page that stands for a cake: its own page's first photo, or the card linking to it. @param {string} slug */
function coverFor(slug) {
  if (cakeSlug(location.pathname) === slug) return document.querySelector(".gallery-strip__slide img");
  const links = [...document.querySelectorAll(`a[href="/shop/${slug}"]`)];
  const ordered = lastLink && links.includes(lastLink) ? [lastLink, ...links] : links;
  for (const link of ordered) {
    const img = link.closest(".card, figure, li")?.querySelector("img");
    if (img && onScreen(img)) return img;
  }
  return null;
}

/** @param {ViewTransition | null | undefined} transition @param {string | null} slug */
function nameCover(transition, slug) {
  if (!transition || !slug) return;
  const img = coverFor(slug);
  if (!(img instanceof HTMLElement)) return;
  img.style.viewTransitionName = COVER;
  const clear = () => {
    img.style.viewTransitionName = "";
  };
  // `finished` rejects when the browser skips the transition; the name still has to go.
  transition.finished.then(clear, clear);
}

/**
 * The slug at the other end of a navigation between a cake page and a page that links to it.
 * @param {string | undefined} from @param {string | undefined} to
 */
function sharedSlug(from, to) {
  if (!from || !to) return null;
  const a = new URL(from);
  const b = new URL(to);
  if (a.origin !== location.origin || b.origin !== location.origin) return null;
  return cakeSlug(b.pathname) ?? cakeSlug(a.pathname);
}

/**
 * @typedef {{ entry?: { url?: string } | null, from?: { url?: string } | null }} Activation
 * @typedef {Event & { viewTransition?: ViewTransition | null, activation?: Activation | null }} PageTransitionEvent
 */
window.addEventListener("pageswap", (event) => {
  const e = /** @type {PageTransitionEvent} */ (event);
  nameCover(e.viewTransition, sharedSlug(location.href, e.activation?.entry?.url ?? undefined));
});
window.addEventListener("pagereveal", (event) => {
  const e = /** @type {PageTransitionEvent} */ (event);
  const activation = /** @type {{ navigation?: { activation?: Activation } }} */ (window).navigation?.activation;
  nameCover(e.viewTransition, sharedSlug(activation?.from?.url ?? undefined, location.href));
});

import("./app.js");
