# Baked in Chelsea

Marina Malek's cake shop: a Cloudflare Worker (`worker/`), the public site (`site/`) and the admin (`app/`). `README.md` explains the layout, and `docs/` how each part works.

## Shipping is Claude's job

When Hazli asks for a change, take it all the way to live. Don't hand back a branch or a deploy for Hazli to finish.

**No pull requests. Everything goes straight to `main`.**

1. **Review.** Read your own diff for bugs, edge cases and stale docs, and fix what you find. Run `npm run check`.
2. **Commit** in a worktree, on top of the latest `origin/main`. The message says what changed and why in plain English.
3. **Push straight to `main`** once the checks pass: `git push origin HEAD:main`. If `main` has moved, rebase, run the checks again and push. Never force-push.
4. **Deploy** with `npm run deploy` from a checkout that matches `origin/main`. First check that what's live isn't newer than `main`, and apply any new migration to the live database. A change to docs alone needs no deploy.
5. **Check the live site**: `/api/health` shows the new version, and the pages you changed work.

Then say what went live.
