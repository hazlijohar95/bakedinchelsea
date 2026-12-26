import { createServerFn } from "@tanstack/react-start";
import { type Badges, navBadges } from "../../worker/admin/ui.js";
import { signedIn } from "./session";

/** What needs her in each section, for the nav. One COUNT; a failure only hides the counts. */
export const getBadges = createServerFn({ method: "GET" }).handler(async ({ context }) => {
  const c = signedIn(context);
  return (context.ahead?.badges ?? navBadges(c.env.DB)).catch((): Badges => ({}));
});
