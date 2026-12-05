# Baked in Chelsea

The website for Baked in Chelsea, Marina Malek's cake label in Kuala Lumpur. It is live at <https://bakedinchelsea.com>.

The site is plain HTML, CSS and JavaScript modules. It has no framework and no build step. Everything in `site/` is deployed as it is.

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

Add an entry to `POPUPS`. Times need the full form with the Malaysia offset:

```js
{
  id: "popup-02",
  title: "Pop-up №2",
  start: "2027-01-09T11:00:00+08:00",
  end: "2027-01-09T14:00:00+08:00",
  venue: "Venue name",
  area: "Area, Kuala Lumpur",
  mapsQuery: "Venue name Area Kuala Lumpur",
  notes: [{ icon: "slice", text: "Slices only" }],
  partners: [],
},
```

The page shows the next pop-up and marks it "Open now" while it runs. Afterwards it moves the pop-up to "Past". With nothing scheduled, the page says so and points to the shop. Icons can be `slice`, `calendar`, `clock`, `pin`, `coffee` or `gelato`.

### Add a cake photo

Each photo needs a large and a small WebP in `site/assets/img/`. From an original JPG, run:

```bash
magick photo.jpg -auto-orient -resize 1200x1200\> -strip -quality 80 site/assets/img/NAME.webp
```

```bash
magick photo.jpg -auto-orient -resize 520x520\> -strip -quality 72 site/assets/img/NAME_s.webp
```

Then add `{ image: "NAME", name: "", price: "" }` to `CAKES`. Every sixth photo, starting with the first, shows large.

## Run it locally

```bash
npm install
```

```bash
npm run dev
```

The site opens at <http://127.0.0.1:4173/site/>. To preview the page at another moment, add `?now=` with an ISO time, for example `?now=2026-12-05T16:00:00%2B08:00`.

## Project layout

| Path                       | Contents                                                                       |
| -------------------------- | ------------------------------------------------------------------------------ |
| `site/`                    | The deployed website. `index.html`, `styles.css`, `content.js` and the assets. |
| `site/js/main.js`          | Renders `content.js` into the page and starts the interactive parts.           |
| `site/js/schedule.js`      | Pop-up timing and Malaysia-time formatting. No DOM, fully tested.              |
| `site/js/calendar.js`      | The "Add to calendar" `.ics` file. No DOM, fully tested.                       |
| `site/js/illustrations.js` | Every drawing on the site, including the mascot, as SVG strings.               |
| `site/js/music.js`         | The music-box tune for the story, synthesised with Web Audio.                  |
| `tests/`                   | `node:test` suites, including one that validates `content.js`.                 |
| `tools/`                   | The local server, the share-image card and an illustration preview page.       |
| `cloudflare.config.ts`     | Cloudflare account, Worker name and domains.                                   |
| `originals/`               | Full-size source photos. Git ignores this folder, so it never deploys.         |

## Checks

`npm run check` runs three things:

- **Lint and format.** Biome, with its recommended rules. Two rules are off. `noImportantStyles` is off because the reduced-motion override and `[hidden]` must win. `noDescendingSpecificity` is off because it flags selectors that target different elements.
- **Types.** TypeScript checks `content.js`, `schedule.js` and `calendar.js` through JSDoc, so a misspelt field in the content fails.
- **Tests.** Pop-up states, time formatting, the calendar file and the real content.

Run `npm run format` to apply the formatting.

## Deploy

The site runs as an assets-only Cloudflare Worker named `bakedinchelsea`. It serves `bakedinchelsea.com` and `www.bakedinchelsea.com`. Deploys use the [`cf` CLI](https://developers.cloudflare.com/cf/). Sign in once with `cf auth login`. The account and domains live in `cloudflare.config.ts`.

## Share image

`site/assets/og.jpg` is the 1200×630 card that link previews show. To change it, edit [`tools/og-card.html`](tools/og-card.html). Open it through `npm run dev` at <http://127.0.0.1:4173/tools/og-card.html>, screenshot the card at 1200×630 and save it as `site/assets/og.jpg`.

## Credits

- **Photos:** all cake photos are by Marina Malek.
- **Story:** the story section retells Marina's interview with [Harper's BAZAAR Malaysia](https://harpersbazaar.my/lifestyle/culture/the-sweet-life/) from October 2015, and its one quote is hers.
- **Music:** the tune is an original composition generated in `site/js/music.js`.
