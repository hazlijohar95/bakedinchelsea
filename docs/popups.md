# Pop-ups

How pop-up pre-orders work, and why they are built this way.

## The problem

At a pop-up two things are scarce: slices, which are cut before the event and can't be made on the spot, and Marina's attention at the table. Today the table does three jobs at once for every person in the queue: it sells, it takes payment and it decides who gets which slice. That is why people queue twice and why the limit is two slices.

The fix moves every decision and every payment to before the event. On the day, the table does one thing: look at a pass and hand over what it says. Walk-ins buy whatever pre-orders didn't take.

## The data

| Thing                                            | Where it lives                                                     | Stored or derived                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Pop-up                                           | `popups` row                                                       | Stored: what Marina typed, plus `status` (`draft`, `published`, `cancelled`) |
| Flavour stock                                    | `popup_flavours` row per flavour                                   | Stored: slices cut of each flavour                                           |
| Pre-order (the pass)                             | `orders` row with `kind = 'popup'`, lines in `order_items`         | Stored                                                                       |
| Redemption                                       | The pass moving `paid` to `collected`, with its `order_events` row | Stored                                                                       |
| Walk-in sale, replacement slice                  | `popup_tally` row, one per slice                                   | Stored                                                                       |
| Sales phase (open, sold out, closed, live, done) | `phaseOf()` in `worker/domain/popup.js`                            | Derived from the clock and the counts                                        |
| Slices left                                      | `inventory()`                                                      | Derived: stock minus passes minus tally                                      |
| Loyalty stamps                                   | Collected passes per email                                         | Derived, no table                                                            |
| Early access used                                | Passes created before the pop-up opened to everyone                | Derived, no table                                                            |
| Priority list                                    | `priority_list` row per person                                     | Stored: what Marina typed from the sign-up sheet                             |
| Priority place used                              | The holding pass whose `priority_id` names the entry               | Stored on the pass                                                           |

Only decisions are stored. Everything that follows from the clock or from other rows is computed when it is read, so nothing has to be kept in step by a job that might not run.

### Decision 1: pre-orders are orders

A pass is an `orders` row with `kind = 'popup'` and a `popup_id`. Its slices are `order_items` lines (`size = 'slice'`, one line per flavour), `cakes` holds the slice count and `total_sen` the price.

This reuses, unchanged:

- `openPayment` (`worker/orders/checkout.js`), which opens the CHIP payment with `due_strict`, so an unpaid checkout can't be paid after its hold.
- The CHIP callback, which finds the order by `payment_id` and re-fetches the status.
- The return redirect, the ten-minute lost-callback reconcile and hold expiry.
- Paid-after-cancellation alerts.
- Retention: a pass is blanked on exactly the schedule of any other order.
- The order history in `order_events`, which records who redeemed a pass and when.

A separate table would need its own copy of every one of those, and each copy is a place for the money rules to drift.

The cost is that code reading orders by collection day must not count passes as cakes. Three queries change: day capacity (`bookedByDay`, `insertOrderIfRoom`) and `listOrders` (admin order lists, the digest and collection reminders) skip `kind = 'popup'`.

`kind` has a column `CHECK` that SQLite can't alter. Rebuilding `orders` would mean dropping it, and with foreign keys on, `DROP TABLE` cascades into `order_items`, `order_events` and any table another branch points at `orders`. Migration `0008_popups.sql` instead swaps the column: rename `kind` aside, add a new `kind` with the wider `CHECK`, copy, drop the old one. No table is dropped and nothing that references `orders` is touched. `tests/popups.test.js` applies the earlier migrations with foreign keys on, writes orders with items, events and a stand-in table that references `orders`, applies `0008` and checks every row survived and the new `CHECK` holds. That was D1. On Postgres, where the tables live now, changing a `CHECK` is an ordinary `ALTER TABLE`.

### Decision 2: stock is per flavour, the limit is per person

Slices are cut from whole cakes, so stock is physical and per flavour: 36 Black Forest, 24 Mango. A person's limit is on slices of any flavour, because the point of the limit is fairness, not flavour balance.

**Priority list reserve** (`list_reserve`) is a second number for the whole pop-up. Until pre-orders open to everyone, only passes that use a place on the priority list may take those slices: a waitlist invitation or a passport reward can't. What is still kept is the reserve less what the list already holds (`keptForList()`), checked again inside `insertPassIfRoom()`. The list isn't limited to it, and may take any slice. When pre-orders open to everyone, nothing is kept any more, so what the list leaves is never wasted. By invitation only, it is kept until pre-orders close. With early access off, nothing is kept. **Automatic invitations** on the Waitlist page lowers the reserve by itself, once, after giving the list a day's notice ([waitlist.md](waitlist.md), "Automatic invitations"). It can also open so many of every flavour to the whole waitlist at once (`each` in `popup.rounds`): a pass bought by one of those links is stopped at that many of its flavour as well, counted in the same insert ("Everyone at once").

