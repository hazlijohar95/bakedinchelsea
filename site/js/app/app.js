// @ts-check
// Loaded by chrome.js after first render: the service worker and its update note, the offline note, the install
// offer, and the order page's ties to "My orders".

import { icon } from "../icons.js";
import { browserStorage } from "../shop/box.js";
import { sessionStore } from "../shop/details.js";
import { installEvent, popupOnly, standalone, useInstallEvent } from "./chrome.js";
import { forgetDevice, remembers, savedPass } from "./forget.js";
import { countVisit, installOffer, installPlatform, loadMemory, updateMemory } from "./install.js";
import { loadOrders, orderLink, saveOrder, todayInKL } from "./orders.js";
import { dismiss, dock, dropNote, esc, note, openSheet, rememberEntry } from "./ui.js";

/** @typedef {import("./install.js").InstallMoment} InstallMoment */

const storage = browserStorage();

/* ---------- service worker and updates ---------- */

async function registerWorker() {
  if (!("serviceWorker" in navigator)) return;
  // A new worker takes over as soon as it installs (see sw.js). A page that was already controlled keeps the
  // scripts it loaded, so offer a reload, but never on checkout, where it would throw away what was typed,
  // or on the waitlist, where the note would cover the form's buttons. The pass has a worker of its own, which takes
  // over the first time one is opened and is no new version of anything, and a note would cover the slices at the table.
  const updating = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!updating || /^\/(?:checkout$|waitlist$|pass\/)/.test(location.pathname)) return;
    note({
      id: "app-update",
      text: "A new version of the shop is ready.",
      action: { label: "Refresh", run: () => location.reload() },
      dismissible: true,
    });
  });
  const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  // An installed app can stay open for days; look for a new version whenever it comes back to the front.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") registration.update().catch(() => {});
  });
}

/* ---------- network status ---------- */

let backOnline = 0;
function showNetwork() {
  clearTimeout(backOnline);
  if (!navigator.onLine) {
    note({ id: "app-network", text: "You’re offline. Pages you’ve opened still work, and your box is saved." });
    return;
  }
  if (!document.getElementById("app-network")) return;
  note({ id: "app-network", text: "Back online." });
  backOnline = window.setTimeout(() => dropNote("app-network"), 3000);
}
window.addEventListener("online", showNetwork);
window.addEventListener("offline", showNetwork);

/* ---------- install ---------- */

const platform = () =>
  installPlatform({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    hasPrompt: Boolean(installEvent),
  });

/** @param {InstallMoment} moment */
const offerFor = (moment) => installOffer({ memory: loadMemory(storage), standalone, platform: platform(), moment });

window.addEventListener("appinstalled", () => {
  updateMemory(storage, { installed: true });
  for (const el of document.querySelectorAll("[data-install]")) dismiss(el);
});

/** Run the install the offer named: Chromium's prompt, or the iOS how-to. Returns whether it went ahead. @param {"prompt" | "ios"} kind */
async function install(kind) {
  if (kind === "ios") {
    iosSheet();
    return false;
  }
  const event = useInstallEvent();
  if (!event) return false;
  await event.prompt();
  const { outcome } = await event.userChoice;
  // Closing Chrome's prompt is a "Not now" too, and the prompt can't be shown twice.
  updateMemory(storage, outcome === "accepted" ? { installed: true } : { dismissed: true });
  return outcome === "accepted";
}

const SHARE = `<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 13 h-3 v15 h16 v-15 h-3"/><path d="M16 20 v-16 M11 8.5 l5 -5 l5 5"/></g></svg>`;
const ADD = `<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="22" height="22" rx="6"/><path d="M16 11 v10 M11 16 h10"/></g></svg>`;

