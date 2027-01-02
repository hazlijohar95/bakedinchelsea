# Operations

How to see what the shop is doing, what its log events mean, and what to do when payments or emails go wrong.

## Testing password

The site is open to the public. To close it while testing in production, set `PREVIEW_LOCKED` in `cloudflare.config.ts` to `true` and deploy with the password in the environment, since this repository is public: `PREVIEW_LOCK="username:password" npm run deploy`. A deploy without one stops with an error. Every page then asks for it in the browser's own sign-in prompt, except CHIP's payment callback and `/api/health`, so payments still confirm and uptime checks still work. Pictures in emails don't load while it's on. Set it back to `false` and deploy to open the site again.

## Health check

`GET https://bakedinchelsea.com/api/health` runs a database query and reports the deployed version:

```json
{
  "ok": true,
  "db": "ok",
  "migration": "0013_who_can_order_and_waitlist_limit.sql",
  "version": { "id": "…", "tag": "4f3f3d2…", "timestamp": "…" }
}
```

`tag` is the commit that is live, and `migration` the last file of `postgres/` the database has had. `npm run deploy` reads `migration`, and stops if the release needs a later one.

A `503` with `"db": "error"` means the Worker is up but the database isn't answering. The check doesn't call CHIP or send email, so it can't catch those failures. The runbooks below cover them.

## Logs

Workers Logs is on, with invocation logs, in `cloudflare.config.ts`. Query strings are redacted, because order links carry the customer's access key (`?k=`) and admin sign-in links carry a token (`?t=`).

To stream live events from production:

```bash
npx cf observability tail --worker bakedinchelsea
```

To see only one event, filter on the `event` field:

```bash
npx cf observability tail --worker bakedinchelsea --filters '{"filterCombination":"and","filters":[{"key":"event","operation":"eq","type":"string","value":"payment_callback_failed"}]}'
```

Use `--worker bakedinchelsea-staging` for staging. For past events, open the Worker in the Cloudflare dashboard, go to **Observability**, and query on `event`.

The filter syntax above was checked with `--dry-run` only. A live tail against production hasn't been run yet.

## Events

Each event is one JSON line, such as `{"event":"order_placed","orderId":"BIC-7K2M9Q"}`. Events carry ids only, never a customer's name, email or phone. Errors are logged by name and stack frames, never by message, because CHIP error messages can echo customer details.

