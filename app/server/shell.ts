import { createServerFn } from "@tanstack/react-start";
import { type Frame, loadFrame } from "../../worker/admin/frame.js";
import { signedIn } from "./session";

/** What needs her in each section and which nav to draw. A failure only hides the counts and keeps the usual nav. */
export const getFrame = createServerFn({ method: "GET" }).handler(async ({ context }) => {
  const c = signedIn(context);
  return (context.ahead?.frame ?? loadFrame(c.env.DB, c.now)).catch((): Frame => ({ badges: {}, popupOnly: false }));
});
