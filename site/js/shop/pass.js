// @ts-check
// The pass page. Keeps this page and its files on the phone so the pass opens at a venue with no signal, keeps the
// screen awake while it is shown, and lets the copy go once the pass can't be used any more.

const CACHE = "bic-pass-v1";
const pass = /** @type {HTMLElement | null} */ (document.querySelector(".pass"));
const stage = pass?.dataset.stage ?? "";

async function keepOffline() {
  if (!("serviceWorker" in navigator) || !("caches" in window)) return;
  await navigator.serviceWorker.register("/pass/sw.js", { scope: "/pass/" });
  // The first visit isn't yet controlled by the worker, so the page saves itself.
  const files = [
    location.href,
    ...Array.from(document.querySelectorAll('link[rel="stylesheet"][href^="/"], script[src^="/"]'), (el) =>
      el instanceof HTMLLinkElement ? el.href : el instanceof HTMLScriptElement ? el.src : "",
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

/** @type {{ release: () => Promise<void> } | null} */
let lock = null;
async function stayAwake() {
  if (document.hidden || lock || !("wakeLock" in navigator)) return;
  try {
    lock = await navigator.wakeLock.request("screen");
  } catch {
    lock = null;
  }
}

if (stage === "ready") {
  keepOffline().catch(() => {});
  stayAwake();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) lock = null;
    else stayAwake();
  });
} else if (stage === "collected" || stage === "cancelled" || stage === "missed" || stage === "lapsed") {
  forget().catch(() => {});
}
