// The frame of a signed-in screen's content, and the screens for errors and missing pages.

import { type ErrorComponentProps, useRouter, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { flashText, NAV } from "../../worker/admin/ui.js";
import { A } from "./ui";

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

/** A missing page, or an order or cake that isn't there: the way back is the list it would be in. */
export function NotFoundPage() {
  // The router's own address leaves out the /admin it is mounted under.
  const path = useRouterState({ select: (s) => `/admin${s.location.pathname}` });
  const list = NAV.find((n) => n.href !== "/admin" && path.startsWith(`${n.href}/`)) ?? NAV[0];
  return (
    <>
      <h1>Page not found</h1>
      <p>There's nothing at this address. It may have been deleted, or the link may be wrong.</p>
      <p>
        <A className="btn" href={list.href}>
          Go to {list.label}
        </A>
      </p>
    </>
  );
}

/** A loader or a page that failed. Nothing about the error is shown; the Worker has logged it, or app/lib/crash-watch.js reports it. */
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
