import { notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { loadDoor } from "../../worker/popups/door.js";
import { signedIn } from "./session";

/** Door mode's heading. The guest list comes from door/sync, which the gate answers (worker/popups/door.js). */
export const getDoor = createServerFn({ method: "GET" })
  .validator((d: { id: string }) => d)
  .handler(async ({ data, context }) => {
    const door = await loadDoor(signedIn(context), data.id);
    if (!door) throw notFound();
    if ("to" in door) throw redirect({ href: door.to });
    return door;
  });
