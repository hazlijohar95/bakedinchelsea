# The installable app

bakedinchelsea.com installs to a phone's home screen as "Chelsea". Installed, it opens on the menu with a tab bar, browses offline, and keeps a list of the orders placed on that phone. This page covers how it works and what to do when you change it.

## Files

| Path                                    | What it does                                                                                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `site/manifest.webmanifest`             | Name, colours, icons, shortcuts (Menu, Box, My orders) and the install-sheet screenshots.                                                                                                        |
| `site/sw.js`                            | The service worker. `routeFor()` at the top decides what happens to every request.                                                                                                               |
| `site/js/app/head.js`                   | The lines every customer page carries in its `<head>`: manifest, Apple tags, launch screens, `app.css` and `chrome.js`.                                                                          |
| `site/js/app/chrome.js`                 | Runs before first paint. Marks the installed app, draws its tab bar, names the cake photo for page transitions, and keeps Chrome's install prompt.                                               |
| `site/js/app/app.js`                    | Loads after first paint. Registers the worker, shows the update note (never on checkout, the waitlist or a pass) and the offline note, offers the install, and ties the order page to My orders. |
| `site/js/app/orders.js`                 | My orders storage. Pure functions plus a localStorage wrapper that never throws.                                                                                                                 |
| `site/js/app/install.js`                | When to offer the install, and on which platform. Pure.                                                                                                                                          |
| `site/js/app/ui.js`                     | The note dock along the bottom and the bottom sheet.                                                                                                                                             |
| `site/app.css`                          | Styles for all of the above, and the `@view-transition` rule.                                                                                                                                    |
| `site/orders.html`, `site/offline.html` | My orders (`/orders`) and the offline fallback (`/offline`). `site/404.html` is the page for an address that doesn't exist.                                                                      |
| `tools/pwa-icons.mjs`                   | Draws the manifest icons and iOS launch screens from the brand SVGs.                                                                                                                             |
| `tools/page-frame.mjs`                  | Writes `head.js`'s lines and the shop's icon links, font links, header and footer into the static pages.                                                                                         |
| `tools/sw-version.mjs`                  | Stamps the service worker's version.                                                                                                                                                             |

## When you change something

- **Any CSS or JS file a page loads, `orders.html` or `offline.html`.** Run `node tools/sw-version.mjs`. `npm test` fails until you do, and the failure prints the command. The version is a hash of `sw.js` and every precached file. A new version makes phones install the new worker, which takes over at once. Pages already open keep the scripts they loaded and show "A new version of the shop is ready" with a Refresh button. Nothing reloads on its own, and the note never appears on `/checkout`. The next page opened gets the new release whole.
- **A new script or stylesheet on a page.** Add it to `PRECACHE` in `sw.js`. A test fails if a page, or a module one imports, loads a file the precache lacks.
- **`head.js`, or the header, footer, icon or font links in `worker/shop/layout.js`.** Run `node tools/page-frame.mjs`. A test checks that the shop's `shell()` and all the static pages carry the same lines and the same icon links.
- **`sw.js`.** `npm run typecheck` checks it on its own, against the service worker types (`jsconfig.sw.json`).
- **The logo.** Rebuild the brand files with `tools/brand/build.py` (see `tools/brand/README.md`), then run `node tools/pwa-icons.mjs` (needs `rsvg-convert`, from `brew install librsvg`). It draws the manifest icons and the launch screens from `site/assets/brand/`: `mark.svg` as the regular icon, `icon-maskable.svg` full bleed as the maskable icon, `mark-ink.svg` in black as the monochrome icon, and `mark.svg` centred on paper for the launch screens. `build.py` writes the Apple touch icon and the favicons itself. Flags (`--mark`, `--maskable`, `--monochrome`) take other source files.
- **The install-sheet screenshots** in `site/assets/screenshots/` are 780x1688 and 1280x800 WebP captures of the real menu and a cake page. Retake them after a visible redesign. A test checks that the sizes match the manifest.

## What the service worker does

`routeFor(request, origin)` returns a strategy and a cache key. `tests/pwa-sw.test.js` checks it path by path.

