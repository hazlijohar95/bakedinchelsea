# Cake orders: opening soon, open, paused

**Settings** in the admin has one card, **Taking orders**, with three states.

| State            | Whole cakes                                                       | Pop-up slices     | Custom quotes   |
| ---------------- | ----------------------------------------------------------------- | ----------------- | --------------- |
| **Opening soon** | Everything works up to **Pay**, which says orders open soon       | Can be paid for   | Can be paid for |
| **Open**         | Can be paid for                                                   | Can be paid for   | Can be paid for |
| **Paused**       | The menu stays up; cake pages and checkout say ordering is paused | Can't be paid for | Can be paid for |

A shop starts as **opening soon** until Marina taps **Open cake orders**, so a deploy can't start taking money by accident. No deploy is needed to open.

## What the customer sees

Nothing on the menu, cake pages, box or checkout says orders are closed. Pressing Pay with a complete form opens a dialog: orders open soon, nothing has been charged, and their box and details are saved on that device. While the waitlist is open it offers the waitlist; otherwise it offers Instagram, where opening day is announced.

While the website shows **just the pop-up**, whole cakes are put away whatever this card says, so it offers only the pause. See [just-the-pop-up.md](just-the-pop-up.md).

## How it works

- `cakeOrders` (`"soon"` or `"open"`) in the settings, apart from `ordersOpen`, which pauses everything.
- `POST /api/orders` is what refuses, before it prices the box or holds a day. It answers 403 with `soon: true`, and `site/js/shop/checkout.js` opens the dialog in `worker/shop/checkout.js`. An old tab or a script can't get past it.
- Pop-up pre-orders have their own route and don't read `cakeOrders`.
