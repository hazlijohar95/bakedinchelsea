import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { test } from "node:test";

// The Worker's layers, lowest first. A module imports from its own layer or below, never above, so the rules and the
// queries can be read, tested and changed without the pages and routes that use them. README.md describes each.
const LAYERS = [
  ["domain", /^worker\/domain\//],
  ["shared", /^worker\/(database|env|http|result)\.js$|^worker\/security\/(log|secrets)\.js$/],
  ["db", /^worker\/db\//],
  // Named here for the types of what they describe; the browser test below keeps them from using a query.
  ["admin words", /^worker\/admin\/shared\//],
  [
    "services",
    /^worker\/(chip|guard|resend)\.js$|^worker\/emails\/|^worker\/account\/session\.js$|^worker\/waitlist\/plan\.js$/,
  ],
  [
    "notify",
    /^worker\/notify\.js$|^worker\/(account|popups|waitlist)\/notify\.js$|^worker\/popups\/live\.js$|^worker\/waitlist\/rounds\.js$/,
  ],
  ["commands", /^worker\/orders\/(availability|checkout|commands)\.js$/],
  ["jobs", /^worker\/(retention|account\/reminders|orders\/jobs|popups\/(bounces|news|schedule))\.js$/],
  ["routes", /^worker\/(account|admin|shop|popups|waitlist|orders|security)\//],
  ["entry", /^worker\/(index|website)\.js$/],
];

const root = new URL("../", import.meta.url);
const files = readdirSync(new URL("worker/", root), { recursive: true })
  .map(String)
  .filter((name) => name.endsWith(".js"))
  .map((name) => join("worker", name));
const source = new Map(files.map((f) => [f, readFileSync(new URL(f, root), "utf8")]));

/** @param {string} file @param {RegExp} pattern */
const resolved = (file, pattern) =>
  [...(source.get(file) ?? "").matchAll(pattern)].map((m) => normalize(join(dirname(file), m[1])));
/** Modules a file loads. @param {string} file */
const importsOf = (file) => resolved(file, /^(?:import|export)\s[^;]*?from\s+"(\.[^"]+)";/gms);
/** Modules a file loads or names in a JSDoc type. @param {string} file */
const dependsOn = (file) => [...importsOf(file), ...resolved(file, /import\("(\.[^"]+)"\)/g)];

/** The section a routes module belongs to: worker/<section>/. @param {string} file */
const sectionOf = (file) => file.split("/")[1];
/** What one section may use from another: the shop's page shell and drawn scenes, and the account's parts. */
const SHARED_MARKUP = new Set(["worker/shop/layout.js", "worker/shop/member.js", "worker/shop/scene.js"]);
/** Dispatchers, which wire other sections' routes in. */
const DISPATCHERS = new Set(["worker/admin/app.js", "worker/index.js", "worker/website.js"]);

/** @param {string} file */
const layerOf = (file) => {
  // The site's scripts and the admin app's plain-JavaScript logic, shared with the Worker: pure, so below everything.
  if (file.startsWith("site/") || file.startsWith("app/lib/")) return 0;
  const i = LAYERS.findIndex(([, path]) => path.test(file));
  assert.notEqual(i, -1, `${file} is in no layer: add it to LAYERS in tests/architecture.test.js`);
  return i;
};

test("every Worker module is type-checked: jsconfig.worker.json checks only files that start with @ts-check", () => {
  const unchecked = files.filter((f) => !source.get(f)?.startsWith("// @ts-check\n"));
  assert.deepEqual(unchecked, []);
});

test("Worker modules import, or name a type from, only their own layer or below", () => {
  const upward = files.flatMap((f) =>
    dependsOn(f)
      .filter((to) => layerOf(to) > layerOf(f))
      .map((to) => `${f} (${LAYERS[layerOf(f)][0]}) imports ${to} (${LAYERS[layerOf(to)][0]})`),
  );
  assert.deepEqual(upward, []);
});

test("the domain is pure: it imports only the domain and what the site shares with the Worker", () => {
  const shared = (/** @type {string} */ to) =>
    to.startsWith("worker/domain/") || to.startsWith("site/js/") || to === "site/content.js";
  const outside = files
    .filter((f) => f.startsWith("worker/domain/"))
    .flatMap((f) => dependsOn(f).filter((to) => !shared(to)));
  assert.deepEqual(outside, []);
});

test("a section's routes use another section only through the shop's page shell, its drawn scenes and the account's parts", () => {
  const routes = LAYERS.findIndex(([name]) => name === "routes");
  const across = files
    .filter((f) => layerOf(f) === routes && !DISPATCHERS.has(f))
    .flatMap((f) =>
      importsOf(f)
        .filter((to) => layerOf(to) === routes && sectionOf(to) !== sectionOf(f) && !SHARED_MARKUP.has(to))
        .map((to) => `${f} imports ${to}`),
    );
  assert.deepEqual(across, []);
});

test("nothing the admin's browser loads can reach the database, payments, emails or an order command", () => {
  const server = new Set(["db", "services", "notify", "commands", "jobs", "entry"]);
  const serverOnly = (/** @type {string} */ f) =>
    f === "worker/database.js" || (f.startsWith("worker/") && server.has(LAYERS[layerOf(f)][0]));
  /** Modules a file loads when it runs, types left out. @param {string} file */
  const loads = (file) =>
    [
      ...readFileSync(new URL(file, root), "utf8").matchAll(
        /^(?:import|export)\s+(?!type\b)(?:([^;"]*?)\sfrom\s+)?"(\.[^"]+)";/gms,
      ),
    ]
      .filter(([, names = ""]) => !/^\{(?:\s*type\s[^,}]+,?)+\s*\}$/.test(names))
      .map(([, , to]) => normalize(join(dirname(file), to)))
      .map((to) => [to, `${to}.ts`, `${to}.tsx`].find((f) => /\.(?:js|tsx?)$/.test(f) && existsSync(new URL(f, root))))
      .filter((to) => to !== undefined);
  // app/server/ is where the browser stops: Start puts a call to the server in place of each function there.
  const queue = ["app/components", "app/routes", "app/lib"].flatMap((folder) =>
    readdirSync(new URL(`${folder}/`, root), { recursive: true })
      .map((name) => join(folder, String(name)))
      .filter((name) => /\.(?:js|tsx?)$/.test(name))
      .map((file) => ({ file, path: file })),
  );
  const seen = new Set();
  const reached = [];
  for (const { file, path } of queue) {
    if (seen.has(file) || file.startsWith("app/server/")) continue;
    seen.add(file);
    if (serverOnly(file)) reached.push(path);
    else queue.push(...loads(file).map((to) => ({ file: to, path: `${path} -> ${to}` })));
  }
  assert.ok(seen.has("worker/admin/shared/ui.js"), "the walk reaches the Worker");
  assert.deepEqual(reached, [], "move what the screen needs to worker/admin/shared/ or worker/domain/");
});

test("only worker/db/ runs queries, in the Worker and in the admin app's server functions", () => {
  const server = readdirSync(new URL("app/server/", root))
    .filter((name) => name.endsWith(".ts"))
    .map((name) => join("app/server", name));
  const querying = [
    ...files.filter(
      (f) =>
        !f.startsWith("worker/db/") && f !== "worker/database.js" && /\.(prepare|batch)\(/.test(source.get(f) ?? ""),
    ),
    ...server.filter((f) => /\.(prepare|batch)\(/.test(readFileSync(new URL(f, root), "utf8"))),
  ];
  assert.deepEqual(querying, []);
});

test("Worker modules import each other without cycles", () => {
  /** @type {Map<string, number>} 1 while on the current path, 2 once finished. */
  const state = new Map();
  /** @type {string[]} */
  const cycles = [];
  /** @param {string} file @param {string[]} path */
  const visit = (file, path) => {
    if (state.get(file) === 2 || !source.has(file)) return;
    if (state.get(file) === 1) {
      cycles.push([...path.slice(path.indexOf(file)), file].join(" -> "));
      return;
    }
    state.set(file, 1);
    for (const to of importsOf(file)) visit(to, [...path, file]);
    state.set(file, 2);
  };
  for (const f of files) visit(f, []);
  assert.deepEqual(cycles, []);
});
