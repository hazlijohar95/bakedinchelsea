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
| Sales phase (open, sold out, closed, live, done) | `popupPhase()` in `worker/domain/popup.js`                         | Derived from the clock and the counts                                        |
| Slices left                                      | `inventory()`                                                      | Derived: stock minus passes minus tally                                      |
| Loyalty stamps                                   | Collected passes per email                                         | Derived, no table                                                            |
| Early access used                                | Passes created before the pop-up opened                            | Derived, no table                                                            |

Only decisions are stored. Everything that follows from the clock or from other rows is computed when it is read, so nothing has to be kept in step by a job that might not run.

### Decision 1: pre-orders are orders

A pass is an `orders` row with `kind = 'popup'` and a `popup_id`. Its slices are `order_items` lines (`size = 'slice'`, one line per flavour), `cakes` holds the slice count and `total_sen` the price.

This reuses, unchanged:

- `createPurchase` with `due_strict`, so an unpaid checkout can't be paid after its hold.
- The CHIP callback, which finds the order by `payment_id` and re-fetches the status.
- The return redirect, the ten-minute lost-callback reconcile and hold expiry.
- Paid-after-cancellation alerts.
- Retention: a pass is blanked on exactly the schedule of any other order.
- The order history in `order_events`, which records who redeemed a pass and when.

A separate table would need its own copy of every one of those, and each copy is a place for the money rules to drift.

The cost is that code reading orders by collection day must not count passes as cakes. Three queries change: day capacity (`bookedByDay`, `insertOrderIfRoom`) and `listOrders` (admin order lists, the digest and collection reminders) skip `kind = 'popup'`.

`kind` has a column `CHECK` that SQLite can't alter. Rebuilding `orders` would mean dropping it, and with foreign keys on, `DROP TABLE` cascades into `order_items`, `order_events` and any table another branch points at `orders`. Migration `0008_popups.sql` instead swaps the column: rename `kind` aside, add a new `kind` with the wider `CHECK`, copy, drop the old one. No table is dropped and nothing that references `orders` is touched. `tests/popups-migration.test.js` applies the earlier migrations, writes orders with items, events and a foreign-key child, applies `0008` and checks every row survived.

### Decision 2: stock is per flavour, the limit is per person

Slices are cut from whole cakes, so stock is physical and per flavour: 36 Black Forest, 24 Mango. A person's limit is on slices of any flavour, because the point of the limit is fairness, not flavour balance.

The walk-in reserve is one number for the whole pop-up. Pre-orders may take at most `total stock − reserve` slices. Walk-ins get whatever is physically left of each flavour.

For each flavour f:

- `held(f)` is the slices of f on passes that hold stock: paid, collected, or unpaid within their hold.
- `tally(f)` is walk-in sales plus replacement slices of f.
- `left(f) = stock(f) − held(f) − tally(f)`.

**Invariant:** `left(f) ≥ 0` for every flavour, always.

Every write that adds to `held` or `tally` is one SQL statement whose `WHERE` clause re-checks the invariant against the rows as they are at that moment. D1 runs a statement alone, so two writers can't both see the last slice:

- A pre-order inserts its order only if, for each flavour on it, `left(f) ≥ qty(f)`, and the pre-order pool has room (`Σ stock − reserve − Σ held ≥ slices`), and the person is under the limit, and its collection window has room, and the pop-up is still published.
- A walk-in or replacement slice inserts its tally row only if `left(f) ≥ 1`.
- Editing stock is refused if any flavour would drop below `held(f) + tally(f)`, or the pool below `Σ held`.

**Why walk-ins can't eat into pre-orders.** A walk-in sale of f is written only when `stock(f) − held(f) − tally(f) ≥ 1`. After the write, `held(f) + tally(f) ≤ stock(f)`. `held(f)` counts every slice promised to a pass that hasn't lapsed, collected or not. So the slices the tally takes are never ones a pass holds. The reserve isn't needed for this: it guarantees walk-ins _something_, while the per-flavour check guarantees passes _everything they hold_. `tests/popups.test.js` sells every walk-in slice it can and then checks every pass can still be handed over in full.

The one write that doesn't check is a payment that arrives after its hold expired, when the slices may already have gone to someone else. CHIP's `due_strict` makes this rare. The money is real, so the pass is honoured and Marina gets a Telegram alert naming the flavour and how many slices short she is.

**Per-person limit.** A pre-order is refused if the slices already held by passes for this pop-up with the same email (normalised: lower case, `+tag` removed, Gmail dots removed) or the same phone, plus this one, would exceed the limit. Unpaid checkouts count while they hold, and a new checkout from the same email replaces the earlier unpaid one. The hashed network key is the soft signal: one network may have at most two unpaid pop-up checkouts open at once.

### Lifecycle

Marina stores three states. The phase shown everywhere is derived:

| Phase       | When                                  |
| ----------- | ------------------------------------- |
| `draft`     | Not published. Only the admin sees it |
| `upcoming`  | Published, pre-orders not open yet    |
| `early`     | Passport holders can pre-order        |
| `open`      | Anyone can pre-order                  |
| `sold_out`  | The pre-order pool is empty           |
| `closed`    | Past the cut-off, before the start    |
| `live`      | The pop-up is on. Walk-ins only       |
| `done`      | It has ended                          |
| `cancelled` | Marina cancelled it                   |

Pre-orders open at the opening time Marina sets, or when she publishes. They close at the cut-off, or at the start if she sets none, or when the pool is empty. A checkout's hold never runs past the cut-off, so nobody can pay after it.

