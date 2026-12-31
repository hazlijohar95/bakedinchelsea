// A signed-in admin session in the local database, for trying admin pages with curl or a script.
//   node tools/admin-session.mjs [email]   Prints a Cookie header value: curl -H "Cookie: $(node tools/admin-session.mjs)"
// `npm run dev` must be running, since it holds the database. The email must be in .dev.vars's ADMIN_EMAILS for the session to count.
import { createSession, sessionCookie } from "../worker/admin/auth.js";
import { database } from "../worker/database.js";
import { DEV_URL } from "./local-db.mjs";

const email = process.argv[2] ?? "marina@example.com";
const id = await createSession(database(DEV_URL), email, new Date());
console.log(`${sessionCookie({ DEV: "1" }).name}=${id}`);
