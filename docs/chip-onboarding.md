# CHIP onboarding checklist

What CHIP asks for before Baked in Chelsea can take live payments, and where the website meets each requirement.

Each item carries a source label:

- **CHIP** means the requirement was read on a CHIP page on 5 December 2026. The URL and a short quote follow it.
- **Repo** means the fact comes from this codebase.
- **Unverified** means CHIP doesn't state it. It's an inference or general gateway practice, so confirm it with CHIP support.

Most requirements live in CHIP's help centre, `notes.chip-in.asia`. Its pages are a JavaScript app, so a plain fetch returns an empty page. Open them in a browser. The pages used here:

| Short name         | URL                                                        |
| ------------------ | ---------------------------------------------------------- |
| Registration       | <https://notes.chip-in.asia/share/faq/p/I7Tj0kqymN>        |
| Payment methods    | <https://notes.chip-in.asia/share/10w31x98ps/p/xmzN0vNYns> |
| Policy links       | <https://notes.chip-in.asia/share/10w31x98ps/p/VvaIB9lHrS> |
| Settlement account | <https://notes.chip-in.asia/share/10w31x98ps/p/UaQSbEdX4t> |
| Test mode          | <https://notes.chip-in.asia/share/10w31x98ps/p/Et7LKEsDmO> |
| Terms of Service   | <https://www.chip-in.asia/terms-of-service>                |

## 1. Before you start

- [ ] **The business is registered with SSM.** CHIP live accounts are for "a business registered with SSM, or a society / club registered with ROS". _CHIP, Registration._
- [ ] **There is a business bank account in the registered business name.** "A business bank account under your registered business name". _CHIP, Registration._ "Personal bank accounts cannot be used for settlement." _CHIP, Settlement account._
- [ ] **For a sole proprietorship, that account is a business current account in the trading name**, not Marina's personal savings account. _Unverified._ This is inferred from the two CHIP rules above.

## 2. Documents

The documents depend on which payment methods you apply for. CHIP's advice: "For quickest onboarding and activation, select FPX and DuitNow QR." _CHIP, Registration._

### FPX and DuitNow QR

- [ ] MyKad of the owner. CHIP's wording: "MyKad / Passport representative, partners, directors". _CHIP, Registration._
- [ ] Bank proof. CHIP accepts the "Latest company bank statement header, a bank opening letter, or a screenshot of the business account from your bank's app or portal". _CHIP, Registration._ A screenshot must show the full account name and number. _CHIP, Registration._
- [ ] SSM statutory documents, such as the "Notice / Certificate of Registration". _CHIP, Registration._ For a sole proprietorship, CHIP doesn't name the exact form. _Unverified:_ expect the SSM registration certificate or business information printout. CHIP's "Click to Auto-fill" pulls SSM details during sign-up. _CHIP, Registration._

### Cards, e-wallets and BNPL (added later)

Request these under Settings → Payment Methods → Request in the CHIP portal. _CHIP, Payment methods._

- [ ] **Premise photos.** If the kitchen is at home, which these notes assume but nobody has confirmed, CHIP asks for: "Front Door: Photo of your front door clearly showing the unit number", "Workspace: A photo of your dedicated working space at home", and "Exterior: Photos of the house/building exterior". _CHIP, Registration._
- [ ] **A photo of the product.** Cake photos. _CHIP, Payment methods._
- [ ] **"Special licence (if any)".** _CHIP, Payment methods._ Whether a home baker in KL needs a DBKL food licence, a typhoid vaccination record or a food handler certificate isn't stated by CHIP. _Unverified:_ expect to be asked.
- [ ] **"Latest utility/telco/internet bill or tenancy agreement addressed to the company or owner".** _CHIP, Payment methods._
- [ ] **The website requirements** in section 3.

CHIP quotes these activation times: "Cards take 5–7 business days, e-wallets and ShopeePay take 2–3 weeks, and Atome takes 1–2 months." _CHIP, Payment methods._ Registration review takes "1–3 business days", and "You cannot take live payments until you receive our Welcome email". _CHIP, Registration._

## 3. Website requirements

CHIP lists these as needed to activate cards and e-wallets. It doesn't list them for FPX and DuitNow QR. Build them in from the start anyway, because they cost nothing once the pages exist.

