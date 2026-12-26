import { createServerFn } from "@tanstack/react-start";
import { loadToday } from "../../worker/admin/today.js";
import { signedIn } from "./session";

export const getToday = createServerFn({ method: "GET" }).handler(async ({ context }) => {
  const c = signedIn(context);
  const { requestCount: _, ...today } = await (context.ahead?.today ?? loadToday(c.env.DB, c.now));
  return today;
});
