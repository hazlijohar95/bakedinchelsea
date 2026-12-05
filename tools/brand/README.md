# Brand files

The Baked in Chelsea logo is a Fraunces wordmark whose i is dotted with a cherry, signed "by Marina Malek" in Fraunces italic. All lettering is converted to paths, so the logo needs no web font and looks the same in a browser tab, an email and a link preview.

## Rebuild

```sh
python3 -m venv node_modules/.cache/brand-venv
node_modules/.cache/brand-venv/bin/pip install fonttools uharfbuzz
node_modules/.cache/brand-venv/bin/python tools/brand/build.py   # logo, icons, email logo
node tools/brand/og.mjs                                          # share cards
```

`build.py` needs `rsvg-convert` and `magick` on the path. It downloads Fraunces (SIL Open Font License) once from `google/fonts` at a pinned commit and refuses a file whose hash differs. `og.mjs` screenshots `og.html` through the `browse` CLI, so Chrome must be running with the browse extension connected. Run `build.py` first, because the cards embed the stacked logo.

To change the drawing, edit `build.py`. The three Fraunces cuts and every proportion are constants at the top of the file.

## Files

Everything is written to `site/assets/brand/` unless a path says otherwise.

| File                                         | Use                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------- |
| `logo.svg`                                   | Primary lockup of wordmark, hairline and byline. The site header from 900px up     |
| `wordmark.svg`                               | The name alone. The header below 900px, and beside the mark in the admin           |
| `logo-stacked.svg`                           | Two lines with the byline beneath. Footers and share cards                         |
| `mark.svg`                                   | The B in a disc with the cherry. Avatars and anything from 48px up                 |
| `mark-small.svg`                             | A heavier cut with no stalk, for 16 to 32px. The favicon and the admin             |
| `icon-maskable.svg`                          | The mark's contents inside the 80% safe zone on solid ink, for a maskable app icon |
| `mark-512.png`                               | The mark on paper. The `logo` in the home page's structured data                   |
| `logo-email.png`                             | The primary lockup on a paper slab at twice 340 by 48. The email header            |
| `site/favicon.svg`, `site/favicon.ico`       | Browser tab icon. The SVG swaps ink and paper on dark browser chrome               |
| `site/assets/apple-touch-icon.png`           | 180px home-screen icon on solid ink                                                |
| `site/assets/og.jpg`, `site/assets/og/*.jpg` | Share cards for the site, the shop, and each studio cover                          |

Each of `logo`, `logo-stacked`, `wordmark` and `mark` comes in four colour versions.

| Suffix      | Lettering       | Cherry          | Put it on                                      |
| ----------- | --------------- | --------------- | ---------------------------------------------- |
| none        | ink `#1a1714`   | berry `#ee6a8c` | Paper, card, oat, light photographs            |
| `-ink`      | ink             | ink             | One-colour printing, stamps, faxes of receipts |
| `-paper`    | paper `#faf7f0` | berry           | Ink and dark photographs                       |
| `-on-berry` | ink             | paper           | The berry surface                              |

Paper lettering on berry measures 2.77:1, so the berry surface always takes ink lettering (6.01:1).

## Rules

- **Clear space.** Keep a margin the height of the capital B on every side of a lockup, and a quarter of its diameter round the mark. The SVG files are cropped to the artwork, so the layout adds this margin.
- **Minimum size.** `wordmark.svg` 18px tall. `logo.svg` 24px tall, which keeps the byline at about 11px. `logo-stacked.svg` 120px wide. `mark.svg` 48px, and `mark-small.svg` from 16px.
- **Alignment.** `logo.svg` and `wordmark.svg` have a box centred on the middle of the capitals. Centre the box and the lettering sits level with text beside it.
- **Do not** retype the name in a font, recolour the cherry outside the four versions, stretch a lockup, or place the full-colour version on a photograph busy enough to hide the cherry.

## Share cards

A cake page uses the card of its studio cover (`worker/shop/layout.js`, `shareImage`). A cake whose first photo is not a studio cover gets the site card, so after adding a studio cover to `site/assets/img/`, run `node tools/brand/og.mjs`. `tests/pages.test.js` fails if a studio cover has no card.
