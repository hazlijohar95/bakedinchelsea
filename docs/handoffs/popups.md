# Handoff: pop-up pre-orders (branch `ordering-popups`)

## What was built

The design, the stock invariant and its proof, and every edge case are in [docs/popups.md](docs/popups.md). In short:

- **Admin pop-ups** (`/admin/popups`). Create a draft, edit, preview, publish, unpublish while nothing is sold, cancel, delete a draft. Fields: title, venue, area, maps search, date, start and end (an end before the start means after midnight), notes, partners, an optional cover from the existing photos, flavours with slices cut, price per slice (RM30 by default), the per-person limit (2), a walk-in reserve, when pre-orders open (publish or a set time), the cut-off (a time, or the start), passport early access in hours, and optional 15 or 20-minute collection windows with a capacity. Editing stock below what is sold, removing a sold flavour, moving windows under booked passes and unpublishing with sales are all refused with the reason.
- **The website reads pop-ups from D1.** `GET /api/popups` returns the same shape `POPUPS` in `site/content.js` had, so `schedule.js`, `calendar.js`, the countdown and the `.ics` download keep working. `POPUPS` is gone from `content.js`. Pop-up №1 is seeded by the migration. The home card links to the pop-up page.
- **Pop-up page** (`/popups/:id`). Flavour steppers that respect the per-person limit and what's left, a collection-time picker, the limit explained, live counts refreshed every 20 seconds, sold-out and closed states ("Pre-orders are closed. Walk-ins are welcome while slices last."), Turnstile, and CHIP payment.
- **Pre-order engine.** A pass is an `orders` row with `kind = 'popup'`, so CHIP `due_strict`, the callback, the return redirect, reconcile, hold expiry, paid-after-cancel and retention are all shared with cake orders. One guarded `INSERT` checks every flavour's stock, the pre-order pool after the walk-in reserve, the per-person limit by email key or phone across all passes, the window's capacity and that the pop-up is published. The hold never runs past the cut-off. Re-checking out from the same email replaces the unpaid checkout; one network may hold two unpaid pop-up checkouts.
- **Pass** (`/pass/:id?k=`). A bright ticket with a dependency-free QR code (`site/js/qr.js`) and the `BIC-XXXXXX` code, the slices, the window, the bearer note, and the passport. It works offline through its own service worker scoped to `/pass/`. The confirmation email links to the pass and to its `.ics`.
- **Door mode** (`/admin/popups/:id/door`). Camera scanning with `BarcodeDetector`, search by code, name or the last digits of a phone, one-tap hand-over with an optional damaged-slice swap, "Already collected at 3:12pm" on a repeat, undo, a live tally with one-tap walk-in sales that refuse to take a slice a pass holds, an IndexedDB queue that syncs idempotently, and a sync status with a "Check these" list for conflicts.
- **Passport.** A stamp per pop-up collected, keyed by normalised email. Five stamps open the next pop-up early to that email with a phone that collected a stamp. Chosen over a free slice; the reasons are in the doc.
- **Messages** through the send-once ledger: pass confirmation, day-before reminder, change notice (sent by the cron ten minutes after the last edit, keyed by revision), cancellation with refund wording, and Telegram to Marina on sell-out, at the cut-off with the prep list, and on a late payment that oversells.

## How it was verified

- `npm test`: 190 tests pass, 37 of them new (`tests/popups.test.js`, `tests/popups-domain.test.js`). They cover the migration keeping every order and every table pointing at orders, the last-slice race, the limit across checkouts by email and phone (including a direct insert that skips the friendly check), window capacity, the hold capped at the cut-off, closed and sold-out refusals, the late payment alert, early access, the pass page and `.ics`, a 300-step randomised test of the stock invariant, walk-ins refused when every slice is on a pass, stock-edit and unpublish refusals, double redemption online, on two devices and on a retried sync, unpaid and out-of-hours taps, swaps and their undo, change notices with the ten-minute settle, cancellation with the refund list and a payment landing after it, a late payment for a cancelled or finished pop-up being refunded rather than confirmed, the oversell alert when CHIP's callback beats the expiry sweep, passes kept out of the cake workflow, a stranger with only an email unable to cancel a checkout, the collected time after an undo, the cut-off prep list, reminders, retention blanking `email_key` and deleting `~revision` ledger rows, and QR codes against the ISO 18004 worked example.
- `npx biome check .` and `npm run typecheck` pass. The project's `typecheck` covers only three site files, so the new worker and client files were also checked with a strict scratch `tsconfig` against the generated Workers types. Each new file has no errors of its own. Checked together, `site/js/admin/door.js` and `site/js/shop/popup.js` both declare `$`, and tsc treats files without imports as one script scope, which produces collision and null errors. In the browser both load as `type="module"`, so it's an artefact of that check, not a bug. The remaining errors are in `site/js/illustrations.js` and `worker/guard.js:216`, both untouched by this branch.
- `cf d1 migrations apply --local` applied `0008_popups.sql` to a real local D1 (the column swap with `DROP COLUMN` works there).
- In Chrome through `browse`, on the dev server: signed in to the admin, created and published a pop-up through the form, bought a pass through the page (the steppers stopped at the limit), paid on the dev pay page, opened the pass, decoded QR codes of versions 1, 5, 6, 7 and 10 with `BarcodeDetector`, moved the pop-up to today through the editor, used door mode (phone search, hand-over with a swap, a walk-in tapped while `fetch` was blocked, then a reload that synced the queued tap from IndexedDB, undo), checked the home card reads from the API, and reloaded the pass with the dev server stopped: it opened from the cache with its QR code. `Permissions-Policy` now allows the camera on the site's own origin. The camera itself wasn't tested; there's no camera in this setup.
- An independent review on a different model audited the diff; see "Review" below.

