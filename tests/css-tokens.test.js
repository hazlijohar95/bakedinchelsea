import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const site = new URL("site/", root);
const read = (/** @type {URL} */ url) => readFileSync(url, "utf8");
const sheets = readdirSync(site)
  .filter((name) => name.endsWith(".css"))
  .map((name) => ({ name, css: read(new URL(name, site)).replace(/\/\*[\s\S]*?\*\//g, "") }));
const tokens = /** @type {{ css: string }} */ (sheets.find((sheet) => sheet.name === "tokens.css")).css;
const definedIn = (/** @type {string} */ css) => new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
/** The sheet's own top-level :root block, leaving out the ones inside @media, which override a token on purpose. */
const topRoot = (/** @type {string} */ css) => /^:root\s*\{([^}]*)\}/m.exec(css)?.[1] ?? "";

test("each token is defined once, in tokens.css, and dark.css only gives those a dark value", () => {
  const shared = definedIn(tokens);
  for (const { name, css } of sheets) {
    if (name === "tokens.css") continue;
    if (name === "dark.css") {
      const unknown = [...definedIn(css)].filter((token) => !shared.has(token));
      assert.deepEqual(unknown, [], "dark.css sets tokens tokens.css doesn't have");
      continue;
    }
    const again = [...definedIn(topRoot(css))].filter((token) => shared.has(token));
    assert.deepEqual(again, [], `${name} redefines tokens from tokens.css`);
  }
});

test("every var() a stylesheet reads is defined by a sheet loaded beside it", () => {
  const sources = ["site/js/", "worker/"].flatMap((dir) =>
    readdirSync(new URL(dir, root), { recursive: true })
      .map(String)
      .filter((name) => name.endsWith(".js"))
      .map((name) => read(new URL(`${dir}${name}`, root))),
  );
  // The admin loads tokens.css and admin.css only; the shop and info pages load every other sheet.
  const together = (/** @type {string} */ name) => (other) =>
    other.name === "tokens.css" || (name === "admin.css") === (other.name === "admin.css");
  for (const { name, css } of sheets) {
    const defined = new Set(sheets.filter(together(name)).flatMap((sheet) => [...definedIn(sheet.css)]));
    const unknown = [...css.matchAll(/var\((--[\w-]+)\s*\)/g)]
      .map((m) => m[1])
      // A room's colours, whose names roomStyle() puts together. tests/waitlist.test.js checks every one.
      .filter((token) => !/^--(?:day|evening)-/.test(token))
      .filter((token) => !defined.has(token) && !sources.some((source) => source.includes(token)));
    assert.deepEqual([...new Set(unknown)], [], `${name} reads tokens nothing defines`);
  }
});

test("colours come from tokens.css and dark.css, apart from the white and black that masks need", () => {
  for (const { name, css } of sheets) {
    if (["tokens.css", "dark.css"].includes(name)) continue;
    const literals = [...css.matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab|lch)\(/gi)]
      .map((m) => m[0].toLowerCase())
      .filter((colour) => colour !== "#fff" && colour !== "#000");
    assert.deepEqual(literals, [], `${name}: use a token from tokens.css, or a color-mix of tokens`);
  }
});

test("the public pages' font sizes are the --text tokens; only clamp() and em sizes are free", () => {
  for (const { name, css } of sheets) {
    if (["admin.css", "tokens.css", "fonts.css"].includes(name)) continue;
    const fixed = [...css.matchAll(/font(?:-size)?:\s*([^;]+);/g)]
      .map((m) => m[1].split("/")[0])
      .filter((size) => !size.includes("clamp(") && /\d(?:px|rem)\b/.test(size));
    assert.deepEqual(fixed, [], `${name}: use a --text token from tokens.css`);
  }
});
