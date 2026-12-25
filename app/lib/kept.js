// @ts-check
// Typing kept on this device until it's stored, so a refresh, a flat battery or a lost connection doesn't cost her a
// form. Storage can be full or switched off; the typing is then only on the screen, as it would be without this.

/**
 * What was kept under `key`, with the version of the record it was typed over ("" for a new one). `check` reads the
 * draft and answers null when it isn't one, from an older version of the form, say.
 * @template T
 * @param {string} key @param {(value: unknown) => T | null} check
 * @returns {{ base: string, draft: T } | null}
 */
export function readKept(key, check) {
  try {
    /** @type {unknown} */
    const kept = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof kept !== "object" || kept === null || !("base" in kept) || !("draft" in kept)) return null;
    const draft = check(kept.draft);
    return draft && typeof kept.base === "string" ? { base: kept.base, draft } : null;
  } catch {
    return null;
  }
}

/** @param {string} key @param {string} base @param {unknown} draft */
export function keep(key, base, draft) {
  try {
    localStorage.setItem(key, JSON.stringify({ base, draft }));
  } catch {}
}

/** @param {string} key */
export function forget(key) {
  try {
    localStorage.removeItem(key);
  } catch {}
}
