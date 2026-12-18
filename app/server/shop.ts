// The shop's menu and cake pages are kept at the edge (worker/shop/routes.js). An admin action that changes what they
// show drops those copies, so Marina's change is on the shop at once.

import type { AdminCtx } from "../../worker/admin/app.js";
import { forgetShopPages } from "../../worker/shop/routes.js";

/** Passes an action's result through, forgetting the kept shop pages when it went ahead (it answers `to`). */
export function shopChanged<R extends object>(c: AdminCtx, result: R): R {
  if ("to" in result) c.waitUntil(forgetShopPages(c.env));
  return result;
}
