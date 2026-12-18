// A signed-in admin session in the local database, for trying admin pages with curl or a script.
//   node tools/admin-session.mjs [email]   Prints a Cookie header value: curl -H "Cookie: $(node tools/admin-session.mjs)"
// The email must be in .dev.vars's ADMIN_EMAILS for the session to count.
import { createSession, sessionCookie } from "../worker/admin/auth.js";
import { devDatabasePath, localD1 } from "./d1-local.mjs";

const email = process.argv[2] ?? "admin@example.com";
const id = await createSession(localD1(devDatabasePath()), email, new Date());
console.log(`${sessionCookie({ DEV: "1" }).name}=${id}`);
