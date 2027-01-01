# Handing bakedinchelsea.com to Marina

The goal is for Marina to own the domain, the hosting and the code, while Hazli can still ship updates for her.

## Where things are today

| Piece                       | Where it lives now                                                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Domain `bakedinchelsea.com` | Cloudflare Registrar, in Hazli's Cloudflare account. Auto-renew is on, and it expires on 2 December 2027.   |
| DNS                         | The same Cloudflare account. The site is attached as Worker custom domains.                                 |
| Website                     | The Cloudflare Worker `bakedinchelsea`, in the same account, with its secrets, email sending and bot check. |
| Database                    | The `bakedinchelsea` project on Neon, in Singapore. The Worker reaches it with the secret `DATABASE_URL`.   |
| Payments                    | CHIP. The Worker reaches it with the secrets `CHIP_BRAND_ID` and `CHIP_SECRET_KEY`.                         |
| Alerts                      | A Telegram bot, with the secrets `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.                               |
| Code                        | The public GitHub repository `hazlijohar95/bakedinchelsea`.                                                 |

## Settle first

This repository doesn't answer these, and the steps depend on them:

- **Neon:** whose account is the project in, and who pays for it? If it stays where it is, the database doesn't move and `DATABASE_URL` stays the same.
- **CHIP:** whose account takes the payments, and does it settle to Marina's business bank account? [docs/chip-onboarding.md](docs/chip-onboarding.md) has what CHIP asks for. A different account means new values for both CHIP secrets.
- **Telegram:** who owns the bot, and who is in the chat?
- **Workers plan:** which plan does the site need in Marina's account, with its rate limits, ten-minute cron and Email Sending? Check before adding the card.
- **Email limit:** how many emails a day may a new account send? The site counts on 1,000 from Cloudflare, and on Resend's paid plan for the waitlist and sign-in codes ([docs/operations.md](docs/operations.md), "Limits").
- **Secrets on the first deploy:** does it go through before the secrets are set, or do they have to be there first?

## Steps

Each step names who does it.

1. **Marina:** create a Cloudflare account at <https://dash.cloudflare.com/sign-up> with her own email. Add a payment card under Billing for the domain renewal and the Workers plan, if it needs a paid one.
2. **Marina:** invite Hazli under **Manage Account → Members**. Choose **Administrator**, or for narrower access, a role that covers Workers and DNS for `bakedinchelsea.com`. **Hazli** accepts the invite from the email.
3. **Marina:** send Hazli her account ID. It shows on the right of her account's overview page.
4. **Hazli:** move the domain registration to Marina's account. The steps are in Cloudflare's guide, [Move a Cloudflare Registrar domain between accounts](https://developers.cloudflare.com/registrar/faq/#how-do-i-move-a-domain-from-one-cloudflare-account-to-another). Both accounts must confirm, so **Marina** approves the move on her side. The DNS zone moves with the domain.
5. **Hazli:** redeploy the site into Marina's account. The shop is closed from step 4 until this is done, so do the first three parts before step 4.
   1. Dump the database with `pg_dump` first ([docs/operations.md](docs/operations.md), "Backups and restore").
   2. Have the live value of every secret named in `.dev.vars.example` ready, from wherever each was made: Cloudflare doesn't show a secret again once it's set.
   3. In Marina's account, make a Turnstile widget for `bakedinchelsea.com`. Put its site key in `TURNSTILE_SITE_KEY` in `cloudflare.config.ts`; its secret is `TURNSTILE_SECRET`.
   4. In `cloudflare.config.ts`, set `ACCOUNT_ID` to her account ID and `DATABASE_CLOSED` to `true`, so pages that need the database ask people to come back in a few minutes. Make the queue for bounced emails ([docs/operations.md](docs/operations.md), "Emails that bounce"). Commit, then run:

      ```bash
      npm run deploy
      ```

      This creates the `bakedinchelsea` Worker in her account and attaches both domains.
   5. Set each secret with `npx cf workers secrets update`: `DATABASE_URL`, `ADMIN_EMAILS`, `REPLY_TO`, `RESEND_API_KEY`, `CHIP_BRAND_ID`, `CHIP_SECRET_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` and `TURNSTILE_SECRET`.
   6. Onboard `bakedinchelsea.com` for Email Sending in her account ([docs/operations.md](docs/operations.md), "The email domain isn't onboarded"). Until then no order email goes out, nor Marina's sign-in links. The waitlist's emails, customers' sign-in codes and the emails about later pop-ups go through Resend, where the domain is in Cynco's account: remove it there, add it to an account of hers, and make a new `RESEND_API_KEY`.
   7. Set `DATABASE_CLOSED` back to `false`, commit and deploy again.
6. **Hazli:** check that <https://bakedinchelsea.com> and <https://www.bakedinchelsea.com> load, `/api/health` says the database is `ok`, a sign-in link to the admin arrives, and a small real order can be paid, reaches Marina by email and Telegram, and can be refunded. Then delete the old `bakedinchelsea` Worker from his own account, which also stops its timed jobs.
7. **Marina:** create a GitHub account, or use an existing one. **Hazli** transfers the repository to it under **Settings → General → Transfer ownership**, and Marina adds Hazli as a collaborator. The repository is public, so passwords and keys never go in it: they are Worker secrets, set with `npx cf workers secrets update`.
8. **Optional:** connect the repository to the Worker with Cloudflare Workers Builds. Every push to `main` then deploys on its own, so Marina can change `site/content.js` in GitHub's web editor without installing anything. Changes go straight to `main`, with no pull requests, so have the build run `npm run deploy`, which stops if a check fails, and block force pushes to `main` in GitHub (**Settings → Rules → Rulesets**). A new file in `postgres/` still has to run on the live database before the push that needs it.

## What Marina needs to provide

- **Business and contact details, and the shop's policies:** see "Open questions for Marina" in [docs/chip-onboarding.md](docs/chip-onboarding.md).
- **How long personal data is kept:** the points marked `[Marina to confirm]` in [docs/operations.md](docs/operations.md), "Data retention".
- **Copy approval:** the wording of the home page and its story.

## After the handover

- **Updating:** Hazli updates the site the same way as today. Edit, run `npm run check`, then run `npm run deploy`. His login now deploys to Marina's account.
- **Renewal:** the domain renews on Marina's card, and the renewal emails go to her.
- **Ownership:** Marina can remove Hazli's access at any time, and the site keeps running. See below: **Members** alone isn't enough.

### Removing someone's access

Access lives in several places, so do all of these, in this order:

1. **Cloudflare:** remove them under **Manage Account → Members**, and delete any API tokens they made under **Manage Account → Account API Tokens**.
2. **GitHub:** remove them under the repository's **Settings → Collaborators**, and delete any key of theirs under **Settings → Deploy keys**. With Workers Builds connected, whoever can push to `main` can change the live site.
3. **The admin:** take their address off the `ADMIN_EMAILS` secret with `npx cf workers secrets update ADMIN_EMAILS`. That stops their sign-in links and sessions. If Marina used their computer, she also presses **Sign out on every device** in Settings.
4. **Neon:** remove them from the project that holds the database.
5. **CHIP and Telegram:** remove them from the CHIP account and from the chat the alerts go to.
6. **Keys they have seen:** make new ones and store them with `npx cf workers secrets update`: `DATABASE_URL` (reset the password in Neon), `RESEND_API_KEY`, `CHIP_SECRET_KEY`, `TELEGRAM_BOT_TOKEN` (`/revoke` in BotFather) and `TURNSTILE_SECRET`.