| Event                     | Meaning                                                                                                                                                                           | Fields                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `order_placed`            | A checkout created a CHIP payment and the customer was sent to pay. The day's capacity is held until the hold expires.                                                            | `orderId`                                                                  |
| `payment_confirmed`       | CHIP says the order is paid and it moved to Paid. Confirmation emails go out next.                                                                                                | `orderId`, `late`                                                          |
| `payment_callback_failed` | CHIP called `/api/chip/callback` and we couldn't handle it, usually because CHIP's API didn't answer the status check. CHIP retries, and the customer's return link checks again. | `purchaseId`, `status`, `error`                                            |
| `hold_expired`            | An unpaid order passed its hold time and stopped counting against its day.                                                                                                        | `orderId`                                                                  |
| `email_failed`            | An email or Telegram message didn't send. The order itself is fine. The emails under "Email not sent" below also alert Marina.                                                    | `ref` (order id, request id or digest date), `error`                       |
| `rate_limited`            | One IP sent too many order, custom-request, sign-in or callback posts in a minute and got a 429.                                                                                  | `limiter`, `path`                                                          |
| `rate_limit_unavailable`  | The rate limiter was missing or failed, so the request went through unchecked.                                                                                                    | `limiter`, `error`                                                         |
| `turnstile_rejected`      | A form failed the bot check and was refused.                                                                                                                                      | `path`                                                                     |
| `turnstile_unavailable`   | Cloudflare's Turnstile check didn't answer, so a checkout went through unchecked, or a custom request or waitlist join was asked to try again.                                    | `path`                                                                     |
| `request_failed`          | Unhandled error. The visitor saw "Something went wrong".                                                                                                                          | `path`, `error`, `where`                                                   |
| `browser_error`           | The admin hit an error in Marina's browser (`app/lib/crash-watch.js`). Marina gets a Telegram alert, at most once an hour per section.                                            | `path`, `error`, `where`                                                   |
| `health_failed`           | `/api/health` couldn't reach Neon.                                                                                                                                                | `error`                                                                    |
| `payment_reconciled`      | The ten-minute payment check found an order paid at CHIP that we hadn't confirmed, usually because the callback was lost. It is confirmed next, as if the callback had arrived.   | `orderId`, `purchaseId`                                                    |
| `chip_unreachable`        | The payment check couldn't reach CHIP. Marina gets a Telegram alert, at most once an hour.                                                                                        | `error`                                                                    |
| `chip_cancel_failed`      | CHIP didn't cancel the purchase of a cancelled or replaced checkout. It still expires at its due time.                                                                            | `purchaseId`, `status`                                                     |
| `chip_refund_failed`      | CHIP refused a refund from the admin, or didn't answer. The order isn't marked refunded, and Marina is told to check the payment in the CHIP portal.                              | `orderId`, `status`, `error`                                               |
| `cron_failed`             | A scheduled job threw. Marina gets a Telegram alert, at most once an hour.                                                                                                        | `job`, `error`, `where`                                                    |
| `ops_alert_failed`        | An alert to Marina couldn't be recorded or sent, often because the database is what's down.                                                                                       | `ref` (which alert), `error`                                               |
| `payment_check_failed`    | The payment check couldn't check or confirm one order: CHIP doesn't know the purchase (404), or confirming it threw. The other orders were still checked.                         | `orderId`, `purchaseId`, `status` or `error`, `where`                      |
| `payment_notice_failed`   | The cron couldn't send the news of one paid order that nobody had been told about. The next run tries again.                                                                      | `orderId`, `error`, `where`                                                |
| `payment_not_opened`      | CHIP refused to open a payment, or didn't answer within 20 seconds. The checkout or quote was cancelled, so it holds nothing.                                                     | `orderId`, `error`, `status`                                               |
| `personal_data_removed`   | The retention job removed personal data. Logged only when it removed something.                                                                                                   | `orders`, `requests`, `priority`, `waitlist`, `details`, `points` (counts) |
| `points_expired`          | Points nobody used in time ran out.                                                                                                                                               | `people`                                                                   |
| `waitlist_trap`           | A waitlist join filled the hidden box bots fill, so it got the thank-you and nothing was stored. Many in a row from real people would mean autofill is filling it.                | `path`                                                                     |
| `bounces_unknown`         | An email that bounced couldn't be written down, so it still shows as sent in the admin. The queue brings it again every 10 minutes for most of a day.                             | `error`                                                                    |
| `code_limit_reached`      | The day's sign-in codes, or one address's, have run out, so someone was told to try tomorrow. See "Limits".                                                                       |                                                                            |
| `website_unknown`         | The database didn't answer, so a static page showed the whole shop without knowing whether the site is set to just the pop-up.                                                    | `error`                                                                    |

## Alerts

Marina gets a Telegram message, in the same chat as new orders, for problems a person has to act on:

| Alert                              | Sent                                                                                                                                                                                               | What to do                                                                             |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| CHIP isn't answering               | At most once an hour while payment checks fail                                                                                                                                                     | Follow "CHIP is down" below.                                                           |
| Email not sent: `BIC-…`            | Once per order for each kind of email: confirmation, quote, ready, cancelled, refunded, thank-you or changed. For a pass: its confirmation, and news that it or its pop-up is cancelled or changed | Contact the customer. Follow "The email domain isn't onboarded" if it keeps happening. |
| A scheduled job failed             | At most once an hour                                                                                                                                                                               | Check the logs for `cron_failed`.                                                      |
| Something went wrong on the site   | At most once an hour per section (`/shop`, `/order`, `/admin` and so on)                                                                                                                           | Check the logs for `request_failed`.                                                   |
| A screen in the admin hit an error | At most once an hour per section (`/admin/orders`, `/admin/popups` and so on)                                                                                                                      | Reload the page if it looks stuck. Check the logs for `browser_error`.                 |
| Late payment on pass `BIC-…`       | Once per pass, when a pop-up pass is paid after its hold lapsed                                                                                                                                    | If it names a flavour over stock, find the slices, or cancel the pass and refund it.   |
| Not enough slices for pass `BIC-…` | Once per pass, when its payment oversells a flavour on it                                                                                                                                          | Find the slices, or cancel the pass and refund it.                                     |

The cron tries a pass's failed cancellation or change email again every ten minutes, and takes it off the Dashboard once it goes.

