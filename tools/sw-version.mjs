// The service worker's VERSION is a hash of sw.js and every file it precaches, so any change to the app shell
// installs a new worker and shows the "new version" note. tests/pwa-sw.test.js fails while it's stale.
//
//   node tools/sw-version.mjs          write the current hash into site/sw.js
//   node tools/sw-version.mjs --check  print it and exit 1 if site/sw.js is stale

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import vm from "node:vm";

const site = new URL("../site/", import.meta.url);
const swPath = new URL("sw.js", site);
const VERSION_LINE = /^const VERSION = "[^"]*";$/m;

/**
 * Runs sw.js in a bare context and hands back its route table, constants and the listeners it registered.
 * `globals` adds to the context (caches, fetch, clients and the like) for tests that call the listeners.
 * @param {string} [source] @param {Record<string, unknown>} [globals]
 */
export function loadServiceWorker(source = readFileSync(swPath, "utf8"), globals = {}) {
  /** @type {Record<string, Function>} */
  const listeners = {};
  class ServiceWorkerGlobalScope {}
  const self = Object.assign(new ServiceWorkerGlobalScope(), {
    addEventListener: (/** @type {string} */ type, /** @type {Function} */ fn) => {
      listeners[type] = fn;
    },
    location: { origin: "https://bakedinchelsea.com" },
    clients: globals.clients,
    skipWaiting: globals.skipWaiting,
  });
  const context = vm.createContext({
    self,
    ServiceWorkerGlobalScope,
    URL,
    URLSearchParams,
    Headers,
    Response,
    Request,
    console,
    setTimeout,
    ...globals,
  });
  vm.runInContext(source, context, { filename: "sw.js" });
  const exported = vm.runInContext("({ VERSION, PRECACHE, WARM, routeFor })", context);
  return {
    VERSION: /** @type {string} */ (exported.VERSION),
    PRECACHE: /** @type {string[]} */ ([...exported.PRECACHE]),
    WARM: /** @type {string[]} */ ([...exported.WARM]),
    /** @type {(request: { method: string, url: string }, origin: string) => { strategy: string, key: string }} */
    routeFor: exported.routeFor,
    listeners,
  };
}

/** The file in site/ a precached path is served from: /offline is offline.html under auto-trailing-slash. @param {string} path */
export const fileFor = (path) => new URL(/\.\w+$/.test(path) ? path.slice(1) : `${path.slice(1)}.html`, site);

/** @param {string} [source] */
export function expectedVersion(source = readFileSync(swPath, "utf8")) {
  const hash = createHash("sha256");
  hash.update(source.replace(VERSION_LINE, ""));
  for (const path of loadServiceWorker(source).PRECACHE) {
    hash.update(path);
    hash.update(readFileSync(fileFor(path)));
  }
  return hash.digest("hex").slice(0, 12);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const source = readFileSync(swPath, "utf8");
  const version = expectedVersion(source);
  if (process.argv.includes("--check")) {
    console.log(version);
    process.exit(loadServiceWorker(source).VERSION === version ? 0 : 1);
  }
  writeFileSync(swPath, source.replace(VERSION_LINE, `const VERSION = "${version}";`));
  console.log(`site/sw.js VERSION = ${version}`);
}