| Requests                                                                                                                                                   | Strategy                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anything other than GET, and anything on another origin (Google Fonts, Turnstile, CHIP)                                                                    | Not intercepted                                                                                                                                                                                                                                    |
| Any URL with `?k=` or `?t=`, whatever the path                                                                                                             | Network only                                                                                                                                                                                                                                       |
| `PRECACHE`: the stylesheets, every shop and info page module, the favicon, the logo, the home page's drawings, `/orders` (its offline copy) and `/offline` | Cache first, from the copy saved at install                                                                                                                                                                                                        |
| `/`, `/orders`, `/shop`, `/shop?c=<collection>`, `/shop/<slug>`, the six info pages                                                                        | Network first with a 3-second timeout, because what the website shows can change ([just-the-pop-up.md](just-the-pop-up.md)). Offline, slow or a server error: the saved copy. `?source=` is ignored. Any other query parameter means network only. |
| `/assets/img/*.webp`                                                                                                                                       | Cache first, at most 80 photos, oldest dropped first                                                                                                                                                                                               |
| `GET /api/days`                                                                                                                                            | Network first with a 4-second timeout. If that fails or times out, the last copy, with `x-bic-stale: 1`                                                                                                                                            |
| `/admin*`, `/admin-assets/*`, `/assets/fonts/*`                                                                                                            | Pages: network only, and a failed one shows a short admin note, not the shop's `/offline`. Everything else: not intercepted                                                                                                                        |
| Everything else, including `/order/*`, `/dev/*`, `/api/orders`, `/api/chip/*`, `/checkout` and `/custom`                                                   | Network only. A failed page load shows `/offline`.                                                                                                                                                                                                 |

Two more rules sit under the table. A page or photo is stored only if it is a complete same-origin 200 without `no-store` or `private` in `Cache-Control`. That keeps out order pages and admin pages even if a route were wrong. `/api/days` is the one exception: the server sends it `no-store` so browsers never reuse it, and the worker keeps one copy only to show offline, never to pay against. A page that now answers 404 or 410, or redirects, is dropped from the saved pages, so a cake taken off the menu stops opening offline. A page reached through a redirect is never saved. A full or blocked cache only costs the copy, never the response. `/checkout` and `/custom` send `no-store`, so they are network only. They hold no personal data, but there's nothing useful to show offline beyond the offline page.

The shell and the saved pages carry the version in their cache names, and activation deletes older ones, so a saved page never runs against scripts from another release. Photos (`bic-img`) and the days copy (`bic-api`) don't depend on the scripts and survive updates. Install asks for each file as `?release=<version>`, because just after a deploy Cloudflare can still answer the plain address with the last release's file. Install also saves `/` and `/shop`, so the installed app opens offline on its first launch. Navigation preload is on.

**Fonts aren't cached.** They come from Google Fonts, the site serves none itself, and the worker leaves other origins alone. Offline, a page uses the browser's own cache of the fonts if it has one, and Georgia and the system sans otherwise.

## Checkout offline

Checkout never lets someone pay against old availability. Pay turns off when the browser goes offline ("You're offline"), or when `/api/days` came from the worker's saved copy because the network failed or took more than 4 seconds ("Can't reach the shop"). A note explains why and offers "Check again", which reloads the days in place, without hiding the form, and waits for the network however long it takes (the `x-bic-wait: 1` header). Checkout also asks again on its own when the connection comes back, or when the worker announces that a slow answer has arrived (`days-fresh`). Pay turns back on as soon as a fresh copy loads. The server re-checks capacity on every order anyway.

## My orders

`/orders` lists the orders placed or opened on this device, newest collection day first. Each entry holds the order id, its tracker link with the access key, the collection date, a one-line summary such as "2 × Black Forest", and the order's status as last seen on this device. Nothing else is stored, and nothing leaves the device. Pop-up passes and receipts are in the customer's account instead ([accounts.md](accounts.md)), which the menu and footer link to.

- Checkout writes the entry when the order is created, before the customer goes to CHIP, marked "Awaiting payment". This matters on iPhone, where an installed app keeps its own storage apart from Safari's. Opening the order page updates the status. An unpaid order that expired shows "Not paid" and a cancelled one "Cancelled", both under Earlier.
- An order page whose status can still change reloads when the app comes back to the front after more than a minute, because the installed app has no pull-to-refresh.
- Opening an order page with its key writes or refreshes the entry. An order opened from the confirmation email on the same phone shows up too.
- Entries whose collection day is more than 90 days past drop off. The list keeps at most 20.
- "Forget this device" clears the list and everything else about the customer in the browser: saved details, the box, saved passes, the waitlist's thank-you and half-filled forms (`site/js/app/forget.js`). It also shows when only a pass or details are saved. The orders stay booked and the email links still work.

The privacy notice says what the browser keeps and how to remove it.

## The install offer

`installOffer()` in `install.js` decides, and `tests/pwa-client.test.js` covers it.

