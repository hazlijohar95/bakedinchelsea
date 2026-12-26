# Handing bakedinchelsea.com to Marina

The goal is for Marina to own the domain, the hosting and the code, while Hazli can still ship updates for her.

## Where things are today

| Piece                       | Where it lives now                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| Domain `bakedinchelsea.com` | Cloudflare Registrar, in Hazli's Cloudflare account. Auto-renew is on, and it expires on 2 December 2027. |
| DNS                         | The same Cloudflare account. The site is attached as Worker custom domains.                               |
| Website                     | The Cloudflare Worker `bakedinchelsea`, in the same account.                                              |
| Code                        | The public GitHub repository `hazlijohar95/bakedinchelsea`.                                               |

## Steps

Each step names who does it.

1. **Marina:** create a Cloudflare account at <https://dash.cloudflare.com/sign-up> with her own email. Add a payment card under Billing for the domain renewal. The website fits in the free Workers plan.
2. **Marina:** invite Hazli under **Manage Account → Members**. Choose **Administrator**, or for narrower access, a role that covers Workers and DNS for `bakedinchelsea.com`. **Hazli** accepts the invite from the email.
3. **Marina:** send Hazli her account ID. It shows on the right of her account's overview page.
4. **Hazli:** move the domain registration to Marina's account. The steps are in Cloudflare's guide, [Move a Cloudflare Registrar domain between accounts](https://developers.cloudflare.com/registrar/faq/#how-do-i-move-a-domain-from-one-cloudflare-account-to-another). Both accounts must confirm, so **Marina** approves the move on her side. The DNS zone moves with the domain.
5. **Hazli:** redeploy the site into Marina's account. Set `ACCOUNT_ID` in `cloudflare.config.ts` to her account ID, then run:

   ```bash
   npm run deploy
   ```

   This creates the `bakedinchelsea` Worker in her account and attaches both domains. Expect a few minutes of downtime between step 4 and this deploy.
6. **Hazli:** check that <https://bakedinchelsea.com> and <https://www.bakedinchelsea.com> load. Then delete the old `bakedinchelsea` Worker from his own account.
7. **Marina:** create a GitHub account, or use an existing one. **Hazli** transfers the repository to it under **Settings → General → Transfer ownership**, and Marina adds Hazli as a collaborator. The repository is public, so passwords and keys never go in it: they are Worker secrets, set with `npx cf workers secrets update`.
8. **Optional:** connect the repository to the Worker with Cloudflare Workers Builds. First protect `main` in GitHub (**Settings → Rules → Rulesets**: require a pull request, and block force pushes), because every push to `main` then deploys on its own, so Marina can change `site/content.js` in GitHub's web editor without installing anything.

## What Marina needs to provide

These are empty in `site/content.js` and hidden until filled in:

- **Cake names and prices:** for any photo she wants captioned.
- **Contact:** an email address, a WhatsApp number, or both.
- **Order link:** an online ordering URL, if she takes orders.
- **Copy approval:** the hero line, the About wording and the story section.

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
6. **Keys they have seen:** make new ones and store them with `npx cf workers secrets update`: `DATABASE_URL` (reset the password in Neon), `CHIP_SECRET_KEY`, `TELEGRAM_BOT_TOKEN` (`/revoke` in BotFather) and `TURNSTILE_SECRET`.
