// @ts-check

/**
 * Bindings and settings the Worker runs with. Secrets are marked; everything else is a plain var in cloudflare.config.ts.
 * @typedef {object} Env
 * @property {D1Database} DB
 * @property {Fetcher} ASSETS
 * @property {SendEmail} EMAIL
 * @property {string} SITE_URL  "https://bakedinchelsea.com", no trailing slash. Links in emails and CHIP redirects use it.
 * @property {string} MAIL_FROM  Sender on bakedinchelsea.com, onboarded for Cloudflare Email Sending.
 * @property {string} REPLY_TO  Secret. Where customer replies go; bakedinchelsea.com receives no mail.
 * @property {string} ADMIN_EMAILS  Secret. Comma-separated. Only these can sign in to /admin, and they get order emails.
 * @property {string} CHIP_BRAND_ID  Secret.
 * @property {string} CHIP_SECRET_KEY  Secret.
 * @property {string} [TELEGRAM_BOT_TOKEN]  Secret. Alerts are skipped when unset.
 * @property {string} [TELEGRAM_CHAT_ID]
 * @property {string} DEV  "1" under `cf dev`: emails and Telegram alerts are logged, and CHIP is faked when it has no key.
 */

export {};
