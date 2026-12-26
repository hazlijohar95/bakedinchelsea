# Operations

How to see what the shop is doing, what its log events mean, and what to do when payments or emails go wrong.

## Testing password

The site is open to the public. To close it while testing in production, set `PREVIEW_LOCK` in `cloudflare.config.ts` to a `"username:password"` and deploy. Every page then asks for it in the browser's own sign-in prompt, except CHIP's payment callback and `/api/health`, so payments still confirm and uptime checks still work. Pictures in emails don't load while it's on. Set it back to `""` and deploy to open the site again.

## Health check

`GET https://bakedinchelsea.com/api/health` runs a database query and reports the deployed version:

```json
{ "ok": true, "db": "ok", "version": { "id": "…", "tag": "…", "timestamp": "…" } }
```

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

| Event                     | Meaning                                                                                                                                                                           | Fields                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `order_placed`            | A checkout created a CHIP payment and the customer was sent to pay. The day's capacity is held until the hold expires.                                                            | `orderId`                                             |
| `payment_confirmed`       | CHIP says the order is paid and it moved to Paid. Confirmation emails go out next.                                                                                                | `orderId`, `late`                                     |
| `payment_callback_failed` | CHIP called `/api/chip/callback` and we couldn't handle it, usually because CHIP's API didn't answer the status check. CHIP retries, and the customer's return link checks again. | `purchaseId`, `status`, `error`                       |
| `hold_expired`            | An unpaid order passed its hold time and stopped counting against its day.                                                                                                        | `orderId`                                             |
| `email_failed`            | An email or Telegram message didn't send. The order itself is fine. A failed customer confirmation or quote also alerts Marina.                                                   | `ref` (order id, request id or digest date), `error`  |
| `rate_limited`            | One IP sent too many order, custom-request, sign-in or callback posts in a minute and got a 429.                                                                                  | `limiter`, `path`                                     |
| `rate_limit_unavailable`  | The rate limiter was missing or failed, so the request went through unchecked.                                                                                                    | `limiter`, `error`                                    |
| `turnstile_rejected`      | A custom request failed the Turnstile check and was refused.                                                                                                                      | `path`                                                |
| `turnstile_unavailable`   | Cloudflare's Turnstile check didn't answer, so the custom request went through unchecked.                                                                                         | `path`                                                |
| `request_failed`          | Unhandled error. The visitor saw "Something went wrong".                                                                                                                          | `path`, `error`, `where`                              |
| `health_failed`           | `/api/health` couldn't reach Neon.                                                                                                                                                | `error`                                               |
| `payment_reconciled`      | The ten-minute payment check found an order paid at CHIP that we hadn't confirmed, usually because the callback was lost. It is confirmed next, as if the callback had arrived.   | `orderId`, `purchaseId`                               |
| `chip_unreachable`        | The payment check couldn't reach CHIP. Marina gets a Telegram alert, at most once an hour.                                                                                        | `error`                                               |
| `chip_cancel_failed`      | CHIP didn't cancel the purchase of a cancelled or replaced checkout. It still expires at its due time.                                                                            | `purchaseId`, `status`                                |
| `cron_failed`             | A scheduled job threw. Marina gets a Telegram alert, at most once an hour.                                                                                                        | `job`, `error`, `where`                               |
| `ops_alert_failed`        | An alert to Marina couldn't be recorded or sent, often because the database is what's down.                                                                                       | `ref` (which alert), `error`                          |
| `payment_check_failed`    | The payment check couldn't check or confirm one order: CHIP doesn't know the purchase (404), or confirming it threw. The other orders were still checked.                         | `orderId`, `purchaseId`, `status` or `error`, `where` |
| `personal_data_removed`   | The retention job removed personal data. Logged only when it removed something.                                                                                                   | `orders`, `requests`, `priority`, `waitlist` (counts) |
| `waitlist_trap`           | A waitlist join filled the hidden box bots fill, so it got the thank-you and nothing was stored. Many in a row from real people would mean autofill is filling it.                | `path`                                                |