Times are stored as ISO instants with the `+08:00` offset. An event that ends after midnight is just an end instant on the next day; windows, reminders and phases all work on instants, and the event's date is the Malaysia date it starts.

### Collection windows

Optional, per pop-up: 15 or 20 minutes, each with the same capacity in passes. A pass stores its window as minutes after the start (`pickup_slot = '30'`), so moving the pop-up moves every window with it. Shortening the pop-up so a window with passes disappears is refused.

### Passes and door mode

The pass is the order: its code is the order number (`BIC-7K2M9Q`), and its link carries the access key, like order links. The QR code encodes the pass link, so a friend sent a screenshot can open it, and door mode reads the code from it. A pass is a bearer pass: whoever shows it collects.

Redeeming is a compare-and-set from `paid` to `collected`. A second scan finds it already collected and says when.

Door mode downloads the guest list when it opens and keeps it in IndexedDB. Every hand-over and walk-in tap goes into a local queue first, and the queue syncs whenever the network allows. Online, that is immediately. The server applies each queued item with the same compare-and-set and replies per item:

- A redemption already made by another device is a conflict. Its history gets a second `collected` event marked as a second hand-over, and door mode shows it in red, because two people may have been handed the same slices.
- A walk-in tap that no longer fits is refused and shown, so the tally never claims more slices than exist.
- Each item carries an id made on the device, so a retried sync applies nothing twice.

A damaged slice is replaced at the door by recording a replacement slice of another flavour against the pass. It is a tally row, checked like a walk-in.

### Loyalty: the pop-up passport

One stamp per pop-up collected, keyed by normalised email, shown on the pass. Stamps come from collected passes, so a no-show earns nothing and undoing a hand-over removes its stamp.

**At five stamps, the next pop-up opens to you early.** Chosen over a free slice because:

- What's scarce at a pop-up is slices, not money. Early access gives regulars a better chance at them, and costs Marina nothing.
- A free slice breaks the order model: a free line is a zero-price line, and a one-slice order would be a zero-total CHIP purchase. Both are refused today, for good reasons.
- It can't be farmed for value. A second email starts a second passport at zero.

Early access needs both the passport's email and a phone number that collected one of its stamps, so knowing someone's email isn't enough. Each reward is used by one pass bought during the early window, so stamps 1–5 earn one early pass and stamps 6–10 the next.

### Notifications

All go through the existing send-once ledger:

| Message                                                  | To               | When                                                               | Ledger key                           |
| -------------------------------------------------------- | ---------------- | ------------------------------------------------------------------ | ------------------------------------ |
| Pass confirmation, with the pass link and an `.ics` link | Customer         | Payment confirmed                                                  | `pass`, order id                     |
| Reminder with the window                                 | Customer         | Day before, 10am to 9pm, by cron                                   | `popup_reminder`, order id           |
| Change notice                                            | Customer         | Marina changes the time or place of a published pop-up with passes | `popup_changed`, `order id~revision` |
| Cancellation, with refund wording                        | Customer         | Marina cancels                                                     | `popup_cancelled`, order id          |
| Sold out                                                 | Marina, Telegram | The pool empties                                                   | `popup_soldout`, pop-up id           |
| Pre-orders closed, with the prep list                    | Marina, Telegram | The cut-off passes, by cron                                        | `popup_cutoff`, pop-up id            |

Change and cancellation notices are sent when Marina saves, and the cron sends any that failed. The change notice's key carries the pop-up's revision, so a second change sends a second notice. Retention deletes ledger rows by the first ten characters of `ref`, which is the order id in both forms.

## Edge cases

| Case                                    | What happens                                                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two buyers take the last slices at once | One conditional insert wins, the other is told what's left                                                                                                    |
| Paying after the cut-off or a sell-out  | The hold, and so CHIP's `due`, never runs past the cut-off. A sell-out can't happen to slices already held                                                    |
| Paying after a hold expired             | CHIP refuses it (`due_strict`). If one slips through, the pass is honoured and Marina is alerted if it oversells                                              |
| A second checkout to beat the limit     | The limit counts every holding pass by email or phone                                                                                                         |
| Cancelled with passes sold              | Passes move to cancelled, unpaid checkouts are cancelled at CHIP, customers are emailed, and the admin shows a refund list with CHIP purchase ids and amounts |
| Time or venue changed after sales       | Change notice to every pass bought before the change                                                                                                          |
| A pass redeemed twice                   | Compare-and-set. Offline on two devices: the second sync is flagged as a double hand-over                                                                     |
| A lost phone                            | Door mode searches the guest list by name, phone or code                                                                                                      |
| A friend collecting                     | The pass says it is a bearer pass. The QR opens the pass on any phone                                                                                         |
| A no-show                               | No refund, stated before paying `[Marina to confirm]`. After the pop-up the pass reads "Not collected" and door mode won't redeem it                          |
| A damaged slice                         | Replacement slice recorded at the door, checked against stock                                                                                                 |
| Walk-ins below pre-orders               | Impossible: see the invariant above                                                                                                                           |
| An event past midnight                  | Instants, not dates                                                                                                                                           |
| Stock edited below what's sold          | Refused, naming the flavour and the count                                                                                                                     |
| Unpublishing with sales                 | Refused. Cancel instead                                                                                                                                       |
| Retention                               | Passes are orders and follow the same rules. `email_key` is blanked with the email                                                                            |

## Decisions for Marina

- No-show policy: passes not collected aren't refunded `[Marina to confirm]`.
- Refund wording on cancellation: full refund to the original payment method within 7 days `[Marina to confirm]`.
- Early access: how long before general opening, per pop-up. The default is 24 hours.
