# Handoff: customer and admin messages (branch `ordering-comms`)

The work is in commits `20d32a2`, `8733222`, `9425633` and the copy rewrite after them, on top of base `e1c229c`. This file is committed last.

## What I built

**Email design system** (`worker/emails/layout.js`). An email is data: a subject, a preheader, a heading and a list of blocks (text, facts, items with a total, button, note, section, list). `renderEmail()` turns it into table-based HTML and a plain-text twin built from the same blocks. The HTML has a 600px max width, an MSO-conditional fixed 600px table for Outlook, a padded `<td bgcolor>` button, and `prefers-color-scheme: dark` styles for Apple Mail. Blocks hold plain strings and are rendered through the `html` tag from `worker/http.js`, so every customer value is escaped without anyone remembering to do it.

- **Palette.** Paper `#faf7f0` and ink `#1a1714` (16.7:1). Buttons are ink on paper, and paper on ink in dark mode.
- **Berry.** `#ee6a8c` is decoration only (the wordmark dot, the note bar). It is 2.8:1 on paper, too faint for text.
- **Links.** Links use the site's `--berry-ink` `#c33d68` (4.7:1) in light mode and `#f6b7c6` in dark mode.

**Messages** (`worker/emails/messages.js`). Pure functions of the order and the settings:

| Message                 | To                 | When                                                               |
| ----------------------- | ------------------ | ------------------------------------------------------------------ |
| Order confirmed         | Customer           | On payment                                                         |
| New order               | Marina (email, Telegram) | On payment, with a warning if paid after the hold expired    |
| Collection reminder     | Customer           | 10am MYT the day before collection                                 |
| Ready to collect        | Customer           | Marina marks it ready                                              |
| Thank-you               | Customer           | Marina marks it collected                                          |
| Cancelled               | Customer           | Marina cancels                                                     |
| Custom request received | Customer           | Request submitted                                                  |
| Custom request          | Marina (email, Telegram) | Request submitted                                            |
| Quote with pay button   | Customer           | Marina quotes                                                      |
| Quote reminder          | Customer           | A day before an unpaid quote expires (see below)                   |
| Morning digest          | Marina (email, Telegram) | 7am MYT when anything is collected today or tomorrow         |

- **Digest.** Built by `worker/emails/digest.js`. For today and tomorrow it lists cakes grouped by product and size, the plaques to pipe (with order and slot), the count per slot (empty slots shown), and customers' notes.
- **Paid emails.** These show the full pickup address with a Google Maps link.
- **The quote.** It shows only the pickup area, matching the settings rule that the address goes out once paid.
- **Greetings.** Every greeting uses the full name. The old code took the first word, which for a Malaysian Chinese name like "Lee Mei Ling" greets the customer by surname.

**Never send twice** (`migrations/0003_notifications.sql`, `worker/emails/ledger.js`).

- **One row per message.** Each row is keyed by `(kind, ref, recipient)`. `ref` is the order id, the request id, or the date for the digest.
- **Insert before sending.** `notify.js` inserts the row with `INSERT OR IGNORE` and sends only if the insert went in.
- **Coverage.** Every message goes through the ledger, Telegram included. Re-marking an order ready, or toggling collected → ready → collected, does not resend.
- **Failed sends.** A throwing send deletes its row, so the next cron run retries it. A send that delivered and then threw would be sent again. That is the trade-off for not silently losing a reminder or the digest.

**Cron** (`runSchedules(env, now)` in `worker/orders.js`, `scheduled()` in `worker/index.js`, timing in `worker/emails/schedule.js`).

- **One trigger.** The existing `*/10 * * * *` trigger runs everything. 07:00 MYT is 23:00 UTC and 10:00 MYT is 02:00 UTC, and the 10-minute trigger already fires at both, so a separate daily cron would only duplicate a run. `cloudflare.config.ts` gets a comment saying so.
- **Windows, not minutes.** Each message has a window: the digest from 7am to noon, reminders from 10am to 9pm. A missed or failed run is picked up 10 minutes later, and the ledger stops repeats.
- **Isolated jobs.** `scheduled()` uses `controller.scheduledTime`. It runs `expireHolds` and `runSchedules` side by side, so one failing doesn't stop the other.

