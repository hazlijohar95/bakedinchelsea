// @ts-check
// The pass page. Keeps this page and its files on the phone so the pass opens at a venue with no signal, keeps the
// screen awake while it is shown during hand-over hours (not when it's opened from the email a week early), and lets
// the copy go once the pass can't be used any more.

const CACHE = "bic-pass-v1";
const pass = /** @type {HTMLElement | null} */ (document.querySelector(".pass"));
const stage = pass?.dataset.stage ?? "";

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
  if (document.hidden || lock || !inHours() || !("wakeLock" in navigator)) return;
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

if (stage === "ready") {
  keepOffline().catch(() => {});
  stayAwake();
  atHourEdges();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) lock = null;
    else stayAwake();
  });
} else if (stage === "collected" || stage === "cancelled" || stage === "missed" || stage === "lapsed") {
  forget().catch(() => {});
}
