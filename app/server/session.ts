// What every server function starts from. The Worker's gate (worker/admin/app.js) has already refused a request
// without a session; this refuses again, so a server function can never run for nobody.

import type { AdminCtx, AdminRequestContext } from "../../worker/admin/app.js";
import { actOf } from "../../worker/result.js";

/** The signed-in admin, with the clock and the order commands' `act`. */
export function signedIn(context: AdminRequestContext): AdminCtx {
  const { admin, env, deps, waitUntil } = context;
  if (!admin) throw new Error("Not signed in");
  const now = new Date();
  return { env, admin, deps, now, waitUntil, act: actOf(admin, now, waitUntil, deps.wait) };
}

/** The input validator for actions, which take the submitted form as it is. */
export function formInput(data: unknown): FormData {
  if (data instanceof FormData) return data;
  throw new Error("Expected a form");
}