function iosSheet() {
  openSheet({
    title: "Add Baked in Chelsea to your Home Screen",
    body: `<ol class="howto">
  <li><span class="howto__icon">${SHARE}</span><span>Tap <strong>Share</strong> in Safari’s toolbar.</span></li>
  <li><span class="howto__icon">${ADD}</span><span>Scroll down and choose <strong>Add to Home Screen</strong>.</span></li>
  <li><span class="howto__icon howto__icon--app"><img src="/assets/icons/icon-192.png" width="40" height="40" alt=""></span><span>Tap <strong>Add</strong>. The shop opens from your Home Screen like an app.</span></li>
</ol>
<button class="btn btn--ink btn--block" type="submit" form="sheet-done" autofocus>Got it</button>
<form id="sheet-done" method="dialog"></form>`,
  });
}

/**
 * An offer card. On the order page it sits in the page; while browsing it goes in the dock.
 * @param {"prompt" | "ios"} offer @param {InstallMoment} moment
 */
function installCard(offer, moment) {
  const card = document.createElement("section");
  card.className = moment === "paid-order" ? "app-card" : "app-card app-card--dock";
  card.dataset.install = "";
  rememberEntry(card);
  card.setAttribute("aria-labelledby", "install-title");
  const title = moment === "paid-order" ? "Keep this order on your home screen" : "Add the shop to your home screen";
  const body =
    moment === "paid-order"
      ? "Open it in one tap to see where your cake is."
      : "Your box and your orders, one tap away. It works offline too.";
  card.innerHTML = `<div class="app-card__art" aria-hidden="true"><img src="/assets/icons/icon-192.png" width="56" height="56" alt=""></div>
<div class="app-card__main">
  <h2 class="h4" id="install-title">${title}</h2>
  <p class="app-card__text">${body}</p>
  <div class="app-card__actions">
    <button class="btn btn--ink btn--sm" type="button" data-act="install">${offer === "ios" ? "Show me how" : "Add to home screen"}</button>
    <button class="btn btn--sm" type="button" data-act="dismiss">Not now</button>
  </div>
</div>`;
  // Floating over the page, the card closes with Escape like any other popover.
  card.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !card.classList.contains("app-card--dock")) return;
    updateMemory(storage, { dismissed: true });
    dismiss(card);
  });
  card.addEventListener("click", async (event) => {
    const act = /** @type {HTMLElement} */ (event.target).closest("button")?.dataset.act;
    if (act === "dismiss") {
      updateMemory(storage, { dismissed: true });
      dismiss(card);
    }
    if (act !== "install") return;
    await install(offer);
    // Chrome's prompt shows once, whatever the answer. The iOS steps can be opened again.
    if (offer === "prompt") dismiss(card);
  });
  return card;
}

/** Chromium can make the app installable after this runs, so the offer is checked again when it does. @param {HTMLElement} where */
function offerInstallOnOrder(where) {
  const offer = () => {
    const kind = offerFor("paid-order");
    if (kind && !document.querySelector("[data-install]")) where.after(installCard(kind, "paid-order"));
  };
  offer();
  document.addEventListener("app:installable", offer);
}

function offerInstallWhileBrowsing() {
  // The offer is about the shop, and would cover the pop-up's waitlist button.
  if (popupOnly) return;
  const calm = location.pathname === "/" || location.pathname === "/shop";
  const offer = calm ? offerFor("browse") : null;
  if (offer && !document.querySelector("[data-install]")) dock().append(installCard(offer, "browse"));
}

/* ---------- the order page ---------- */

function orderPage() {
  const el = /** @type {HTMLElement | null} */ (document.querySelector("[data-order-id]"));
  if (!el) return;
  const id = el.dataset.orderId ?? "";
  const status = el.dataset.orderStatus ?? "";
  const url = orderLink(id, new URLSearchParams(location.search).get("k") ?? "");
  const summary = el.dataset.orderSummary ?? "";
  if (url) saveOrder(storage, { id, url, date: el.dataset.orderDate ?? "", summary, status });
  if (LIVE.includes(status)) refreshOnReturn();
  if (el.dataset.orderStage !== "track") return;
  const after = el.querySelector(".tracker") ?? el.querySelector(".order__head");
  if (!(after instanceof HTMLElement)) return;
  offerInstallOnOrder(after);
}

