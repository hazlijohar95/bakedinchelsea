// @ts-check
// Watches for errors in the browser and reports them to the Worker, which logs them and tells Marina on Telegram
// (worker/admin/crash.js).

import { crashOf } from "./crash.js";

/** @typedef {import("./crash.js").Crash} Crash */

const ENDPOINT = "/admin/crash";
/** The last crash that couldn't be sent, as at a venue with no signal. */
const KEPT = "bic-crash";
/** Reports from one page load: an error that repeats on every tap says no more the tenth time. */
const MOST = 5;

/** @param {Crash} crash */
async function send(crash) {
  try {
    // Signed out, this answers with a redirect to sign in, which must not be followed or tried again.
    await fetch(ENDPOINT, { method: "POST", body: new URLSearchParams(crash), keepalive: true, redirect: "manual" });
  } catch {
    try {
      localStorage.setItem(KEPT, JSON.stringify(crash));
    } catch {}
  }
}

/** Send the one that was kept, now there may be a connection. */
function sendKept() {
  try {
    const kept = localStorage.getItem(KEPT);
    if (!kept) return;
    localStorage.removeItem(KEPT);
    const crash = JSON.parse(kept);
    void send({ path: String(crash.path), error: String(crash.error), where: String(crash.where) });
  } catch {}
}

/** @type {Set<string>} */
const reported = new Set();

/** Report an error once. @param {unknown} error */
export function reportCrash(error) {
  const crash = crashOf(error, location);
  if (!crash) return;
  const key = `${crash.error} ${crash.where}`;
  if (reported.has(key) || reported.size >= MOST) return;
  reported.add(key);
  void send(crash);
}

let watching = false;

/** Report what nothing else catches. A screen React couldn't draw comes from the router instead (app/router.tsx). */
export function watchForCrashes() {
  if (watching) return;
  watching = true;
  window.addEventListener("error", (e) => reportCrash(e.error));
  window.addEventListener("unhandledrejection", (e) => reportCrash(e.reason));
  window.addEventListener("online", sendKept);
  sendKept();
}
