# Handoff: the installable shop (branch `ordering-pwa`)

The shop at bakedinchelsea.com now installs to a phone's home screen as "Chelsea". It opens on the menu with a tab bar and works offline. My orders keeps the orders placed on the phone. The full guide is `docs/pwa.md`.

## What was built

- **Install.** `site/manifest.webmanifest` sets the name, short name, `start_url /shop?source=pwa`, standalone display and paper theme. It has three shortcuts (Order a cake, Your box, My orders), install-sheet screenshots taken from the real app at 780x1688 and 1280x800, and icons at 192 and 512 in any, maskable and monochrome. There are nine iOS launch screens.
- **Icons.** `tools/pwa-icons.mjs` draws them from the new brand files. `mark.svg` is the regular icon, `icon-maskable.svg` the maskable one (full bleed, already inside the 80% safe zone on ink), `mark-ink.svg` in black the monochrome one, and `mark.svg` on paper the launch screens. `tools/brand/build.py` still owns the Apple touch icon and the favicons. `mark-small.svg` isn't used, because no manifest icon is smaller than 192px.
- **Service worker** (`site/sw.js`, plain JS). Its route table is a pure function, tested path by path.
  - The shell is precached, and menu, cake and info pages are stale-while-revalidate.
  - Photos are cache first, capped at 80.
  - `/api/days` is network first with a 4-second timeout, falling back to a copy marked `x-bic-stale: 1`.
  - Nothing is cached for POST, `/api/orders`, `/api/chip/*`, `/admin*`, `/dev/*`, `/order/*`, `?k=` or `?t=`.
  - A failed navigation gets `/offline`.
  - The version is a content hash stamped by `tools/sw-version.mjs`, and a test fails when it is stale.
  - `sw.js` and the manifest are served `no-cache`.
- **Updates.** A new worker takes over as soon as it installs. Open pages keep their loaded scripts and show "A new version of the shop is ready" with Refresh. Nothing reloads on its own, and the note never shows on `/checkout`.
- **Checkout offline.** Pay turns off when the browser is offline, or when the days came from the saved copy because the network failed or was slow. "Check again" reloads the days in place and waits for the network. Checkout also re-checks when the connection returns or when the worker announces that a late answer has arrived.
- **Installed app.** A tab bar (Menu, Box with count, Orders) sits above the home indicator. Header links are hidden and the page doesn't rubber-band. A cake photo morphs between menu card and cake page through cross-document view transitions. There is no motion with reduced motion on.
- **My orders** (`/orders`) is local to the device. Each order is written at checkout before CHIP, marked "Awaiting payment", and updated when its order page is opened. Expired orders, and unpaid ones whose day has passed, show "Not paid". Cancelled ones show "Cancelled". "Forget this device" clears the list. An open tracker reloads when the app comes back after a minute.
- **Install offer.** It never shows on a first visit while browsing. It appears from the second visit on the home page and menu, or on the order page after payment. Chrome gets its own prompt and iOS Safari an illustrated three-step sheet. "Not now", or closing Chrome's prompt, is remembered. The offer is accessible, with focus kept and Escape closing the sheet.
- **Network banner.** A polite live region says when the shop goes offline and when it is back online.

## How it was verified

- `npm test` (188 tests), `npx biome check .` and `npm run typecheck` pass from `d1b0f7d` on. The typecheck now also checks `sw.js` against the service worker types (`jsconfig.sw.json`).
- The worker's fetch handler is tested against in-memory caches. The tests cover a full cache, a 404 dropping a saved page, no-store and keyed pages never being saved, the stale days fallback, the late-answer announcement and the waiting retry.
- `npx vite build` puts `sw.js`, the manifest, `orders.html`, `offline.html`, the icons and the screenshots in the assets output. Earlier, `vite preview` showed `no-cache` on `sw.js` and the manifest, the CSP with `worker-src` and `manifest-src`, `/offline` 200 and `/offline.html` 307.
- In Chrome through `browse`, on the dev server:
  - First pass: the worker controls the first load, Chrome fires `beforeinstallprompt`, and the menu and offline page work offline with the saved cakes listed. The iOS sheet, Forget this device, the paid-order install card and the cake photo morph all worked.
  - After the merge: an update swapped workers, deleted the old versioned caches, kept `bic-img` and showed the note on the menu. On `/checkout` it swapped silently with no note.
  - Going offline mid-checkout turned Pay off with the notice. Coming back online restored Pay without hiding the form, and focus stayed in the Name field.
  - My orders shows the status pills on a 390px screen.
  - "Check again" with the server down keeps focus on the button. When it succeeds, focus moves to Pay.
- **Not run in a browser**, only covered by unit tests or code reading:
  - the slow-network fallback, the `days-fresh` announcement and checkout's automatic recheck;
  - the `x-bic-wait` retry reaching the network through the worker;
  - the order tracker reloading on return;
  - closing Chrome's install prompt counting as "Not now";
  - a tap on the sheet's padding no longer closing it.
