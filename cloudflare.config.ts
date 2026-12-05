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

// Per client IP, per Cloudflare location, per minute. Namespaces are account-wide, so staging gets its own.
const rateLimit = (namespace: number, limit: number) =>
  bindings.rateLimit({ namespace: String(namespace), simple: { limit, period: 60 } });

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
          "/popups/*",
          "/pass/*",
          "/custom",
          "/dev/*",
        ],
      },
      observability: {
        enabled: true,
        // Order links carry an access key (?k=) and admin sign-in links a token (?t=); keep both out of the logs.
        redactQueryString: true,
        logs: { enabled: true, invocationLogs: true },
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
        ORDER_LIMITER: rateLimit(staging ? 2001 : 1001, 8),
        CUSTOM_LIMITER: rateLimit(staging ? 2002 : 1002, 3),
        LOGIN_LIMITER: rateLimit(staging ? 2003 : 1003, 5),
        CHIP_LIMITER: rateLimit(staging ? 2004 : 1004, 300),
        // Deploy refuses to run until this secret exists. Turnstile stays off until TURNSTILE_SITE_KEY is also set.
        TURNSTILE_SECRET: bindings.secret(),
        // Turnstile on the custom request form is off while this is "". See docs/operations.md before setting it.
        TURNSTILE_SITE_KEY: bindings.text(""),
        CF_VERSION_METADATA: bindings.versionMetadata(),
      },
    },
  };
});
