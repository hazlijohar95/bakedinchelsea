// @ts-check
// Errors the admin app hit in Marina's browser (app/lib/crash-watch.js), logged and passed on like the Worker's own.

import { framesOf } from "../../app/lib/crash.js";
import { field } from "../http.js";
import { notifyOps } from "../notify.js";
import { logEvent } from "../security/log.js";

/** @typedef {import("./app.js").Ctx} Ctx */
/** @typedef {import("./app.js").Route} Route */

/** An admin page's address: words, ids and nothing else. */
const PAGE = /^\/admin(?:\/[\w-]+)*$/;

/** POST /admin/crash. Everything in it is checked again here, so the logs hold only what they should. @param {Ctx} c */
async function crash(c) {
  const page = field(c.form, "path", 200);
  const path = PAGE.test(page) ? page : "/admin";
  const name = field(c.form, "error", 60);
  const where = framesOf(field(c.form, "where", 1200).split(" | ").join("\n")).join(" | ");
  logEvent("browser_error", { path, error: /^\w+$/.test(name) ? name : "Error", where });
  const section = path.split("/").slice(0, 3).join("/");
  c.waitUntil(notifyOps(c.env, { kind: "admin_crash", section }, c.now));
  return new Response(null, { status: 204 });
}

/** @type {Route[]} */
export const crashRoutes = [{ method: "POST", path: /^\/admin\/crash$/, handle: crash }];
