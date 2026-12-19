// @ts-check
// The shop's settings row, and a probe that the database answers.

import { parseSettings } from "../domain/settings.js";

/** @typedef {import("../domain/settings.js").Settings} Settings */

export const SETTINGS_SQL = "SELECT value FROM settings WHERE key = 'shop'";

/** @param {unknown} value  The stored JSON. */
export function toSettings(value) {
  try {
    return parseSettings(typeof value === "string" ? JSON.parse(value) : null);
  } catch {
    return parseSettings(null);
  }
}

/** @param {D1Database} db */
export async function getSettings(db) {
  return toSettings(await db.prepare(SETTINGS_SQL).first("value"));
}

/** @param {D1Database} db @param {Settings} settings */
export async function saveSettings(db, settings) {
  await db
    .prepare(
      "INSERT INTO settings (key, value) VALUES ('shop', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    )
    .bind(JSON.stringify(settings))
    .run();
}

/** Whether D1 answers. Throws when it doesn't. @param {D1Database} db */
export async function ping(db) {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM settings").first("n");
  if (typeof row !== "number") throw new Error("unexpected D1 result");
}
