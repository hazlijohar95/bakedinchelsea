# Customer accounts

Everyone who joins a waitlist or buys something has an account at `/account`. There is no sign-up and no password. The page shows where they are: a cake that’s booked, a custom request waiting for its quote, on the waitlist, invited (with the slices left and **Choose slice**), paid (the pass with its QR code), and afterwards their stamps, past orders, refunds and receipts.

## What the customer does

1. They answer the waitlist's questions. Their place is saved then, whatever happens next.
2. The thank-you asks for the 6-digit code in the email they've just been sent.
3. The code opens their account, signed in. It also confirms the signup made in that browser, which counts in the waitlist's ranking. A signup made elsewhere with their email may be a stranger's, so the account shows the name and phone on it and asks **Confirm your signup**

Skipping the code loses nothing: they're on the list, and can sign in at `/account` any time with the same email. Buying never needs signing in. Invitation, pass and order links work on their own, as before.

## An account is an email address

An account is every record with the same `emailKey` (`worker/domain/popup.js`), as on the admin's Customers page. So everyone who joined or bought before accounts existed has one too, and nothing can fall out of step. The `accounts` table (`postgres/0008_accounts_in_admin.sql`) only remembers who has signed in, and when.

The key is stored as `email_key` beside every address. On orders and custom requests the database writes it, with `person_key()`, so no insert can leave it out; a test holds that function and `emailKey` together.

An account holds passes, which work for whoever shows them, so typing an email never opens one. Only the code does.

## Their details

**My details** (`/account/details`) saves a name, a phone number and whether to email them about future pop-ups, in `account_profiles` (`postgres/0005_account_profiles.sql`). Until they save any, the details are those of their latest paid order or confirmed signup (`detailsOf`).

- They fill in checkout and the custom cake form while signed in. A pop-up's page is one shared copy for everyone, so its order form asks `/account/me` once it is open, and so does its waitlist bar, to learn whether they have joined. An order keeps the details it was placed with, so changing them here changes no order.
- The choice about emails is one choice: saving it also sets it on every waitlist signup of theirs. Marina can stop the emails for someone who asks, but only the customer can start them. Each of those emails has a link that stops them without signing in ([popups.md](popups.md), "Telling everyone who asked").
- **Sign out everywhere** ends every device's sign-in, for a lost phone.

## Hearing about the next pop-up

`/account/news` is for someone with nothing to buy or join now. The pop-up's page and the waitlist's lead there once the pop-up is full or its pre-orders are over, the account does once they are over, and so does the "not this time" email.

- **Signed out,** it asks for an email and sends the usual code. The page says that entering the code signs them up, and it does (`enterCode`).
- **Signed in, or from the link in their "not this time" email,** it is one button. Opening the page changes nothing, because mail apps open links too.

It turns on the same choice as **My details** (`startUpdates`), so the emails and their unsubscribe link are the ones in [popups.md](popups.md), "Telling everyone who asked". Someone with no details saved gets a profile without a name or phone, which everything that fills in details passes over. They show under **Customers**, on the Accounts tab, once they have signed in.

## Ordering again

**Reorder**, on a past menu order, puts the same cakes in the box at today's menu and prices (`orderAgain` in `worker/domain/order.js`). A cake or size no longer sold is left out, and so are plaque messages, which were for that day. The button isn't there while the website shows just the pop-up.

## Points

While points are on, the account shows the balance with what it's worth, when it runs out and how it got there, and the pop-up passport only for people with stamps. How points work is in [points.md](points.md). `/account?next=checkout` signs someone in and takes them back to checkout to use them (see [Signing in](#signing-in)).

## Dates to remember

**Date reminders** (`/account/dates`) saves birthdays and anniversaries: a name, a day and a month, never a year (`occasions` in `postgres/0007_occasions.sql`). It is offered while the website shows the whole shop.

- **One email a year for each**, 14 days before, or a week more than the notice Marina needs if that is longer. A missed run catches up until it's too late to order (`reminderDays` in `worker/domain/occasions.js`). They go between 10am and 8pm, and share the priority list's daily email limit.
- **None** to someone who saved the day after its reminder was due, who already has a cake booked within a week of it, or while cakes can't be ordered.
- **Stopping needs no sign-in.** The email's link opens a page with one button, which deletes the date. Opening the link alone changes nothing, because mail apps open links too.
- **The same date saved twice**, by a double tap, is kept once.
- **29 February** is kept on the 28th in other years.
- **Their own birthday** earns double points on cakes collected that month, once it has been saved for 30 days, so it can't be moved to suit an order. Removing it and saving another month starts a year's wait (`removed_birthdays`); saving the same month again changes nothing. See [points.md](points.md).

## Custom requests

A request shows from the moment it's sent, until its day has passed: waiting for a quote, quoted (as **Payment pending**), a quote that ran out, or declined. What they wrote isn't repeated, because anyone can send a request with someone else's email.

