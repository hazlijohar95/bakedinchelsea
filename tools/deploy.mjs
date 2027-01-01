// `npm run deploy`: puts main live. It stops when what's here isn't what's on GitHub, when a check fails, or when the
// live database is missing a migration. Each version is tagged with its commit, which /api/health shows.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { migrationFiles } from "./migrate.mjs";

const HEALTH = "https://bakedinchelsea.com/api/health";

/** What is wrong with deploying this checkout, or null. @param {{ changed: string, head: string, main: string }} git */
export function notMain({ changed, head, main }) {
  if (changed) return `These files aren't committed:\n${changed}`;
  if (head !== main) return "This checkout isn't the latest main. Push your work or update, then deploy again.";
  return null;
}

/**
 * The migrations the live database still needs, or null when the live site can't say: it's down, its database is, or its
 * version is from before /api/health said. That never stops a deploy, because a deploy may be what fixes it.
 * @param {{ migration?: string | null } | null} health @param {string[]} files  Every migration, in order.
 */
export function migrationsDue(health, files) {
  const last = health?.migration;
  return last ? files.filter((name) => name > last) : null;
}

/** @param {string} problem @returns {never} */
function stop(problem) {
  console.error(`Not deployed. ${problem}`);
  process.exit(1);
}

/** @param {string[]} args */
function git(...args) {
  const { status, stdout, stderr } = spawnSync("git", args, { encoding: "utf8" });
  if (status !== 0) stop(`git ${args[0]} failed: ${stderr.trim()}`);
  return stdout.trim();
}

/** @param {string} command @param {string[]} args */
function run(command, ...args) {
  if (spawnSync(command, args, { stdio: "inherit" }).status !== 0) stop(`\`${command} ${args.join(" ")}\` failed.`);
}

function checkMain() {
  git("fetch", "--quiet", "origin", "main");
  // docs/ never reaches the site, so notes left there don't matter.
  const changed = git("status", "--porcelain", "--", ":/", ":(top,exclude)docs");
  const problem = notMain({ changed, head: git("rev-parse", "HEAD"), main: git("rev-parse", "FETCH_HEAD") });
  if (problem) stop(problem);
}

async function checkMigrations() {
  const health = await fetch(HEALTH, { signal: AbortSignal.timeout(15_000) })
    .then((r) => r.json())
    .catch(() => null);
  const files = migrationFiles().map((m) => m.name);
  const due = migrationsDue(health, files);
  if (!due) console.warn(`The live site can't say which migrations it has had. The last one here is ${files.at(-1)}.`);
  else if (due.length) stop(`The live database needs ${due.join(", ")} first: DATABASE_URL=… node tools/migrate.mjs`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  checkMain();
  await checkMigrations();
  run("npm", "run", "check");
  // The checks take a while. If main has moved since, this would put an older version over a newer one.
  checkMain();
  run("cf", "deploy", "--tag", git("rev-parse", "--short=12", "HEAD"));
}
