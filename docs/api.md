# Admin JSON API

The admin's JSON API lives under `/api/v1/admin/`. It runs the same order commands as the HTML admin in `worker/orders/commands.js`, so both enforce the same rules. The code is in `worker/admin/api.js`.

## Sign in

The API uses the admin's session cookie. Sign in at `/admin` in the same browser first. A request without a valid session gets `401` with `code: "unauthorized"`.

Bearer tokens aren't supported yet. While the testing password is on, the `Authorization` header carries the testing password, so a token can't use it. Add token sign-in once the site opens and the lock is gone.

## Requests

- Reads are `GET`. Commands are `POST` with a JSON object body and `content-type: application/json`. Any other body gets `415`.
- A `POST` must come from the site's own origin. Any other origin gets `403`.
- Amounts are in sen, as whole numbers. Dates are `YYYY-MM-DD` in Malaysia time.

## Errors

Every error has the shape `{ "error": "<sentence for a person>", "code": "<code>", "field": "<input name>" }`. `field` is there only when one input is wrong.

| Status | `code`         | Meaning                                                                             |
| ------ | -------------- | ----------------------------------------------------------------------------------- |
| 401    | `unauthorized` | Not signed in.                                                                      |
| 403    | `forbidden`    | The request came from another site.                                                 |
| 404    | `not_found`    | No such order, request or endpoint.                                                 |
| 405    | `method`       | The endpoint exists but takes another method. `Allow` lists the methods it takes.   |
| 409    | `conflict`     | The order is no longer where you saw it, or it can't make that move. Read it again. |
| 415    | `bad_body`     | The body isn't a JSON object sent as `application/json`.                            |
| 422    | `invalid`      | An input is wrong. `field` names it.                                                |
| 502    | `upstream`     | CHIP or email failed. Trying again may work.                                        |

The guard answers some requests before the API sees them: `405` for a method no route takes, and `413` for a body over 64 KB. These answers carry `error` but no `code`.

## Endpoints

| Method | Path                        | Body                                                | Answer                                                                                                                          |
| ------ | --------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/me`                       |                                                     | `{ email }`                                                                                                                     |
| GET    | `/today`                    |                                                     | Today's collections, baking list, inbox and pop-ups.                                                                            |
| GET    | `/orders`                   |                                                     | `{ orders, limit, offset }`. See the filters below.                                                                             |
| GET    | `/orders/{id}`              |                                                     | `{ order }`, including `moves` and `events`. `totalSen` is what they pay, after the `discountSen` their `pointsSpent` took off. |
| POST   | `/orders/{id}/move`         | `{ from, to }`                                      | `{ ok: true }`                                                                                                                  |
| POST   | `/orders/{id}/booking`      | `{ pickupDate, pickupSlot, messages? }`             | `{ ok: true, changed }`                                                                                                         |
| POST   | `/orders/{id}/note`         | `{ note }`                                          | `{ ok: true }`                                                                                                                  |
| POST   | `/orders/{id}/refund`       | `{ amountSen }`                                     | `{ ok: true, pending }`                                                                                                         |
| POST   | `/orders/{id}/keep-payment` | `{}`                                                | `{ ok: true }`                                                                                                                  |
| POST   | `/orders/{id}/refunded`     | `{}`                                                | `{ ok: true }`                                                                                                                  |
| POST   | `/orders/{id}/reinstate`    | `{}`                                                | `{ ok: true }`                                                                                                                  |
| POST   | `/orders/{id}/resend`       | `{ what }`                                          | `{ ok: true }`                                                                                                                  |
| POST   | `/requests/{id}/quote`      | `{ totalSen, pickupDate, pickupSlot, description }` | `201` and `{ ok: true, orderId }`                                                                                               |

### Filters on `GET /orders`

- `q`: search by order number, name, email or phone. Returns up to 50 orders, with `limit: 50` and `offset: 0`, and ignores the other filters.
- `from` and `to`: collection days, inclusive.
- `status`: one or more of `pending_payment`, `paid`, `baking`, `ready`, `collected`, `expired`, `cancelled`, comma-separated.
- `order`: `asc` (default) or `desc` by collection day. Any other value gets `422`.
- `limit` (at most 200) and `offset`.

### Refunding an order

All three settle a cancelled order's refund, once. `refund` sends the money through CHIP, up to what they paid, and `pending` says CHIP is still processing it. `refunded` records a refund already made in the CHIP portal. Both email the customer. `keep-payment` closes the order without a refund and emails nobody.

### Moving an order

`moves` on an order lists the standings it can move to now. Send the standing you saw as `from`. If the order has moved on since, the API answers `409` instead of applying a move meant for an older state. Moving an order to `ready` or `collected` emails the customer 20 seconds later, unless it has moved again by then. A pop-up pass has no moves here. It moves on the pop-up's own pages.

## Not covered yet

Pop-ups and door mode, the menu, settings, the calendar, and declining a request are HTML only for now. Each one joins the API the same way: move its writes into commands that return a `Result` (`worker/result.js`), then add routes in `worker/admin/api.js` that call them.
