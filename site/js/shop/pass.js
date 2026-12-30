// @ts-check
// The pass page. Keeps this page and its files on the phone so the pass opens at a venue with no signal, keeps the
// screen awake while it is shown during hand-over hours (not when it's opened from the email a week early), and lets
// the copy go once the pass can't be used any more. In those hours it also watches for the hand-over, so the pass turns
// to "Collected" in their hand and the stamp lands on their passport.

const CACHE = "bic-pass-v1";
/** How often a pass on screen asks whether it has been handed over. */
const CHECK_MS = 4000;
let pass = /** @type {HTMLElement | null} */ (document.querySelector(".pass"));
const stage = () => pass?.dataset.stage ?? "";

// "You're in" is for coming from the payment page. Without its mark the address is the pass's own again, which is the
// one to keep offline, to share and to reload.
if (new URLSearchParams(location.search).has("paid")) {
  const own = new URL(location.href);
  own.searchParams.delete("paid");
  history.replaceState(history.state, "", own);
}

async function keepOffline() {
  if (!("serviceWorker" in navigator) || !("caches" in window)) return;
  await navigator.serviceWorker.register("/pass/sw.js", { scope: "/pass/" });
  // The first visit isn't yet controlled by the worker, so the page saves itself.
  const files = [
    location.href,
    ...Array.from(document.querySelectorAll('link[rel="stylesheet"][href^="/"], script[src^="/"], .pass img'), (el) =>
      el instanceof HTMLLinkElement
        ? el.href
        : el instanceof HTMLScriptElement || el instanceof HTMLImageElement
          ? el.src
          : "",
    ).filter(Boolean),
  ];
  const cache = await caches.open(CACHE);
  await Promise.all(files.map((f) => cache.add(f).catch(() => {})));
}

async function forget() {
  if (!("caches" in window)) return;
  const cache = await caches.open(CACHE);
  await cache.delete(location.href);
  const left = (await cache.keys()).filter((r) => /\/pass\/BIC-/.test(new URL(r.url).pathname));
  if (left.length === 0) await caches.delete(CACHE);
}

/** Hand-over hours, when the screen is kept on: from before the start until after the end. */
const awakeFrom = Date.parse(pass?.dataset.awakeFrom ?? "");
const awakeUntil = Date.parse(pass?.dataset.awakeUntil ?? "");
const inHours = () => Date.now() >= awakeFrom && Date.now() < awakeUntil;

/** @type {{ release: () => Promise<void> } | null} */
let lock = null;
async function stayAwake() {
  if (document.hidden || lock || stage() !== "ready" || !inHours() || !("wakeLock" in navigator)) return;
  try {
    lock = await navigator.wakeLock.request("screen");
  } catch {
    lock = null;
  }
}

/** Wake the lock when hand-over hours start and let it go when they end, for a page left open across either. */
function atHourEdges() {
  const now = Date.now();
  const next = now < awakeFrom ? awakeFrom : now < awakeUntil ? awakeUntil : null;
  // Timers longer than about 24 days fire at once, and the page reloads long before then anyway.
  if (next === null || next - now > 24 * 60 * 60_000) return;
  setTimeout(
    () => {
      if (inHours()) stayAwake();
      else {
        lock?.release().catch(() => {});
        lock = null;
      }
      atHourEdges();
    },
    next - now + 1000,
  );
}

/** Do what the pass's stage asks: keep it and the screen for one still to be used, and let both go after. */
function settle() {
  if (stage() === "ready") {
    keepOffline().catch(() => {});
    stayAwake();
  } else if (["collected", "cancelled", "missed", "lapsed"].includes(stage())) {
    lock?.release().catch(() => {});
    lock = null;
    forget().catch(() => {});
  }
}

/** The stamp lands when their passport comes into view, because on a phone it is below the ticket. */
function landStamp() {
  const passport = pass?.querySelector(".passport");
  if (!passport) return;
  const seen = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      passport.classList.add("is-landing");
      seen.disconnect();
    },
    { threshold: 0.6 },
  );
  seen.observe(passport);
}

let asking = false;
/** Ask for the pass as it is now, and show it if it has moved on: handed over, or an undo at the table. */
async function look() {
  if (asking || document.hidden || !navigator.onLine) return;
  asking = true;
  try {
    const response = await fetch(location.href, { cache: "no-store" });
    if (!response.ok) return;
    const fresh = new DOMParser().parseFromString(await response.text(), "text/html").querySelector(".pass");
    if (!(fresh instanceof HTMLElement) || !pass || fresh.dataset.stage === stage()) return;
    const collected = fresh.dataset.stage === "collected";
    if (collected) fresh.classList.add("is-landing");
    pass.replaceWith(fresh);
    pass = fresh;
    said.textContent = collected ? (fresh.querySelector(".pass__used")?.textContent ?? "") : "";
    if (collected) landStamp();
    settle();
  } catch {
    // No signal: the pass on screen still works, and it asks again.
  } finally {
    asking = false;
  }
}

/** Tells a screen reader the pass has been collected. */
const said = Object.assign(document.createElement("p"), { className: "visually-hidden" });
said.setAttribute("role", "status");

settle();
if (stage() === "ready") {
  pass?.after(said);
  atHourEdges();
  setInterval(() => stage() === "ready" && inHours() && look(), CHECK_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) lock = null;
    else {
      stayAwake();
      if (inHours()) look();
    }
  });
}
