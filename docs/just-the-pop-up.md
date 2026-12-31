# Just the pop-up

**Settings** in the admin has a card, **The website shows**, with two choices:

- **The whole shop**: the home page, menu, cake pages, custom cakes, box and pop-ups.
- **Just the pop-up**: the home page is the current pop-up's page. The cakes are put away, so visitors see one thing and join its waitlist.

Switching needs no deploy, deletes nothing and changes no cake, order or price. It stays as Marina left it, after the pop-up too, so the shop never comes back by surprise.

## What visitors get with just the pop-up

| Address                                                                                | What happens                                                                                          |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `/`                                                                                    | The pop-up's page, which moves by itself from waitlist to invited guests to open to everyone to ended |
| `/shop`, every cake page, `/custom`, `/checkout`                                       | Lead to `/`. The redirect is temporary (303), so search engines keep the addresses for later          |
| `/faq`                                                                                 | Leads to **Good to know** on the home page, which answers only what applies to a pop-up               |
| Contact, terms, refunds, privacy, allergens, brand kit, My orders                      | Work, with the pop-up's menu and footer. CHIP requires the refund and privacy links on the home page  |
| `/waitlist`, `/account`, invitations, passes, order pages, quote links, `/popups/<id>` | Work as always, with the same menu and footer                                                         |
| `POST /api/orders`, `POST /custom`                                                     | Refused with 403, for someone who still had a shop page open                                          |

Until pre-orders open, the home page also says **Slices only for this one. Whole cakes are coming soon.** After that, only the question **Can I order a whole cake?** says so. The page doesn't offer to add the shop to the home screen. The installed app's tabs are **Pop-up** and **Account**, since a pass is in the account and never on **My orders**.

In the admin on a phone, **Pop-ups** and **Waitlist** take the places of **Orders** and **Calendar** in the bottom bar, which move under **More** (`navFor()` in `worker/admin/ui.js`). The sidebar on a computer stays as it is.

## Which pop-up

The next published pop-up that isn't over. With none, the latest one that was: ended, or cancelled after it was published, whose page says so (`worker/db/website.js`). With no pop-up at all, visitors get the whole shop whatever the switch says, and the card in Settings says that.

## How it works

- `website` (`"shop"` or `"popup"`) in the settings.
- `worker/website.js` sits in front of the Worker's routes and decides. The routes and the static pages don't know about the switch: it redirects the shop's pages, and swaps the header and footer of the others for the pop-up's as they go out (`withoutShop()` in `worker/shop/layout.js`), taking the box away. The mark `data-website="popup"` on `<html>` tells the page's scripts and styles.
- The static pages are in `runWorkerFirst` in `cloudflare.config.ts` for this. **A new static page must be added there**, or it keeps the shop's menu.
- **Speed.** The choice is kept at the edge for ten seconds, then refreshed behind the visitor's back, so most visits cost no trip to the database. The home page is kept for at most 15 seconds, because it must change the moment pre-orders open. A change in the admin to the switch, a pop-up or a waitlist drops both copies in Marina's data centre at once. Elsewhere the new one shows within a visit or two.
- **Phones that saved the site.** The service worker asks the network first for pages, so someone who visited last week sees the pop-up, not a saved copy of the shop ([pwa.md](pwa.md)).
- **If the database is down**, the static pages stay up as the whole shop, and `website_unknown` is logged.

`tests/website.test.js` covers it through the Worker, as a visitor meets it.
