// `npm run dev`: the local Postgres, then the site and admin against it at http://localhost:4173.
import { spawn } from "node:child_process";
import { DEV_URL, serveDevDatabase } from "./local-db.mjs";

await serveDevDatabase();
console.log(`Local database ready. .dev.vars needs DATABASE_URL=${DEV_URL}`);
const site = spawn("cf", ["dev", "--", "--port", "4173", "--strictPort"], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => site.kill(signal));
site.on("exit", (code) => process.exit(code ?? 0));
