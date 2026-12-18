// The frame of a signed-in screen's content, and the screens for errors and missing pages.

import { type ErrorComponentProps, Link, useRouter, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { flashText } from "../../worker/admin/ui.js";

/** The page's query string, read as it is: `?m=`, `?o=` and the like are plain words, not JSON. */
export function useQuery(): URLSearchParams {
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  return new URLSearchParams(searchStr);
}

/**
 * A screen's content. The message a redirect asked for with `?m=` shows at the top, unless `flash` replaces it with
 * something better to say, or is null because the page says it somewhere else (on the card she acted on, say).
 */
export function Page({ flash, children }: { flash?: ReactNode | null; children: ReactNode }) {
  const asked = flashText(useQuery().get("m"));
  const notice = flash === undefined ? asked : flash;
  return (
    <>
      {notice ? (
        <div className="flash" role="status">
          {notice}
        </div>
      ) : null}
      {children}
    </>
  );
}

/** `<title>`: "Orders · Baked in Chelsea". For a route's `head`. */
export const title = (name: string) => ({ meta: [{ title: `${name} · Baked in Chelsea` }] });

export function NotFoundPage() {
  return (
    <>
      <h1>Page not found</h1>
      <p>
        That page doesn't exist.{" "}
        <Link className="tap" to="/">
          Go to Today
        </Link>
      </p>
    </>
  );
}

/** A loader or a page that failed. Nothing about the error is shown; the Worker has logged it. */
export function ErrorPage({ reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <>
      <h1>Something went wrong</h1>
      <p>This page didn't load. Check your connection and try again.</p>
      <p>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            reset();
            void router.invalidate();
          }}
        >
          Try again
        </button>{" "}
        <a className="tap" href="/admin/login">
          Sign in again
        </a>
      </p>
    </>
  );
}