## Alerts

Marina gets a Telegram message, in the same chat as new orders, for problems a person has to act on:

| Alert                            | Sent                                                                     | What to do                                                                             |
| -------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| CHIP isn't answering             | At most once an hour while payment checks fail                           | Follow "CHIP is down" below.                                                           |
| Email not sent: `BIC-…`          | Once per order, when a customer's confirmation or quote email fails      | Contact the customer. Follow "The email domain isn't onboarded" if it keeps happening. |
| A scheduled job failed           | At most once an hour                                                     | Check the logs for `cron_failed`.                                                      |
| Something went wrong on the site | At most once an hour per section (`/shop`, `/order`, `/admin` and so on) | Check the logs for `request_failed`.                                                   |
| Late payment on pass `BIC-…`     | Once per pass, when a pop-up pass is paid after its hold lapsed          | If it names a flavour over stock, refund that pass in CHIP or find the slices.         |

Alerts need `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. Without them, alerts only reach the logs. An alert is recorded in the database before it is sent, which is how it is limited to once an hour. When the database itself is down, no alert can be sent, and only `/api/health` shows it. An external uptime monitor on `/api/health` covers that case.

## Payment checks

Every ten minutes, the cron asks CHIP about orders from the last 24 hours that have a live CHIP purchase and were never paid: awaiting payment, expired or cancelled.

- CHIP says `paid`, `cleared` or `settled`: the order is confirmed exactly as the callback would confirm it, with `payment check` as the actor in the order history. On a cancelled order, Marina gets one "Paid after cancellation" alert instead.
- CHIP says `cancelled`, `expired` or `refunded`: the purchase can never be paid, so the order drops out of the check (`payment_closed_at` is set).
- CHIP doesn't know the purchase (404): it is skipped and logged as `payment_check_failed`.

Orders that were ever paid are never checked again, so cancelling a paid order can't look like a new payment.

Payments are checked before unpaid checkouts expire in the same run, and hold expiry runs even if the check fails. A paid order found in a run is confirmed rather than expired. If CHIP was down, a paid order whose hold lapsed meanwhile is expired first, then confirmed once CHIP answers, and its alert warns about capacity.

Each run asks CHIP about at most 25 purchases, and stops after three failures in a row. Each status check times out after ten seconds. One order failing to confirm doesn't stop the others. A lost callback normally delays a confirmation by about ten minutes.

## Limits

Every POST body is capped before any route runs. The posts below are also rate limited per client IP (per /64 for IPv6):

| Path                                    | Per IP per minute | Body cap |
| --------------------------------------- | ----------------- | -------- |
| `POST /api/orders`                      | 8                 | 16 KB    |
| `POST /custom`                          | 3                 | 32 KB    |
| `POST /admin/login`, `POST /admin/auth` | 5, shared         | 4 KB     |
| `POST /api/chip/callback`               | 300               | 256 KB   |
| Any other POST                          | none              | 64 KB    |

Cloudflare counts these per data centre, and the counts are approximate, so a burst can get a few requests past the limit. Customers on mobile data often share an IP. If real customers report "Too many attempts", raise the limit in `cloudflare.config.ts`.

Methods other than GET, HEAD and POST get a `405`. So does a GET to a POST-only endpoint.

## Turnstile on the custom request form and checkout

The custom request form emails whatever address the visitor types in. Without a check, a bot can use the form to send mail from bakedinchelsea.com to strangers, and that damages the domain's reputation. Each checkout also holds cakes against a day until it is paid or expires. The per-email and per-network caps in `worker/orders/routes.js` stop one visitor from holding many days, but not a bot spread across many networks. Turnstile stops both, is free, and most visitors never see a challenge.

`TURNSTILE_SECRET` is declared in `cloudflare.config.ts`, so `cf deploy` refuses to run until it exists. Like the other secrets, set it before the first deploy. Both checks stay off until `TURNSTILE_SITE_KEY` is set too, and the site key is the one switch for both. To set it up:

1. Create the widget, then copy the site key and secret it prints:

   ```bash
   npx cf turnstile widgets create --name "Custom requests and checkout" --domains bakedinchelsea.com --widget-mode managed
   ```

2. Set the secret. Run `npx cf workers secrets update --help` for the arguments. The secret's name is `TURNSTILE_SECRET`.
3. Add the widget to the custom request form (`worker/shop/custom.js`) and to the checkout form (`worker/shop/checkout.js`), using the markup below. Render it only when `env.TURNSTILE_SITE_KEY` isn't empty, which means passing `env` through to both pages.
4. Have `site/js/shop/checkout.js` send the token with the order, as described below.
5. Put the site key in `TURNSTILE_SITE_KEY` in `cloudflare.config.ts` and deploy. This turns both checks on.
6. Send a test custom request and a test order from the live site.

Setting the site key before both forms render the widget blocks every custom request or every order.

Each form needs this inside its `<form>`, and its page needs the script once in the `<head>`:

```html
<div class="cf-turnstile" data-sitekey="${env.TURNSTILE_SITE_KEY}"></div>
```

```html
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
```

The widget adds a hidden `cf-turnstile-response` field to the form. The custom request form posts it with the rest of the form, so it needs no other change.

Checkout posts JSON, so `site/js/shop/checkout.js` must copy the token into the order under the same key:

```js
"cf-turnstile-response": form.elements.namedItem("cf-turnstile-response")?.value ?? "",
```

Each token works once. When checkout shows an error and the customer tries again (a full day, say), call `turnstile.reset()` before resending. Otherwise the retry carries a used token and gets a 403.

`worker/guard.js` checks the token before either route runs, and answers a failed check with a 403. The form gets an HTML page. Checkout gets `{ "error": "…" }` JSON, which it already displays.

## www to apex

The Worker redirects `www.bakedinchelsea.com` to `bakedinchelsea.com` for the paths it serves (`/shop`, `/admin`, `/api/…` and the others in `runWorkerFirst`). Static pages such as the home page are served by the assets layer without running the Worker, and the assets layer can't redirect by host. For a complete redirect, add a zone rule in the dashboard under **Rules** > **Redirect Rules**:

- When `Hostname` equals `www.bakedinchelsea.com`.
- Dynamic redirect to `concat("https://bakedinchelsea.com", http.request.uri.path)`, status 301, preserving the query string.

## Data retention

Once a day, during the cron runs at 3am Malaysia time, `worker/retention.js` removes personal data according to the periods on the privacy page (`/privacy/#keep`). The periods are in `RETENTION` at the top of that file, so change the page and the file together. Each is still `[Marina to confirm]`.

