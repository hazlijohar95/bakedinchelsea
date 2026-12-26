# Handoff: hardening

Branch `ordering-hardening`. The commit is named at the end of this file.

## Built

- **`worker/guard.js`** wraps every Worker request. `worker/index.js` now does `guard(request, env, ctx, route)`. Its `scheduled` block is unchanged. One policy table maps each path to its allowed methods, its rate limiter, its body cap and whether Turnstile applies. In order, the guard:
  1. Redirects `www.` to the apex (301) for GET and HEAD. The target is built from `SITE_URL`, never from the Host header.
  2. Returns 405 with an `Allow` header for any other method, and for GETs to POST-only endpoints.
  3. Answers HEAD by running the GET route and dropping the body.
  4. Rate limits POSTs per `cf-connecting-ip`, keyed per /64 for IPv6 so one client can't rotate addresses.
  5. Reads POST bodies up to a cap and returns 413 beyond it. This works without a `content-length` header too.
  6. Checks Turnstile on `POST /custom` once both `TURNSTILE_SECRET` and `TURNSTILE_SITE_KEY` are set.
  7. Puts the security headers on every response, including refusals, redirects and asset-binding responses.
  8. Turns any thrown error into a generic 500 with no message or stack.
- **Rate limits** use Workers Rate Limiting bindings declared in `cloudflare.config.ts`. Staging has its own namespaces, so its counters stay separate.

  | Binding          | Posts                                    | Limit per IP per minute |
  | ---------------- | ---------------------------------------- | ----------------------- |
  | `ORDER_LIMITER`  | `/api/orders`                            | 8                       |
  | `CUSTOM_LIMITER` | `/custom`                                | 3                       |
  | `LOGIN_LIMITER`  | `/admin/login` and `/admin/auth`, shared | 5                       |
  | `CHIP_LIMITER`   | `/api/chip/callback`                     | 300                     |

  The 429 is JSON under `/api/` and a small HTML page elsewhere, both with `Retry-After: 60`. A missing or failing limiter lets the request through and logs `rate_limit_unavailable`.
- **Security headers.** The same set goes on every response:
  - The CSP, with no nonces or hashes because the site has no inline script.
  - HSTS: `max-age=31536000`.
  - Referrer-Policy: `strict-origin-when-cross-origin`.
  - Permissions-Policy.
  - `nosniff` and `X-Frame-Options: DENY`.

  `site/_headers` applies them to static files, and a test keeps it equal to `SECURITY_HEADERS` in `guard.js`. The CSP allows:
  - `data:` images, for the SVG noise background in `styles.css`.
  - `challenges.cloudflare.com` for Turnstile's script and frame.
  - `style` attributes, through `style-src-attr 'unsafe-inline'`. The admin calendar meter and the dev pay page use them. `<style>` elements stay blocked.
- **Body caps.** `/api/orders` 16 KB, `/custom` 32 KB, admin sign-in 4 KB, CHIP callback 256 KB, any other POST 64 KB.
- **Turnstile.** I judged it worth adding. `notifyRequest` emails whatever address the visitor types, so a bot can use the custom form to send mail from bakedinchelsea.com to strangers, and per-IP limits don't stop a distributed bot.
  - `verifyTurnstile()` lives in `guard.js`, and the guard enforces it on `POST /custom`. The shop code needs no change beyond rendering the widget.
  - `TURNSTILE_SITE_KEY` is the switch. It is a text binding, `""` until the shop renders the widget. The secret can't be the switch because `cf deploy` refuses to run until a declared secret exists.
  - If siteverify is down (5xx, network error, or no answer within 5 seconds), the request goes through and `turnstile_unavailable` is logged. A 4xx counts as a failed check.
  - The widget markup and the order of rollout steps are in `docs/operations.md`.
- **Observability.**
  - Workers Logs and invocation logs are on, with `redactQueryString: true`. Order links carry `?k=<access key>` and admin sign-in links carry `?t=<token>`, so both would otherwise be logged.
  - `worker/security/log.js` has `logEvent(name, fields)`. It writes one JSON line per event, and its fields are typed so they hold ids only.
  - The router emits `order_placed`, `payment_callback_failed` (with the CHIP purchase id), `rate_limited`, `turnstile_*` and `request_failed`. `request_failed` carries the error name and the `at …` stack frames, never the message, even a multi-line one.
- **`GET /api/health`** (`worker/security/health.js`) runs a D1 query and returns `CF_VERSION_METADATA`. It answers 503 when D1 fails.
- **`docs/operations.md`** covers:
  - Tailing logs with `cf observability tail`, which I found with `cf cli search`.
  - The event table and the limits.
  - Turnstile rollout and the www redirect.
  - Runbooks for a paid order without a confirmation, CHIP being down, and the email domain not being onboarded.

