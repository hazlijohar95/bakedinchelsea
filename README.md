# Baked in Chelsea

The website for Baked in Chelsea, Marina Malek's cake label in Kuala Lumpur. It is live at <https://bakedinchelsea.com>.

The public site is plain HTML, CSS and JavaScript modules, with no framework. Everything in `site/` is deployed as it is. The shop admin at `/admin` is a React app built with [TanStack Start](https://tanstack.com/start), rendered by the same Worker. [docs/admin-app.md](docs/admin-app.md) explains how it fits together.

## Update the site

The home page's cake photos, press and social links are in [`site/content.js`](site/content.js). Empty strings hide what they belong to. Pop-ups, the menu and prices are managed in the admin. Contact details live on [`site/contact/index.html`](site/contact/index.html).

The footer is the same on every page. The shop renders it in `worker/shop/layout.js` from `SITE.links`. The static pages repeat it in their HTML, and `npm test` fails if any footer's links drift from the shop's.

After an edit, run the checks, then deploy:

```bash
npm run check
npm run deploy
```

`npm run deploy` runs the checks again first, so a broken date or a missing photo never goes live. It also stops if the checkout isn't the latest `main` on GitHub, or if the live database is missing a migration.

### Add a pop-up

Pop-ups are managed in the admin under **Pop-ups**: create a draft, which saves as you type with a live preview beside it, then publish. A published pop-up shows on the home page and gets its own page at `/popups/<id>`, where people pre-order slices and get a pass. While its waitlist is open, the page asks people to join instead. On the day, open **Door** on the pop-up to scan passes and count walk-ins. How it all works, and the rules behind it, are in [docs/popups.md](docs/popups.md).

### Show just the pop-up

In the admin's **Settings**, **Website mode** switches between the full shop and the pop-up only, with no deploy. In pop-up only mode, the home page is its page and the cakes are put away, not deleted. See [docs/just-the-pop-up.md](docs/just-the-pop-up.md).

### Run a waitlist

The waitlist for the next drop is at `/waitlist`, managed in the admin under **Waitlist**: set when it opens and closes and which pop-up it invites to in **Settings**, read who joined, ranked, shortlist people, and invite them. An invitation is early access to that pop-up, bought through its ordinary checkout. How it works is in [docs/waitlist.md](docs/waitlist.md).

Joining also opens the customer's account at `/account`, signed in to with an emailed code: their place, invitation, passes, stamps and receipts. See [docs/accounts.md](docs/accounts.md).

Customers earn points on what they pay and use them on their next cake. Marina turns them on, sets the rules and sees who comes back in the admin under **Points**. See [docs/points.md](docs/points.md).

Everyone who has ordered, asked for a quote or joined a list is under **Customers** in the admin, one page a person.

### Add a cake photo

The home page shows four cakes, and each links to its page in the shop. They use the menu's studio photos: the cake on a plain, warm background, with nothing else in the frame.

Each photo is square and needs a large and a small WebP in `site/assets/img/`, with a name that ends in `_studio`. From a retouched original, run:

```bash
magick photo.jpg -auto-orient -resize "1200x1200^" -gravity center -extent 1200x1200 -strip -quality 82 site/assets/img/NAME_studio.webp
```

```bash
magick photo.jpg -auto-orient -resize "520x520^" -gravity center -extent 520x520 -strip -quality 76 site/assets/img/NAME_studio_s.webp
```

Then list the new files for the admin's photo picker:

```bash
node tools/photo-stems.mjs
```

and make its copy for emails, which some mail apps can't show webp in:

```bash
node tools/email-photos.mjs
```

`npm run check` fails until the picker's list matches `site/assets/img/`, and until every studio photo has its copy.

A pop-up's page shows each flavour's cake by the photo that leads it on the menu. A cake that isn't on the menu, like the Vamp, goes in `OFF_MENU` in `worker/domain/photos.js`.

To put the cake on the home page, swap it for one of the four entries in `CAKES`:

```js
{ image: "NAME_studio", name: "Black Forest", line: "Chocolate, cherries, cream", slug: "black-forest" },
```

`line` is a few quiet words under the name. `slug` is the cake's address in the shop, the part after `/shop/`. The checks fail if the slug isn't on the menu.

### Add a pop-up poster

A pop-up's **Cover** in the admin can be a poster or a photo. The posters are drawn in the Paper file, on the page "Pop-up No. 2 · launch set". They leave out the date and place, because the pop-up's page gives both.

Draw it at 1080 × 1350, export it from Paper as a PNG, then make its two sizes, with a name that starts with `poster_`. Paper exports in Display P3, so the profile keeps the colours right:

```bash
magick poster.png -profile "/System/Library/ColorSync/Profiles/sRGB Profile.icc" -strip -resize 1080x1350 -quality 88 site/assets/img/poster_NAME.webp
```

```bash
magick poster.png -profile "/System/Library/ColorSync/Profiles/sRGB Profile.icc" -strip -resize 432x540 -quality 82 site/assets/img/poster_NAME_s.webp
```

Then add it to `POSTERS` in [`worker/domain/posters.js`](worker/domain/posters.js) with the words on it. `npm test` fails if a poster is listed without its files, or the other way round.

## Run it locally

```bash
npm install
```

```bash
npm run dev
```

The site opens at <http://localhost:4173/>. To preview the page at another moment, add `?now=` with an ISO time, for example `?now=2026-12-05T16:00:00%2B08:00`.

The admin is at <http://localhost:4173/admin>. Sign in with an address listed in `ADMIN_EMAILS` in `.dev.vars` (copy `.dev.vars.example`); in development the sign-in link prints in the dev server's output instead of being emailed. While it runs, `node tools/admin-seed.mjs` fills the local database with sample orders, requests and pop-ups. That database is a Postgres kept in `.cloudflare/postgres`, which `npm run dev` starts and `DATABASE_URL` in `.dev.vars` points at.

## Project layout

| Path                   | Contents                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `site/`                | The deployed website. `index.html`, `styles.css`, `content.js` and the assets.                                     |
| `site/js/main.js`      | Renders `content.js` into the page and starts the interactive parts.                                               |
| `site/js/schedule.js`  | Pop-up timing and Malaysia-time formatting. No DOM, fully tested.                                                  |
| `site/js/calendar.js`  | The "Add to calendar" `.ics` file. No DOM, fully tested.                                                           |
| `site/js/icons.js`     | The line icons, as SVG strings.                                                                                    |
| `site/assets/art/`     | The drawn rooms, cakes and story pictures. Generated by `tools/art/build.mjs`, never edited by hand.               |
| `site/brands/`         | The brand kit page, with its files in `site/assets/brand-kit/`. Generated by `tools/brand/`, never edited by hand. |
| `site/js/music.js`     | The music-box tune for the story, synthesised with Web Audio.                                                      |
| `app/`                 | The admin app: React routes, components and server functions (TanStack Start).                                     |
| `worker/`              | The Worker: shop, checkout, pop-ups, the waitlist, the admin's data and actions, and the timed jobs. See below.    |
| `postgres/`            | The database's migrations, applied in order by `tools/migrate.mjs`.                                                |
| `migrations/`          | The old D1 database's migrations, kept while D1 is the way back. Nothing new goes here.                            |
| `tests/`               | `node:test` suites, including ones that validate `content.js` and the Worker's layers.                             |
| `tools/`               | The local server, and the scripts that draw the logo, art and share cards.                                         |
| `cloudflare.config.ts` | Cloudflare account, Worker name and domains.                                                                       |
| `originals/`           | Full-size source photos. Git ignores this folder, so it never deploys.                                             |

### The Worker

`worker/index.js` sends each request through `guard.js`, then `website.js`, which decides between the whole shop and just the pop-up, then to the first section that answers its path, and runs the timed jobs from the cron. The code is in layers, lowest first. A module imports from its own layer or below, and one section's routes reach another's only through the shop's page shell and drawn scenes in `shop/layout.js` and `shop/scene.js`, and the account's parts in `shop/member.js`. The admin app's server functions in `app/server/` call the loaders and actions in `worker/admin/`, `worker/popups/admin.js` and `worker/waitlist/admin.js`. The admin's screens run in the browser, so what they share with the server is in `worker/admin/shared/` and `worker/domain/`, apart from anything that reads the database or sends email. `tests/architecture.test.js` fails when a module breaks a rule, when a screen can reach the database, payments or email, or when anything outside `worker/db/` runs SQL, `app/server/` included.

| Layer    | Where                                                                                                              | What it holds                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Domain   | `domain/`                                                                                                          | The rules, as plain functions: orders, pop-ups, the waitlist, the menu, money and dates.                 |
| Shared   | `env.js`, `database.js`, `http.js`, `result.js`, `security/log.js`, `security/secrets.js`                          | Bindings, the database client, HTML templating and responses, command results, logs and secrets.         |
| Data     | `db/`                                                                                                              | Every query, one module per group of tables. Nothing else runs SQL.                                      |
| Words    | `admin/shared/`                                                                                                    | What the admin's screens and server both use: labels, messages and the rules of its forms. No queries.   |
| Services | `chip.js`, `guard.js`, `emails/`, `account/session.js`                                                             | Payments, the request gate, customers' sign-in, and the words of every email and alert.                  |
| Notify   | `notify.js`, `popups/notify.js`, `popups/live.js`, `waitlist/notify.js`, `waitlist/rounds.js`, `account/notify.js` | Sending email and Telegram once, a pop-up's live stock, the waitlist's emails and automatic invitations. |
| Commands | `orders/commands.js`, `orders/checkout.js`, `orders/availability.js`                                               | Everything that changes an order, what every checkout shares, and which days are bookable.               |
| Jobs     | `orders/jobs.js`, `popups/schedule.js`, `retention.js`                                                             | What the cron runs: payment checks, reminders, pop-up notices, retention.                                |
| Routes   | `shop/`, `popups/`, `waitlist/`, `account/`, `admin/`, `orders/routes.js`, `security/health.js`                    | Pages, endpoints and the admin's loaders and actions.                                                    |

The admin's sections take the order commands through `admin/routes.js`, so tests can run the admin without CHIP or email.

## Checks

`npm run check` runs three things:

- **Lint and format.** Biome, with its recommended rules. Two rules are off. `noImportantStyles` is off because the reduced-motion override and `[hidden]` must win. `noDescendingSpecificity` is off because it flags selectors that target different elements.
- **Types.** TypeScript checks `content.js`, `schedule.js` and `calendar.js` through JSDoc, so a misspelt field in the content fails. It also checks the Worker, the service worker and the admin app in `app/`. A Worker file is checked only while it starts with `// @ts-check`, and a test fails if one doesn't.
- **Tests.** Pop-up states, time formatting, the calendar file, the real content, the admin's sign-in and every screen's data and actions, and the Worker's layers.

Run `npm run format` to apply the formatting.

## Deploy

The site runs as the Cloudflare Worker `bakedinchelsea`, with the static files in `site/` as its assets, the admin app built into the same Worker, and orders in a Postgres database on Neon, in Singapore. It serves `bakedinchelsea.com` and `www.bakedinchelsea.com`. Deploys use the [`cf` CLI](https://developers.cloudflare.com/cf/). Sign in once with `cf auth login`. The account, domains, bindings and the cron live in `cloudflare.config.ts`, and day-to-day operation is in [docs/operations.md](docs/operations.md). A new file in `postgres/` has to run on the live database before the deploy that needs it: `DATABASE_URL=… node tools/migrate.mjs`. If the site is using a table it changes, it gives up after 5 seconds rather than hold visitors up; run it again.

## Design

The brand and design system is the "Baked in Chelsea" file in Paper. `site/tokens.css` carries its colours, type, spacing, corners and motion under the same names, and every stylesheet reads them from there.

| File                              | What it styles                                                                         |
| --------------------------------- | -------------------------------------------------------------------------------------- |
| `site/tokens.css`                 | The tokens. Shared with the admin.                                                     |
| `site/dark.css`                   | The tokens after dark, for the waitlist, a pop-up and its pass (`dark` in `shell()`).  |
| `site/styles.css`                 | Type, buttons, fields, chips, cards, the header and footer, scenes, and the home page. |
| `site/shop.css`                   | The menu, cake pages, the box, checkout, order pages and custom requests.              |
| `site/popups.css`, `waitlist.css` | The pop-up page and pass; the waitlist.                                                |
| `site/pages.css`, `app.css`       | The information pages; the installed app, My orders and the offline page.              |
| `site/brands.css`                 | The brand kit at `/brands`.                                                            |

A scene is a drawn room with a cake on its table and a headline on its wall. `scene()` in `worker/shop/scene.js` puts one together from the files in `site/assets/art/`. To draw a cake or repaint a room, edit `tools/art/` and run `node tools/art/build.mjs`. A new cake also needs its slug in `DRAWN` (`worker/domain/catalog.js`), its room in `BUILDS` (`worker/domain/rooms.js`) and its email pictures (`node tools/art/email.mjs`).

The header and footer live in `worker/shop/layout.js`. After changing them, run `node tools/page-frame.mjs` to copy them into the static pages.

## Logo, icons and share images

The logo, the favicons, the email logo and the share cards are generated, never edited by hand. [`tools/brand/README.md`](tools/brand/README.md) lists the files, the rules for using the logo, and the commands that rebuild them. The brand kit at `/brands` is made the same way, from the "Brand kit" page of the Paper file.

## Licence

The code is [MIT](LICENSE) and the drawings are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The name, the logo, the cake photos and Marina's story are not licensed: replace them if you build your own shop. [LICENSING.md](LICENSING.md) says which file is which.

## Credits

- **Photos:** all cake photos are by Marina Malek.
- **Story:** the story section retells Marina's interview with [Harper's BAZAAR Malaysia](https://harpersbazaar.my/lifestyle/culture/the-sweet-life/) from October 2015, and its one quote is hers.
- **Music:** the tune is an original composition generated in `site/js/music.js`.
