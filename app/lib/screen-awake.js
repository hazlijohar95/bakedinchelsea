// @ts-check
// Keeps the phone's screen on, for door mode: a phone that locks between customers has to be unlocked, and stops the
// camera. The browser lets go of it whenever the page is hidden, and can refuse on a low battery, so ask again on
// coming back and every so often; a refusal only means the screen sleeps as it always did.

/** What is used of the browser's lock. @typedef {Pick<WakeLockSentinel, "released" | "release"> & EventTarget} Lock */

/**
 * @param {{ request: (type: "screen") => Promise<Lock> } | undefined} wakeLock  `navigator.wakeLock`, which an older browser doesn't have.
 * @returns {(on: boolean) => Promise<void>}  Keep the screen on, or let it sleep. Safe to call again and again.
 */
export function screenAwake(wakeLock) {
  /** @type {Lock | null} */
  let held = null;
  let asking = false;
  let wanted = false;

  return async (on) => {
    wanted = on;
    if (on && !held && !asking && wakeLock) {
      asking = true;
      try {
        const lock = await wakeLock.request("screen");
        lock.addEventListener("release", () => {
          if (held === lock) held = null;
        });
        if (!lock.released) held = lock;
      } catch {}
      asking = false;
    }
    // Checked last, since she may have left while the browser was answering.
    if (!wanted && held) {
      const lock = held;
      held = null;
      await lock.release().catch(() => {});
    }
  };
}
