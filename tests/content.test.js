// Guards the content Marina edits: a mistake here fails `npm run check` instead of breaking the live page.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { CAKES, PRESS, SITE } from "../site/content.js";

const image = (name) => new URL(`../site/assets/img/${name}`, import.meta.url);

test("every cake photo exists in both sizes", () => {
  for (const { image: stem } of CAKES) {
    assert.ok(existsSync(image(`${stem}.webp`)), `Missing site/assets/img/${stem}.webp`);
    assert.ok(existsSync(image(`${stem}_s.webp`)), `Missing site/assets/img/${stem}_s.webp`);
  }
});

test("the lookbook shows only editorial photos, each with a caption and a cake on the menu", () => {
  const seed = readFileSync(new URL("../migrations/0002_seed_menu.sql", import.meta.url), "utf8");
  for (const cake of CAKES) {
    assert.match(cake.image, /_editorial$/, `"${cake.image}" is not an editorial photo`);
    assert.ok(cake.name && cake.line, `"${cake.image}" needs a name and a line`);
    assert.ok(
      seed.includes(`('${cake.slug}',`),
      `"${cake.name}" links to /shop/${cake.slug}, which is not on the menu`,
    );
  }
});

test("links are full https addresses", () => {
  const links = [SITE.links.instagram, SITE.links.threads, ...PRESS.map((p) => p.url)].filter(Boolean);
  for (const link of links) assert.match(link, /^https:\/\//, `Not a full https link: ${link}`);
});