/** Statuses that can still change, so an open tracker needs reloading to show the next one. */
const LIVE = ["pending_payment", "paid", "baking", "ready"];

/** The installed app has no pull-to-refresh, so a tracker left open reloads when it comes back after a minute. */
function refreshOnReturn() {
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 60_000 && navigator.onLine) location.reload();
  });
}

/* ---------- My orders ---------- */

/** What My orders says about an order that isn't simply booked. */
const STATUS_NOTE = new Map([
  ["pending_payment", "Awaiting payment"],
  ["expired", "Not paid"],
  ["cancelled", "Cancelled"],
]);
/** An order that won't be collected. One still unpaid after its day was never paid. @param {import("./orders.js").MyOrder} o @param {string} today */
const ended = (o, today) =>
  o.status === "expired" || o.status === "cancelled" || (o.status === "pending_payment" && o.date < today);

const dayFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
/** @param {string} date */
const day = (date) => dayFormat.format(new Date(`${date}T00:00:00Z`));

function myOrdersPage() {
  const root = document.getElementById("my-orders");
  if (!root) return;
  const passCaches = "caches" in window ? caches : undefined;
  /** Whether a pop-up pass is saved here. Passes aren't in the list, but forgetting the device removes them. */
  let pass = false;
  const forget = `
<div class="orders__forget">
  <p>Using a shared phone? Remove your orders and details from it. Your orders stay booked, and the links in your emails still work.</p>
  <button class="btn" type="button" id="forget">Forget this device</button>
</div>`;
  const render = () => {
    const orders = loadOrders(storage);
    const today = todayInKL();
    if (!orders.length) {
      root.innerHTML = `<div class="orders-empty">
  <img src="/assets/art/story/boxes.svg" width="260" height="200" alt="">
  <h2 class="h3" tabindex="-1">No orders on this device yet</h2>
  <p>${popupOnly ? "Your pop-up pass is in your account." : "When you order here, it shows up on this page so you can follow it without searching your email."}</p>
  ${popupOnly ? '<a class="btn btn--ink" href="/account">Open my account</a>' : '<a class="btn btn--ink" href="/shop">See the cakes</a>'}
</div>${pass || remembers(storage) ? forget : ""}`;
      document.getElementById("forget")?.addEventListener("click", confirmForget);
      return;
    }
    const item = (/** @type {import("./orders.js").MyOrder} */ o) => {
      const unpaid = o.status === "pending_payment" && o.date < today;
      const when = ended(o, today) ? "For" : o.date >= today ? "Collect" : "Collected";
      const status = unpaid ? "Not paid" : (STATUS_NOTE.get(o.status) ?? "");
      return `<li><a class="my-order" href="${esc(o.url)}">
  <span class="my-order__art" aria-hidden="true">${icon("bag")}</span>
  <span class="my-order__main">
    <span class="my-order__day">${when} ${esc(day(o.date))}${status ? ` <span class="my-order__status">${esc(status)}</span>` : ""}</span>
    <span class="my-order__summary">${esc(o.summary || "Your order")}</span>
    <span class="my-order__id">${esc(o.id)}</span>
  </span>
  ${icon("arrow")}
</a></li>`;
    };
    const upcoming = orders.filter((o) => o.date >= today && !ended(o, today)).reverse();
    const earlier = orders.filter((o) => o.date < today || ended(o, today));
    root.innerHTML = `${upcoming.length ? `<h2 class="h4">Coming up</h2><ul class="orders__list">${upcoming.map(item).join("")}</ul>` : ""}
${earlier.length ? `<h2 class="h4">Earlier</h2><ul class="orders__list">${earlier.map(item).join("")}</ul>` : ""}${forget}`;
    document.getElementById("forget")?.addEventListener("click", confirmForget);
  };
  const confirmForget = () =>
    openSheet({
      title: "Forget this device?",
      body: `<p>This signs you out and removes your orders, passes and box from this browser, with your name, email and phone number. Nothing is cancelled, and your emails still have every link.</p>
<div class="sheet__actions">
  <button class="btn btn--ink" type="button" data-forget autofocus>Remove everything</button>
  <button class="btn" type="submit" form="sheet-keep">Keep it</button>
</div>
<form id="sheet-keep" method="dialog"></form>`,
      wire: (sheet) =>
        sheet.querySelector("[data-forget]")?.addEventListener("click", async () => {
          await forgetDevice({ local: storage, session: sessionStore(), caches: passCaches });
          // It answers with a redirect, which a script sees only as that. Anything else, and they are still signed in.
          const signedOut = await fetch("/account/sign-out", { method: "POST", redirect: "manual" }).then(
            (response) => response.type === "opaqueredirect",
            () => false,
          );
          pass = false;
          sheet.close();
          // As another tab would hear it, so the list and the box's count in the header both redraw.
          window.dispatchEvent(new Event("storage"));
          /** @type {HTMLElement | null} */ (document.querySelector("#my-orders h2"))?.focus();
          note(
            signedOut
              ? { id: "app-forgot", text: "Your orders and details were removed from this device.", dismissible: true }
              : {
                  id: "app-forgot",
                  text: "Your orders and details were removed, but we couldn’t sign you out. If you have an account, open it and sign out there.",
                  dismissible: true,
                },
          );
        }),
    });
  render();
  window.addEventListener("storage", render);
  savedPass(passCaches).then((saved) => {
    pass = saved;
    if (saved) render();
  });

  const add = document.getElementById("orders-install");
  const showAdd = () => {
    if (add) add.hidden = standalone || platform() === "none" || loadMemory(storage).installed;
  };
  showAdd();
  document.addEventListener("app:installable", showAdd);
  add?.querySelector("button")?.addEventListener("click", async () => {
    const kind = platform();
    if (kind !== "none") await install(kind);
    showAdd();
  });
}

