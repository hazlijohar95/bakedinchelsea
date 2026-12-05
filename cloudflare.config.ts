import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./worker/index.js" with { type: "cf-worker" };

// The Cloudflare account that owns bakedinchelsea.com. After the handover, replace it with Marina's account ID.
const ACCOUNT_ID = "9c006d850453ab5c068f5688d138521b";

// Replace with the ids printed by `cf d1 create`. Local development works with any UUID.
const DATABASES = {
  production: { name: "bakedinchelsea", id: "00000000-0000-4000-8000-000000000001" },
  staging: { name: "bakedinchelsea-staging", id: "00000000-0000-4000-8000-000000000002" },
};

const SENDER = "orders@bakedinchelsea.com";

export default defineConfig(({ mode }) => {
  const staging = mode === "staging";
  const development = mode === "development";
  return {
    accountId: ACCOUNT_ID,
    worker: {
      name: staging ? "bakedinchelsea-staging" : "bakedinchelsea",
      compatibilityDate: "2026-12-01",
      entrypoint,
      domains: staging || development ? [] : ["bakedinchelsea.com", "www.bakedinchelsea.com"],
      workersDev: staging,
      assets: {
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "404-page",
        runWorkerFirst: [
          "/api/*",
          "/admin",
          "/admin/*",
          "/shop",
          "/shop/*",
          "/checkout",
          "/order/*",
          "/custom",
          "/dev/*",
        ],
      },
      // One trigger runs everything timed: hold expiry, and worker/emails/schedule.js's Malaysia-time windows for the
      // 7am digest and 10am reminders. A separate daily cron would land on a minute this one already fires.
      triggers: [triggers.scheduled({ schedule: "*/10 * * * *" })],
      env: {
        ASSETS: bindings.assets(),
        DB: bindings.d1(staging ? DATABASES.staging : DATABASES.production),
        EMAIL: bindings.sendEmail({ allowedSenderAddresses: [SENDER] }),
        SITE_URL: bindings.text(
          development
            ? "http://localhost:4173"
            : staging
              ? "https://bakedinchelsea-staging.workers.dev"
              : "https://bakedinchelsea.com",
        ),
        MAIL_FROM: bindings.text(SENDER),
        DEV: bindings.text(development ? "1" : "0"),
        ADMIN_EMAILS: bindings.secret(),
        REPLY_TO: bindings.secret(),
        CHIP_BRAND_ID: bindings.secret(),
        CHIP_SECRET_KEY: bindings.secret(),
        TELEGRAM_BOT_TOKEN: bindings.secret(),
        TELEGRAM_CHAT_ID: bindings.secret(),
      },
    },
  };
});
