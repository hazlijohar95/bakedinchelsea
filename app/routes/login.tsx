import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { title, useQuery } from "../components/Page";
import { Brand } from "../components/ui";
import { forgetGuestLists } from "../lib/door-store.js";

// The forms post straight to the Worker (worker/admin/app.js), which rate-limits sign-in by path and answers with a
// redirect back here. They work before the page's scripts have loaded.

/** Where this tab keeps the address she typed, so the next page can say where the link went. */
const ASKED = "admin-sign-in";

function rememberAddress(event: FormEvent<HTMLFormElement>) {
  const typed = new FormData(event.currentTarget).get("email");
  try {
    if (typeof typed === "string") sessionStorage.setItem(ASKED, typed.trim());
  } catch {
    // Storage is off: the next page leaves the address out.
  }
}

export const Route = createFileRoute("/login")({
  head: ({ match }) => {
    const query = new URLSearchParams(match.search);
    return title(query.get("sent") ? "Check your email" : query.get("expired") ? "Link expired" : "Sign in");
  },
  component: Login,
});

function Login() {
  const query = useQuery();
  // Her session may have run out by itself, so a guest list saved for the door could still be on this phone.
  useEffect(() => {
    forgetGuestLists().catch(() => {});
  }, []);
  const sent = query.get("sent");
  const [asked, setAsked] = useState("");
  useEffect(() => {
    try {
      setAsked(sent ? (sessionStorage.getItem(ASKED) ?? "") : "");
    } catch {
      setAsked("");
    }
  }, [sent]);
  const expired = query.get("expired");
  return (
    <main className="signin-card">
      <Brand />
      {sent ? (
        <>
          <h1>Check your email</h1>
          {asked ? (
            <p className="break">
              Email entered: <strong>{asked}</strong>
            </p>
          ) : null}
          <p>
            {sent === "again"
              ? "A sign-in link was sent recently. Use that link, or try again in a minute."
              : "If this email has access, you'll receive a sign-in link. The link can be used once and expires in 15 minutes."}
          </p>
          {asked ? (
            <form method="post" action="/admin/login">
              <input type="hidden" name="email" value={asked} />
              <button type="submit" className="btn">
                Resend link
              </button>
            </form>
          ) : null}
          <p>
            <Link className="tap" to="/login">
              Use a different email
            </Link>
          </p>
        </>
      ) : expired ? (
        <>
          <h1>Link expired</h1>
          <p>Sign-in links can be used once and expire after 15 minutes.</p>
          <p>
            <Link className="btn primary" to="/login">
              Request new link
            </Link>
          </p>
        </>
      ) : (
        <>
          <h1>Sign in</h1>
          <form method="post" action="/admin/login" className="stack" onSubmit={rememberAddress}>
            <div className="field">
              <label htmlFor="f-email">Email</label>
              <input
                type="email"
                id="f-email"
                name="email"
                required
                autoComplete="email"
                inputMode="email"
                autoCapitalize="off"
                spellCheck={false}
                placeholder="you@example.com"
              />
            </div>
            <button type="submit" className="btn primary">
              Send sign-in link
            </button>
          </form>
        </>
      )}
    </main>
  );
}