**Preview tool.** Run `node tools/email-preview.mjs [out-dir]`. It writes every email as HTML and text, the three Telegram messages, and an `index.html`. The default folder is `$TMPDIR/bakedinchelsea-emails`.

## Decisions to review

- **Copy voice.** All message copy follows PostHog's voice guide ([Voice & tone](https://posthog.com/handbook/brand/tone), [Brand in practice](https://posthog.com/handbook/brand/in-practice)):
  - **Plain, friendly and specific.** Write like you're talking to a smart friend, and lead with the detail (subjects name the date and slot).
  - **One clear next action.** Filler openers like "A quick reminder that…" and "Thank you for waiting" are cut.
  - **Honest about limits.** For example, "Your date isn't held until you've paid the quote."
  - **One touch of humour.** It's in the thank-you ("before the knife came out").
  - **No emojis**, Telegram alerts included.
  - **Two rules not adopted.** American spelling and the Oxford comma come from PostHog's docs style guide, and Baked in Chelsea writes British English.

- **Quote reminder.** One email per unpaid custom quote, with the pay button and the pay-by time. The rule is `quoteReminderDue()` in `worker/emails/schedule.js`:
  - **When.** It goes a day before the quote expires. For a quote shorter than two days it goes halfway, so a one-day quote isn't reminded the moment it arrives.
  - **Quiet hours.** It goes only between 9am and 9pm Malaysia time. If a one-day quote's halfway point falls at night, the reminder waits for 9am.
  - **Cutoff.** It never goes in the last half hour, when the CHIP link could lapse before the customer opens it. A quote whose only eligible moments are at night or in that last half hour gets no reminder.
  - **Scope.** Only `custom` orders still in `pending_payment`. Paid, expired and menu checkouts are skipped.
- **The 15-minute unpaid-checkout nudge is not built.** I don't think it earns its place:
  - **Timing.** The cron fires every 10 minutes, so "15 minutes before expiry" really lands 5 to 15 minutes before. `holdMinutes` can be as low as 10, which means the email would arrive while the customer is still on CHIP's page.
  - **Wrong reassurance.** A customer mid-FPX, or one whose CHIP callback is a few seconds late, would get "you haven't paid" for a cake they just paid for. That is the exact "is my cake confirmed?" worry these messages exist to remove.
  - **The recovery path already exists.** CHIP's failure and cancel redirects bring the customer back to their order page.
  - **The quote reminder above** covers the case where a nudge does help, because a quote's hold is days long and there is no payment race.
- **Digest days.** It goes out when anything is collected today or tomorrow, not on configured pickup weekdays. On a Tuesday, the shop's closed day, Marina still needs to know Wednesday's cakes. No digest goes out when both days are empty.
- **Late orders skip the reminder.** An order paid after 10am the day before has just received its confirmation, which carries the same date, slot and address. One rule, `getsReminder()` in `worker/emails/schedule.js`, decides this for both the cron and the confirmation email, so the confirmation promises a reminder only when one will be sent.
- **Reminder scope.** Reminders and the digest cover `paid`, `baking` and `ready` only.
- **The thank-you is immediate** on "collected". Sending it that evening or the next morning would land after the cake is eaten and might draw more photos. That needs a collected-at time in the schedule, so I kept it simple.
- **Ledger queries location.** They live in `worker/emails/ledger.js`, not `worker/db.js`, only because `db.js` belongs to another branch. Move the two functions into `db.js` when the branches merge.
- **Order type.** The email code types orders as `Omit<Order, "events">`, because `db.listOrders` returns rows without events.

## Needs Marina