## Verified

- **Tests.** `npm test` passes all 58 tests, 23 of them new in `tests/guard.test.js`. They cover:
  - Headers on every kind of response, and `_headers` matching the Worker.
  - The CSP shape, 405s and `Allow`, and HEAD.
  - Per-IP limits (per /64 for IPv6), 429s in JSON and HTML, the trailing-slash bypass, and generous CHIP limits.
  - Failing open when a limiter is missing or throws.
  - 413s with and without a declared length, and bodies reaching the route intact.
  - The www redirect, including that other hosts aren't redirected.
  - No message or PII in error pages or logs.
  - The order and callback events.
  - Turnstile off (no secret, or a secret without a site key), failing, passing, unavailable, and refused by siteverify.
  - Health OK and failing.

  I mutation-checked five core behaviours. The headers, body cap, limiter, method table and redirect each fail tests when broken.
- **Types.** `tsc` with `checkJs` and `strict` passes over all of `worker/` and `cloudflare.config.ts`. I ran it against types from `cf workers types`, generated in a scratch copy with stub shop and admin modules.
- **Live, in workerd.** I ran `cf dev` in that scratch copy:
  - `/api/health` returned D1 ok plus version metadata.
  - HEAD `/api/days` returned 200.
  - `DELETE /api/orders` returned 405 `Allow: POST`.
  - A 20 KB order post returned 413.
  - The real rate-limit binding gave 429 on the ninth order post in a minute. The earlier 413 counted toward the limit.
  - Worker 404s carried the CSP.
- **Build.** `vite build` emits `_headers` into the assets output. The built Worker config has the four limiters, the Turnstile bindings, version metadata and observability with redaction. Under `vite preview`, static `/` and `/js/main.js` are served with the headers.
- **Independent review.** A separate reviewer audited the first commit and ran body re-wrapping and HEAD in real workerd. It found that the declared `TURNSTILE_SECRET` blocks deploy until set, which made "off until the secret is set" impossible. It also found an IPv6 rotation bypass, a siteverify 4xx passing as an outage, multi-line error messages reaching the logs, and a doc contradiction. All five are fixed in the second commit.
- **Browser.** I used `browse` against the preview.
  - **Static site.** No CSP violations. Google Fonts load, all 22 inline SVGs render, and the music box plays. Chrome flagged `browsing-topics` as an unknown Permissions-Policy feature, so I removed it.
  - **Turnstile page.** I used a scratch-only stub `/custom` page with the documented snippet. The widget loaded under the CSP and issued a token, and the guard verified it against the real siteverify (always-pass test secret). The post reached the route. With the always-fail test secret, the response was 403 and `turnstile_rejected` was logged.
- **Not verified:**
  - Live production: nothing was deployed.
  - `cf observability tail`: only `--dry-run`.
  - The Turnstile widget inside the real shop form, which isn't on this branch.

## Needs a decision or an action

1. **Event call sites in files I don't own.** `payment_confirmed`, `hold_expired` and `email_failed` happen inside `worker/orders.js`, `worker/notify.js` and the `scheduled` path, so they aren't emitted yet. Their owner should add:

   ```js
   // worker/orders.js
   import { logEvent } from "./security/log.js";

   // confirmPayment, after `if (!changed) return;`
   logEvent("payment_confirmed", { orderId, late: before.status === "expired" });

   // expireHolds, replacing the loop body
   if (await db.moveOrder(env.DB, id, ["pending_payment"], "expired", "system", now)) logEvent("hold_expired", { orderId: id });
   ```

   ```js
   // worker/notify.js: give settle the order id and log by error name, not message
   import { logEvent } from "./security/log.js";
   async function settle(sends, orderId) {
     for (const result of await Promise.allSettled(sends)) {
       if (result.status === "rejected")
         logEvent("email_failed", { orderId, error: result.reason instanceof Error ? result.reason.name : typeof result.reason });
     }
   }
   // callers: settle([...], order.id); notifyRequest has no order yet: settle([...], request.id)
   ```

