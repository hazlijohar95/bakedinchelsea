// Writes PWA_HEAD from site/js/app/head.js into every static customer page, just before </head>, replacing an
// earlier copy, and gives each page the shop's icon links. Rerun it after changing head.js: node tools/pwa-head.mjs

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { PWA_HEAD } from "../site/js/app/head.js";

// The same lines as worker/shop/layout.js; tests/pages.test.js fails if they drift apart.
const ICON_LINKS = [
  '<link rel="icon" href="/favicon.ico" sizes="48x48">',
  '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
  '<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">',
].join("\n");

const site = new URL("../site/", import.meta.url);
export const STATIC_PAGES = [
  "index.html",
  "orders.html",
  "offline.html",
  ...readdirSync(site, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith("/index.html")),
];

/** @param {string} html */
export function withPwaHead(html) {
  const head = html
    .replace(
      /<link rel="manifest"[^>]*>\n[\s\S]*?<script type="module" src="\/js\/app\/chrome\.js"[^>]*><\/script>\n/,
      "",
    )
    .replace(/<meta name="(apple-)?mobile-web-app-[a-z-]+"[^>]*>\n/g, "")
    .replace(/(?:<link rel="(?:icon|apple-touch-icon)"[^>]*>\n)+/, "\0")
    .replace(/<link rel="(?:icon|apple-touch-icon)"[^>]*>\n/g, "")
    .replace("\0", `${ICON_LINKS}\n`);
  return head.replace("</head>", `${PWA_HEAD}\n</head>`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const page of STATIC_PAGES) {
    const path = new URL(page, site);
    writeFileSync(path, withPwaHead(readFileSync(path, "utf8")));
  }
  console.log(`Updated ${STATIC_PAGES.length} pages`);
}