| Requirement                                             | Source                                                                                                                        | Where the site meets it                                                                                                                       | Status                                                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Refund policy                                           | _CHIP, Payment methods:_ "Refund policy"                                                                                      | [`/refunds/`](../site/refunds/index.html)                                                                                                     | Built. Refund tiers need Marina's decision.                                                             |
| Privacy policy                                          | _CHIP, Payment methods:_ "Privacy policy"                                                                                     | [`/privacy/`](../site/privacy/index.html)                                                                                                     | Built. Retention periods and the contact email need Marina.                                             |
| Shipping or return policy                               | _CHIP, Payment methods:_ "Shipping or return policy". _ToS 5.5:_ "details of delivery, shipping, returns and refund policies" | [`/terms/#collection`](../site/terms/index.html) says collection only, no delivery. [`/refunds/`](../site/refunds/index.html) covers returns. | Built. _Unverified_ that a collection-only policy satisfies "shipping".                                 |
| Refund and privacy links in the footer of the main page | _CHIP, Policy links:_ policies "need to be published as links in your website footer, on the main webpage"                    | The footer of [`/`](../site/index.html) and every help page                                                                                   | Built                                                                                                   |
| Company name and SSM number in the footer               | _CHIP, Payment methods:_ "Company name and SSM registration number (in website footer)"                                       | Not shown yet                                                                                                                                 | **Needs Marina:** SSM number, and the registered name if it differs from "Baked in Chelsea"             |
| Business address and contact details                    | _CHIP, Payment methods:_ "Business address and contact details". _ToS 5.5:_ "trading name, address, telephone number and URL" | [`/contact/`](../site/contact/index.html)                                                                                                     | **Needs Marina:** a business address, email, WhatsApp and phone number. See the note below.             |
| What is for sale, and the price                         | _ToS 5.5:_ "what goods and services are being offered for sale, the price"                                                    | The shop menu, built in another branch                                                                                                        | Prices are in MYR. _Repo:_ `migrations/0002_seed_menu.sql`, with prices still to be approved by Marina. |
| How to buy, and when the sale is complete               | _ToS 5.5:_ "the action which must be taken to make a purchase, the point at which a sale is completed"                        | [`/faq/#ordering`](../site/faq/index.html), [`/terms/#confirmation`](../site/terms/index.html)                                                | Built                                                                                                   |
| Terms and conditions                                    | Not named by CHIP. _Unverified:_ standard reviewer expectation.                                                               | [`/terms/`](../site/terms/index.html)                                                                                                         | Built                                                                                                   |
| HTTPS                                                   | Not named by CHIP. _Unverified:_ standard reviewer expectation.                                                               | Cloudflare serves the site over HTTPS.                                                                                                        | Done                                                                                                    |

**Business address.** CHIP's ToS asks for an address on the website, and the payment-methods page lists "Business address". The site currently shows only the area before payment and sends the full collection address after payment (_Repo:_ `pickupArea` and `pickupAddress` in `worker/domain/settings.js`). For a home kitchen, Marina must decide whether to publish the full address, a business correspondence address, or ask CHIP whether the area alone is acceptable. Until then, `/contact/` says the collection address comes with the order confirmation.

**Left off the site until Marina gives them:** the registered business name and SSM number (footer of every page, contact, terms and privacy), a public email, WhatsApp or phone number, and a business address (contact). The pages point to Instagram and to replying to our emails meanwhile. The domain has no mailbox: mail sent to an address at bakedinchelsea.com bounces until one is set up.

**Standard wording Marina should read once.** The pages state these as the shop's policy:

- Refunds: 100%, 50% or 0% by days of notice, started within two working days; problems reported the same day; uncollected cakes and passes not refunded; moving an order free with three days' notice.
- Food: the kitchen isn't halal-certified, handles nuts, and makes no egg-free, dairy-free, gluten-free or vegan cakes; the plaque contains dairy and may contain soy; cakes keep two days in the fridge.
- Privacy: how long each kind of record is kept (`RETENTION` in `worker/retention.js` does the deleting), and the Bahasa Malaysia version, which a fluent speaker should check.

## 4. Settlement