| Record                                        | Removed                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Expired or cancelled checkout, no money taken | 80 days after the checkout opened                                                                |
| Custom request                                | About 11 months and 20 days after it arrived, unless an order made from it is live or took money |
| Order that took money                         | On 1 January, seven full years after the year of payment or collection, whichever is later       |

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

A customer's own deletion request (privacy page, "Your rights") is still handled by hand. There is no admin button for it.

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
4. Check `/api/health`, set `DATABASE_CLOSED` back to `false` and deploy, then open recent orders in the admin.
5. Re-enter the saved orders. Compare paid purchases in the CHIP dashboard from the restore point onwards with the admin. The payment check can't confirm an order the restore removed.

The history reaches back days, and the privacy notice keeps paid orders for seven years. For a copy that doesn't depend on Neon, dump the database with `pg_dump` before anything risky, such as the handover.

## Runbooks

### A customer paid but has no confirmation

1. Get the order id from the customer (it starts `BIC-`). Otherwise, find their payment in the CHIP dashboard: its reference is the order id.
2. Open the order in `/admin`.
3. **Status is To bake (paid).** The payment worked and the email didn't send. Marina should already have an "Email not sent" alert. Look for `email_failed` with that order id. If the email domain isn't onboarded, follow the runbook below. Then reply to the customer yourself with their order details.
4. **Status is Waiting for payment or Not paid in time, but CHIP shows it paid.** Our callback failed. The payment check confirms it within ten minutes, so wait for the next run. If the admin still doesn't show it as To bake after that, look for `payment_callback_failed` or `chip_unreachable`, then replay the callback by hand:

   ```bash
   curl -X POST https://bakedinchelsea.com/api/chip/callback -H 'content-type: application/json' -d '{"id":"<CHIP purchase id>"}'
   ```

   Replaying is safe. The Worker ignores the request body except for the id, asks CHIP for the real status, and marks an order paid only once. The order moves to Paid and the confirmation emails go out. If it was Expired, the alert warns that the day may be over capacity.
