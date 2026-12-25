import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./worker/index.js" with { type: "cf-worker" };

// The Cloudflare account that owns bakedinchelsea.com. After the handover, replace it with Marina's account ID.
const ACCOUNT_ID = "9c006d850453ab5c068f5688d138521b";

// After the handover, create the database in Marina's account and put its id here.
const DATABASE = { name: "bakedinchelsea", id: "5eb4e06c-f6c5-4529-903a-a286a89d0e07" };

const SENDER = "orders@bakedinchelsea.com";

// While the site is tested in production, every page asks for this "username:password" first. Set it to "" and
// deploy to open the site to the public. Not a real secret: it only keeps visitors out during testing.
const PREVIEW_LOCK = "baked:baked";

// Paths the Worker answers before the static assets. While PREVIEW_LOCK is set, it answers every path instead.
const WORKER_PATHS = [
  "/api/*",
  "/admin",
  "/admin/*",
  // So a bundle that isn't there yet answers with a 404 no browser keeps (staticFile in worker/index.js).
  "/admin-assets/*",
  "/shop",
  "/shop/*",
  "/checkout",
  "/order/*",
  "/popups/*",
  "/pass/*",
  "/custom",
  "/waitlist",
  "/waitlist/*",
  "/dev/*",
];

// Per client IP, per Cloudflare location, per minute. Namespaces are account-wide.
const rateLimit = (namespace: number, limit: number) =>
  bindings.rateLimit({ namespace: String(namespace), simple: { limit, period: 60 } });

export default defineConfig(({ mode }) => {
  const development = mode === "development";
  return {
    accountId: ACCOUNT_ID,
    worker: {
      name: "bakedinchelsea",
      compatibilityDate: "2026-12-01",
      entrypoint,
      domains: development ? [] : ["bakedinchelsea.com", "www.bakedinchelsea.com"],
      workersDev: false,
      assets: {
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "404-page",
        runWorkerFirst: PREVIEW_LOCK && !development ? true : WORKER_PATHS,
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
        DB: bindings.d1(DATABASE),
        EMAIL: bindings.sendEmail({ allowedSenderAddresses: [SENDER] }),
        SITE_URL: bindings.text(development ? "http://localhost:4173" : "https://bakedinchelsea.com"),
        MAIL_FROM: bindings.text(SENDER),
        DEV: bindings.text(development ? "1" : "0"),
        PREVIEW_LOCK: bindings.text(development ? "" : PREVIEW_LOCK),
        ADMIN_EMAILS: bindings.secret(),
        REPLY_TO: bindings.secret(),
        CHIP_BRAND_ID: bindings.secret(),
        CHIP_SECRET_KEY: bindings.secret(),
        TELEGRAM_BOT_TOKEN: bindings.secret(),
        TELEGRAM_CHAT_ID: bindings.secret(),
        ORDER_LIMITER: rateLimit(1001, 8),
        CUSTOM_LIMITER: rateLimit(1002, 3),
        LOGIN_LIMITER: rateLimit(1003, 5),
        CHIP_LIMITER: rateLimit(1004, 300),
        WAITLIST_LIMITER: rateLimit(1005, 10),
        // Deploy refuses to run until this secret exists. Turnstile stays off until TURNSTILE_SITE_KEY is also set.
        TURNSTILE_SECRET: bindings.secret(),
        // Turnstile on the custom request form is off while this is "". See docs/operations.md before setting it.
        TURNSTILE_SITE_KEY: bindings.text(""),
        CF_VERSION_METADATA: bindings.versionMetadata(),
      },
    },
  };
});
