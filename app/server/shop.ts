// The shop's menu and cake pages are kept at the edge (worker/shop/routes.js). An admin action that changes what they
// show drops those copies, so Marina's change is on the shop at once.

import type { AdminCtx } from "../../worker/admin/app.js";
import { forgetShopPages } from "../../worker/shop/routes.js";
import { forgetWebsite } from "../../worker/website.js";

/** Passes an action's result through, forgetting the kept shop pages when it went ahead (it answers `to`). */
export function shopChanged<R extends object>(c: AdminCtx, result: R): R {
  if ("to" in result) c.waitUntil(forgetShopPages(c.env));
  return result;
}

/**
 * The same for a change to what the home page shows: the switch in Settings, a pop-up or its waitlist. It waits, so the
 * website has changed by the time the admin says so.
 */
export async function websiteChanged<R extends object>(c: AdminCtx, result: R): Promise<R> {
  if ("to" in result) await forgetWebsite(c.env);
  return result;
}