- The standalone layout was checked by adding the class and tab bar by hand, because `browse` can't emulate `display-mode`. Real phones are still needed for the safe-area insets, iOS launch screens, home-screen icon masking and the status bar colour.
- An independent reviewer audited the diff with a vm harness against the real `sw.js`. The confirmed findings are fixed in `60e60fb`, with two exceptions. Remembering opened order links is listed under the decisions below. Saved pages still clear on each update, on purpose, so a saved page never runs against another release's scripts. Photos and the days copy now survive updates.

## Decisions for Marina

- **Privacy notice.** My orders isn't mentioned yet. `[Marina to confirm]` a line such as: "If you order on your phone, the shop remembers your order links on that phone so you can find them again. Use Forget this device on My orders to remove them."
- **Opened orders are remembered too.** Opening any order link with its key saves it to My orders on that phone, so an order emailed to one person and opened on a shared phone appears there. The alternative is to save only at checkout. `[Marina to confirm]` which she wants.
- **Notifications aren't built.** A "your cake is ready" push was a stretch goal. The design is in `docs/pwa.md`. It wasn't built for three reasons. The VAPID secret would block `cf deploy` until it is set. Proving it needs a person to grant permission in a real browser. The "ready to collect" email already covers the moment.
- **The admin isn't installable.** Its sign-in link opens from email in Safari, and an iPhone home-screen app has separate cookies, so she could never sign in inside the app.

## Notes for the coordinator

- **Merges.** I merged `ordering` twice, as you asked: 2ffa386 (the logo) in `467b39b`, then 4feed0f (the admin rebuild) in `d1b0f7d`. 2ffa386 alone fails two tests (`tests/admin.test.js` imports `worker/admin/inbox.js`, and the retention "blanked order" test), because it commits tests for code that only landed in 4feed0f. With 4feed0f merged, everything passes. So `467b39b` and `60e60fb` were committed with those two failures. `45f6a12` also added a third, a screenshot size check, fixed in `5fce701`. Every commit from `d1b0f7d` on passes all three gates.
- **Version skew is narrower, not gone.** A new worker now takes over as soon as it installs, so pages opened after an update get the new release whole. The first view of a network-only page (`/checkout`, `/order/*`) right after a deploy can still pair new HTML with the previous release's cached scripts, until the next navigation. The update note doesn't show on `/checkout`. Versioning script URLs would close it, at the cost of touching every module import.
- **`mark-small.svg` isn't used.** No manifest icon is smaller than 192px, and `build.py` already draws the favicons from it.
- **Pycache files.** `tools/brand/__pycache__/*.pyc` are committed on `ordering`. I left them alone.
- **Home-screen name.** The static pages had `apple-mobile-web-app-title` "Baked in Chelsea" from `ordering`. The PWA head replaces it with "Chelsea" to match the manifest's `short_name`, because the full name is cut off under an iPhone icon.
- **Icon links.** Every static page, `orders.html`, `offline.html` and `shell()` carry the same three links (`favicon.ico`, `favicon.svg`, `/assets/apple-touch-icon.png`). `tools/page-frame.mjs` writes them, and tests in `tests/pages.test.js` and `tests/pwa-client.test.js` keep the copies identical.
- **The page head grew beyond meta tags.** Every customer page's `<head>` now also loads `/app.css` and `/js/app/chrome.js`. The script is render-blocking so the tab bar and the page-transition listener exist before first paint.
- **Edits outside this branch's files.** I kept each to the fewest lines:
  - `worker/shop/layout.js`: the `PWA_HEAD` import and one line.
  - `worker/shop/order.js`: `data-order-*` attributes on the order article.
  - `worker/orders.js`: `orderId` and `orderUrl` in the create response.
  - `worker/shop/checkout.js`: the `#pay-offline` notice.
  - `worker/guard.js` and `site/_headers`: `worker-src` and `manifest-src` in the CSP, and `no-cache` for `sw.js` and the manifest.
  - `site/js/shop/checkout.js`: the offline and stale-days handling, and saving to My orders.
  - The seven static pages: their heads.
  - `jsconfig.json` and `package.json`: the `sw.js` typecheck.

## Commits

| Commit    | What                                                                      |
| --------- | ------------------------------------------------------------------------- |
| `c30056a` | Make the shop an installable, offline-capable PWA                         |
| `0e7b02b` | Add install-sheet screenshots and the PWA guide                           |
| `467b39b` | Merge ordering (2ffa386): build the app icons from the new logo           |
| `60e60fb` | Fix the PWA review's findings                                             |
| `45f6a12` | Give My orders and the offline page the new logo, retake the screenshots  |
| `5fce701` | Encode the install screenshots as plain WebP and read extended WebP sizes |
| `d1b0f7d` | Merge ordering (4feed0f)                                                  |
| `8c70f8d` | Add the PWA handoff                                                       |

The last commit fixes focus after a failed "Check again", marks unpaid past orders "Not paid", and corrects this file.