2. **Static pages under www aren't redirected.** The assets layer serves them without running the Worker, and `_redirects` can't redirect by host. Add the zone Redirect Rule described in `docs/operations.md`. The alternative is `runWorkerFirst: true`, which runs the Worker on every asset request.
3. **Secrets block deploy until they are set.** `bindings.secret()` compiles to required secrets, and `cf deploy` refuses to run while any is missing. That now includes `TURNSTILE_SECRET`, and was already true of `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, which `Env` calls optional. Set every secret before the first deploy.
4. **Turnstile rollout (shop session).** Render the widget in `worker/shop/custom.js` when `env.TURNSTILE_SITE_KEY` isn't empty, which means passing `env` through to the page. Then put the site key in `cloudflare.config.ts`. The steps are in `docs/operations.md`.
5. **Pre-existing lint failures.** `npx biome check .` fails on files I don't own: six `noUnsafeOptionalChaining` errors in `tests/orders.test.js` and one formatting error in `tools/d1-local.mjs`. Both are unchanged from `e1c229c`. Every file I touched passes. I committed anyway, because the rule against touching other owners' files and the lint rule conflict here. Their owner should run `npm run format` and fix the six optional chains.
6. **HSTS has no `includeSubDomains` and no `preload`.** I don't know what else runs on bakedinchelsea.com subdomains. Add both once that's confirmed.
7. **IP keys.** Cloudflare's docs advise against keying rate limits on IP because of shared NATs. The brief asked for IP, and anonymous posts have nothing better. Malaysian mobile carriers commonly use CGNAT, so if customers hit 429s, raise `ORDER_LIMITER`.
8. **Duplicate headers.** `http.js` `page()` still sets `x-content-type-options`, `referrer-policy` and `x-frame-options`. The guard overrides them with the same values, so they are harmless, and the owner can drop them.
9. **Env typing.** The new bindings are typed as `GuardEnv` in `guard.js` because `env.js` isn't mine. They could move into `Env`.

## Security review: `orders.js`, `chip.js`, `db.js`

I edited none of these files.

- **No SQL injection.** Every value is bound. The only interpolations are constant status lists (`HOLDING`), a constant `WHERE active = 1`, and generated `?` placeholder lists.
- **No open redirects.** CHIP redirect URLs and the `/order/:id/return` redirect are built from `SITE_URL` or our own order id and key.
- **CHIP trust is sound.** The callback uses only `body.id`, re-fetches the status from CHIP with our secret key, and maps purchase to order through `payment_id`, which we stored ourselves. A forged callback can only trigger a re-check. The new per-IP limit caps re-check amplification. CHIP's callback signature isn't verified. Verifying it would let us skip the re-fetch, but the re-fetch is already the stronger check.
- **Races are handled.** `insertOrderIfRoom` checks capacity and inserts in one D1 batch. `moveOrder` is compare-and-set, so repeated callbacks and the callback-versus-return race confirm exactly once.

Findings, most serious first:

1. **Capacity can be held without paying (medium).** `POST /api/orders` creates a `pending_payment` hold that counts against the day for `holdMinutes` (30 by default) with no payment. A few IPs can fill every bookable day for half an hour at a time, and repeat. The per-IP limit slows this but doesn't stop a distributed attempt. Options:
   - Turnstile on checkout as well.
   - Cap open holds per email or phone.
   - A shorter `holdMinutes`. `[Marina to confirm]` how long a checkout should hold cakes.
2. **A paid order that Marina already cancelled is ignored silently (medium).** Marina can cancel an order while it is `pending_payment`, and the CHIP purchase stays payable until its due time. If the customer then pays, `confirmPayment` sees `cancelled`, returns, and nobody is told: money arrives for an order the system calls cancelled. Fix in `orders.js`: when CHIP says paid but `acceptsPayment` is false, alert Marina and log an event. Better still, cancel the CHIP purchase when the order is cancelled.
3. **PII can reach the logs (low to medium).** `placeOrder` and `quoteRequest` call `console.error(error)` on CHIP failures. That error's message includes CHIP's response body, which can echo the customer's email and phone. Log the status code and error name instead.
4. **Double-submitted quotes create two orders (low).** `quoteRequest` doesn't compare-and-set the request status, so a double-submitted quote creates two orders and emails two payment links. It also accepts already-quoted or declined requests. Make `setRequestStatus` conditional (`WHERE status = 'new'`) and run it before creating the order.
5. **Access-key comparisons aren't constant-time (low).** `orderApi` (return route) and `devPayRoutes` compare with `!==`. The key is 24 random characters, so remote timing attacks aren't practical. The shop already has `sameSecret`. Use it here too for consistency.
6. **The order JSON endpoint ignores content type (low).** `placeOrder` parses the body as JSON whatever its content type, and `sameOrigin` allows a missing Origin. Modern browsers send Origin on cross-site POSTs, so this matters only for old browsers. Requiring `content-type: application/json` would close it.
7. **Order-id collisions surface as a 500 (low).** Order ids have 6 random characters. A primary-key collision on insert throws, and the customer gets a 500 instead of a retry. It's rare at bakery volume.

8. **Not checked:** whether Workers Logs invocation logs record request headers such as `Cookie`, which carries the admin session. Check one invocation log entry after the first deploy.

## Follow-up after merge into `ordering`

- **Turnstile on checkout** (`ecea045`). `POST /api/orders` now gets the same check as the custom form. The guard reads the token from a `cf-turnstile-response` field in the JSON body. The site key still switches both checks on together. The shop session must render the widget on both pages first. `site/js/shop/checkout.js` must also send the token and call `turnstile.reset()` before a retry, because each token works once. The steps are in `docs/operations.md`.
- **Review of `661ef80`** (the checkout-hold fix in `orders.js`). Two issues, both fixed since: an earlier checkout is replaced only when the email and phone both match, and it is given back if the new one fails.
  1. **Anyone who knows a customer's email can cancel their unpaid checkout.** Replacement is keyed on email alone, so submitting a checkout with that email cancels the hold and the CHIP purchase, even while the customer is on CHIP's payment page. Fix: replace only when the email and the network hash (`client_key`) both match. Otherwise, count the earlier checkout against the network cap.
  2. **A rejected re-checkout still loses the original.** The earlier checkout is cancelled before the new day is validated. If the new day is full or closed, the customer loses the original hold and gets no new one. Fix: cancel the earlier checkout only after the new order is inserted.
- **Admin auth review** (`worker/admin/auth.js`, `worker/admin/app.js`). No findings. The cookie is `__Host-`, `HttpOnly`, `Secure` and `SameSite=Lax`, and admin POSTs are origin-checked. Sign-in tokens are 256-bit, stored hashed, valid for 15 minutes, single-use and redeemed atomically. A GET confirm page keeps email link scanners from using them up. Sessions are 256-bit, stored hashed, expire after a fixed 30 days and are deleted on logout. `ADMIN_EMAILS` is re-checked on every request. Optional: a shorter session life, such as 14 days, would limit the damage of a lost phone. `[Marina to confirm]`
- **The `logEvent` call sites** are now in, in `04463d7`. `chip_cancel_failed` goes through `logEvent` too.

## Payment checks and alerts (`04463d7`, `8dba14a`)

These touch `worker/orders.js`, `worker/notify.js`, `worker/chip.js`, `worker/db.js`, `worker/emails/*` and the `scheduled` block, at the user's direct request. Expect merge overlap with whoever else edits those files.

- **Payment check.** Every ten minutes, the cron asks CHIP about orders from the last 24 hours that have a live purchase and were never paid, and confirms the paid ones through `confirmPayment`. `paid`, `cleared` and `settled` all count as paid. Purchases CHIP reports `cancelled`, `expired` or `refunded` drop out, through the new `payment_closed_at` column in `migrations/0005_payment_checks.sql`. A 404 skips one purchase. Three failures in a row mean CHIP is down. The check runs before hold expiry, and hold expiry runs even if the check fails.
- **Alerts.** Marina gets one Telegram message per problem, recorded in the notifications ledger under kind `ops`: CHIP unreachable (at most hourly), a failed customer confirmation or quote email (once per order), a failed scheduled job (at most hourly) and error pages (hourly per section). Alerts carry order ids only, and `notifyOps` never throws.
- **Events.** `payment_confirmed`, `hold_expired`, `email_failed` (by ref), `payment_reconciled`, `payment_check_failed`, `chip_unreachable`, `chip_cancel_failed` and `cron_failed` (by job, with stack frames) are now emitted. That closes item 1 under "Needs a decision or an action".
- **Callback.** It now answers 502 when CHIP can't be reached, rather than throwing. CHIP retries it, the payment check catches up, and Marina gets one alert, not two.
- **Verified.**
  - 20 tests in `tests/reconcile.test.js` run real orders through the API against a stubbed CHIP, Telegram and email binding. In all, 143 pass and Biome is clean.
  - Strict `tsc` reports nothing in the changed files.
  - Seven mutations were each caught: the cron job order, the email-failure alert, hourly deduplication, the CHIP-down alert, and the three review fixes.
  - An independent reviewer found three medium problems, all fixed in `8dba14a`: a false paid-after-cancel alert for orders paid and then cancelled, the batch never draining, and `cleared`/`settled` not counting as paid.
- **Not verified:**
  - The cron in real workerd. Under the Vite plugin, the local explorer's scheduled trigger returned "ok" without running the handler.
  - Whether this CHIP account uses `cleared`/`settled` at all.
  - The plan's subrequest limit. A catch-up run makes up to 25 CHIP calls, plus Telegram and email per confirmation, in the same invocation as the digest and reminders.
- **Low items left:**
  - A simultaneous callback and payment check on a cancelled-but-paid order can both write the history entry. The ledger still stops a duplicate alert.
  - `createPurchase` has no timeout.
  - Without Telegram configured, alerts reach only the logs.
  - When D1 is down, no alert can be recorded, so pair `/api/health` with an external uptime monitor.

## Backups and data retention

- **Backups.** `docs/operations.md` now has a "Backups and restore" runbook built on D1 Time Travel. Time Travel is always on, so nothing new is deployed.
  - `[Marina to confirm]` whether the Free plan's 7-day window is enough, or whether 30 days on Workers Paid is worth it.
  - `cf` has no export command, so the runbook saves the post-restore-point rows with `cf d1 query`.
  - **Not rehearsed.** The staging database id in `cloudflare.config.ts` is still a placeholder, and a restore is remote and destructive. Rehearse on staging once that database exists.
- **Retention.** `worker/retention.js` enforces the privacy page's three periods once a day, at the 3am Malaysia cron. It blanks records rather than deleting them. All the periods are in one `RETENTION` block.
  - **Unpaid checkouts** go after 80 days. The page promises within 90, and the 10-day `marginDays` covers failed nights and the batch cap.
  - **Custom requests** go after about 11 months 20 days, unless an order made from one is live or took money. A lapsed quote doesn't hold its request back.
  - **Paid orders** go on 1 January, seven full years after the year of payment or collection, whichever is later. **That is later than the page's "seven years", by up to nearly a year.** `[Marina to confirm]` with her accountant. The page line needs rewording by whoever owns `site/privacy/`.
  - **New pieces.** `migrations/0006_retention.sql`, a `personal_data_removed` event (counts only), and its own `report("data retention")` branch in `scheduled`.
  - **It starts removing data on the first deploy.** Unpaid checkouts older than 80 days go that night. Confirm the periods with Marina before deploying, or raise them in `RETENTION`.
  - **Paid-after-cancel orders count as paid.** `confirmPayment` records them only as an order event and leaves `paid_at` null, so a `paid_at` check alone would have wiped the details Marina needs for a refund. Making that path set `paid_at` would be cleaner. That is the ordering session's call, because it changes what the admin and reports treat as paid.
  - **Blanked records.** `email()` in `notify.js` skips an empty address, so a status change on a blanked order sends nothing and raises no alert. `quoteRequest` refuses a blanked request, so no order or CHIP purchase is built from empty details. A blanked request's admin page shows an empty heading, which is a cosmetic item for the admin owner.
- **Verified.**
  - 6 tests in `tests/retention.test.js` seed every personal field with a marker, run the job, and search every table for the markers on each side of every boundary. They also render a blanked order and request, and try to quote and email them. 154 tests pass and Biome is clean.
  - Strict `tsc` reports nothing in the changed files.
  - Eight mutations were each caught: the paid-after-cancel check, the collection-year anchor, the margin, the lapsed-quote rule, the request-follows-live-orders rule, `client_key`, `servings` and the quote guard.
  - The SQL ran against real D1 in workerd through Miniflare (`node_modules/miniflare`, a scratch script). The first run blanked an 81-day unpaid checkout, a 2018 paid order and an old request, and left a paid-after-cancel order and a December 2018 order collected in January 2019. The second run blanked nothing.
- **Not verified.** The cron trigger itself in workerd, for the same reason as the payment check.
- **For the shop session.** Checkout and the custom-cake form collect personal data but link to the privacy notice only from the footer. PDPA expects the notice at the point of collection, so a line such as "We use these details for your order. See our privacy notice." belongs next to the submit button. I haven't changed those files.
- **Left open.**
  - Copies the job can't reach: Time Travel history, Telegram chat history, Marina's inbox, CHIP's records and restore exports. These are listed in the operations doc and marked `[Marina to confirm]`.
  - Customer deletion requests are handled by hand. There is no admin button.

## Commit

The first round is `4ae9a47` and `e23bfcd`, and `ordering` has merged it. The follow-ups are `ecea045` (Turnstile on checkout), `04463d7` and `8dba14a` (payment checks and alerts), on `ordering-hardening` after a fast-forward to `ordering`'s `661ef80`. This file is committed on top of `8dba14a`. Backups and retention follow on top of the merge of `ordering` (`2b2a595`).
