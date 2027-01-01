import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./worker/index.js" with { type: "cf-worker" };

// The Cloudflare account that owns bakedinchelsea.com. After the handover, replace it with Marina's account ID.
const ACCOUNT_ID = "9c006d850453ab5c068f5688d138521b";

const SENDER = "orders@bakedinchelsea.com";
// For emails about later pop-ups, which Resend sends (worker/resend.js).
const NEWS_SENDER = "hello@bakedinchelsea.com";
// Where Cloudflare tells us about emails that bounced. It and its subscription are made once by hand (docs/operations.md).
const EMAIL_EVENTS = "bakedinchelsea-email-events";

// false means the site is open to the public. true closes it for testing in production: every page then asks for a
// password first. This repository is public, so the password is never written here: deploy with it in the environment,
// as PREVIEW_LOCK="username:password" npm run deploy.
const PREVIEW_LOCKED: boolean = false;

// true closes everything that uses the database, while it is moved or restored: those pages say to come back in a few
// minutes, CHIP is told to try again, and the timed jobs wait. The home page and the other static pages stay up.
const DATABASE_CLOSED: boolean = false;

// The bot check on checkout, pop-up pre-orders, custom requests and the waitlist (docs/operations.md, "The bot check").
// Not a secret: every page with a form shows it. "" turns the check off.
const TURNSTILE_SITE_KEY: string = "0x4AAAAAAHChQ934M3XbB5xf";

/** Node's, when the config is read. The Worker's types leave Node out. */
declare const process: { env: Record<string, string | undefined> };

/** The testing password, or "" while the site is open. Closing it without one stops the deploy. */
function previewLock(): string {
  if (!PREVIEW_LOCKED) return "";
  const lock = process.env.PREVIEW_LOCK ?? "";
  if (!/^[^:\s]+:\S+$/.test(lock)) throw new Error('PREVIEW_LOCKED needs PREVIEW_LOCK="username:password" to deploy.');
  return lock;
}

// Paths the Worker answers before the static assets. While PREVIEW_LOCKED is true, it answers every path instead.
const WORKER_PATHS = [
  "/api/*",
  "/admin",
  "/admin/*",
  // So a bundle that isn't there yet, or the last release's stylesheet, is never kept (staticFile in worker/index.js).
  "/admin-assets/*",
  "/admin.css",
  "/shop",
  "/shop/*",
  "/checkout",
  "/order/*",
  "/popups/*",
  "/pass/*",
  "/custom",
  "/waitlist",
  "/waitlist/*",
  "/account",
  "/account/*",
  "/dev/*",
  // The static pages, whose menu and footer change while the website shows just the pop-up (worker/website.js).
  "/",
  "/orders",
  "/faq/*",
  "/contact/*",
  "/terms/*",
  "/refunds/*",
  "/privacy/*",
  "/allergens/*",
  "/brands/*",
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
        runWorkerFirst: PREVIEW_LOCKED && !development ? true : WORKER_PATHS,
      },
      observability: {
        enabled: true,
        // Order links carry an access key (?k=) and admin sign-in links a token (?t=); keep both out of the logs.
        redactQueryString: true,
        logs: { enabled: true, invocationLogs: true },
      },
      // One trigger runs everything timed: hold expiry, and worker/emails/schedule.js's Malaysia-time windows for the
      // 7am digest and 10am reminders. A separate daily cron would land on a minute this one already fires.
      // The queue brings the emails that bounced (worker/popups/bounces.js). One that can't be written down is tried again
      // every 10 minutes for most of a day.
      triggers: [
        triggers.scheduled({ schedule: "*/10 * * * *" }),
        triggers.queue({ name: EMAIL_EVENTS, maxBatchSize: 100, maxRetries: 100, retryDelay: 600 }),
      ],
      env: {
        ASSETS: bindings.assets(),
        EMAIL: bindings.sendEmail({ allowedSenderAddresses: [SENDER] }),
        SITE_URL: bindings.text(development ? "http://localhost:4173" : "https://bakedinchelsea.com"),
        MAIL_FROM: bindings.text(SENDER),
        NEWS_FROM: bindings.text(NEWS_SENDER),
        RESEND_API_KEY: bindings.secret(),
        DEV: bindings.text(development ? "1" : "0"),
        PREVIEW_LOCK: bindings.text(development ? "" : previewLock()),
        DATABASE_CLOSED: bindings.text(DATABASE_CLOSED && !development ? "1" : ""),
        // Neon's connection string for the bakedinchelsea project. Under `npm run dev`, .dev.vars points it at the local one.
        DATABASE_URL: bindings.secret(),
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
        WAITLIST_LIMITER: rateLimit(1005, 30),
        POPUP_LIMITER: rateLimit(1006, 60),
        ACCOUNT_LIMITER: rateLimit(1007, 30),
        TURNSTILE_SECRET: bindings.secret(),
        TURNSTILE_SITE_KEY: bindings.text(development ? "" : TURNSTILE_SITE_KEY),
        CF_VERSION_METADATA: bindings.versionMetadata(),
      },
    },
  };
});
