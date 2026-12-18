import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// One Worker serves everything. site/ is copied verbatim as static assets; the admin at /admin is a TanStack Start app
// (app/), rendered on the server by that Worker and hydrated in the browser. Its bundles go to /admin-assets/, apart
// from the site's own /assets/. Server functions live under /admin/_fn, behind the admin's session gate: Start puts the
// router's basepath in front of serverFns.base, and worker/admin/app.js keeps the whole path in SERVER_FN_BASE.
export default defineConfig({
  publicDir: "site",
  build: { assetsDir: "admin-assets" },
  plugins: [
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tanstackStart({ srcDirectory: "app", router: { basepath: "/admin" }, serverFns: { base: "/_fn" } }),
    react(),
  ],
});
