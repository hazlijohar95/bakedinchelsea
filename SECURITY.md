# Security

If you find a way to see someone's order, change one, sign in to the admin or stop the shop working, please tell us privately. Open the repository's **Security** tab and choose **Report a vulnerability**. Please don't open a public issue for it.

Say what you did, what happened and which page or address it was on. Don't open, change or keep other people's details, and don't run load tests against bakedinchelsea.com. To try something, run the shop on your own computer: the [README](README.md#run-it-locally) says how, and it needs no keys.

## Where secrets live

Nothing in this repository is secret. The database address, the payment keys, the Telegram token and the list of admin emails are Cloudflare Worker secrets, and `.dev.vars` is ignored by Git. `.dev.vars.example` holds only local placeholders.