- **`[Marina to confirm]` in the quote reminder.** It says "Need a little longer, or want to change something? Reply to this email." That implies Marina can extend a quote. The marker goes to customers verbatim until it is edited out of `quoteReminder` in `worker/emails/messages.js`.
- **`[Marina to confirm]` in the collection reminder.** It says "Can't make your time? Reply to this email and we'll work something out." That is a rescheduling policy. The marker text goes to customers verbatim until someone edits it out of `collectionReminder` in `worker/emails/messages.js`.
- **Kept existing wording.** I kept the existing refund line ("If you've paid, we'll be in touch about your refund") and "usually within two days" for custom quotes. Both make promises, so Marina should read them.
- **Set `pickupAddress` in the admin settings before launch.** Until then, confirmation, ready and reminder emails say only "Kuala Lumpur" under "Where".
- **Set the `REPLY_TO` secret before launch.** Every footer says "Questions? Reply to this email", and `bakedinchelsea.com` receives no mail.

## Before deploying

Apply migration `0003_notifications.sql` before deploying this code. Without the table, every notification fails: the failure is logged, and orders still go through.

## How I verified it

- **Tests.** `npm test` gives 50 passing, including 15 new tests in `tests/notify.test.js` that run against `tools/d1-local.mjs`:
  - **Reminder timing.** It goes at 10:00 MYT and not at 09:50. It carries the date, slot, address, maps link and order link.
  - **Reminder filtering.** It skips unpaid, cancelled and other-day orders, and orders paid after 10am.
  - **Digest days.** At 23:00 UTC on the 10th, the digest covers the 11th and 12th, not the 10th.
  - **No empty digest.** Nothing goes out when no collections are due.
  - **Overlap.** Three concurrent runs plus a repeat send each message once.
  - **Failure.** A failed send is retried on the next run, then never repeated.
  - **Thank-you.** It goes once across collected/ready toggles.
  - **Escaping.** Customer input is escaped in email HTML and Telegram, kept verbatim in plain text, and subjects collapse newlines.
  - **Layout.** The structure is checked: 600px width, MSO wrapper, dark-mode styles, escaped hrefs, and text-twin parity.
  - **Digest grouping.** It groups by product and size, keeps custom cakes separate, lists plaques with quantity, includes empty and retired slots, and carries notes.
  - **Reminder promise.** The confirmation mentions a reminder for an early-paid order and not for one paid at 11am the day before.
  - **Phone links.** A request phone typed as `019-876 5432` links to `wa.me/60198765432`.
  - **Quote reminder timing.** A three-day quote is reminded once, exactly a day before it expires, with its CHIP link. A one-day quote waits out the night and is reminded at 9am, and one with under half an hour left is skipped.
  - **Quote reminder scope.** Paid, expired and menu checkouts get none.
- **Existing order tests.** `tests/orders.test.js` passes unchanged.
- **Types.** I ran `tsc` with `checkJs` on every worker file I touched, against types from `cf workers types`, with a config outside the repo. It is clean apart from the missing `worker/shop` and `worker/admin` modules.
- **Rendering.** I rendered previews with the tool and screenshotted them through `browse` in Chrome. I looked at every screenshot listed here:
  - **Light mode, both widths.** All 11 emails, after the final commit, at 1280px and at 390px.
  - **Quote reminder.** At 1280px and 390px in light mode, and at 390px in dark mode.
  - **Dark mode.** Only the confirmation and the quote reminder, both at 390px. The other emails share their layout and styles, but I have not looked at them in dark mode.
  - **What it caught.** The first pass found that `border-collapse` turned off the card's rounded corners, and that "3:45 pm" broke across lines. Both are fixed.
  - **Known nit.** On mobile, a slot label like "2–4pm" can wrap at the dash.
- **Not verified.** I haven't checked the emails in real Gmail, Outlook desktop or Outlook.com. Chrome screenshots don't prove Outlook's Word renderer. Before launch, send one of each to real inboxes, or run the preview HTML through Litmus or Email on Acid.

## Not passing, and not mine

`npx biome check .` reports 7 errors, all already present at the base commit `e1c229c` and in files outside this session's ownership:

- six `noUnsafeOptionalChaining` errors in `tests/orders.test.js`
- one formatting error in `tools/d1-local.mjs`

My files pass Biome.
