import { defineConfig } from "cf/config";

// The Cloudflare account that owns bakedinchelsea.com. After the handover, replace it with Marina's account ID.
const ACCOUNT_ID = "9c006d850453ab5c068f5688d138521b";

export default defineConfig({
  accountId: ACCOUNT_ID,
  worker: {
    name: "bakedinchelsea",
    compatibilityDate: "2026-12-01",
    domains: ["bakedinchelsea.com", "www.bakedinchelsea.com"],
    workersDev: false,
  },
});