The walk-in reserve is one number for the whole pop-up. Pre-orders may take at most `total stock − reserve` slices. Walk-ins get whatever is physically left of each flavour.

**With a walk-in reserve of 0, nobody is told that walk-ins are welcome** (`welcomesWalkins()` in `worker/domain/popup.js`), because pre-orders may take every slice. The website and emails say slices are by pre-order only. Once pre-orders close, the pop-up's page says they are finished and when to collect, without counts, and offers **Email me next time** (`onlyCollecting()` in `worker/domain/live.js`). Check-in can still sell a slice that is left.

### Who can order

**Who can order** in the editor (`invite_only`, `invitedOnly` in the code) is one of two:

| Choice           | Who, and when                                                                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Invited only** | Waitlist invitees, the priority list and passport holders, from **Invited customers can order from** until pre-orders close. Nobody else, ever. |
| **Everyone**     | Anyone, from **Pre-orders open to everyone**. The same people as above may order **Early access** hours before it.                              |

A new pop-up starts as **Invited only**, because far more people joined the waitlist of Pop-up №2 than it had slices for. If slices are left, change it to **Everyone**: at once, with no opening time or one already past, after a question; or at a later time. People who could already order still can until then, so early access is made long enough to reach back to when they started (`accessKept()`). Changing it the other way during early access keeps them in too.

By invitation only, the website and emails say so and never promise a sale to everyone (`inviteOnly()` in `worker/domain/popup.js`), its waitlist may stay open after invited people can order, and slices reserved for the priority list stay reserved until pre-orders close, unless Marina lowers the reserve.

Before there was a setting, this was done by closing pre-orders a minute after they open, with early access on: a checkout needs five minutes to pay, so nobody could buy once it opened to everyone. Pop-up №2 was made that way and still works, shown in the editor as **Everyone** with "never to everyone: by invitation only" in its timeline. Changing that one to **Invited only** needs new times, which the editor asks for. **Duplicate** gives the copy the setting instead, with the same times for the people invited.

**Once the waitlist of one by invitation closes,** and no slices are kept for walk-ins, its page tells everyone else **This pop-up is full**, thanks them and offers **Email me next time** ([accounts.md](accounts.md), "Hearing about the next pop-up"), in place of **How to order** (`isFull()` in `worker/popups/pages.js`). It says the same when it sells out and after pre-orders close. One with no waitlist says pre-orders are by invitation until then. Anyone invited still orders from their link, and the page tells them to open it or sign in. It offers to tell people early, not a place on the priority list, which reserves slices for the people on it. So press **Email … people** for the next pop-up before announcing it anywhere else.

**To end pre-orders early,** press **End pre-orders** at the foot of the pop-up's page. It asks first, with how many passes are paid, how many people are paying now and how many invited people haven't paid. Then nobody else can order, invited or not. Paid passes stay as they are, someone already paying can finish, and Marina gets the prep list on Telegram within about 10 minutes. It closes pre-orders, not the waitlist, which has its own button ([waitlist.md](waitlist.md), "Closing it"). To take pre-orders again, change **Pre-orders close** under **Edit details**: if it hadn't opened to everyone yet, it opens again for the people invited and nobody else (`endedNow()`).

For each flavour f:

- `held(f)` is the slices of f on passes that hold stock: paid, collected, or unpaid within their hold.
- `tally(f)` is walk-in sales plus replacement slices of f.
- `left(f) = stock(f) − held(f) − tally(f)`.

**Invariant:** `left(f) ≥ 0` for every flavour, always.

Every write that adds to `held` or `tally` is one SQL statement whose `WHERE` clause re-checks the invariant against the rows as they are at that moment. Writes run one at a time: each takes a lock first that the next one waits for (`worker/database.js`), so two writers can't both see the last slice. A write that is stuck is stopped after 10 to 15 seconds and changes nothing, so it can't hold up the rest:

- A pre-order inserts its order only if, for each flavour on it, `left(f) ≥ qty(f)`, and the pre-order pool has room (`Σ stock − reserve − Σ held ≥ slices`), and the person is under the limit, and its collection window has room, and the pop-up is still published.
- A walk-in or replacement slice inserts its tally row only if `left(f) ≥ 1`.
- Editing stock is refused if any flavour would drop below `held(f) + tally(f)`, or the pool below `Σ held`.

**Why walk-ins can't eat into pre-orders.** A walk-in sale of f is written only when `stock(f) − held(f) − tally(f) ≥ 1`. After the write, `held(f) + tally(f) ≤ stock(f)`. `held(f)` counts every slice promised to a pass that hasn't lapsed, collected or not. So the slices the tally takes are never ones a pass holds. The reserve isn't needed for this: it guarantees walk-ins _something_, while the per-flavour check guarantees passes _everything they hold_. `tests/popups.test.js` runs 300 random pass inserts, expiries, payments, walk-in taps and stock edits against one pop-up and checks `held(f) + tally(f) ≤ stock(f)` after every step. It found a real bug on the way: a refused save could still replace the flavours when two saves landed in the same millisecond, so the flavour rows are now guarded by a random `save_token` set only by a save whose checks passed.

