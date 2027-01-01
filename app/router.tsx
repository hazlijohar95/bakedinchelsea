import { createRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import type { Section } from "../worker/admin/shared/ui.js";
import { ErrorPage, NotFoundPage } from "./components/Page";
import { reportCrash, watchForCrashes } from "./lib/crash-watch.js";
import { routeTree } from "./routeTree.gen";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** The nav item a route lights up. A loader can override it by returning its own `section`. */
    section?: Section;
  }
}

/**
 * Query strings stay plain words, as the Worker and every link already write them: `?show=new&page=2`. The router's
 * default would read them as JSON, turning `?page=2` into a number and quoting strings it writes back.
 */
function parseSearch(searchStr: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(searchStr));
}

function stringifySearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function getRouter() {
  if (typeof window !== "undefined") watchForCrashes();
  const router = createRouter({
    // On the server, the nonce the Worker put in this response's CSP (worker/admin/app.js), for every inline script
    // Start writes. In the browser there is nothing to add.
    ssr: { nonce: getGlobalStartContext()?.nonce },
    routeTree,
    basepath: "/admin",
    trailingSlash: "never",
    parseSearch,
    stringifySearch,
    scrollRestoration: true,
    defaultPreload: "intent",
    // A page loaded in the last few seconds is shown as it is rather than fetched again: going back and forth, or
    // refreshing the frame's counts just after landing on a page, doesn't load that page twice. Anything older shows
    // at once and refreshes behind it. An action, or coming back to the app after a while, reloads regardless.
    defaultStaleTime: 5_000,
    // The same for one loaded before she went there, which the router would otherwise keep as fresh for 30 seconds.
    defaultPreloadStaleTime: 5_000,
    defaultErrorComponent: ErrorPage,
    defaultNotFoundComponent: NotFoundPage,
    // A loader that failed lands here too, but the Worker has logged that one or she is offline.
    defaultOnCatch: (error) => {
      if (!router.state.matches.some((m) => m.status === "error")) reportCrash(error);
    },
  });
  return router;
}
