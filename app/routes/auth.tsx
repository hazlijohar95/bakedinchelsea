import { createFileRoute } from "@tanstack/react-router";
import { title, useQuery } from "../components/Page";
import { Brand } from "../components/ui";

// The emailed link lands here. It doesn't sign in by itself, because mail scanners open links: the button posts the
// token to the Worker, which starts the session.

export const Route = createFileRoute("/auth")({
  head: () => title("Sign in"),
  component: Confirm,
});

function Confirm() {
  const t = (useQuery().get("t") ?? "").slice(0, 100);
  return (
    <main className="signin-card">
      <Brand />
      <h1>Sign in to the shop</h1>
      <form method="post" action="/admin/auth" className="stack">
        <input type="hidden" name="t" value={t} />
        <button type="submit" className="btn primary">
          Sign in
        </button>
      </form>
    </main>
  );
}
