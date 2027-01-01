# The admin app

The admin at `/admin` is a React app built on [TanStack Start](https://tanstack.com/start). The same Worker that serves the shop renders it on the server, and the browser hydrates it. The shop and the info pages are unchanged: plain HTML, CSS and JavaScript in `site/`.

The admin needs JavaScript. Only the sign-in, confirm and sign-out forms work without it, because they post straight to the Worker.

## How a request flows

1. `worker/guard.js` screens every request: host, methods, rate limits, body caps, security headers.
2. `worker/admin/app.js` is the admin's gate. It handles the sign-in posts itself (`/admin/login`, `/admin/auth`, `/admin/logout`), so their rate limits stay keyed by path. Every other `/admin` request needs a session:
   - Without one, a page redirects to `/admin/login`. A server function call gets a 401 whose body is a redirect in Start's own format, so the app loads the sign-in page; it also remembers the page she was on, from the Referer, to land her back there.
   - With one, the request goes to Start with a request context: `{ nonce, admin, env, deps, waitUntil, ahead }`. The door's JSON endpoints and the waitlist's CSV export are answered here instead, because they aren't React screens.
3. Start renders the route, or runs the server function, and the gate puts a CSP on the response that allows only scripts carrying this response's nonce. The router puts that nonce on every script Start writes (`app/router.tsx`).

Checking the session costs a trip to the database, and every request makes one, each server function call included. So each isolate keeps the sessions it has read for a minute (`SESSION_RECHECK_MS` in `worker/admin/auth.js`). Signing out forgets the session in the isolate that handles it at once; another isolate that read it in the last minute may still show pages until its minute is up. Anything that changes something reads the session from the database every time, so a signed-out device can't. **Sign out on every device**, at the foot of Settings, deletes all of her sessions, once she says yes. An address taken off `ADMIN_EMAILS` loses its sessions the next time one is used, so putting it back later means signing in again.

Server functions are served under `/admin/_fn/…`, behind the same gate. They read the request context as `context`, and `signedIn(context)` (`app/server/session.ts`) refuses to run without an admin.

## Where things live

| Path                                                          | What it is                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `worker/admin/*.js`, `worker/popups/{admin,priority,door}.js` | Each section's **loaders** (data for a screen) and **actions** (what a form does). Plain JS with JSDoc types, no markup, so `node --test` runs them against a real Postgres database (`tests/support/admin.js`).                                                               |
| `worker/admin/shared/`                                        | What a section's screens and its loaders and actions both use: labels, and its form's rules. It goes to the browser, so nothing here reads the database; `tests/architecture.test.js` checks.                                                                                  |
| `app/server/<section>.ts`                                     | One `createServerFn` per loader (GET) and per action (POST). Each is a thin call into the section module.                                                                                                                                                                      |
| `app/routes/`                                                 | File-based routes. `__root.tsx` is the document; `login.tsx` and `auth.tsx` are the sign-in pages; `_shell.tsx` is the signed-in frame (nav and sign-out) and everything under `_shell/` is a screen inside it.                                                                |
| `app/components/`                                             | Shared pieces: `forms.tsx` (ActionForm, Field, MoneyInput), `Page.tsx` (flash messages, titles, error and not-found pages), `list.tsx` (SearchBox, Matching, Pager, and her place in a list), `ui.tsx` (Pill, Contact, A, Help), `Icon.tsx`, and one file per section's parts. |
| `app/lib/*.js`                                                | Browser-side logic with no React in it, such as the door's offline queue, kept as JSDoc-typed JS so tests can import it.                                                                                                                                                       |
| `site/admin.css`                                              | The admin's stylesheet, on the shop's design tokens (`site/tokens.css`). See **Look and layout** below.                                                                                                                                                                        |

## Conventions

**Look and layout**: a screen is built from the same few parts, so a new one should need no new CSS.

- `.room` is a block of the shop's colour at the top of a screen, once: yellow for the Dashboard, pink (`.is-blush`) for a pop-up. A screen that is mostly a list, such as the waitlist, has a plain `.page-head`, so the list starts near the top. `.figures` are the big numbers inside it, and in the Dashboard's section on the next pop-up.
- `.split` is a main column (`.split-main`) with a narrower one beside it (`.split-side`) from 1100px. On a phone they stack in the order they are written, so put first what she needs first. The Dashboard puts the day's orders first there, under a line that counts what is in **Action required**; an order says its cake and plaque in a line above the button that acts on them (`.order-gist`).
- `.card` is a section under a hairline; `.panel` is a filled box in the side column. `.panel.is-next` is yellow and holds the one next step.
- `.rows` is a list of things to open. Add `.table` and a `--lanes` rule to make each row one line on a wide screen.
- `.pill` says where something stands, in the colours of `TONE`. Show one only when it isn't what the list already implies: Upcoming leaves out "Confirmed", Past leaves out "Collected". Give a screen one `.btn.primary`, and label buttons with what they do ("Mark as ready"), not with a status.
- Say each thing once, and only if she needs it to act. Facts on one line are separated by space (`.spaced`), not by dots or bars, and icons come from `Icon.tsx`, not from characters such as ★ or ↑.
- A long list has one `SearchBox`, and a `Pager` above it and below it. The pager goes one page either way, to the first and to the last, and the page number is a picker of every page; where the total isn't known it only goes either way. A search runs on Enter, sits in the page's address and looks through everything, so its results replace the tabs. One that finds more than it shows says so. The Orders search also finds a pop-up pass by its number, and leads to it in its pop-up. The cross in the box clears it. Tabs are `<A stay>`, so tapping one changes the list and leaves the page where it is.
- A refused form says one complaint beside its field, and nowhere else. Several are listed at the top, each a link to its field (`FormAlert`). A second form on a page with the same fields needs `ids`, so labels and links reach its own.
- On a phone, a page that is one long form with its own way back (a new pop-up, a cake) puts its Save bar where the bottom bar was. Settings keeps both.
- Who can pre-order a pop-up when is `WhoWhen` (`app/components/early.tsx`), the steps on a line with those happening now marked **Now**, the same on the pop-up, the waitlist and the priority list.
- How full something is gets a `Meter` (`ui.tsx`): a flavour's slices, a day's cakes, emails sent. Always write the number beside it, because a screen reader skips the bar. Raspberry is sold or done, yellow is held or unpaid, dark is sold at the table.
- `headingOf()` writes a title for the display font, which has no "№".
- A field has a label. `hint` is for a live fact or a consequence ("3 cakes booked"), and always shows. `help` is for an explanation, and waits behind the question mark beside the label (`Help` in `ui.tsx`). A section's explanation waits beside its heading the same way (`.with-help`), so no screen opens with a paragraph. What a button is about to do belongs in its `data-confirm`.
- Every row that opens has the chevron, on a wide screen too, and so does every `<details>`.
- Colours, text sizes and corners come from the tokens. After changing `admin.css`, run `node tools/asset-version.mjs`.

The sidebar's groups, set apart by space, are `NAV_GROUPS` in `worker/admin/shared/ui.js`.

**Loaders** take the signed-in admin and return plain data: `loadOrder(c, id)`. Anything the screen needs that depends on data, such as the nav section an order page lights up, comes back in that data (`section: "today"`).

**Actions** take the admin and the submitted form, and answer with an `ActionResult`:

- `{ to: "/admin/orders/BIC-ABC234?m=moved" }`: where to go next. `?m=` names one of the messages in `FLASH` (`worker/admin/shared/ui.js`), so a link can't make the admin say anything else.
- `{ error, field? }`: what was wrong with the form. It stays on screen beside the named field, with what she typed.

An id an action works on comes from a hidden field, not from the URL. `ActionForm` sends the `hidden` fields with the form, and the pressed button's own `name`/`value` too. After a rejected form it focuses the field the error names (`#f-<field>`). A form with something typed and not saved asks before she leaves, and any other form's action on the page asks first too. While an action is on its way, saving a note first included, a second tap does nothing. `guard={false}` turns that off, for a form with nothing to lose or its own guard. An internal note saves itself instead of asking (`useSaveOnLeave`). A screen that opens another record of its own kind (`/waitlist/$id` to a friend's page, or only `?w=` changing) isn't drawn afresh, so a form there needs the record's id as its `key`, or it keeps the last one's typing. `noValidate` leaves checking to the server, which lists every problem at once.

A loader that finds nothing returns `null`, and its server function throws `notFound()`. The page then says so inside the frame, with a button to the section's list; `app/routes/_shell/$.tsx` does the same for an address no screen has. One that belongs at another address returns `{ to }` or `{ redirect }`, and its server function throws `redirect()`.

**Server functions** must be written out at the top level of a module, one `createServerFn(...)` call each: Start's compiler finds them by their shape, so a helper that builds them won't compile. Actions validate their input with `formInput`. Loaders that take arguments validate a small object, such as `.validator((d: { id: string }) => d)`.

**Query strings** are plain words: the router is set up not to read them as JSON (`?page=2` stays `"2"`). Read them with `useQuery()`.

**Links**: use `<Link to="/orders/$id" params={{ id }}>` when the route is known while writing the code, and `<A href={…}>` for an address a loader built. A breadcrumb or "Back to" link to a parent page needs `activeOptions={{ exact: true }}`, or the router marks it `aria-current="page"` on every page below it. Both start loading the page they lead to when a finger lands on them, the pointer rests on them or they take focus, and the nav's sections load in the background once the frame is up, so most taps find their page already there.

**Coming back to a list**: a list of people gives `usePlace` its address and its rows, and each row a `rowId`. Their page has `BackToList`, or `usePlaceOf` to do more with it. Going back, by that link or the browser's own Back, then returns to the same page, filter and search, with the person she opened in view and marked (`.is-last`). If they have left the list, she lands on whoever came next. The place is kept in the tab (`app/lib/place.js`). On the waitlist the arrows beside that link go to the previous and next person over all the list's pages (`loadWaitlistOrder`), and Back from there leads to the list, at the last of them. An action on a page takes that page's place in the history, so Back never shows it as it was before.

**Speed**: nearly all of a screen's time is trips to the database, each a few to a few dozen milliseconds from the edge, and every trip a loader waits on before starting the next adds that again. A loader reads everything it needs at once, by the id it was given, rather than reading a record first and then what hangs off it; see `loadPopup` and `loadToday`. The first page of a visit also waits for her session to be read, so the gate starts Today's reads and the nav's counts itself and hands them over as `context.ahead`: alongside that check when this isolate already knows the session, and straight after it otherwise, because anyone can send a made-up cookie; it also gets a freshly started Worker ready to draw in the meantime (`warmUp`). The app still runs only once the session is confirmed. After an action, `ActionForm` reloads the page in one go and shows the message with the fresh page (`land` in `app/components/forms.tsx`).

**Saving as she types**: a draft pop-up and a hidden cake save themselves (`useAutosave`, over `app/lib/autosave.js`); what customers can already see saves only when she says. Each save carries `base`, the version she was editing, and one over a newer version is refused. A save whose answer was lost isn't a newer version: a pop-up remembers which open editor saved it last (`savedBy`), and a cake's form also sends the versions it never heard back about. Settings send `base` too, and a save that says what is already stored passes. Typing not stored yet is kept on the device (`app/lib/kept.js`).

**An answer that never comes**: "That didn't go through" can mean the server did it and the reply was lost, so pressing again must be safe. An action that adds or sends something names it: inviting from the waitlist sends the people the page named rather than "the next 10", and adding to the priority list sends an id the form made.

**Coming back**: Today, Orders, the Calendar, pop-ups and the waitlist refetch when she returns after a minute away (`useRefetchOnReturn` in `app/routes/_shell.tsx`), unless she is typing, has people ticked or is in door mode.

**Previews** (`app/components/preview.tsx`) are drawn in the browser by the functions that draw the public pages, through `app/lib/preview.js`, inside a frame that runs no scripts.

**Undo and the customer's email**: marking an order ready or collected holds its email for 20 seconds (`EMAIL_HOLD_MS` in `worker/result.js`), and an undo in that time stops it. The command passes the email to `act.hold`, which looks at the order again before sending. After an undo, the message says whether the customer had already been emailed. If the Worker stops while it waits, for a deploy or a crash, the next cron run sends it (`sendHeldEmails`). The wait can't be much longer: Cloudflare ends a request's leftover work 30 seconds after the reply.

**Asking first**: a one-tap question is `data-confirm` on the button, shown in the app's own dialog (`ask` in `app/lib/ask.js`). The browser's `confirm` isn't used, and the linter refuses it: a phone can stop showing it, which then answers no by itself. A form whose question depends on what she typed has the action answer with the question on `CONFIRM_FIELD`, and shows it with `ConfirmAlert`: moving an order to a full or closed day, and every quote, with its price, day and time. Her yes covers only what she was asked about.

**Refunds** on a cancelled cake start at what the refund policy gives back (`refundByPolicy` in `worker/domain/order.js`), from the day it was cancelled. She can change the amount, because the policy promises all of it when she is the one cancelling. `REFUND_TIERS` repeats the tiers on `site/refunds/index.html`, and a test fails when they differ. The amount sent is in the order's history, after her name.

**Customers** have no table. `worker/db/customers.js` puts a person together from every record with the same `email_key`, their account included. What they saved in their account, or Marina put right, comes first. A shared phone is pointed out, never merged. Anyone can type someone else's email into a form, so otherwise the name and phone shown come from records that were paid for, confirmed by email or written down by Marina, and another number given with the email is listed as not confirmed. A person's address is the id of any of their records, so no email or phone ends up in a link. The account on their page is in [accounts.md](accounts.md), "What Marina sees".

**New routes**: while `npm run dev` runs, the route generator rewrites `app/routeTree.gen.ts` and fills an empty new route file with a placeholder. Write the file's content in one go, then check it wasn't replaced.

**Dashboard and pop-ups**: the next published pop-up has its own section on the Dashboard until its day, when it moves into the day's list with **Check-in**. The section has the waitlist's numbers until slices can be ordered, then the slices', and the dates still to come (`worker/domain/launch.js`). It leads the page on a day with nothing to hand over, and sits below the day's cakes otherwise. When the waitlist says to invite people, that is under **Action required**, with the numbers the waitlist page and the morning digest use (`invitesToMake`).

**Crashes**: an error nothing else catches in the browser goes to `POST /admin/crash` (`app/lib/crash-watch.js`), which logs `browser_error` and tells Marina on Telegram. It sends the error's name, the code locations and the page's address, never the message or the query string. Without signal, the last one is kept on the device and sent later.

**Types**: TypeScript in `app/`, JSDoc in `worker/`. Import worker types with `import type`. No `any` in any spelling, no `as unknown as`, and no `@ts-ignore`.

## Wording

Use the terms people know from other software, in the admin and on the customer pages. Brand copy (the home page, the story, cake descriptions, emails) keeps Marina's voice; labels, buttons, statuses, hints, errors and confirmations don't.

- Labels are short noun phrases ("Internal note", "Daily capacity (cakes)"). Buttons are a verb and what it acts on ("Send quote", "Mark as refunded").
- Messages say what happened, then what to do: "Connection failed. Check your connection and try again."
- No "we", no "straight away", "sort out" or "let them know", and no asides. Name the person by role ("the customer") or not at all.
- A confirmation names the action and its effect: "Revoke the invitation? The link will no longer grant early access."
- One word for one thing:

| Use                         | Not                                       |
| --------------------------- | ----------------------------------------- |
| Dashboard                   | Today                                     |
| Action required             | To sort out                               |
| Confirmed, Expired, No-show | To bake, Not paid in time, Didn't collect |
| Mark as collected           | Hand over                                 |
| Check-in, pass list         | Door mode, guest list                     |
| Refund due                  | Refund owed                               |
| Exclude, Restore            | Not this time, Bring back                 |
| Revoke                      | Take back                                 |
| Walk-in reserve, reserved   | Keep for walk-ins, kept                   |
| Publish, Hide               | Put on the menu, Take off the menu        |
| Cart                        | Box                                       |
| Select, Enter               | Pick, Add your, Type                      |

## Running it

```sh
npm run dev                    # http://localhost:4173/admin
node tools/admin-seed.mjs      # sample orders, requests and pop-ups, while npm run dev is running
```

Sign in with an address listed in `ADMIN_EMAILS` in `.dev.vars`. In development, emails aren't sent; the sign-in link prints in the dev server's output.

`npm run build` makes the production build: the Worker, and the browser bundles in `/admin-assets/`, which are cached for a year because their names carry a hash of their content. `admin.css` is too, by its `?v=`. While a release spreads, a new page can ask for a file the last release answers for; `staticFile` in `worker/index.js` sees that a bundle isn't there, or that the stylesheet's hash is another's, and has the browser not keep it.

`npm run check` runs lint, the type checks (Worker, admin app, site scripts) and the tests. The tests run the loaders and actions directly. Nothing checks the React screens automatically, so try a changed screen in the browser.
