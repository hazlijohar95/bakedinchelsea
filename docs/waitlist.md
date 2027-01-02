# The waitlist

People join the waitlist for the next drop at `/waitlist`. After it closes (or while it's open), Marina picks who to invite, and each person she invites gets an email with their own link to pre-order early at that pop-up. A new pop-up takes pre-orders by invitation only; if Marina opens it to everyone, anyone who isn't invited can buy what is left ([popups.md](popups.md), "Who can order").

The first one, `waitlist-01` "Pop-up №2", opened on 25 December 2026 and was closed early, on 2 January 2027 at 15:46 Malaysia time, with 2,013 people on it.

## Closing it

- **At its closing time**, by itself.
- **Close waitlist**, at the top of the Waitlist page while it's open, closes it now. It asks first. Pre-orders aren't affected: ending those is a button on the pop-up's own page ([popups.md](popups.md), "To end pre-orders early").
- **At its limit**, if it has one. **Limit** in **Settings** is how many people can join (`entry_limit`); blank means no limit. The one who takes the last place closes the waitlist as they join, in the same transaction, so it never goes one over, and Marina gets a Telegram message. Someone already on it isn't counted twice. The page says it may close sooner, without the number.

However it closes, nothing is deleted: everyone stays here and under **Customers → Waitlist** until the date in [Data](#data), and can still be invited. To open it again, set a later closing time in **Settings**, and a higher limit if it was full.

## What Marina does

1. **Settings.** Set the name, when it opens and closes, a limit if you want one, and **Linked pop-up**: the pop-up invitees pre-order at. The cake question offers what that pop-up sells once it's published, and the menu until then. List flavours here only to ask about something else. "Surprise me" is always added.
2. **The pop-up.** In **Pop-ups**, choose **Who can order** and when, then publish. It can go up while the waitlist is open: its page asks people to join, and nobody can order yet ([popups.md](popups.md), "Announcing it first"). Pre-orders can open to everyone only after the waitlist closes. An invitation is early access, so the admin refuses to invite until the pop-up is published, is by invitation only or has early access hours, and hasn't opened to everyone or sold out. Invitations and reminders not yet sent wait while it is sold out. It says which of these is missing.
3. **Read the list.** **Waitlist** ranks everyone, best first, with each person's answers and the reasons for their rank. The search box looks in names, emails, phone numbers and what people wrote: "pregnant" finds everyone who said so, and shows their whole answer. With several words, an answer needs all of them, in any order. Open someone, or tick a few in the list, then tap **Shortlist** to put them first, or **Exclude** to put them last. She keeps her place in the list, and a note says what happened, with **Undo**. Tick several to shortlist them in one go. Tap a name to see the details, add a note, or see who else used the same phone. The arrows at the top of their page go to the next person and the one before, and going back returns to the same spot in the list, with the last person marked. The page number above and below the list opens a list of every page.
4. **Invite.** The page is the list of people. **Send invitations** at the top opens the panel for it, and a line there says why when nobody can be invited yet. Three ways: the next N in ranking order, skipping anyone already on the priority list (the box starts at 10 at most, names who they are and says how many haven't confirmed their email; beside it is the number that would cover the slices left, from what each person said they'd want), the shortlist, or the people ticked in the list, who can be shortlisted or excluded together too. Until early access opens, each way has two buttons: **Invite for** that day, and **Invite now** (see "Two kinds of invitation" below). **The email goes only once its link works**: anyone invited for early access gets it when that opens, after the priority list's emails, and until then she can take an invitation back and they never hear of it: their account doesn't mention it either. Anyone invited now gets it at once. Once early access is open there is one button, and the first 80 emails go at once and the 10-minute cron sends the rest, 80 a run. A line at the top says how many emails have gone until they all have, and the **Pre-ordered** tab counts who has paid. Inviting a few more than the slices cover is safe: slices go to whoever pays first, and nobody can buy more than the per-person limit. For a second wave, an invitation emailed over a day ago and not used stops counting as spoken for (`TURN_MS` in `worker/domain/rounds.js`), so the number beside the box covers what the first wave leaves. The invitation still works. **Automatic invitations** on the same page does all of this by itself (below).
5. **Send it again by hand.** If someone says the email never came, their page has their link with **Copy link** and **Send on WhatsApp** (a message ready to go). The link is the invitation, so send it only to them: whoever opens it can use it. **Revoke invitation** is there too, unless a pass already used it.
6. **After it closes,** **Send “not selected” email** emails everyone who wasn't invited and isn't on the priority list. It mentions slices on sale only while some can still be bought, and has **Email me about the next one** for whoever hasn't asked for that yet. The link in it is their own, so one more tap signs them up, without a code ([accounts.md](accounts.md), "Hearing about the next pop-up"). Anyone can still be invited afterwards.
7. **If the pop-up is cancelled,** invitees who hadn't paid get an email saying so within 10 minutes (`waitlist_off`). Those who paid get the refund email instead.
8. **Download CSV** for a spreadsheet: ranked, with every answer and signal, and times in Malaysia time.

## The page

The poster says what joining gets you, and **How it works** under it gives the three steps: join, we choose, you order early. **Join the waitlist** opens the questions over the page, one to a screen. The same button on a pop-up's page, the home page and checkout opens them at once (`/waitlist#join`, from `joinUrl()`), with the poster behind. Someone who has joined, on this device or in the account signed in here, sees **You're on the list** and **My account** on the pop-up's page instead. They sit in the poster's room, and each answer adds to the cake on the stand, which has eight pieces shared out between the questions (`pieces()`):

1. Which cakes do you want? (up to three)
2. How many slices would you like? (1, 2, 3, 4+, as far as the pop-up's limit; not asked when it's one each)
3. Why would you love a slice? (optional, 280 characters)
4. How did you hear about us? (optional)
5. Where do we send it? Name, email and phone number together, so a phone can fill in all three at once, with an unticked box for emails about later pop-ups

A question asks one plain thing, and the line under it says what the answer is for: that naming slices isn't buying them, that the email is where the link goes. Keep it to one line where you can, so the answers and the cake fit a small phone.

It used to ask whether they had tried our cakes before. The answer never counted towards their rank, which reads their past orders and passes instead, so it went. The admin still shows it for those who gave one.

**It only asks about what they can buy.** `offerOf` in `worker/domain/waitlist.js` reads the cakes and the per-person limit from the published pop-up, so changing them there changes the questions. With one slice each, the cake question says so and the slices question goes, leaving four; the answer is stored as 1. A cake is drawn by matching its name to the menu's, with or without "The", and one we haven't drawn shows as a covered cake (`covered.svg`). Answers given before a change stay as they were.

The questions about slices and how they heard move on with one tap. On a computer, letters and numbers pick an answer, Enter goes on and Escape closes. Back, the browser's own Back button and a reload keep every answer. The design is the "Waitlist" page of the design system in Paper.

**On a phone.** Next on the keyboard moves from the name to the email to the phone number, past any already filled in, and then joins. The keyboard opens by itself only when one of them is missing. The questions scroll to keep the field being typed in above it. The room is laid out in the space the keyboard leaves. When the answers don't all fit, they fade out above the button to show there are more, and the cake sinks behind the button rather than cover them.

**Dark mode.** The page follows the phone. The same room stands in moonlight, and the cake keeps its own colours. `EVENINGS` and the cloth and table colours beside it in `worker/domain/rooms.js` set the evening rooms, for both the poster's files and the room that moves. `site/dark.css` sets everything else, with the same dark colours as the emails. The pop-up page and the pass have it too, so an invitee stays in one design from the invitation to the pass. The rest of the site is light only.

On a phone the poster takes only the height the browser leaves, so the button is on the first screen without scrolling (`.scene--tall` in `site/waitlist.css`).

**The cake.** Each visitor builds one of the drawn cakes the form offers, picked at random and kept in the `waitlist_cake` cookie for 90 days, so it's the same from the poster to the thank-you. `BUILDS` in `worker/domain/rooms.js` has each cake's room, heights and handwritten notes, and `node tools/art/build.mjs` draws its pieces into `site/assets/art/pieces/`.

Why it's built this way:

- **Contact details last, on one screen.** Small, easy questions first, then the commitment, once someone has invested a few taps. The count says how many are left, and the cake shows how far they've come.
- **Questions that do two jobs.** Flavours and slices tell Marina what to bake and let the screen suggest how many to invite. "Had our cake" and "found us" show where the demand comes from. The optional "why" is what Marina reads when she picks; it's never required, so it never costs a signup.
- **Truthful scarcity.** The page says slices are limited and that it isn't first come, first served (joining early only breaks a tie). The deadline and a countdown are real. The count of people on the list only shows from 25, because a small number reads as nobody coming.
- **No promises the system can't keep.** Nothing says how many will be invited or that an invitation guarantees slices; the invitation email says slices go to whoever pays first.
- **Double opt-in, by a code.** The first email has a 6-digit code, and the thank-you has the box for it. It opens their account ([accounts.md](accounts.md)) and marks this signup confirmed, which adds to the score. Signing in later, or in another browser, confirms nothing by itself: the account shows the name and phone on the signup and asks **Confirm your signup** The share link comes in that email and in the account, not on joining, so an address someone else typed shares nothing. An address that never confirms still gets an invitation: it's the same address, and some people skip the code. Emails from before accounts, and those the cron sends late, have a link that confirms instead (`/waitlist/confirm`).
- **Referrals capped.** Each joined friend who confirms adds a little, up to three, so sharing helps but can't buy a place.
- **The right address.** The invitation is only as good as the email, so a likely typo (gmial.com) is asked about once before going on, and the thank-you names the address with **Use a different email** beside it. Someone who has confirmed changes their answers from their account, or by joining again while signed in. **Edit answers** opens the form with what they said before (`answersOf()`), on the same proof as saving a change: the signup's id and secret in the link. That page is never cached. Joining again without signing in changes nothing and emails the owner a code, saying so. The page answers the same either way, so it doesn't tell whether an address is on the list. It says a code has been emailed only when one has: on a busy network or day it says the email may take a while and may bring a link, and when a code went out a moment ago for another browser it says so. Changing the address makes a new signup; the first stays, unconfirmed, and the admin shows the two share a phone.
- **Coming back.** The browser remembers that someone joined, so returning to the page shows their thank-you. For the code's 15 minutes it still has the box, since looking for the email can reload the page. After that it has **Go to my account**, says why to enter a code, and offers **Use different details** for a second person on the same phone. The kept page leaves out **Edit answers**, whose link is the signup's secret. Their name, email and phone are kept on the device too, unless they are signed in, and fill in the pop-up's order form. The privacy page says so. Someone signed in who has joined sees that on any device, with **Edit answers**, and **Add another person** (`/waitlist?new`) for a second person.
- **Without JavaScript** every question shows below the poster, the form posts as one page and works the same; refused answers come back with the values kept.
- **Bots** fill a hidden box and get the same thank-you with nothing stored. Turnstile runs too, so joining needs JavaScript, and `WAITLIST_LIMITER` allows 30 joins a minute per network.

**Once it has closed** the page takes no more answers. While invitations can still go out it says entries are under review. For a pop-up by invitation only it also offers **Email me next time** to anyone who hasn't joined, since they can't buy later. Once the pop-up's pre-orders are over (`over` in `PageView`) it says so, and offers everyone the same.

## Ranking

Order: Marina's pick (shortlisted, none, not this time), then the score, then who joined first, then id. The score is points from what the data knows, worked out on each read so it's always current:

| Signal                                            | Points           |
| ------------------------------------------------- | ---------------- |
| On the hand-written priority list                 | 100              |
| Collected a pass at a pop-up                      | 15 each, up to 2 |
| Paid for a whole cake                             | 10               |
| Missed out on an earlier waitlist                 | 15               |
| Confirmed their email                             | 15               |
| A friend who joined with their link and confirmed | 5 each, up to 3  |
| Answered why: 40+ characters / 120+ characters    | 5 / 10           |

The first four count only once the email is confirmed, and match by that email, because anyone can type someone else's. Until then, and for a match by phone alone, their page in the admin says what it might be, without points.

**Missed out** is someone who was on an earlier waitlist and wasn't invited from it, didn't get a pass for its pop-up, and wasn't excluded by Marina (`MISSED_OUT` in `worker/db/waitlist.js`). It counts once, however many they were on, and shows as **Missed out before**. It lasts as long as the earlier signup is kept ([Data](#data)).

The priority list outweighs everything else together (at most 95), as promised at the last pop-up. The weights are in `WEIGHTS` in `worker/domain/waitlist.js`.

## Who brought whom

Everyone who confirms their email gets a referral link (`/waitlist?ref=CODE`). Whoever joins by it is kept against them (`referred_by`), unless it's their own email or phone. Someone who was already on the list, or who heard from a friend and came without the link, isn't counted.

- **Referrers**, a tab on the Waitlist page, lists everyone whose link brought someone: most confirmed friends first, then most friends. Each friend is a dot, filled in once they confirm. It says the person's rank in the whole list, how many of their friends have pre-ordered, and when 5 or more of them joined from one network, which is an office or a household, or one person signing up as several. They can be ticked and invited there like anyone else. The order of this tab is its own: in the ranking, friends still add 5 points each, up to 3.
- Their own page names their friends and who referred them, and the export has both.

## Insights

**Insights**, on the Waitlist page, is what everyone adds up to (`worker/waitlist/insights.js`, from the same signups as the list, and from the payments of the pop-up it invites to):

- How many joined, confirmed, were invited and pre-ordered. Someone on the priority list can pre-order without being invited from here.
- Signups by the hour over the last 24, or by the day over the last 31, with the share that came by a referral link. By the hour shows what a post did; on launch day nearly everyone joins within hours, and days would be a single column. Once the waitlist closes, both stop there.
- **Invitations**: of everyone emailed that they can pre-order, how many have, and how long it took them, for waitlist invitations and the priority list side by side. "Typical" is the middle one: half were faster. The time runs from the email to the payment, so an invitation still waiting for early access isn't counted until its email goes, and an email sent again starts its clock again. Someone who pre-orders without the email, by a link Marina sent on WhatsApp, is counted apart.
- **Revenue**: what paid pre-orders brought in, by the hour or the day, and how much came by each way in. The ways in and the total are those of the pop-up's own page: a cancelled pass drops out, and walk-ins aren't in it. `emailsAndSales` in `worker/db/priority.js` reads both, and nothing extra is stored.
- The top five referrers, and whether referred friends confirm their email as often as everyone else.
- Flavours, slices, how they heard, and **Campaign links**: a link such as `/waitlist?utm_source=threads&utm_campaign=launch` is counted under its tags. That section shows once someone has joined by one.

## Two kinds of invitation

Until early access opens, Marina chooses for each person:

| Button             | The email goes          | They can pre-order      |
| ------------------ | ----------------------- | ----------------------- |
| **Invite for** day | When early access opens | When early access opens |
| **Invite now**     | At once                 | At once, by their link  |

- It is the same invitation either way: one pre-order at this pop-up, by the link, whoever pays first. `opened_at` on its row says she let it in early; null waits. It isn't a place on the priority list, which would carry on to the next pop-up and count as the list's in the numbers.
- Someone invited for early access can be invited now instead: from the notice at the top (everyone), by ticking them under **Scheduled**, or from their own page. They are emailed once. It doesn't go the other way: revoke the invitation and make a new one.
- **Invite now** works while the waitlist is still open, and changes nothing for the public: the pop-up's page still asks people to join.
- It gives the time, not the slices reserved for the priority list, which an invitation never takes.
- The email's "we've invited 5 of the 80 people" leaves out invitations still waiting for early access.

## Automatic invitations

People who are waiting shouldn't wait on people who aren't buying. **Automatic invitations**, a card on the Waitlist page, offers the slices left to the next people until they are gone. It is off until Marina starts it for a pop-up, and the card says first what will happen, with the real numbers and times:

1. **The priority list's last turn.** If slices are reserved for the list, everyone on it who was told and hasn't ordered is emailed when its turn ends: the same hour the next day, counted from when the email can go. They hear once more 12 hours in. It says a slice is held for them, because one is: only while the slices reserved cover everyone on the list still to order. Otherwise it only says that they can choose first. Until then the slices are still the list's.
2. **The rest open.** At that time the reserve drops to what the list has taken plus the number she chose to keep (10 unless she changes it), once. The last slices kept stay kept as any reserve does ([popups.md](popups.md), "Who can order").
3. **Those already invited come first.** Anyone invited before then who hasn't ordered is emailed that slices have opened up. Their link is the same one. Until then their page says from when more may open to them.
4. **More people straight after,** in ranking order: her shortlist, then the score, so friends brought count. Each has a turn until the same hour the next day, and one reminder from 12 hours in. When a turn ends their link still works, but the next people are invited.

It stops when the slices are gone, three hours before early access ends (too little time to order), or when she presses **Stop**. Stopping takes nothing back.

**How many it invites.** Enough that the slices should sell, not one person a slice. `invitePlan()` takes the slices open to the waitlist, less what the people invited in the last day are expected to take, and divides by the share of invited people who buy: this pop-up's own, from everyone invited over a day ago, starting from 4 in 10 and never under 1 in 5. So more people have a turn than there are slices, and the first to pay gets one. People invited before the slices opened are told and may take one, but it doesn't count on them: nearly everyone who buys does within a day, so waiting for them again would lose another. Every email says that nothing is held for them. None gives the number left, which is a reason to wait while it's high. Only the last call does.

- Emails go from 9am to 11pm, Malaysia time. Invitations wait for the morning too. A turn that begins in those hours ends in them, so the next people never wait for the morning.
- It can't start before the priority list has been told, or under two days before pre-orders close when slices are reserved: the list gets its day, and the waitlist one after.
- Invitations it makes are **Invite now** ones. Someone invited for the day early access opens is let in first. People Marina invites herself meanwhile count towards its numbers.
- It never invites anyone excluded, told "not this time", or on the priority list. “Not selected” can't be sent while it is on.
- While it's on, Today and the morning digest don't ask her to invite anyone.
- People on the priority list no email has reached aren't told any of this. The card counts them, and the Priority list page has a WhatsApp message for each.

### Everyone at once

While automatic invitations are on, the card can do something faster with the rest: **Email everyone at once**. When the list's turn ends, or within 10 minutes if it has, so many slices of every cake (5 unless she changes it) open to the whole waitlist, first come, first served, and everyone on it hears in the same minute.

- **Who hears.** Everyone who confirmed their email, isn't excluded and has no pass, whether or not they were invited or told "not this time". The email pictures each cake with how many are open, and says how many people it went to. Nobody hears twice, and there is no reminder. The Emails page has a preview and a test.
- **It isn't an invitation.** Their waitlist link lets them in, and checkout stops it at that many of every cake between them all, one pre-order a link (`release` in `insertPassIfRoom()`). They don't count as invited, and a checkout nobody pays for puts its slice back.
- **The rest stays for the people invited.** An invitation isn't held to that number: it can take any slice not kept for the priority list, as ever. Someone invited, or on the priority list, gets the same email with their own link in it and a line that says so. If too few are left to cover both, fewer stay kept for the list.
- Nobody is invited in ranking order, or reminded that a turn is ending, while it is on. Before the slices open she can go back to that. After, she can change how many of every cake are open, and **Stop** closes the links.

The emails go a hundred to a request, by Resend's batch endpoint (`waitlistEmailAll()`), outside the 80 a run. If Resend refuses a hundred over one address they go one by one, and if it can't be reached the next run tries again with the same key, so nobody hears twice.

A pass bought that way has a `release_pass` record in the ledger, with the signup's id. How many of every cake is a third part of `rounds_start`.

### How it is kept

It is two records in the `notifications` ledger, read with the pop-up as `popup.rounds`: `rounds_start` (how many to keep, and when the list's turn ends) and `rounds_open` (when the rest opened, and how many did). `worker/domain/rounds.js` has the times, `worker/waitlist/plan.js` who and how many, and `worker/waitlist/rounds.js` is the cron's step, which is safe to repeat.

## How an invitation works

An invitation is a `priority_list` row with `popup_id` (it counts only at that pop-up) and `waitlist_entry_id` (the signup). So the invitee buys through the pop-up's ordinary checkout, and the single guarded insert that already enforces stock, the per-person limit and one early pre-order per place enforces the invitation too. Nothing about payment, passes, the door or refunds is new.

- Before early access opens, checkout lets in only who Marina has let in already (`letInOnly` in `priorityFor`): a place on the priority list she has told, or an invitation with `opened_at`. Their page is drawn as it will be in early access (`forList()`).
- The invitation link is `/popups/<id>?w=<signup>&k=<key>`. It fills in their name, email and phone, shows a welcome and lets them in: the key proves the email reached them. Typing an invitee's email or phone without the link doesn't, and says nothing about whether they were invited. Each invitation makes one pre-order, so a forwarded link gives the place away, like giving away a pass.
- Invitations are hidden from **Pop-ups → Priority list** and its numbering.
- Someone on both the hand-written list and invited uses the invitation first, keeping their hand-written place for a later pop-up.
- An invitation belongs to the pop-up the waitlist is for. If that pop-up is cancelled and she chooses another, everyone counts as not invited to the new one, and inviting them again replaces the old invitation and sends a new email. While the pop-up is still on and people hold unused invitations to it, the settings refuse to change it.
- The "not selected" email skips anyone who has pre-ordered. Someone told it can still be invited from their own page, but isn't in the next wave.
- Opening the invitation again after paying shows "You've pre-ordered" and a link to their pass, not an empty form. The form comes back once pre-orders open to everyone, if the limit is more than one each.
- Once pre-orders open to everyone, invitations no longer matter: anyone can buy. From then on, the account of someone who wasn't invited shows the pop-up instead of their place on the waitlist.

## Emails

All go through the `notifications` ledger, so each person gets each one once, whoever triggers it.

| Kind               | When                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `waitlist_joined`  | On joining, with the code and share links. If it failed, the cron sends one with a confirm link, for 2 days. |
| `account_code`     | Each time a code is asked for, or someone joins again ([accounts.md](accounts.md)).                          |
| `waitlist_invite`  | When invited now, or when early access opens: 80 at once, the rest by the cron.                              |
| `waitlist_release` | Once, to everyone without a pass, when some of every cake open to the whole waitlist at once.                |
| `waitlist_again`   | By automatic invitations, as slices open to people invited while none were.                                  |
| `waitlist_turn`    | By automatic invitations, from 12 hours into someone's turn. Not in the last 12 hours of early access.       |
| `waitlist_nudge`   | Once, in the last 12 hours of early access, to invitees who haven't paid, emailed 3+ hours before.           |
| `waitlist_regret`  | When Marina sends "not this time" after the close.                                                           |

Marina's morning digest (email and Telegram) adds a line while the waitlist is open and for a week after: how many joined, how many since yesterday, invited and pre-ordered. Once the waitlist has closed or early access is open, it also says how many slices nobody has spoken for and how many people to invite for them, the same numbers as the Waitlist page (`invitePlan()`). It goes even on days with no cake orders.

These and the sign-in codes go through [Resend](https://resend.com) (`BY_RESEND` in `worker/notify.js`), from the same address as order emails, because **Cloudflare lets this account send only 1,000 emails a day**. Resend's Pro plan has no daily limit, only 50,000 emails a month for everything on its account (checked 1 January 2027), at 10 a second. Each cron run sends at most 80 (`SHARES`), so 1,000 invitations take a little over two hours, and at most 6,000 go in a day; the rest carry on the next day by themselves. The priority list's emails go by Cloudflare, on their own allowance. Confirmations are capped too, at 4,000 a day, and a network's joins after the first 30 in a day get theirs from the cron, with a link instead of a code ([operations.md](operations.md), "Limits"). An email that fails is tried again after ten minutes, then less and less often. The month's use is at resend.com under **Settings** > **Usage**; `npx cf email-sending limits get -z bakedinchelsea.com` shows Cloudflare's limit and today's use.

## Data

- `waitlists`: one per drop, with its closing time and its limit. `waitlist_entries`: one per person per waitlist (unique on the normalised email). Joining again before confirming, with the same email and phone, updates the answers. After that only their account does, so knowing someone's details doesn't let you rewrite their answers.
- `client_key` is a code made from the network address with a Worker secret, never the address, for spotting many signups from one place (shown on a person's page from 5).
- Signups and their ledger rows are deleted 12 months after their waitlist closes (`RETENTION.waitlistMonths`). The privacy page says so `[Marina to confirm]`.

## Code

| Where                                                    | What                                                                        |
| -------------------------------------------------------- | --------------------------------------------------------------------------- |
| `worker/domain/waitlist.js`                              | Answers, parsing, the score, ranking order, the invite suggestion           |
| `worker/db/waitlist.js`                                  | Every query                                                                 |
| `worker/waitlist/public.js`, `pages.js`                  | `/waitlist`, `/waitlist/confirm`, `/api/waitlist` (the home page's callout) |
| `worker/waitlist/plan.js`                                | Who to invite next and how many, for the admin and the morning digest       |
| `worker/domain/rounds.js`, `worker/waitlist/rounds.js`   | Automatic invitations: the times, and the cron's step                       |
| `worker/emails/release.js`                               | What the email to everyone at once offers, and its photos                   |
| `app/components/rounds.tsx`                              | Automatic invitations on the Waitlist page                                  |
| `worker/waitlist/admin.js`                               | The admin's loaders and actions, and the CSV export                         |
| `worker/waitlist/insights.js`                            | What the signups and sales add up to: over time, answers and referrals      |
| `app/components/insights.tsx`                            | The charts, the answer bars and the friends' dots                           |
| `worker/waitlist/notify.js`, `worker/emails/waitlist.js` | When emails go, and their words                                             |
| `app/routes/_shell/waitlist/`                            | The admin screens                                                           |
| `site/waitlist.css`, `site/js/shop/waitlist.js`          | The page's look and its questions                                           |
| `site/js/shop/waitlist-room.js`                          | The room and the cake as they move                                          |
| `worker/domain/rooms.js`, `worker/shop/scene.js`         | The rooms by day and after dark, and how each cake is built                 |
| `site/dark.css`                                          | The colours in dark mode                                                    |
| `tests/release.test.js`                                  | The email to everyone at once, a hundred to a request                       |
| `tests/waitlist.test.js`, `tests/rounds.test.js`         | Join to invite to purchase, automatic invitations, emails, retention        |
