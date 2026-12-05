import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// Vite only bundles the Worker and copies site/ verbatim as static assets. There is no client build step.
export default defineConfig({
  publicDir: "site",
  plugins: [cloudflare()],
});