Alerts need `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. Without them, alerts only reach the logs. An alert is recorded in the database before it is sent, which is how it is limited to once an hour. When the database itself is down, no alert can be sent, and only `/api/health` shows it. An external uptime monitor on `/api/health` covers that case.

## Payment checks

Every ten minutes, the cron asks CHIP about orders from the last 24 hours that have a live CHIP purchase and were never paid: awaiting payment, expired or cancelled.

- CHIP says `paid`, `cleared` or `settled`: the order is confirmed exactly as the callback would confirm it, with `payment check` as the actor in the order history. On a cancelled order, Marina gets one "Paid after cancellation" alert instead.
- CHIP says `cancelled`, `expired` or `refunded`: the purchase can never be paid, so the order drops out of the check (`payment_closed_at` is set).
- CHIP doesn't know the purchase (404): it is skipped and logged as `payment_check_failed`.

Orders that were ever paid are never checked again, so cancelling a paid order can't look like a new payment.

If the Worker stops, or loses the database, just after marking an order paid, nobody has been told, and neither a repeated callback nor this check says anything about an order that is already paid. So each run also looks for orders and passes paid in the last 24 hours whose customer was never emailed, and sends the confirmation and Marina's alerts (`sendMissedConfirmations` in `worker/orders/jobs.js`). One whose email was tried and failed is left for Marina to send again.

Payments are checked before unpaid checkouts expire in the same run, and hold expiry runs even if the check fails. A paid order found in a run is confirmed rather than expired. If CHIP was down, a paid order whose hold lapsed meanwhile is expired first, then confirmed once CHIP answers, and its alert warns about capacity.

Each run asks CHIP about at most 25 purchases, and stops after three failures in a row. Each status check times out after ten seconds. One order failing to confirm doesn't stop the others. A lost callback normally delays a confirmation by about ten minutes.

## Limits

Every POST body is capped before any route runs. The posts below are also rate limited per client IP (per /64 for IPv6):

| Path                                              | Per IP per minute | Body cap    |
| ------------------------------------------------- | ----------------- | ----------- |
| `POST /api/orders`                                | 8                 | 16 KB       |
| `POST /api/popup-orders`, `POST /api/popup-early` | 60, shared        | 16 KB, 4 KB |
| `POST /waitlist`                                  | 30                | 8 KB        |
| `POST /custom`                                    | 3                 | 32 KB       |
| `POST /account/sign-in`, `POST /account/code`     | 30, shared        | 4 KB        |
| `POST /admin/login`, `POST /admin/auth`           | 5, shared         | 4 KB        |
| `POST /api/chip/callback`                         | 300               | 256 KB      |
| Any other POST                                    | none              | 64 KB       |

Cloudflare counts these per data centre, and the counts are approximate, so a burst can get a few requests past the limit. Customers on mobile data often share an IP. If real customers report "Too many attempts", raise the limit in `cloudflare.config.ts`.

One network can also hold only so much without paying: two unpaid cake checkouts at once, 12 unpaid pop-up checkouts with a third of the pre-order slices between them (not counting places on the priority list and invitations, which hold one each; see [popups.md](popups.md)), and five unpaid cakes for one day, or one fewer than the day takes if that is less (`unpaidCakesMax()` in `worker/domain/order.js`). Changing a checkout keeps the earlier one until the new one can be paid, and the changes together last at most two holds, so cakes can't be kept for free. A bigger order goes through the custom request form. Checkout knows the day's limit too, and closes every day to a box that is over it.

**Emails.** Cloudflare sends at most 1,000 a day for us, orders and passes included. The waitlist's emails and sign-in codes go by Resend instead, which has no daily limit on our plan but 50,000 emails a month for its whole account. The emails a stranger can set off by filling in a form are capped over 24 hours (`FORM_LIMITS` in `worker/notify.js`):

| Emails                                   | In all | To one address |
| ---------------------------------------- | ------ | -------------- |
| Custom request received                  | 100    | 2              |
| Custom request, to Marina                | 100    | 50             |
| The first email after joining a waitlist | 4,000  | 6              |
| Codes to sign in to an account           | 3,000  | 12             |

All waitlist emails together, invitations included, stop at 6,000 a day, and the priority list's and the reminders of people's days at 600 (`SHARES` in `worker/notify.js`). Both carry on the next day. So Cloudflare's 1,000 always has 200 left for everything else. "One address" is one mailbox: `+tags` and Gmail's dots don't make another. Sign-in codes have limits per network too ([accounts.md](accounts.md), "Signing in"). Marina's own sign-in links wait a minute between each, 10 minutes on a busy day and an hour after 40 (`worker/admin/auth.js`). Custom requests alert Telegram one by one for the first 30 in a day, then once to say there are more (`REQUEST_ALERTS`). Nothing is lost when an email doesn't go: the request is in the admin and Marina's Telegram alert still arrives, and the cron sends waitlist confirmations when there is room.

Methods other than GET, HEAD and POST get a `405`. So does a GET to a POST-only endpoint.

## The bot check

Cloudflare Turnstile checks that a person is sending five forms: checkout, a pop-up pre-order, a custom request, the waitlist and asking for an account's code. Each either holds cakes until it is paid or emails the address typed in. Without the check, bots on many networks could fill the calendar or send strangers mail from bakedinchelsea.com, which the per-network limits don't stop.

- **On the page.** `botCheckWidget()` in `worker/shop/layout.js` draws it. Most people see nothing, except on the custom request and account forms, where it stays in view because the browser sends those itself. The other three wait up to 8 seconds for its answer (`site/js/shop/bot-check.js`).
- **On the server.** `worker/guard.js` verifies the answer before the route runs, and refuses with a 403 and `turnstile_rejected` in the logs. Every such form waits for the check before it is sent (`site/js/shop/bot-check.js`), and shows a refusal beside itself. If Cloudflare's check is down, `turnstile_unavailable` is logged: checkouts go through, because an outage mustn't stop people paying, and custom requests, waitlist joins and account codes are asked to try again in a minute, because they email whatever address is typed.
- **Without JavaScript** these forms are refused, because the check needs it.

`TURNSTILE_SITE_KEY` in `cloudflare.config.ts` is the switch. It isn't secret. Its other half is the Worker secret `TURNSTILE_SECRET`. **If real people are being refused,** set the site key to `""` and deploy: the check goes away on every form at once.

It is off in development. To replace the secret, rotate it for the "Baked in Chelsea forms" widget (`npx cf turnstile widgets rotate-secret --help`), then set the new one with `npx cf workers secrets update TURNSTILE_SECRET`.

## http to https, and www to apex

The Worker sends `http://` to `https://` for every page, the admin's included, and refuses anything posted over `http://`. Files such as stylesheets and pictures don't run the Worker, so only Cloudflare's own **SSL/TLS > Edge Certificates > Always Use HTTPS** covers those.