/* ---------- the offline page ---------- */

/** Add the cake pages this phone has saved to the offline page's list. */
async function offlinePage() {
  const list = document.getElementById("offline-pages");
  if (!list) return;
  document.getElementById("offline-retry")?.addEventListener("click", () => location.reload());
  if (!("caches" in window)) return;
  const names = (await caches.keys()).filter((n) => n.startsWith("bic-pages-"));
  for (const name of names) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const path = new URL(request.url).pathname;
      if (!/^\/shop\/[a-z0-9-]+$/.test(path) || list.querySelector(`a[href="${path}"]`)) continue;
      const html = (await (await cache.match(request))?.text()) ?? "";
      const title = html.match(/<title>([^<·]+)/)?.[1]?.trim();
      if (!title) continue;
      const item = document.createElement("li");
      item.innerHTML = `<a href="${esc(path)}">${title}</a>`;
      list.append(item);
    }
  }
}

/* ---------- start ---------- */

// Chrome offers the install only when the app isn't installed, so an earlier install was since removed.
if (installEvent) updateMemory(storage, { installed: false });
document.addEventListener("app:installable", () => updateMemory(storage, { installed: false }));
// The live region has to exist before its first note, or screen readers may skip it.
dock();

countVisit(
  storage,
  (() => {
    try {
      return globalThis.sessionStorage;
    } catch {
      return undefined;
    }
  })(),
);
setTimeout(showNetwork, 250);
orderPage();
myOrdersPage();
offlinePage().catch(() => {});
offerInstallWhileBrowsing();
document.addEventListener("app:installable", offerInstallWhileBrowsing);
// After the page's own images, so the precache doesn't compete with them on a first visit.
if (document.readyState === "complete") registerWorker().catch(() => {});
else window.addEventListener("load", () => registerWorker().catch(() => {}), { once: true });