## Signing in

`worker/account/session.js` has the rules:

- **A code, not a link.** Many people join from Instagram's own browser. A link in an email would open, and sign in, another one.
- **Only in the browser that asked.** It keeps a secret in a cookie, and the code is checked together with it. Nobody else can guess at a code, or use up its tries.
- **15 minutes, five tries, once.** Then a new one is needed. Trying a code counts the try in the same statement, so guesses sent together don't get more.
- **A minute between codes** to one address from one network, and 30 minutes after the fifth in a day. The waits are each network's own, so a stranger asking for codes to someone's address doesn't make its owner wait. An address gets 12 a day from all networks together, and a network that has had one stops when 8 have gone, so the last few are there for the owner. Asking too soon in the browser that has the last code brings its box back; anywhere else the page says how long to wait (`codeWait`).
- **A code that has run out isn't asked for.** After five tries or 15 minutes the page offers a new one, with the email filled in.
- **Back to where they were going.** Opening a receipt, **My details** or **Date reminders** signed out asks for a code, then opens that page. `?next=` carries it, and takes only those pages, `checkout` and a pop-up (`popups/<id>`, for early access), so a link can't send anyone elsewhere.
- **3,000 codes a day** in all ([operations.md](operations.md), "Limits"). A network that has asked for 30 can use only the first half of them. The last 300 go only to addresses with something to sign in to; anyone else sees the same page and gets no email (`codeRoom`). When they run out the page says to try tomorrow, and `code_limit_reached` is logged.
- **To the mailbox itself.** `emailKey` ignores a "+tag", so the code goes to the address without it.
- **180 days** on a device from its last visit, which is written down once a day at most. **Sign out** is on the account and clears what the site kept on the device, and **Clear device data** under My orders signs out too.
- **The same answer for every address**, known or not, so the page doesn't tell who is a customer. Only once signed in does an account with nothing in it say so, name the email and suggest trying another.

The admin's sign-in is separate: another cookie, other tables, and only the addresses in `ADMIN_EMAILS`.

Only hashes of the cookies and codes are stored, in `account_codes` and `account_sessions` (`postgres/0003_accounts.sql`). The nightly retention job clears used-up ones (`purgeSignIns`).

## What Marina sees

A customer's page in the admin has an **Account** panel (`worker/admin/accounts.js`):

- **Whether they use it**: when they first and last visited, to within a day, and how many devices are signed in.
- **Why they can't sign in**: what became of the last day's code (not used yet, not used in time, or typed wrong five times) and when they can ask for another. No code showing means none was sent. She can't see the code or sign in as them.
- **Their date reminders**, to read only.
- **Change their name or phone.** It fills in their next order, as if they had saved it, and says who saved it last. Orders already placed keep the details they have.
- **Stop pop-up emails**, and **Sign out everywhere** for a lost phone.

**Customers → With account** lists everyone who has signed in, the last to visit first, with how many did in the last 30 days and how many of the day's sign-in emails are used. Someone who has only signed in is a customer there too.

Moving an account to another email, and deleting one, are still done by hand.

## Receipts

`/account/receipt/<order>` is for signed-in customers only, and its address has no key in it, so a printed one can go to an employer. It shows what the order recorded: the items, the amount, when it was paid, and any refund. A refund Marina made in the CHIP portal and only marked in the admin shows its date without an amount, because the site isn't told how much.

**Settings → Receipts** in the admin holds the business's registered name, number and address for the top of every receipt. While it is empty a receipt says only "Baked in Chelsea". Points used show as a line taken off, above the total paid. The business doesn't issue e-Invoices.

## Code

| Where                                                               | What                                                                          |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `worker/account/session.js`, `notify.js`                            | Codes, sessions and cookies, and sending the code                             |
| `worker/account/public.js`, `pages.js`                              | `/account`, signing in and out, and receipts                                  |
| `worker/account/dates.js`, `reminders.js`, `worker/db/occasions.js` | Dates to remember: the pages, the yearly email and the queries                |
| `worker/db/accounts.js`                                             | Every query                                                                   |
| `worker/admin/accounts.js`, `app/components/account.tsx`            | The account on a customer's page in the admin                                 |
| `worker/shop/member.js`                                             | The code box and the passport, which other pages show too                     |
| `worker/emails/account.js`, `joined()` in `emails/waitlist.js`      | The code's own email, and the one a new signup gets                           |
| `site/account.css`, `site/js/shop/account.js`, `code.js`            | The look, fresh counts, printing, and the code box sending itself             |
| `tests/occasions.test.js`                                           | Dates to remember, and birthday points                                        |
| `tests/app-accounts.test.js`                                        | What Marina sees and can change                                               |
| `tests/accounts.test.js`                                            | Joining to account to invitation to pass to receipt, and the sign-in's limits |