The Worker redirects `www.bakedinchelsea.com` to `bakedinchelsea.com` for the paths it serves (`/shop`, `/admin`, `/api/…` and the others in `runWorkerFirst`). That includes the home page and the other static pages. Files such as stylesheets, scripts and pictures, and `/offline`, are served by the assets layer without running the Worker, and the assets layer can't redirect by host. For a complete redirect, add a zone rule in the dashboard under **Rules** > **Redirect Rules**:

- When `Hostname` equals `www.bakedinchelsea.com`.
- Dynamic redirect to `concat("https://bakedinchelsea.com", http.request.uri.path)`, status 301, preserving the query string.

## Data retention

Once a day, during the cron runs at 3am Malaysia time, `worker/retention.js` removes personal data according to the periods on the privacy page (`/privacy/#keep`). The periods are in `RETENTION` at the top of that file, so change the page and the file together. Each is still `[Marina to confirm]`.

| Record                                                                 | Removed                                                                                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Expired or cancelled checkout, no money taken                          | 80 days after the checkout opened                                                                                   |
| Custom request                                                         | About 11 months and 20 days after it arrived, unless an order made from it is live or took money                    |
| Order that took money                                                  | On 1 January, seven full years after the year of payment or collection, whichever is later                          |
| Details and dates saved in an account, points history                  | About 11 months and 20 days after they last changed, once nothing else of theirs is left and no device is signed in |
| When someone first and last signed in                                  | The same, after their last visit                                                                                    |
| The link that stops emails about pop-ups, and the record of those sent | Once their account details and waitlist signups are gone                                                            |
| The month of a birthday someone removed                                | A year after they removed it                                                                                        |

The page promises the first two "within" 90 days and 12 months, so the job starts 10 days early (`marginDays`). That absorbs failed nights and the batch cap. A quote that lapsed unpaid doesn't hold its request back: the order keeps its own copy until its own 80 days.

Paid orders are kept per year, as the page says: an order paid in March 2019 is kept until 1 January 2027, nearly eight years. `[Marina to confirm]` the rule with her accountant.

A cancelled order that was paid anyway counts as paid, because Marina may still need to refund the customer.

The rows stay, so day capacity, sales totals and the link from a request to its order still add up. The job blanks:

- On an order: the name, email, phone, note and cake messages. A custom order's item is renamed "Custom cake", because Marina's quote description can name the customer.
- On a custom request: the name, email, phone, servings, flavour, design and budget, all of which are free text. The wanted date stays.
- In the sent-email ledger: the record's rows with an email address. Telegram rows hold no address and stay.

A blanked order still opens in the admin and on its order page. Nothing is emailed to it. A blanked request still opens in the admin, but it can't be quoted.

Each run removes at most 500 orders and 500 requests, so the backlog on the first night after deploy may take a few nights to clear. The job is safe to re-run. A restore brings blanked data back, and the next 3am run removes it again.

The job can't reach these copies:

- Neon's history, for up to 7 days, and the old D1 database until it's deleted.
- Telegram chat history and Marina's inbox, which hold customer names from new-order and request messages.
- CHIP's own payment records.
- Any export saved during a restore.

Clearing the first two is up to Marina. `[Marina to confirm]` whether to delete old Telegram messages and emails on the same schedule.

A customer's own deletion request (privacy page, "Your rights") is still handled by hand. There is no admin button for it. **Stop pop-up emails** on their page in the admin covers someone who only wants those to end.

## Backups and restore

The database is the `bakedinchelsea` project on [Neon](https://console.neon.tech), in Singapore. Neon keeps every change for the project's history window, and can put the database back to any moment inside it. On the Launch plan the longest window is 7 days, set under Settings → Postgres. Nothing needs scheduling.

Two settings matter to the site:

- **Scale to zero is off.** Otherwise the database sleeps after five quiet minutes, and the next visitor waits about 0.6 seconds for it to wake.
- **The most compute it may use is capped**, so a runaway query can't run up the bill.

The Worker reaches it with the secret `DATABASE_URL`. To change the password, reset it in Neon, then set the new address with `npx cf workers secrets update DATABASE_URL` and check `/api/health`.

A restore overwrites the whole database in place. Every order, payment and change made after the restore point is lost, including orders customers have already paid for. Restore only for real damage, such as a bad migration or a mistaken bulk change. Never restore to undo one wrong order: fix that in the admin.

To restore production:

1. Set `DATABASE_CLOSED` to `true` in `cloudflare.config.ts` and deploy, so nothing is written during the restore. Pages that use the database ask people to come back in a few minutes, CHIP sends payment results again later, and `/api/health` still answers.
2. Save the orders made after the restore point, so they can be re-entered afterwards. In Neon's SQL editor, run `SELECT * FROM orders WHERE updated_at >= '<restore point, ISO time>'` and export the result. Do the same for `order_items`, `custom_requests` and `waitlist_entries`. These files contain customer details, so keep them off shared drives and delete them when done.
3. In Neon, open the `production` branch, then **Backup & Restore**, and restore from history to the moment before the damage. Neon keeps the state from just before the restore as a backup branch, which is the way back if the restore makes things worse.
4. In Neon's SQL editor, run `DELETE FROM sessions; DELETE FROM login_tokens;`. The restore brought back sessions that have been signed out since, so everyone signs in again. Check `/api/health`, set `DATABASE_CLOSED` back to `false` and deploy, then open recent orders in the admin.
5. Re-enter the saved orders. Compare paid purchases in the CHIP dashboard from the restore point onwards with the admin. The payment check can't confirm an order the restore removed.

The history reaches back days, and the privacy notice keeps paid orders for seven years. For a copy that doesn't depend on Neon, dump the database with `pg_dump` before anything risky, such as the handover.

## Runbooks

### A customer paid but has no confirmation

1. Get the order id from the customer (it starts `BIC-`). Otherwise, find their payment in the CHIP dashboard: its reference is the order id.
2. Open the order in `/admin`.
3. **Status is Confirmed (paid).** The payment worked and the email didn't send. Marina should already have an "Email not sent" alert. With no alert, the Worker stopped before it could send, and the next ten-minute run sends it. Otherwise, look for `email_failed` with that order id. If the email domain isn't onboarded, follow the runbook below. Then reply to the customer yourself with their order details.
4. **Status is Unpaid or Expired, but CHIP shows it paid.** Our callback failed. The payment check confirms it within ten minutes, so wait for the next run. If the admin still doesn't show it as Confirmed after that, look for `payment_callback_failed` or `chip_unreachable`, then replay the callback by hand:

   ```bash
   curl -X POST https://bakedinchelsea.com/api/chip/callback -H 'content-type: application/json' -d '{"id":"<CHIP purchase id>"}'
   ```

   Replaying is safe. The Worker ignores the request body except for the id, asks CHIP for the real status, and marks an order paid only once. The order moves to Paid and the confirmation emails go out. If it was Expired, the alert warns that the day may be over capacity.
5. **CHIP doesn't show it paid.** The customer didn't complete payment. Send them back to the shop.

### CHIP is down

Symptoms:

- Marina gets a "CHIP isn't answering" alert.
- Checkout shows "Payment couldn't be started".
- `payment_not_opened`, `payment_callback_failed` and `chip_unreachable` events appear in the logs.

What to do:

1. Pause ordering in `/admin` settings, **Pause all orders**. The menu stays visible and nobody can pay, for cakes or pop-up slices.
2. When CHIP is back, turn ordering on again.
3. Once CHIP answers again, the payment check confirms orders from the last 24 hours that were paid during the outage, 25 per run. Orders whose hold lapsed meanwhile are still accepted, and their alert warns about capacity. Half an hour after CHIP recovers, compare paid purchases in the CHIP dashboard with the admin, and replay a callback by hand for any order that still isn't Paid, or that is older than 24 hours.

### The email domain isn't onboarded

Symptoms: orders and payments work, but customers and Marina get no emails. Marina gets "Email not sent" alerts, and the logs show `email_failed` on every order. The alerts come by Telegram, so they arrive even while email is broken.

Cloudflare Email Sending sends only from a domain that has been onboarded:

1. In the Cloudflare dashboard, go to **Compute** > **Email Service** > **Email Sending**, select **Onboard Domain** and choose `bakedinchelsea.com`. Cloudflare adds the bounce MX, SPF and DKIM records on `cf-bounce.bakedinchelsea.com`. It adds a DMARC record (`p=reject`) only if none exists yet.
2. Wait for DNS, usually 5 to 15 minutes.
3. Make a test order in development and check the email arrives.
4. Reply by hand to the customers who missed emails. The admin lists their orders.

Resend sends the waitlist's emails, sign-in codes and the emails about later pop-ups. `email_failed` with `ResendError…` in the logs, or "A scheduled job failed" with `job` "pop-up news", means it refused or didn't answer: check the domain, the key, the month's quota and whether sending is paused at resend.com. It pauses the whole account, other sites' emails included, when bounces pass 4% or complaints 0.08%. The domain shows "Partially Failed" there only because we don't receive email through it. To replace the key, make one there with **Sending access** for `bakedinchelsea.com` only, and store it with `npx cf workers secrets update RESEND_API_KEY`.

**Emails that bounce.** Cloudflare puts each of its emails that bounced or was refused on the queue `bakedinchelsea-email-events`, and the Worker reads it (`queue()` in `worker/index.js`). No key is involved. The queue and its subscription were made by hand, and a new account needs both before its first deploy:

```sh
npx cf queues create --queue-name bakedinchelsea-email-events
npx cf queues subscriptions create --body '{"name":"bakedinchelsea-email-events","enabled":true,
  "events":["message.bounced","message.failed","message.rejected"],
  "source":{"type":"email.sending","zone_id":"<zone id>","domain":"bakedinchelsea.com"},
  "destination":{"type":"queues.queue","queue_id":"<the queue's id>"}}'
```

`npx cf queues subscriptions list` shows it, and `npx cf email-sending suppressions list` every address Cloudflare no longer sends to.

The sender address is `orders@bakedinchelsea.com`. It's set in `cloudflare.config.ts` and must match the `EMAIL` binding's allowed sender.

### A pop-up day

1. The evening before, the Telegram prep list arrives once pre-orders close: slices per flavour and passes per collection time.
2. At the venue, open **Pop-ups** > the pop-up > **Check-in** while there is still signal, and keep the page open. It downloads the pass list and works without signal from then on.
3. Scan a pass, or type its code, the customer's name or the last four digits of their phone. Tap **Hand over**. A pass that shows "Already collected" in red was handed over before: check with the customer before giving anything.
4. Tap **+1 walk-in** for every slice sold without a pass. The button refuses once only slices on passes are left, so a pass holder never arrives to find their slice gone.
5. The sync status at the top says how many taps are waiting. Leave the page open until it says "All synced". Anything under **Check these** after a sync is a conflict to look at: a pass handed over on two phones, a walk-in that didn't fit, or a pass that wasn't paid.

### Cancelling a pop-up

Cancel it from its admin page. Every paid pass holder is emailed, unpaid checkouts are cancelled at CHIP, and the page lists each refund with its amount. **Refund** beside each one sends it through CHIP. A payment that lands after the cancel joins the list and its customer is emailed too.
