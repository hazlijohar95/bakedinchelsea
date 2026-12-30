# Brand files

The Baked in Chelsea logo is the name in Great Vibes on a black label with a shine across it, like the label on a cake box. The lettering is converted to paths, so the logo needs no web font and looks the same in a browser tab, an email and a link preview. The proportions come from the Logo and Monogram components of the design system in Paper.

## Rebuild

```sh
python3 -m venv node_modules/.cache/brand-venv
node_modules/.cache/brand-venv/bin/pip install fonttools uharfbuzz
node_modules/.cache/brand-venv/bin/python tools/brand/build.py   # logo, icons, email logo
node tools/brand/og.mjs                                          # share cards
```

`build.py` needs `rsvg-convert` and `magick` on the path. It downloads Great Vibes (SIL Open Font License) once from `google/fonts` at a pinned commit and refuses a file whose hash differs. `og.mjs` screenshots `og.html` through the `browse` CLI, so Chrome must be running with the browse extension connected. Run `build.py` first, because the cards embed the logo. After it, run `node tools/art/build.mjs` and `node tools/pwa-icons.mjs`, because the drawn rooms and the app icons carry it too.

## Files

Everything is written to `site/assets/brand/` unless a path says otherwise.

| File                                         | Use                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------- |
| `logo.svg`                                   | The label. The header, the offline page and share cards               |
| `wordmark.svg`                               | The lettering alone in blackberry `#231b38`. Not on a page now        |
| `wordmark-icing.svg`                         | The lettering alone in icing, on blackberry. Footer, pass and admin   |
| `mark.svg`                                   | The B in a disc. Avatars and anything from 48px up                    |
| `mark-ink.svg`                               | The disc with the B cut out, for one-colour use                       |
| `mark-small.svg`                             | A heavier cut, for 16 to 32px. The admin                              |
| `icon-maskable.svg`                          | The B inside the 80% safe zone, for a maskable app icon               |
| `mark-512.png`                               | The mark on white. The `logo` in the home page's structured data      |
| `logo-email.png`                             | The label at three times 164 by 39. The email header                  |
| `site/favicon.svg`, `site/favicon.ico`       | Browser tab icon                                                      |
| `site/assets/apple-touch-icon.png`           | 180px home-screen icon                                                |
| `site/assets/og.jpg`, `site/assets/og/*.jpg` | Share cards for the site, the shop, each studio cover and each poster |

## The brand kit at /brands

[bakedinchelsea.com/brands](https://bakedinchelsea.com/brands/) offers every file for download. The pictures are drawn on the page "Brand kit · bakedinchelsea.com/brands" of the Paper file, and nothing in `site/assets/brand-kit/` or `site/brands/index.html` is edited by hand.

| File              | What it does                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `build.py`        | Also writes the kit's logos, symbols, watermarks and app icons                                             |
| `kit-files.mjs`   | The list of pictures: name, size, format, alternative text and the platform's upload limit                 |
| `kit.mjs`         | Turns a folder of Paper exports into those pictures and their previews, in sRGB with no camera data        |
| `brands-page.mjs` | Writes the page and the colour files. Holds the safe areas, the sizes table and the partner logo positions |
| `site/js/brands/` | The page's scripts: copying, the zip made in the browser, and the partner picture maker                    |

To change a picture, edit it in Paper, export the artboards into one folder and run:

```sh
node tools/brand/kit.mjs <folder of exports>
node tools/brand/brands-page.mjs
```

`kit.mjs` needs every export the list names, and `magick`, `cwebp` and `rsvg-convert` on the path. `tests/brand-kit.test.js` fails if a picture is the wrong size or over its limit, if the page is out of date, or if a file isn't offered on it.

If you move the blank card on a partner picture, update its position in `SLOTS` in `brands-page.mjs`, or logos will land beside it.

## Rules

- **Do not** recolour, tilt or stretch the logo, add a shadow, or retype the name in a font.
- The label carries its own ground, so it goes on any colour or photograph as it is. The bare lettering goes on plain white or blackberry only.

## Share cards

A cake page uses the card of its studio cover (`worker/shop/layout.js`, `shareImage`). A cake whose first photo is not a studio cover gets the site card, so after adding a studio cover to `site/assets/img/`, run `node tools/brand/og.mjs`. `tests/pages.test.js` fails if a studio cover has no card.

A pop-up led by a poster, and its waitlist, use the poster's card, which shows it whole. After adding one to `worker/domain/posters.js`, run `node tools/brand/og.mjs poster`. `tests/posters.test.js` fails if one has no card.