The one write that doesn't check is a payment that arrives after its hold expired, when the slices may already have gone to someone else. CHIP's `due_strict` makes this rare. The money is real, so the pass is honoured and Marina gets a Telegram alert naming the flavour and how many slices short she is.

**Per-person limit.** A pre-order is refused if the slices already held by passes for this pop-up with the same email (normalised: lower case, `+tag` removed, Gmail dots removed) and the same phone, plus this one, would exceed the limit. Both have to match: a refusal over one of them would tell a stranger who has a pass, and let them use up someone's limit. When paid passes that share just one go over the limit together, Marina gets a Telegram alert and decides whether it's one person (`popup_alike`). Unpaid checkouts count while they hold, but only ones from the buyer's own network, so a stranger who types someone's email and doesn't pay can't use up their limit. A new checkout replaces an earlier one only when the browser sends that checkout's id and secret, which nobody else has. The new checkout is judged as if the old one had let go, and the old one is cancelled only once the new one has a payment page, so a refused or failed change leaves the buyer with what they had. The changes together last at most two holds (`holdEnd()`). The hashed network key is the soft signal: one network may have at most 12 unpaid pop-up checkouts open at once (`OPEN_PASSES_PER_CLIENT`), holding at most a third of the pre-order slices between them (`unpaidSlicesMax()`). Checkouts that ran out in the last two hours still count half, so opening them over and over doesn't empty a small pop-up. It is that high because a phone company puts many customers behind one address, and a sale brings them in the same minute. A checkout that uses a place on the priority list or an invitation isn't counted or limited: each place holds only one.

### Lifecycle

Marina stores three states. The phase shown everywhere is derived:

| Phase       | When                                                          |
| ----------- | ------------------------------------------------------------- |
| `draft`     | Not published. Only the admin sees it                         |
| `upcoming`  | Published, and only who Marina has let in can pre-order       |
| `early`     | Passport holders and waitlist invitees can pre-order          |
| `open`      | Anyone can pre-order                                          |
| `sold_out`  | The pre-order pool is empty, even before it opens to everyone |
| `closed`    | Past the cut-off, before the start                            |
| `live`      | The pop-up is on. Walk-ins only                               |
| `done`      | It has ended                                                  |
| `cancelled` | Marina cancelled it                                           |

**When and where.** The date and the place at the top are links that open a sheet (`openSheet()` in `site/js/app/ui.js`). The date's has Google Calendar and `/popups/<id>/calendar.ics`, which Apple Calendar, Outlook and others open. The place's shows Google's map, which loads only when it's opened, as the privacy page says. Without scripts, the date downloads the file and the place opens Google Maps. A venue in `worker/domain/venues.js` shows its own logo; ask the venue before adding one.

**What's in a slice.** Each slice opens a sheet with its cake's photo, what's in it and its allergens, before pre-orders and in the order form (`sliceSheet()` in `worker/popups/pages.js`). The words are the menu's, found by the flavour's name (`listingOf()` in `worker/domain/waitlist.js`), so Marina writes them once, in **Menu**:

- Only the description's first paragraph shows, so notes on ordering a whole cake can go under it.
- For a flavour sold only by the slice, add a cake with its name and leave it off the menu. The slice shows its words and the shop doesn't.
- With no words, the sheet says so and tells people with an allergy to ask first. It never guesses.
- When the description names a nut, the sheet and the cake's page say **Contains nuts** and which (`nutsIn()` in `worker/domain/catalog.js`), even if the allergens leave it out. That is a safety net. The allergens should say it too.

**Link previews.** A pop-up led by a poster, and its waitlist, share that poster's card (`site/assets/og/poster_*.jpg`).

**Announcing it first.** A pop-up can be published while its waitlist is still open, as information. Until pre-orders open to everyone the page has no order form. It shows the whole cake each flavour is cut from (`flavourPhoto()`: the photo that leads the cake on the menu, found by its name, so changing it in **Menu** changes it here; one we have no photo of stays under its cover), the price and roughly how many slices there will be (`aboutSlices()`, to the nearest ten), then **How to order**: join the waitlist, the priority list chooses first, invited guests choose next, open to everyone, with the step happening now marked. One page and one link serve every stage, so a link shared early stays right:

| Stage                     | Main button           | Who can order                                                                                                                                                                                                                    |
| ------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upcoming`, waitlist open | **Join the waitlist** | The priority list, once Marina has told them, by their link or signed in, and anyone invited from the waitlist to order now, by their link                                                                                       |
| `early`                   | None                  | Invitees and the priority list, by the link in their email. Passport holders, and anyone on the list without their link, press **sign in to choose your slices now**, which leads back here (`?early`), and checkout checks them |
| `open`                    | **Pay**               | Everyone                                                                                                                                                                                                                         |

The waitlist shown is the one at `/waitlist`, and only when its invitations are for this pop-up (`popupWaitlist()`). Once closed it stays the pop-up's, even after the next one takes over `/waitlist` (`waitlistOfPopup()`), so a pop-up that says it is full keeps saying so. The home page shows the two as one card, with the same button, or is the pop-up's page itself while the website shows just the pop-up ([just-the-pop-up.md](just-the-pop-up.md)). The admin refuses to publish, or to save, a pop-up whose pre-orders would open to everyone before its waitlist closes, and the waitlist's settings refuse the same from their side (`opensBeforeWaitlistCloses()`), because an invitation would then be worth nothing.

Pre-orders open at the opening time Marina sets, or when she publishes. They close at the cut-off, or when the pool is empty. A new pop-up left without a cut-off gets 8pm the evening before (`defaultCutoff()`), so the prep list reaches her the night before rather than as she opens; she can clear it to take pre-orders until the start. While the cut-off is still that default, moving the date, earlier or later, moves it too (`cutoffFollowsDate()`); a duplicate of a pop-up with none gets the default. Publishing is refused once the cut-off has passed, because the sale would open already closed. A checkout's hold never runs past the cut-off, so nobody can pay after it.

The pop-up page polls its counts and reloads when the phase changes, which happens whenever unpaid checkouts take the last slices or let them go. The page and its counts are kept at the edge for three seconds (`KEPT` in `worker/popups/public.js`), so a crowd costs the database one read per data centre, not one each; the script waits as long before it reloads. An invitee's own page is never kept, and checkout always reads what's left afresh. With a limit of one each, tapping a slice's row chooses it; with more, each slice has a count. Details come from what was typed in this tab, then the invitation, then the account they're signed in to, then this device. The slices, collection time and details the buyer has chosen are kept in `sessionStorage` for that pop-up and put back after the reload.

**Back from the payment page.** The choice stays in the tab until it's paid for, and the checkout itself is remembered by the browser (`bic.paying`), so closing the tab doesn't lose it. While the checkout waits, the page says how long the slices are held, with **Complete payment**, and counts the tab's own slices and time as still theirs to choose (`countsFor()` in `site/js/shop/popup-counts.js`), because a new checkout replaces it. The tab asks for its checkout with `GET /pass/<id>?k=<key>` and `accept: application/json`. If it took the last slices, the page says pre-orders are sold out and keeps **Finish paying**.

**What the counts are of.** While pre-orders are open, each flavour shows what can still be pre-ordered. After the cut-off, and on the day, it shows what is left at the table, walk-ins' slices included. "At the table right now" shows only while the pop-up is on.

Times are stored as ISO instants with the `+08:00` offset. An event that ends after midnight is just an end instant on the next day; windows, reminders and phases all work on instants, and the event's date is the Malaysia date it starts.

### Making one

A draft saves itself as Marina types, with the page's preview beside the form (docs/admin-app.md, "Saving as she types"). **Before you publish** lists what is missing, and what is only worth a look. **Publish** sends what is on the screen, so what goes up is what she sees; if it is refused, nothing is stored. A published pop-up saves only when she presses **Save to the website**, and the form says when saving will email its pass holders.

### Collection windows

Optional, per pop-up: 15 or 20 minutes, each with the same capacity in passes. A pass stores its window as minutes after the start (`pickup_slot = '30'`), so moving the pop-up moves every window with it. Shortening the pop-up so a window with passes disappears is refused.

The windows can fill before the slices run out. The page then says all the collection times are full. The phase stays `open`, because slices are left and she can let more passes into each window. The editor warns when the windows can't take every pre-order slice, even with everyone buying as many as they may.

### Passes and door mode

The pass is the order: its code is the order number (`BIC-7K2M9Q`), and its link carries the access key, like order links. The QR code encodes the pass link, so a friend sent a screenshot can open it, and door mode reads the code from it. A pass is a bearer pass: whoever shows it collects.

Redeeming is a compare-and-set from `paid` to `collected`. A second scan finds it already collected and says when. Passes can be handed over from two hours before the start to two hours after the end.

Check-in downloads the pass list when it opens and keeps it in IndexedDB. Every hand-over and walk-in tap goes into a local queue first, and the queue syncs whenever the network allows. Online, that is immediately. The server applies each queued item with the same compare-and-set and replies per item:

- A redemption already made by another device is a conflict. Its history gets a second `collected` event marked as a second hand-over, and door mode shows it in red, because two people may have been handed the same slices.
- A walk-in tap that no longer fits is refused and shown, so the tally never claims more slices than exist.
- Each item carries an id made on the device, so a retried sync applies nothing twice. Walk-in and replacement rows use that id as their key. Hand-overs and undos record their answer in `popup_door_taps` under the same id, in the same transaction as the change itself and any swapped slices, so a device that lost the reply gets the first answer back instead of a false "second hand-over".
- A device clock running ahead is pulled back to the server's time, so a hand-over can't be dated after it arrived.

A walk-in can be taken back from the walk-in bar for two minutes, and from the tally after that. Undoing a hand-over moves the pass back to `paid`, removes its stamp and gives back any slice swapped with it. The collected time and the hand-over count start again after an undo. On the device, undo drops a queued tap only if it hasn't been posted yet. Once it has been sent, the device queues an undo after it, because the server may already have applied the tap.

Check-in has no service worker: the page is opened online at the start of the day and kept open, and it says so. The pass list has names and phones on it, so it leaves the phone when she signs out, when a sync finds her signed out, and once the door has closed. Taps not yet sent stay until they sync.

Reloading it without signal shows the browser's offline page, or the admin's own note where the shop's service worker is installed (docs/pwa.md), but the queue and pass list are still in IndexedDB and come back as soon as it loads again.

A damaged slice is replaced at the door by recording a replacement slice of another flavour against the pass. It is a tally row, checked like a walk-in.

The camera needs `Permissions-Policy: camera=(self)`, changed from `camera=()` in `worker/guard.js` and `site/_headers` together. Scanning uses `BarcodeDetector`, which Chrome on Android and macOS have and iOS Safari doesn't. Where it is missing, `app/lib/qr-reader.js` reads the camera's frames itself with the `qr` package, loaded as the door opens so that scanning still works once the signal goes. The scan button hides only where there is no camera, and the code, name and phone search does the job.

The camera stays on between passes unless she turns that off, which her phone remembers. A pass still in front of it isn't opened again, and the next person's waits until the open one is handed over or closed, so it can't slip in under her tap. Locking the phone or switching apps stops it; if it was staying on, it starts again when she comes back.

The screen stays on while passes can be handed over (`app/lib/screen-awake.js`), where the browser allows it.

### The pass offline

The pass page registers its own service worker, `/pass/sw.js`, scoped to `/pass/`, so it never touches the rest of the site. The page saves itself and its files into a `bic-pass-v1` cache on first open, because a worker installed during a visit doesn't control that visit. After that the worker answers from the network when it replies within four seconds and from the cache otherwise. Once the pass is collected, cancelled or past, the page deletes its copy.

In hand-over hours a pass on screen asks every four seconds whether it has been handed over. When it has, it turns to **Collected** by itself and the stamp lands on their passport. Coming from the payment page (`&paid`) it first says **Order confirmed**, once: the page drops the mark from its address.

The QR code is drawn by `site/js/qr.js`, byte mode, error correction M, versions 1 to 10, with no dependency. Its Reed-Solomon output matches the worked example in ISO/IEC 18004, and Chrome's `BarcodeDetector` reads its codes at versions 1, 5, 6, 7 and 10, including UTF-8 text.

The confirmation email links to the calendar file (`/pass/:id/calendar.ics?k=`) rather than attaching it, because the email binding's attachment support isn't verified.

### Loyalty: the pop-up passport

One stamp per pop-up collected, keyed by normalised email and phone together, shown on the pass. A pass bought with someone's email and another phone shows and spends none of their stamps. Stamps come from collected passes, so a no-show earns nothing and undoing a hand-over removes its stamp.

**At five stamps, the next pop-up opens to you early.** Chosen over a free slice because:

- What's scarce at a pop-up is slices, not money. Early access gives regulars a better chance at them, and costs Marina nothing.
- A free slice breaks the order model: a free line is a zero-price line, and a one-slice order would be a zero-total CHIP purchase. Both are refused today, for good reasons.
- It can't be farmed for value. A second email starts a second passport at zero.

Early access needs them signed in with the email that collected the stamps, and the phone given on those passes. Typing the two proves nothing: a friend may know them. If their account's details have a different phone, the account says which number to order with. Each reward is used by one pass bought during the early window, so stamps one to five earn one early pass and stamps six to ten the next. An unpaid early checkout still holding its slices uses the reward too, or one reward could open checkouts at two pop-ups and pay for both. In the early window the pop-up page asks `POST /api/popup-early` as soon as an email and phone are typed, so someone without early access learns it then, not at Pay. It answers yes or no for the two together and shares the checkout's rate limit.

### The priority list

People who sign up at a pop-up table to be served first next time go on the priority list, in the admin under **Pop-ups → Priority list**. Each entry is a name, a phone number, an email and a note only Marina sees, in the order of the sign-up sheet.

**Everyone on the list may pre-order once, as soon as Marina tells them**, and until it opens to everyone. Pressing **Send … invitations** (or **Enable pre-orders**, when there is nobody left to email) opens the pop-up to the list and nobody else, even while its waitlist is open. Waitlist invitees and passport holders still wait for the early access hours, except anyone she invites from the waitlist to order now ([waitlist.md](waitlist.md), "Two kinds of invitation"). If she never presses it, the list gets in with them. **Email** on one person's page does the same for them alone, and the button for everyone then leaves them out. A pop-up open to everyone without an opening time, or with early access hours at 0, has nothing to be early for, so the list page warns when the next pop-up has none.

So a pop-up has two phases, worked out together (`phaseOf()`): `phase` for everyone, and `listPhase` for someone Marina has let in, who may order already: told on the list, or invited from the waitlist to order now (`opened_at`). Telling the list is recorded as `priority_start`, for the pop-up (the whole list, `listOpen`) or for `entry~pop-up` (one person, `STARTED` in `worker/db/priority.js`). The website and the waitlist keep to the first. A page opened by a personal link, or signed in from **sign in to choose your slice now**, is drawn for the second (`forList()`), and checkout lets through only a place on the list that has been told, or an invitation to order now, while the two differ.

- **Everyone has their own link**, `/popups/<id>?p=<entry id>`, in the emails below and on their page in the admin. Until they may order it greets them and says when to come back. Then it fills in their details and uses their place whatever details they type, so a misread phone number can't lock them out. The entry's id is random and is the link's secret, so it never goes anywhere public. Once they've paid, the link opens their pass. Once a pass for another pop-up has used the place, or the entry is removed, it's an ordinary page.
- **Without the link, they sign in** with the email on the entry and order with it. Details someone only types never use a place: a friend, or anyone who saw the sheet, may know them. An entry with just a phone needs its link, which Marina sends on WhatsApp from their page.
- **Correcting where the link went gives a new link.** When Marina changes the email on an entry, or the phone on one without an email, the entry gets a new id and the old link stops working, because it may have gone to a stranger (`updatePriorityEntry()`). A changed name, note or second detail keeps the link. The old address's failed emails are forgotten, so they don't hold up the new one's.
- **One early pre-order per entry.** The pass stores the entry it used in `orders.priority_id`, set inside the guarded insert, which also refuses the pass if another holding pass already uses that entry. So two checkouts can't share one place. An unpaid checkout holds the place while it holds slices; going back to change it releases and retakes it, as with the passport. A pass that lapses or is cancelled gives the place back.
- **The list and the passport don't spend each other.** In the early window the list is tried first; the passport's count of early passes leaves out passes with a `priority_id`. Someone on the list with five stamps gets two early pre-orders, at two pop-ups.
- **Two people may share a phone or an email.** The sheet has both, such as a parent and child. Each entry is its own place, so between them they get two early pre-orders, and the per-person limit counts them apart unless both details match.
- **Deleting a draft pop-up** deletes the invitations kept for it, so a later pop-up with the same id doesn't find them.
- **Removing an entry** leaves any pass that used it as it is. `priority_id` isn't a foreign key, so the pass keeps counting as the list's, not the passport's.

Entries are deleted 12 months after they were added (`RETENTION.priorityMonths`), and the privacy page says so `[Marina to confirm]`.

**Words for slices.** The admin says **paid** for slices on passes paid for (collected ones included), **held** for those in a checkout still being paid, and **left** for what can still be sold. The pop-up's page, the prep list and door mode all use them.

**How it went.** A pop-up's page in the admin has a table by group: joined, invited, paid and collected for the priority list, the waitlist and everyone else (`waysIn()`). A paid pass counts by the early access it used, so someone on the list who buys in the general sale is under General.

**Reading the emails first.** A pop-up's **Emails** page (`worker/popups/emails.js`) lists each email to the priority list, to waitlist invitees and to everyone who asked about later pop-ups, with when it goes. Opened, it is drawn with the functions that send it, to a made-up Aisha whose links carry no real place. Marina can add her own words to each group's emails (`email_notes`), which every email still to go then carries, and send herself a test, which isn't recorded in the ledger. An email that fails shows on the Priority list or Waitlist page, and the cron tries it again.

**Telling everyone who asked.** The same page has the email to everyone who ticked "Email me about future pop-ups", in their account or on a waitlist signup they confirmed (`worker/db/news.js`). Marina adds her own words, tests it and presses **Email … people**, once per published pop-up. That records `news_start`, and the cron (`sendPopupNews()` in `worker/popups/news.js`) sends 100 a run, to people who ask later too, until pre-orders close or it sells out. Whoever will hear another way is left out: a pass, a signup on this pop-up's waitlist, an invitation, or an unused place on the priority list while there is early access. If the pop-up is cancelled, those told hear so.

These go through [Resend](https://resend.com) (`worker/resend.js`), because Cloudflare's email service doesn't allow them, and from `hello@bakedinchelsea.com`, so someone who blocks them still gets passes and receipts. Resend's rules ask for the business's name and address in each, so nothing goes until **Settings → Receipts** has them, and for complaints under 0.08% and bounces under 4%. The link that stops them, `/account/news/stop/<secret>`, works without signing in, and mail apps show their own unsubscribe button for it. It turns off the same choice as **My details**. An address Resend refuses is tried again like the waitlist's. Any other failure stops the run, alerts Marina, and the next run carries on.

**Telling them.** Nothing goes to anyone until Marina presses **Send … invitations** on the Priority list page, or **Send invitation** on one person's, for the next published pop-up. That records `priority_start`, and from then on the cron, with the waitlist's emails and before them (`sendPriorityEmails()`), sends each person with an email one, in the list's order: that they can pre-order now. Someone added later, or whose address is corrected, is emailed as Marina saves (`tellNow()` in `worker/popups/priority.js`), and the message says whether it went. The cron sends what that didn't. **Invited** always means the address on the entry now: the admin reads it with the sender's own rules (`priorityTold()` beside `priorityToTell()`), and a person's page says when it went, or why it hasn't: it failed, no slice is free, or a pass already has that email. From there Marina can email them again, or try a failed one without waiting (`tellPriorityAgain()`). Whoever has pre-ordered or used their place isn't told again, and nothing goes while the pop-up is sold out. If it's cancelled, those told and not holding a pass hear so once. For someone with only a phone number, the page has a WhatsApp message with their link, for Marina to send. A failed email is tried again like the waitlist's. Whoever was told at least three hours before and hasn't ordered gets one last call in the 12 hours before everyone can (`lastHours()` in `worker/domain/popup.js`, shared with the waitlist's).

**Emails that bounced.** Sending an email only hands it to Cloudflare, so an address that doesn't exist looks sent at first. When it bounces, Cloudflare tells us through a queue, and "you can pre-order" counts as failed for that address (`worker/popups/bounces.js`). So the person shows under **Email failed**, with their link to send on WhatsApp. Correcting the address emails them at once. How the queue is set up is in [operations.md](operations.md), "Emails that bounce".

**Slips in an address.** Since saving an address can email it straight away, one that looks like a slip (`gmial.com`) is asked about first, with the site's own hint (`site/js/shop/email-hint.js`). Pressing the button again keeps it.

Waitlist invitations are priority-list rows too, with `popup_id` (they count only at that pop-up) and `waitlist_entry_id` (the signup) set. They are left out of this screen and its numbering. An invitation is used only by opening its link, whose secret proves who it was sent to. When someone is on both, `priorityFor` spends the invitation first, so their hand-written place is kept for a later pop-up. See [waitlist.md](waitlist.md).

### Notifications

All go through the existing send-once ledger:

| Message                                                  | To               | When                                                               | Ledger key                           |
| -------------------------------------------------------- | ---------------- | ------------------------------------------------------------------ | ------------------------------------ |
| Your turn is now, with their own link                    | Priority list    | Marina presses Email, or adds or corrects someone after; by cron   | `priority_open`, `entry~pop-up`      |
| The slices kept for them open to others soon             | Priority list    | Marina starts automatic invitations, 9am to 11pm, by cron          | `priority_turn`, `entry~pop-up`      |
| A reminder of that                                       | Priority list    | 12 hours after it, by cron                                         | `priority_ending`, `entry~pop-up`    |
| Final reminder, before it opens to everyone              | Priority list    | In the last 12 hours, to those told 3+ hours before, by cron       | `priority_last`, `entry~pop-up`      |
| Cancellation, to those told who hadn't paid              | Priority list    | Marina cancels, by cron                                            | `priority_off`, `entry~pop-up`       |
| The next pop-up, by Resend                               | Whoever asked    | Marina presses Email on the Emails page, by cron                   | `popup_news`, `link~pop-up`          |
| It's cancelled, to those told who hadn't paid, by Resend | Whoever asked    | Marina cancels, by cron                                            | `popup_news_off`, `link~pop-up`      |
| Pass confirmation, with the pass link and an `.ics` link | Customer         | Payment confirmed                                                  | `pass`, order id                     |
| Reminder with the window                                 | Customer         | Day before, 10am to 9pm, by cron                                   | `popup_reminder`, order id and day   |
| Change notice                                            | Customer         | Marina changes the time or place of a published pop-up with passes | `popup_changed`, `order id~revision` |
| Cancellation, with refund wording                        | Customer         | Marina cancels                                                     | `popup_cancelled`, order id          |
| Pass cancelled, with refund wording                      | Customer         | Marina cancels one pass                                            | `pass_cancelled`, order id           |
| Sold out                                                 | Marina, Telegram | The pool empties and no checkout is still open                     | `popup_soldout`, pop-up id           |
| Pre-orders closed, with the prep list                    | Marina, Telegram | The cut-off passes, by cron (8pm the evening before by default)    | `popup_cutoff`, pop-up id            |
| Late payment, naming any flavour now over stock          | Marina, Telegram | A pass is paid after its hold lapsed, or a payment oversells       | `popup_late`, order id               |

A change notice waits until ten minutes after Marina's last edit and is then sent by the cron, so fixing a typo three times sends one email. Only a change to the start, end, venue, area or maps search counts, and only passes paid before the change get one. Its key carries the pop-up's revision, so a second change sends a second notice. Cancellation emails go when Marina cancels, and the cron retries any that failed, including to someone whose payment landed after the cancel. A pass cancelled on its own was told then, so cancelling the whole pop-up later doesn't email it again. Retention deletes ledger rows by the first ten characters of `ref`, which is the order id in both forms.

## Edge cases

| Case                                              | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Two buyers take the last slices at once           | One conditional insert wins, the other is told what's left                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Paying after the cut-off or a sell-out            | The hold, and so CHIP's `due`, never runs past the cut-off. A sell-out can't happen to slices already held                                                                                                                                                                                                                                                                                                                                                                     |
| Paying after a hold expired                       | CHIP refuses it (`due_strict`). If one slips through, the pass is honoured and Marina is alerted if it oversells                                                                                                                                                                                                                                                                                                                                                               |
| A late payment for a cancelled or finished pop-up | The pass moves to cancelled with no confirmation, Marina gets the paid-after-cancel alert, and it joins the refund list. After a cancel the customer also gets the cancellation email                                                                                                                                                                                                                                                                                          |
| A second checkout to beat the limit               | The limit counts every paid pass with the same email and phone, and unpaid ones from the same network. Marina hears about paid ones sharing just one                                                                                                                                                                                                                                                                                                                           |
| Cancelled with passes sold                        | Passes move to cancelled, unpaid checkouts are cancelled at CHIP, customers are emailed, and the admin shows a refund list with CHIP purchase ids and amounts. Once the pop-up has ended it can't be cancelled: uncollected passes are no-shows                                                                                                                                                                                                                                |
| A holder can't come and asks for their money back | Marina cancels that pass from the pass list. Its slices go back on sale, the holder is emailed, and the refund joins the refund list                                                                                                                                                                                                                                                                                                                                           |
| Refunding                                         | "Refund" sends the whole amount through CHIP's refund API, with the same command as a cake's (`refundPayment` in `worker/orders/commands.js`). CHIP is asked first, so a refund it already has is never sent again. The pass is marked refunded before the money goes, so a second click sends nothing; if CHIP refuses or doesn't answer, the mark comes off and Marina is told to check the payment in the CHIP portal. "Mark refunded" stays for refunds made in the portal |
| Time or venue changed after sales                 | Change notice to every pass bought before the change                                                                                                                                                                                                                                                                                                                                                                                                                           |
| A pass redeemed twice                             | Compare-and-set. Offline on two devices: the second sync is flagged as a double hand-over                                                                                                                                                                                                                                                                                                                                                                                      |
| A lost phone                                      | Check-in searches the pass list by name, phone or code                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Paid, but the door says unpaid                    | The payment confirmation is late, or the payment landed after the checkout lapsed. "Check payment with CHIP" asks CHIP about that pass and, if it's paid, confirms it there and then. A cancelled checkout is asked about too: if it was paid after being replaced, Marina is alerted and it joins the refund list. It needs signal                                                                                                                                            |
| A friend collecting                               | The pass says it is a bearer pass. The QR opens the pass on any phone                                                                                                                                                                                                                                                                                                                                                                                                          |
| A no-show                                         | No refund, stated before paying `[Marina to confirm]`. After the pop-up the pass reads "Not collected" and door mode won't redeem it                                                                                                                                                                                                                                                                                                                                           |
| A damaged slice                                   | Replacement slice recorded at the door, checked against stock                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Walk-ins below pre-orders                         | Impossible: see the invariant above                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| An event past midnight                            | Instants, not dates                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Stock edited below what's sold                    | Refused, naming the flavour and the count                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Unpublishing with sales                           | Refused. Cancel instead                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Retention                                         | Passes are orders and follow the same rules. `email_key` is blanked with the email                                                                                                                                                                                                                                                                                                                                                                                             |
| A device retries a sync it lost                   | The first answer is replayed from `popup_door_taps`; nothing is recorded twice                                                                                                                                                                                                                                                                                                                                                                                                 |

## Alternatives considered

Two whole designs were sketched before this one was chosen.

- **Separate pass tables** (`popup_passes`, `popup_pass_items`). It keeps `orders` untouched, but only because it assumed changing `kind` meant rebuilding `orders`. The column swap removed that reason, and separate tables would need their own copy of payment, expiry, reconcile, paid-after-cancel and retention. Taken from it: the single guarded insert using `json_each` for every flavour on the pass, the ten-minute settle before change notices, and the randomised invariant test.
- **Passes as orders** (this design). One payment path, one retention path, and three queries taught to skip passes.

## Privacy

The privacy notice needs a line for the passport: stamps are worked out from collected passes, which are kept with the email for seven years like any paid order, and the matching key (`email_key`) is blanked with the email when the order's period ends. Nothing new is stored for the passport itself. `[Marina to confirm]` the wording on the privacy page; this branch doesn't edit it.

## Decisions for Marina

- No-show policy: passes not collected aren't refunded `[Marina to confirm]`.
- Refund wording on cancellation: full refund to the original payment method within 7 days `[Marina to confirm]`.
- Early access: how long before general opening, per pop-up open to everyone. The default is 24 hours `[Marina to confirm]`.
- Refund wording in the change notice: anyone who can't make the new time can ask for a refund `[Marina to confirm]`.
- Priority list: one early pre-order per person, by their link or signed in, kept 12 months `[Marina to confirm]`.
- Five stamps for early access, rather than a free slice. The reasons are above; it is a single constant if she prefers a different number.
