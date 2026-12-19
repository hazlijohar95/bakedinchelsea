# Baked in Chelsea

The website for Baked in Chelsea, Marina Malek's cake label in Kuala Lumpur. It is live at <https://bakedinchelsea.com>.

The public site is plain HTML, CSS and JavaScript modules, with no framework. Everything in `site/` is deployed as it is. The shop admin at `/admin` is a React app built with [TanStack Start](https://tanstack.com/start), rendered by the same Worker. [docs/admin-app.md](docs/admin-app.md) explains how it fits together.

## Update the site

Almost every change happens in [`site/content.js`](site/content.js): pop-ups, cake photos, press and the social links. Empty strings hide what they belong to. Contact details live on [`site/contact/index.html`](site/contact/index.html).

The footer is the same on every page. The shop renders it in `worker/shop/layout.js` from `SITE.links`. The static pages repeat it in their HTML, and `npm test` fails if any footer's links drift from the shop's.

After an edit, run the checks, then deploy:

```bash
npm run check
npm run deploy
```

`npm run deploy` runs the checks again first, so a broken date or a missing photo never goes live.

### Add a pop-up

Pop-ups are managed in the admin under **Pop-ups**: create a draft, preview it, then publish. A published pop-up shows on the home page and gets its own page at `/popups/<id>`, where people pre-order slices and get a pass. On the day, open **Door** on the pop-up to scan passes and count walk-ins. How it all works, and the rules behind it, are in [docs/popups.md](docs/popups.md).

### Run a waitlist

The waitlist for the next drop is at `/waitlist`, managed in the admin under **Waitlist**: set when it opens and closes and which pop-up it invites to in **Settings**, read who joined, ranked, shortlist people, and invite them. An invitation is early access to that pop-up, bought through its ordinary checkout. How it works is in [docs/waitlist.md](docs/waitlist.md).

### Add a cake photo

The "Cakes" section on the home page is a lookbook of finished, retouched photos. Each one links to its cake in the shop. Phone snapshots don't go here.

Each photo is portrait, 4:5, and needs a large and a small WebP in `site/assets/img/`, with a name that ends in `_editorial`. From a retouched original, run:

```bash
magick photo.jpg -auto-orient -resize "1600x2000^" -gravity center -extent 1600x2000 -strip -quality 82 site/assets/img/NAME_editorial.webp
```

```bash
magick photo.jpg -auto-orient -resize "640x800^" -gravity center -extent 640x800 -strip -quality 76 site/assets/img/NAME_editorial_s.webp
```

Then list the new files for the admin's photo picker:

```bash
node tools/photo-stems.mjs
```

`npm run check` fails until the picker's list matches `site/assets/img/`.

Then add an entry to `CAKES`:

```js
{ image: "NAME_editorial", name: "Black Forest", line: "Chocolate, cherries, cream", slug: "black-forest" },
```

`line` is a few quiet words under the name. `slug` is the cake's address in the shop, the part after `/shop/`. The checks fail if the slug isn't on the menu.

The layout repeats every six photos. The first of each six is the large frame, so put the strongest photo there.

## Run it locally

```bash
npm install
```

```bash
npm run dev
```

The site opens at <http://127.0.0.1:4173/site/>. To preview the page at another moment, add `?now=` with an ISO time, for example `?now=2026-12-05T16:00:00%2B08:00`.

The admin is at <http://localhost:4173/admin>. Sign in with an address listed in `ADMIN_EMAILS` in `.dev.vars` (copy `.dev.vars.example`); in development the sign-in link prints in the dev server's output instead of being emailed. `node tools/admin-seed.mjs` fills the local database with sample orders, requests and pop-ups.

## Project layout

| Path                       | Contents                                                                       |
| -------------------------- | ------------------------------------------------------------------------------ |
| `site/`                    | The deployed website. `index.html`, `styles.css`, `content.js` and the assets. |
| `site/js/main.js`          | Renders `content.js` into the page and starts the interactive parts.           |
| `site/js/schedule.js`      | Pop-up timing and Malaysia-time formatting. No DOM, fully tested.              |
| `site/js/calendar.js`      | The "Add to calendar" `.ics` file. No DOM, fully tested.                       |
| `site/js/illustrations.js` | Every drawing on the site, including the mascot, as SVG strings.               |
| `site/js/music.js`         | The music-box tune for the story, synthesised with Web Audio.                  |
| `app/`                     | The admin app: React routes, components and server functions (TanStack Start). |
| `worker/`                  | The Worker: shop, checkout, orders, emails, and the admin's data and actions.  |
| `tests/`                   | `node:test` suites, including one that validates `content.js`.                 |
| `tools/`                   | The local server, the share-image card and an illustration preview page.       |
| `cloudflare.config.ts`     | Cloudflare account, Worker name and domains.                                   |
| `originals/`               | Full-size source photos. Git ignores this folder, so it never deploys.         |

## Checks

`npm run check` runs three things:

- **Lint and format.** Biome, with its recommended rules. Two rules are off. `noImportantStyles` is off because the reduced-motion override and `[hidden]` must win. `noDescendingSpecificity` is off because it flags selectors that target different elements.
- **Types.** TypeScript checks `content.js`, `schedule.js` and `calendar.js` through JSDoc, so a misspelt field in the content fails. It also checks the Worker, the service worker and the admin app in `app/`.
- **Tests.** Pop-up states, time formatting, the calendar file, the real content, and the admin's sign-in and every screen's data and actions.

Run `npm run format` to apply the formatting.

## Deploy

The site runs as an assets-only Cloudflare Worker named `bakedinchelsea`. It serves `bakedinchelsea.com` and `www.bakedinchelsea.com`. Deploys use the [`cf` CLI](https://developers.cloudflare.com/cf/). Sign in once with `cf auth login`. The account and domains live in `cloudflare.config.ts`.

## Logo, icons and share images

The logo, the favicons, the email logo and the share cards are generated, never edited by hand. [`tools/brand/README.md`](tools/brand/README.md) lists the files, the rules for using the logo, and the two commands that rebuild everything.

## Credits

- **Photos:** all cake photos are by Marina Malek.
- **Story:** the story section retells Marina's interview with [Harper's BAZAAR Malaysia](https://harpersbazaar.my/lifestyle/culture/the-sweet-life/) from October 2015, and its one quote is hers.
- **Music:** the tune is an original composition generated in `site/js/music.js`.
