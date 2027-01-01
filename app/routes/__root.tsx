import { createRootRoute, HeadContent, Outlet, Scripts, useRouterState } from "@tanstack/react-router";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "same-origin" },
      { name: "theme-color", content: "#231b38" },
      { title: "Baked in Chelsea" },
    ],
    links: [
      { rel: "icon", href: "/favicon.ico", sizes: "48x48" },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: "/assets/apple-touch-icon.png" },
      {
        rel: "preload",
        href: "/assets/fonts/dm-sans-latin.woff2?v=9a8a3a93db",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      {
        rel: "preload",
        href: "/assets/fonts/instrument-serif-latin.woff2?v=60c06664b5",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      { rel: "stylesheet", href: "/tokens.css" },
      // tools/asset-version.mjs keeps this ?v= in step with the file; _headers serves it immutable.
      { rel: "stylesheet", href: "/admin.css?v=ef99afeb6c" },
    ],
  }),
  component: Document,
});

/** The router's own addresses, which leave out the /admin it is mounted under. */
const SIGNIN = new Set(["/login", "/auth"]);

function Document() {
  const signin = useRouterState({ select: (s) => SIGNIN.has(s.location.pathname) });
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className={signin ? "admin signin" : "admin"}>
        <Outlet />
        <Scripts />
      </body>
    </html>
  );
}
