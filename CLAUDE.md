# Baked in Chelsea

Marina Malek's cake shop: a Cloudflare Worker (`worker/`), the public site (`site/`) and the admin (`app/`). `README.md` explains the layout, and `docs/` how each part works.

## Shipping is Claude's job

When Hazli asks for a change, take it all the way to live. Don't hand back a branch, an open pull request or a deploy for Hazli to finish.

1. **Review.** Read your own diff for bugs, edge cases and stale docs, and fix what you find. Run `npm run check`.
2. **Open a pull request** from a worktree branch, saying what changed and why in plain English.
3. **Merge it** (squash) once the checks pass and it's up to date with `main`.
4. **Deploy** with `npm run deploy` from a checkout that matches `origin/main`. First check that what's live isn't newer than `main`, and apply any new migration to the live database. A change to docs alone needs no deploy.
5. **Check the live site**: `/api/health` shows the new version, and the pages you changed work.

Then say what went live. Close pull requests your work replaces, and never leave one open without telling Hazli what it is and why.
