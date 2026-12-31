// site/_headers serves some files immutable for a year, so a browser never asks for them again. Every page must then
// load them by a URL that changes with their content: /admin.css?v=<hash>. This stamps that hash into every href,
// src and url() that loads one. tests/admin-shell.test.js fails while any is stale.
//
//   node tools/asset-version.mjs          stamp the current hashes
//   node tools/asset-version.mjs --check  list stale references and exit 1 if there are any

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const site = new URL("site/", root);

/** URL paths whose _headers rule says immutable, globs expanded to the files they cover. @param {string} [headers] */
export function immutablePaths(headers = readFileSync(new URL("_headers", site), "utf8")) {
  /** @type {string[]} */
  const paths = [];
  let rule = "";
  for (const line of headers.split("\n")) {
    if (/^\S/.test(line) && !line.startsWith("#")) rule = line.trim();
    else if (rule && /^\s+Cache-Control:.*\bimmutable\b/i.test(line)) {
      if (!rule.endsWith("/*")) paths.push(rule);
      else {
        const dir = rule.slice(0, -1);
        const folder = new URL(`.${dir}`, site);
        if (!existsSync(folder)) continue;
        const files = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile());
        for (const name of files.map((entry) => entry.name).sort()) paths.push(`${dir}${name}`);
      }
    }
  }
  return paths;
}

/** Text files that can load an asset: the Worker's markup, the admin app, and the site's pages, styles and scripts. */
function sources() {
  /** @type {URL[]} */
  const files = [];
  for (const [dir, pattern] of /** @type {const} */ ([
    ["worker/", /\.js$/],
    ["app/", /\.tsx?$/],
    ["site/", /\.(?:html|css|js)$/],
  ])) {
    for (const name of readdirSync(new URL(dir, root), { recursive: true }).map(String)) {
      if (pattern.test(name) && !name.startsWith("assets/")) files.push(new URL(`${dir}${name}`, root));
    }
  }
  return files;
}

const escapeRegExp = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hashOf = (/** @type {string | Buffer} */ bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 10);

/**
 * Every source with its references stamped, in memory. A stamped file can itself be an immutable asset (admin.css
 * loads the fonts), so it repeats until nothing changes and a hash always covers the stamped text.
 */
export function stamped() {
  const paths = immutablePaths();
  /** @type {Map<string, { before: string, after: string }>} */
  const texts = new Map(
    sources().map((file) => {
      const text = readFileSync(file, "utf8");
      return [fileURLToPath(file), { before: text, after: text }];
    }),
  );
  const bytesOf = (/** @type {string} */ path) => {
    const file = fileURLToPath(new URL(`.${path}`, site));
    return texts.get(file)?.after ?? readFileSync(file);
  };
  for (let pass = 0; pass <= paths.length; pass++) {
    let changed = false;
    for (const path of paths) {
      const version = hashOf(bytesOf(path));
      const ref = new RegExp(
        `((?:href|src)(?:=|: )["']|url\\(["']?)${escapeRegExp(path)}(?:\\?v=[0-9a-f]*)?(?=["')])`,
        "g",
      );
      for (const entry of texts.values()) {
        const next = entry.after.replace(ref, `$1${path}?v=${version}`);
        if (next !== entry.after) {
          entry.after = next;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  return [...texts].filter(([, t]) => t.before !== t.after).map(([file, t]) => ({ file, ...t }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const stale = stamped();
  const relative = (/** @type {string} */ file) => file.slice(fileURLToPath(root).length);
  if (process.argv.includes("--check")) {
    for (const { file } of stale) console.log(`stale: ${relative(file)}`);
    process.exit(stale.length ? 1 : 0);
  }
  for (const { file, after } of stale) {
    writeFileSync(file, after);
    console.log(`stamped ${relative(file)}`);
  }
}