## Decisions for Marina

All marked `[Marina to confirm]` in the code and copy:

- No-show policy: passes not collected aren't refunded, and the slices go to walk-ins.
- Refund wording on cancellation: full refund to the original payment method, usually within 7 working days.
- The change notice offers a refund to anyone who can't make the new time.
- Early access opens 24 hours before general opening by default (editable per pop-up).
- Five stamps earn early access (one constant, `STAMPS_FOR_REWARD`).
- The privacy page should say that passport stamps are worked out from collected passes kept for seven years. This branch doesn't edit the privacy page.

## For the coordinator

- **Migration number.** Only `0008_popups.sql`. It changes `orders.kind` by swapping the column, not rebuilding the table, so a `0007_push.sql` that references `orders` is safe in either order.
- **Shared files touched**, kept to the lines needed: `worker/db.js` (passes skipped in day capacity and the order list; `toOrder`/`toLine` accept the new kind and size), `worker/domain/order.js` (types), `worker/orders.js` (`cancelUnpaid` and `orderPath` exported; paid pop-up passes go to `passPaid`), `worker/notify.js` (three helpers exported), `worker/emails/ledger.js` (new kinds), `worker/retention.js` (`email_key` blanked; ledger rows matched by the first ten characters of `ref`), `worker/guard.js` and `site/_headers` (the `/api/popup-orders` policy at 16 KB with Turnstile and the order limiter; `camera=(self)`; order-placed log for pop-ups), `worker/index.js` (routes and the cron job), `worker/admin/app.js` and `worker/admin/ui.js` (routes, the Pop-ups nav item, flash messages), `worker/shop/layout.js` (an optional page stylesheet), `worker/shop/routes.js` (a pass's `/order/` link redirects to `/pass/`), `cloudflare.config.ts` (`/popups/*` and `/pass/*` run the Worker first), `site/js/main.js`, `site/content.js`, `tests/content.test.js`, `README.md`, `docs/operations.md`, `site/admin.css`.
- **Door mode has no service worker.** Open it with signal and keep it open; the page says so. Its queue and guest list survive a reload in IndexedDB.
- **The `.ics` is a link in the email**, not an attachment.
- In development, `SITE_URL` is fixed to `http://localhost:4173`, so links in dev emails and the dev pay redirect point there even when the server runs on another port.

## Review

An independent review ran on Sonnet (`thermo-nuclear-review` agent) over the whole branch diff. It found nothing critical or high, four medium findings and seven low ones.

Fixed, each with a test that fails without the fix:

- **Medium. A late payment after a cancel or after the pop-up ended was confirmed.** Cancelling only cancels checkouts still holding, so an expired one could still be paid at CHIP and got a pass confirmation for a pop-up that wasn't happening. `passPaid` now moves such a pass to cancelled with the paid-after-cancel event, alerts Marina, and puts it on the refund list. After a cancel, the customer gets the cancellation email.
- **Medium. An oversell without an expired status sent no alert.** If CHIP's callback arrived after the hold lapsed but before the expiry sweep, the order was still `pending_payment`, so the late flag was false. The alert now goes whenever a flavour is over stock.
- **Medium. Admin pass links opened the cake order page**, whose status buttons could move a pass to baking or ready. The pass list now opens the pass itself. `/admin/orders/BIC-…` redirects a pass to the pop-ups page, and `updateStatus` refuses passes.
- **Medium. Door undo of a tap already posted dropped it only on the device.** If the server had already applied the tap, the undo never reached it. Undo now drops only taps this page hasn't posted, and otherwise queues an undo after the tap. Checked in Chrome with the sync request held open.
- **Low. Anyone who knew a buyer's email could cancel their unpaid checkout** by checking out with that email. Replacement now needs the email and the phone to match.
- **Low. The collected time and the hand-over count ignored undos.** After an undo and a fresh hand-over, the pass showed the undone time and a false "handed over twice". Both now count from the last undo.
- **Low. `GET /api/popups` returned every published pop-up ever.** It now returns those that ended in the last year.

Not fixed, for the coordinator or Marina:

- A buyer's earlier checkout is cancelled before the new one is inserted. If the insert is then refused (someone took the last slice in between), the buyer has neither. They can try again, and nothing is charged. Fixing it means cancelling inside the insert batch, which would cancel the CHIP purchase after D1 commits.
- Fixed since: recording a door tap's answer in `popup_door_taps` was a separate statement after the redeem, so a Worker that died between the two left a retry reporting "already collected" for the device's own tap. They are now one transaction.
- The early-access reward is checked when a checkout starts. Two unpaid early checkouts started at the same moment could both use one reward. Each still needs a phone that collected a stamp, and the cost is one early pass.
- `[Marina to confirm]` text is visible to customers on the pop-up page, the pass and emails. Resolve each before the first live pop-up.

## Commits

On `ordering-popups`, on top of `a5fae78`:

- `ea7098c` Add pop-up pre-orders, passes, door mode and the passport
- `cd5a118` Fix door and admin details found in the browser, and document pop-ups
- `2879dac` Fix the pop-up review findings
- The commit after `2879dac` adds this file and nothing else.

Nothing is pushed, merged or deployed. The migration hasn't been applied to the remote D1.