5. **CHIP doesn't show it paid.** The customer didn't complete payment. Send them back to the shop.

### CHIP is down

Symptoms:

- Marina gets a "CHIP isn't answering" alert.
- Checkout shows "We couldn't start the payment".
- `payment_callback_failed` and `chip_unreachable` events appear in the logs.

What to do:

1. Pause ordering in `/admin` settings, **Pause everything**. The menu stays visible and nobody can pay, for cakes or pop-up slices.
2. When CHIP is back, turn ordering on again.
3. Once CHIP answers again, the payment check confirms orders from the last 24 hours that were paid during the outage, 25 per run. Orders whose hold lapsed meanwhile are still accepted, and their alert warns about capacity. Half an hour after CHIP recovers, compare paid purchases in the CHIP dashboard with the admin, and replay a callback by hand for any order that still isn't Paid, or that is older than 24 hours.

### The email domain isn't onboarded

Symptoms: orders and payments work, but customers and Marina get no emails. Marina gets "Email not sent" alerts, and the logs show `email_failed` on every order. The alerts come by Telegram, so they arrive even while email is broken.

Cloudflare Email Sending sends only from a domain that has been onboarded:

1. In the Cloudflare dashboard, go to **Compute** > **Email Service** > **Email Sending**, select **Onboard Domain** and choose `bakedinchelsea.com`. Cloudflare adds the bounce MX, SPF and DKIM records on `cf-bounce.bakedinchelsea.com`. It adds a DMARC record (`p=reject`) only if none exists yet.
2. Wait for DNS, usually 5 to 15 minutes.
3. Make a test order in development and check the email arrives.
4. Reply by hand to the customers who missed emails. The admin lists their orders.

The sender address is `orders@bakedinchelsea.com`. It's set in `cloudflare.config.ts` and must match the `EMAIL` binding's allowed sender.

### A pop-up day

1. The evening before, the Telegram prep list arrives once pre-orders close: slices per flavour and passes per collection time.
2. At the venue, open **Pop-ups** > the pop-up > **Door mode** while there is still signal, and keep the page open. It downloads the guest list and works without signal from then on.
3. Scan a pass, or type its code, the customer's name or the last four digits of their phone. Tap **Hand over**. A pass that shows "Already collected" in red was handed over before: check with the customer before giving anything.
4. Tap **+1 walk-in** for every slice sold without a pass. The button refuses once only slices on passes are left, so a pass holder never arrives to find their slice gone.
5. The sync status at the top says how many taps are waiting. Leave the page open until it says "All synced". Anything under **Check these** after a sync is a conflict to look at: a pass handed over on two phones, a walk-in that didn't fit, or a pass that wasn't paid.

### Cancelling a pop-up

Cancel it from its admin page. Every paid pass holder is emailed, unpaid checkouts are cancelled at CHIP, and the page lists each refund with its CHIP purchase id and amount. Refund each one in the CHIP dashboard. A payment that lands after the cancel joins the list and its customer is emailed too.