- [ ] **Account.** It must be "a business bank account in the company's name". _CHIP, Settlement account._ "We cannot accept the bank account of a parent company, or of any other related entity." _CHIP, Registration._
- [ ] **Changing it later.** Email `support@chip-in.asia` from the registered email address with CHIP's bank change template and a bank document. It can't be changed in the portal. _CHIP, Settlement account._
- **Timing and fees** are on <https://www.chip-in.asia/pricing>. The rates "are subject to final approval". _Unverified:_ the agent-reported figures were FPX at RM1.00 per transaction settling the next day, and cards and e-wallets settling every 2 business days. Check the pricing page before relying on them.
- **Holdbacks.** CHIP "may hold back from the settlement any amounts reasonably required to cover potential or expected Refunds, Charge Back". _ToS 6.8._ CHIP may also ask for a security deposit. _ToS 7.5._ No amount is stated.

## 5. Test keys, then live keys

The Worker reads two CHIP secrets (_Repo:_ `cloudflare.config.ts`, `worker/chip.js`):

| Secret            | Where to find it                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `CHIP_BRAND_ID`   | CHIP portal → Settings → Developers. "Brand IDs are the same in both test and live production mode." _CHIP, Test mode._ |
| `CHIP_SECRET_KEY` | CHIP portal → Settings → Developers. "Test mode and live mode use different keys." _CHIP, Test mode._                   |

### Test

- [ ] Sign up and, if documents aren't ready yet, click "Skip to Trial Account". It gives you Test Mode straight away. _CHIP, Test mode._
- [ ] In the portal, "Toggle to Test Mode at the bottom left", then copy the test key and Brand ID from Settings → Developers. _CHIP, Test mode._
- [ ] Set them on the staging Worker:

  ```bash
  npx cf workers secrets update CHIP_BRAND_ID --mode staging
  npx cf workers secrets update CHIP_SECRET_KEY --mode staging
  ```

  _Unverified:_ the command's help doesn't say how it takes the value, so check whether it prompts for it.
- [ ] Place a test order on staging and pay with CHIP's test card: 4444 3333 2222 1111, expiry 12/26, CVV 123. _CHIP, Test mode._ The card's printed expiry is close; if it's rejected, check the Test mode page for a newer one.
- [ ] Confirm the order turns Paid in the admin and the confirmation email arrives. Payment is confirmed by the callback at `/api/chip/callback`, which re-fetches the purchase from CHIP with the secret key instead of trusting the request body (_Repo:_ `worker/chip.js`, `worker/orders/routes.js`). The Worker uses one API host, `https://gate.chip-in.asia/api/v1`, for both modes (_Repo:_ `worker/chip.js`). CHIP documents that host at <https://docs.chip-in.asia/chip-collect/overview/introduction>, and says test keys "never move real money" at <https://docs.chip-in.asia/chip-collect/overview/authentication>. _Unverified:_ neither page says outright that the key alone selects test or live.
- [ ] Test a lapsed payment: start checkout, don't pay, and confirm the order expires and frees its slot.

### Live

- [ ] Set the `REPLY_TO` secret to an inbox Marina reads. The refund policy tells customers to cancel by replying to their confirmation email. Without `REPLY_TO`, replies go to the sender, `orders@bakedinchelsea.com`, which may not receive mail (_Repo:_ `worker/notify.js`, `cloudflare.config.ts`).
- [ ] Wait for CHIP's Welcome email. Live payments don't work before it. _CHIP, Registration._
- [ ] Switch the portal out of Test Mode and copy the live secret key.
- [ ] Set both secrets on the production Worker, without `--mode staging`.
- [ ] Place one small real order, then refund it from the CHIP portal to rehearse a refund.

## 6. Prohibited businesses

CHIP's Terms of Service carry a table of prohibited and high-risk businesses. Cakes aren't on it. Two rows are worth knowing: "Alcohol, bars, lounges" are prohibited, and "Prepayment businesses" are high risk. _Unverified:_ whether paying days ahead for a cake counts as prepayment. If any cake contains alcohol, tell CHIP up front.

## Open questions for Marina

1. Registered business name and SSM number.
2. Which business bank account to use for settlement.
3. A public business address, or permission to ask CHIP whether the area alone is enough.
4. A public email, WhatsApp number and phone number.
5. The refund tiers, uncollected-cake rule, change policy and retention periods drafted on the site.
6. Halal status.
7. Whether any licence or certificate applies to the home kitchen.
