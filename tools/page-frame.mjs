// Writes the parts every static customer page shares with the shop: the installed-app lines from
// site/js/app/head.js, the icon and font links, the header and the footer. The shop's own copies in
// worker/shop/layout.js are the source. Rerun it after changing either file: node tools/page-frame.mjs

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { PWA_HEAD } from "../site/js/app/head.js";
import { FONT_LINKS, footer, header, ICON_LINKS } from "../worker/shop/layout.js";

const site = new URL("../site/", import.meta.url);
export const STATIC_PAGES = [
  "index.html",
  "orders.html",
  "offline.html",
  ...readdirSync(site, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith("/index.html")),
];

/** The page's own link, marked so a screen reader and the header can say where it is. @param {string} markup @param {string} path */
const markCurrent = (markup, path) =>
  path === "/" ? markup : markup.replaceAll(`href="${path}"`, `href="${path}" aria-current="page"`);

/** @param {string} html @param {string} page  Its path under site/, such as faq/index.html. */
export function withFrame(html, page) {
  const path = `/${page.replace(/(?:index)?\.html$/, "")}`;
  return html
    .replace(
      /<link rel="manifest"[^>]*>\n[\s\S]*?<script type="module" src="\/js\/app\/chrome\.js"[^>]*><\/script>\n/,
      "",
    )
    .replace(/(?:<link rel="(?:icon|apple-touch-icon)"[^>]*>\n)+/, () => `${ICON_LINKS}\n`)
    .replace(/(?:<link rel="preload"[^>]*as="font"[^>]*>\n)+/, () => `${FONT_LINKS}\n`)
    .replace("</head>", () => `${PWA_HEAD}\n</head>`)
    .replace(/<header class="nav"[\s\S]*?<\/header>/, () => markCurrent(header().value, path))
    .replace(/<footer class="foot"[\s\S]*?<\/footer>/, () => markCurrent(footer().value, path));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const page of STATIC_PAGES) {
    const file = new URL(page, site);
    writeFileSync(file, withFrame(readFileSync(file, "utf8"), page));
  }
  console.log(`Updated ${STATIC_PAGES.length} pages`);
}
