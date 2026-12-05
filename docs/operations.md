# Operations

How to see what the shop is doing, what its log events mean, and what to do when payments or emails go wrong.

## Health check

`GET https://bakedinchelsea.com/api/health` runs a D1 query and reports the deployed version:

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

| Event                     | Meaning                                                                                                                                                                           | Fields                          |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `order_placed`            | A checkout created a CHIP payment and the customer was sent to pay. The day's capacity is held until the hold expires.                                                            | `orderId`                       |
| `payment_confirmed`       | CHIP says the order is paid and it moved to Paid. Confirmation emails go out next.                                                                                                | `orderId`, `late`               |
| `payment_callback_failed` | CHIP called `/api/chip/callback` and we couldn't handle it, usually because CHIP's API didn't answer the status check. CHIP retries, and the customer's return link checks again. | `purchaseId`, `status`, `error` |
| `hold_expired`            | An unpaid order passed its hold time and stopped counting against its day.                                                                                                        | `orderId`                       |
| `email_failed`            | An email or Telegram alert didn't send. The order itself is fine.                                                                                                                 | `orderId`, `error`              |
| `rate_limited`            | One IP sent too many order, custom-request, sign-in or callback posts in a minute and got a 429.                                                                                  | `limiter`, `path`               |
| `rate_limit_unavailable`  | The rate limiter was missing or failed, so the request went through unchecked.                                                                                                    | `limiter`, `error`              |
| `turnstile_rejected`      | A custom request failed the Turnstile check and was refused.                                                                                                                      | `path`                          |
| `turnstile_unavailable`   | Cloudflare's Turnstile check didn't answer, so the custom request went through unchecked.                                                                                         | `path`                          |
| `request_failed`          | Unhandled error. The visitor saw "Something went wrong".                                                                                                                          | `path`, `error`, `where`        |
| `health_failed`           | `/api/health` couldn't reach D1.                                                                                                                                                  | `error`                         |

`payment_confirmed`, `hold_expired` and `email_failed` are emitted from `worker/orders.js` and `worker/notify.js`. Until those call sites are added (see `HANDOFF.md`), payment confirmations aren't logged as events, and email failures show only as an unstructured `notification failed` error.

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

The custom request form emails whatever address the visitor types in. Without a check, a bot can use the form to send mail from bakedinchelsea.com to strangers, and that damages the domain's reputation. Each checkout also holds cakes against a day until it is paid or expires. The per-email and per-network caps in `worker/orders.js` stop one visitor from holding many days, but not a bot spread across many networks. Turnstile stops both, is free, and most visitors never see a challenge.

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

## Runbooks

### A customer paid but has no confirmation

1. Get the order id from the customer (it starts `BIC-`). Otherwise, find their payment in the CHIP dashboard: its reference is the order id.
2. Open the order in `/admin`.
3. **Status is Paid.** The payment worked and the email didn't send. Look for `email_failed` (or `notification failed`) around the payment time. If the email domain isn't onboarded, follow the runbook below. Then reply to the customer yourself with their order details.
4. **Status is Awaiting payment or Expired, but CHIP shows it paid.** Our callback failed. Look for `payment_callback_failed` with that purchase id. Replay the callback:

   ```bash
   curl -X POST https://bakedinchelsea.com/api/chip/callback -H 'content-type: application/json' -d '{"id":"<CHIP purchase id>"}'
   ```

   Replaying is safe. The Worker ignores the request body except for the id, asks CHIP for the real status, and marks an order paid only once. The order moves to Paid and the confirmation emails go out. If it was Expired, the alert warns that the day may be over capacity.
5. **CHIP doesn't show it paid.** The customer didn't complete payment. Send them back to the shop.

### CHIP is down

Symptoms:

- Checkout shows "We couldn't start the payment".
- `payment_callback_failed` events appear with `error: "Error"` or `"TypeError"`.

What to do:

1. Pause ordering in `/admin` settings, which turns off "orders open". The menu stays visible and checkout says ordering is paused.
2. When CHIP is back, turn ordering on again.
3. For each `payment_callback_failed` during the outage, replay the callback with the step above. Orders whose hold lapsed during the outage are still accepted when paid, and their alert warns about capacity.

### The email domain isn't onboarded

Symptoms: orders and payments work, but customers and Marina get no emails. Logs show `email_failed` (or `notification failed`) on every order. Telegram alerts still arrive if they're configured.

Cloudflare Email Sending sends only from a domain that has been onboarded:

1. In the Cloudflare dashboard, go to **Compute** > **Email Service** > **Email Sending**, select **Onboard Domain** and choose `bakedinchelsea.com`. Cloudflare adds the bounce MX, SPF and DKIM records on `cf-bounce.bakedinchelsea.com`. It adds a DMARC record (`p=reject`) only if none exists yet.
2. Wait for DNS, usually 5 to 15 minutes.
3. Make a test order on staging or in development and check the email arrives.
4. Reply by hand to the customers who missed emails. The admin lists their orders.

The sender address is `orders@bakedinchelsea.com`. It's set in `cloudflare.config.ts` and must match the `EMAIL` binding's allowed sender.
