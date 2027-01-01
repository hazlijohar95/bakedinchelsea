// @ts-check

/** @typedef {import("./database.js").Database} Database */

/** @typedef {{ limit(options: { key: string }): Promise<{ success: boolean }> }} RateLimiter */

/**
 * Bindings and settings the Worker runs with. Secrets are marked; everything else is a plain var in cloudflare.config.ts.
 * @typedef {object} Env
 * @property {string} DATABASE_URL  Secret. The Neon connection string.
 * @property {Database} DB  Opened from DATABASE_URL by index.js.
 * @property {Fetcher} ASSETS
 * @property {SendEmail} EMAIL
 * @property {string} SITE_URL  "https://bakedinchelsea.com", no trailing slash. Links in emails and CHIP redirects use it.
 * @property {string} MAIL_FROM  Sender on bakedinchelsea.com, onboarded for Cloudflare Email Sending and for Resend.
 * @property {string} REPLY_TO  Secret. Where customer replies go; bakedinchelsea.com receives no mail.
 * @property {string} NEWS_FROM  Who emails about later pop-ups are from, sent by Resend. Not MAIL_FROM, so someone who
 *   blocks these still gets their passes and receipts.
 * @property {string} RESEND_API_KEY  Secret. Can only send, from bakedinchelsea.com.
 * @property {string} ADMIN_EMAILS  Secret. Comma-separated. Only these can sign in to /admin, and they get order emails.
 * @property {string} CHIP_BRAND_ID  Secret.
 * @property {string} CHIP_SECRET_KEY  Secret.
 * @property {string} [TELEGRAM_BOT_TOKEN]  Secret. Alerts are skipped when unset.
 * @property {string} [TELEGRAM_CHAT_ID]
 * @property {RateLimiter} [ORDER_LIMITER]  Per-IP limits, declared in cloudflare.config.ts. Missing in tests.
 * @property {RateLimiter} [CUSTOM_LIMITER]
 * @property {RateLimiter} [LOGIN_LIMITER]
 * @property {RateLimiter} [CHIP_LIMITER]
 * @property {RateLimiter} [WAITLIST_LIMITER]
 * @property {RateLimiter} [POPUP_LIMITER]
 * @property {RateLimiter} [ACCOUNT_LIMITER]
 * @property {string} [TURNSTILE_SECRET]  Secret.
 * @property {string} [TURNSTILE_SITE_KEY]  Empty turns the bot check off on every form.
 * @property {{ id: string, tag: string, timestamp: string }} [CF_VERSION_METADATA]
 * @property {string} [PREVIEW_LOCK]  "username:password" every page asks for while the site is tested; "" opens the site.
 * @property {string} [DATABASE_CLOSED]  "1" while the database is moved or restored: nothing may read or write it.
 * @property {string} DEV  "1" under `cf dev`: emails and Telegram alerts are logged, and CHIP is faked when it has no key.
 */

/** Who may sign in to the admin and gets Marina's emails, lower-cased. @param {Pick<Env, "ADMIN_EMAILS">} env */
export const adminEmails = (env) =>
  env.ADMIN_EMAILS.split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
