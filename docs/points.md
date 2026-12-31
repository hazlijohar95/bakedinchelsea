# Points

Customers get points for what they pay and use them for money off a later cake. Marina runs them in the admin under **Points**. They are **off until she turns them on**: no customer sees them, and no order earns any.

## What the customer gets

- **1 point for every RM1 paid**, added when the order is **collected**. Whole cakes, custom cakes and pop-up slices all count. It is worked out on what's actually paid, after any points used.
- **A point is 5 sen off** a later whole-cake order, chosen at checkout. Points are always shown with what they're worth in ringgit.
- **Earning needs no sign-in:** points go to the order's email. **Using them does**, and only on an order with the account's own email, since anyone can type someone else's.
- **They last 12 months from the last time any were earned or used**, so an order keeps all of them going. A checkout that is never paid for doesn't.
- **A late payment can leave someone short.** A checkout that runs out gives its points back. If they are spent elsewhere and the first one is then paid after all, both orders keep their discount, and Marina's email and alert say how many points were missing. The next points they earn make it up.
- Custom quotes and pop-up slices earn points but can't be paid for with them. Marina can lower a quote and take the points off on the customer's page.

A point's worth is fixed in code (`POINT_SEN` in `site/js/shop/points.js`), so nobody's points ever lose value. To give more or less, change how fast they're earned.

## What Marina sets

| Rule                       | Default        | Notes                                                                                                                                                                |
| -------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Points for every RM10 paid | 10             | 10 gives back 5%, and each point more or less is half a percent                                                                                                      |
| Months until they run out  | 12             | 0 is never. Someone who orders a cake once a year can just miss 12, so the live site is set to 18                                                                    |
| Most of an order, in %     | 50             | At most 90, so there is always something to pay through CHIP                                                                                                         |
| Smallest order to use on   | None           |                                                                                                                                                                      |
| Double points              | Birthday month | On collection days, to fill quiet ones, on chosen cakes, or on cakes collected in the customer's birthday month. Never more than double. Pop-ups earn the plain rate |

A birthday counts once it has been saved in the account for 30 days (a year, if it replaces one in another month), and only on an order placed signed in, or a custom quote: typing someone's email mustn't show when their birthday is.

An order keeps the points it was promised when it was placed (`orders.points_earn`), whatever the rules say by the time it's collected. Turning points off stops new earning and using, and hides them. Balances stay, and still run out in time.

On a customer's page she sees the balance and history, and can add points or take them off with a reason. The customer sees the change, not the reason. Nobody can be left with fewer than none.

The **Points** page also shows how many customers came back, what returning customers spent in the last 12 months, what the points cost, and who hasn't ordered in 6 months.

## Keeping it right

`points_ledger` (`postgres/0006_points.sql`) has one row for every change, and is only ever added to. A balance is the sum of a person's rows, by the same `emailKey` as their account.

Orders write their own rows through a database trigger, `settle_points()`, because an order changes in many places: the admin, the door of a pop-up, the cron, CHIP, a refund. Each time one changes, the trigger works out what the order should have earned and spent by now and writes the difference:

| The order                                   | Earned   | Points used on it                                                   |
| ------------------------------------------- | -------- | ------------------------------------------------------------------- |
| Unpaid, paid, baking or ready               | None yet | Taken, from the moment checkout opens                               |
| Collected                                   | All      | Taken                                                               |
| Expired, or cancelled without being paid    | None     | Given back                                                          |
| Cancelled after paying, refund not made yet | None     | Taken                                                               |
| Refunded                                    | None     | Given back in the same share as the money, or all if marked by hand |
| Closed without a refund, or not collected   | None     | Taken                                                               |

So a repeated tap writes nothing, and an undone hand-over takes its points back. If they were already used, the balance goes below zero and shows as none until later points fill it.

Checkout takes the points in the same statement that takes the day (`insertOrderIfRoom`), so two checkouts can't use the same ones. The order's total is what's left to pay: that is what CHIP charges, what can be refunded and what sales count. CHIP is given one line at that total, so the two can't differ.

The cron takes away balances that have run out (`expirePoints`).

## Code

| Where                                                      | What                                                                    |
| ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| `site/js/shop/points.js`                                   | What an order earns and can use, the same in the browser and the Worker |
| `worker/domain/settings.js`                                | The rules, their defaults and their limits                              |
| `worker/db/points.js`                                      | Balances, history, adjustments, running out and the page's figures      |
| `worker/orders/routes.js`                                  | Checking the points a checkout asks to use                              |
| `worker/admin/points.js`, `changePoints` in `customers.js` | The admin's page and adjustments                                        |
| `tests/points.test.js`                                     | Every row of the table above, checkout and the admin                    |
