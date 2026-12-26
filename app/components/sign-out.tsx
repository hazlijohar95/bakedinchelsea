import type { FormEvent } from "react";
import { forgetGuestLists } from "../lib/door-store.js";

/** How long signing out waits for this phone's saved guest lists to go. */
const FORGET_MS = 1000;

/** Leaves nothing of the guests on the phone, then signs out. Before the page's scripts load, the form posts by itself. */
async function forgetThenPost(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const form = event.currentTarget;
  const waited = new Promise((resolve) => setTimeout(resolve, FORGET_MS));
  await Promise.race([forgetGuestLists().catch(() => {}), waited]);
  form.submit();
}

/** The sign-out button, for this device or, with `all`, every one she is signed in on. */
export function SignOut({ all = false, className, button }: { all?: boolean; className: string; button?: string }) {
  return (
    <form className={className} method="post" action="/admin/logout" onSubmit={forgetThenPost}>
      {all ? <input type="hidden" name="all" value="1" /> : null}
      <button type="submit" className={button}>
        {all ? "Sign out on every device" : "Sign out"}
      </button>
    </form>
  );
}
