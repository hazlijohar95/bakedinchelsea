# Handoff: trust pages

Branch `ordering-trust`. The work is two commits: `ec53a6e` adds the pages and `012344b` applies review fixes. This file is committed on top of them.

## What was built

Six static pages make the shop reviewable by CHIP and answer customers' questions before they pay. Each page has a canonical URL with a trailing slash:

| URL           | File                        | Contents                                                                                                                                                      |
| ------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/terms/`     | `site/terms/index.html`     | Ordering, MYR prices, CHIP payment, confirmation on payment, collection only, late and uncollected cakes, changes, custom cakes, liability, Malaysian law     |
| `/refunds/`   | `site/refunds/index.html`   | 100/50/0% refund tiers with a worked example in Malaysia calendar days, how to cancel, refunds through CHIP in 7 to 14 days, shop cancellations, faulty cakes |
| `/privacy/`   | `site/privacy/index.html`   | PDPA 2010 notice: data collected, purposes, processors, transfers abroad, retention, security and rights                                                      |
| `/allergens/` | `site/allergens/index.html` | Halal status as a prominent placeholder; egg, dairy and gluten in every cake; soy and nuts by cake; nut kitchen; special diets                                |
| `/faq/`       | `site/faq/index.html`       | Ordering, lead time, sizes and servings, plaque, storage, collection, custom cakes, payment, lateness, allergens                                              |
| `/contact/`   | `site/contact/index.html`   | Instagram, plus email, WhatsApp, phone, address and SSM placeholders                                                                                          |

Supporting files:

- `site/pages.css` holds the long-form layout, sticky table of contents, refund tiers, callouts and the `.tbc` placeholder highlight. It loads after `styles.css` and uses only its tokens.
- `site/js/pages.js` paints the nav slice and footer mascot from `js/illustrations.js`. These pages don't load `main.js`, which expects home-page elements.
- `site/index.html` gains a footer row linking all six pages, and the © line now ends with "SSM No. [Marina to confirm]". CHIP asks for the company name and SSM number in the footer. **That line goes beyond the brief's "footer links only"**, so the coordinator can drop it, but CHIP review will then need it back.
- `site/sitemap.xml` lists the six pages.
- `tests/pages.test.js` checks that every internal `href` and `src` resolves to a file, every `#anchor` exists on its target page, and the sitemap and the pages match. It skips the `runWorkerFirst` paths from `cloudflare.config.ts`, so links to `/shop`, `/custom` or `/order/...` pass once those branches merge. I planted a broken anchor and a link to `/nope/`, and the test failed on both. A planted link to `/shop` passed.
- `docs/chip-onboarding.md` is the CHIP checklist: documents, website requirements mapped to pages, settlement, test then live keys, and prohibited businesses. Every item is labelled CHIP (with URL and quote), Repo, or Unverified.

## How it was verified

- `npm test` passes all 37 tests: 35 existing plus 2 new.
- `npx biome check site docs tests/pages.test.js` is clean.
- **`npx biome check .` fails, and the failure predates this branch.** It reports `noUnsafeOptionalChaining` errors in `tests/orders.test.js` and a format error in `tools/d1-local.mjs`. Both errors are present at `e1c229c`, and I didn't touch either file because I don't own them. Whoever owns them should run `npx biome check --write tools/d1-local.mjs` and fix the six optional chains.
- Every page was served with `npx vite site --port 4180` and opened in `browse`. At both 375px and 1280px, `document.documentElement.scrollWidth` equalled the viewport width on all seven pages, including home, so nothing scrolls sideways. Both illustrations rendered on every help page. Screenshots are in `/private/tmp/claude-501/s/064230634583/scratchpad/shots/`.
- A script checked every quoted string in `docs/chip-onboarding.md` against the saved help-centre JSON, the live Terms of Service and the CHIP docs pages. All quotes match word for word. `www.chip-in.asia/privacy-policy` returns 200, while an unknown CHIP path returns 404. `www.pdp.gov.my` timed out from this machine, so that link is unverified.

## Decisions needed from Marina

Every placeholder is marked `[Marina to confirm]`. Run `grep -rn "Marina to confirm" site` to list them. The ones that block CHIP review:

1. Registered business name and SSM number, for the footer, terms, privacy and contact pages.
2. A public business address. CHIP's ToS 5.5 asks for "trading name, address, telephone number and URL". The site sends the collection address only after payment, so for a home kitchen Marina must choose what to publish. Asking CHIP is also an option.
3. Public email, WhatsApp and phone number.

The rest are policy drafts:

4. Refund tiers of 100/50/0% at 3+, 1 to 2 and 0 days, starting refunds within two working days, a 3-day notice for changes and free moves, faulty-cake reports the same day, and keeping the cost of special decorations on custom cakes.
5. The uncollected-cake rule: kept until the end of the slot, then no refund.
6. Halal status. The draft says "not halal-certified".
7. Allergens in the plaque, leaving off a fruit on request, no special-diet cakes, storage times, and collection by delivery riders.
8. Other policy lines: sending someone else to collect, the same-day problem report, the liability cap, swapping decorations, the remedy when the shop cancels, the email-receipt time counting for refunds, and the severe-allergy advice.
9. Retention: 7 years for paid orders, 90 days for lapsed checkouts and 12 months for unused custom requests. **No code deletes anything yet.** If Marina keeps these periods, the cron job needs a purge task.
10. "We don't run advertising trackers." This is true of the home page. Recheck it once the shop branch merges.

## Facts I couldn't verify

- **PDPA.** These come from memory, not a source: the notice must be in Bahasa Malaysia as well as English (s.7(3)); access requests get a reply within 21 days; and the 2024 amendment added data portability and breach notification. The privacy page promises a BM version and states these rights. A lawyer or Marina should confirm them and commission the translation.
- **CHIP.**
  - Whether a collection-only policy satisfies "shipping or return policy".
  - Which licence applies to a home kitchen.
  - How `cf workers secrets update` takes the secret value.
  - The fee and settlement figures in the doc came from the research pass, not from my own check. The doc labels them unverified and points to the pricing page.
- **Plaque price.** The FAQ says the price is shown at checkout instead of quoting RM10, because `plaquePriceSen` can be changed in the admin. Collection days and slots are described the same way.

## Before go-live

Set the `REPLY_TO` secret to an inbox Marina reads. The refund policy tells customers to cancel by replying to their confirmation email. Without `REPLY_TO`, replies go to `orders@bakedinchelsea.com`, which may have no inbox. This step is also in the CHIP checklist.

## Notes for the other branches

- The pages don't link to `/shop` or `/custom` yet, because those routes aren't on this branch. The shop agent can add an "Order a cake" link to the FAQ, and the link test allows it.
- `site/index.html` changed only in the footer. If the storefront branch edits the footer too, keep both the help links row and the SSM line.
- The terms and FAQ say each cake lists its allergens on its menu page. The `allergens` field exists in `products`, so the shop's product page should display it.
