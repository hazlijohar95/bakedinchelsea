// Writes PWA_HEAD from site/js/app/head.js into every static customer page, just before </head>, replacing an
// earlier copy and the old touch icon line. Rerun it after changing head.js: node tools/pwa-head.mjs

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { PWA_HEAD } from "../site/js/app/head.js";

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
    .replace(/<link rel="apple-touch-icon"[^>]*>\n/g, "")
    .replace(/<meta name="(apple-)?mobile-web-app-[a-z-]+"[^>]*>\n/g, "");
  return head.replace("</head>", `${PWA_HEAD}\n</head>`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const page of STATIC_PAGES) {
    const path = new URL(page, site);
    writeFileSync(path, withPwaHead(readFileSync(path, "utf8")));
  }
  console.log(`Updated ${STATIC_PAGES.length} pages`);
}