- Never while browsing on a first visit. A visit is a browsing session. From the second, the menu and home page show a small card in the dock, unless the website shows just the pop-up.
- On the order page after payment, whatever the visit count: "Keep this order on your home screen".
- Never again after "Not now" (closing Chrome's own prompt counts), never once installed, and never inside the installed app. If Chrome offers the install again after the app was removed, the device counts as not installed.
- Chrome and Edge on Android get the browser's own install prompt. Safari on iPhone and iPad gets a sheet with the three steps (Share, Add to Home Screen, Add). Other iOS browsers and in-app browsers such as Instagram's can't install, so they get nothing.

My orders also has an "Add to home screen" button whenever installing is possible. That one ignores "Not now", because the customer asked.

## The installed app

`chrome.js` adds `is-standalone` to `<html>` when the page runs as an installed app. On phones (640px and narrower) that turns on:

- A tab bar with Menu, Box (with the cake count) and Orders, above the home indicator. On shop pages, Box opens the drawer. Elsewhere it goes to checkout. While the website shows just the pop-up, the tabs are Pop-up and Account.
- No header links, since the tab bar does their job.
- No rubber-band scrolling of the whole page.

The status bar takes the paper colour from `theme-color`, and iOS uses `apple-mobile-web-app-status-bar-style: default`. The admin isn't installable. Its sign-in link opens from email in Safari, and an iPhone home-screen app has separate cookies, so Marina would be signed out in the app and could never sign in there.

## Page transitions

Browsers with cross-document view transitions (Chrome and Edge 126+, Safari 18.2+) fade between pages in 200ms. Going between a menu card and its cake page, the cake photo moves and grows between the two positions over 360ms. The header and the tab bar stay still. With reduced motion on, there are no transitions at all. Other browsers just load the next page.

## Web push: designed, not built

A "your cake is ready" notification was in scope as a stretch. I didn't build it in this pass, for three reasons:

1. **Deploying needs a coordinated change.** The VAPID private key has to be a Worker secret. Declaring it with `bindings.secret()` in `cloudflare.config.ts` makes `cf deploy` refuse to run until it's set, the same trap the hardening pass hit with `TURNSTILE_SECRET`. That needs the deploy owner, not just this branch.
2. **It can't be proven end to end here.** The bar is a real notification arriving in Chrome. That needs notification permission granted in a real browser profile, which a person has to click, and a push from the Worker to Google's push service.
3. **The moment is already covered.** The "ready to collect" email goes out on the same status change, and on iPhone push reaches only installed apps on iOS 16.4 or later.

The design, for when it's picked up:

- **Opt-in.** On the order page, once paid and before Ready, a card says "Get a notification when your cake is ready". It shows only where `PushManager` exists and permission isn't denied. In Safari on iPhone outside the installed app, the install card says notifications work once the shop is on the Home Screen (iOS 16.4 or later).
- **Keys.** `VAPID_PUBLIC_KEY` as a text binding, `VAPID_PRIVATE_KEY` as a secret (P-256, generated once), `VAPID_SUBJECT` set to `mailto:` the shop's address. With the public key empty, the card never shows, so the feature ships off.
- **Storage.** A migration in `postgres/` adds `push_subscriptions (order_id TEXT REFERENCES orders(id), endpoint TEXT, p256dh TEXT, auth TEXT, created_at TEXT, PRIMARY KEY (order_id, endpoint))`.
- **Routes.** `worker/push-routes.js`, registered in `worker/index.js`: `GET /api/push/key` returns the public key. `POST /api/push/subscribe` and `/api/push/unsubscribe` take `{ orderId, key, subscription }`. They check the order's access key with `sameSecret`, because the guard has no policy for them and falls back to the 64 KB default. They accept only `https:` endpoints on the browsers' push services (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `web.push.apple.com`, `*.notify.windows.com`), because the Worker will POST to that URL.
- **Sending.** `worker/push.js` encrypts with Web Crypto and no dependencies: ECDH on P-256, HKDF and AES-128-GCM in the `aes128gcm` content coding (RFC 8291), signed with a VAPID ES256 JWT (RFC 8292). A unit test must reproduce RFC 8291's Appendix A example byte for byte before anything ships.
- **Trigger.** One call in `notifyStatus` in `worker/notify.js` when an order becomes `ready`, with the body "Your cake is ready to collect" and the order link. Each subscription is deleted after its send, and also on a 404 or 410 from the push service. The retention job deletes any left when the order's personal data is removed.
- **Worker.** `sw.js` gets `push` (show the notification with the app icon) and `notificationclick` (focus an open tab on the order or open it).

## Testing it yourself

- `npm test` covers the route table, My orders, the install rules, the heads, the icon and screenshot sizes, and the headers.
- In Chrome, open DevTools, then Application. **Manifest** shows the parsed manifest and installability. **Service workers** shows the active worker, and **Offline** there tests the offline behaviour. **Cache storage** shows `bic-*` caches. A browser extension's script runs outside the page's worker, so test fetches from the page itself.
- To see the installed layout without installing, install it from Chrome's address bar and open it from the dock or app list.
- To reset, Application, then Storage, then "Clear site data".
