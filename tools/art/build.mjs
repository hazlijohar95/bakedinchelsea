// Writes the site's illustrations to site/assets/art/. Run it after changing a drawing, or a room for a new season:
//
//   node tools/art/build.mjs
//
// Run tools/brand/build.py first if the logo changed, because every room shows the label on its linen.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { CAKE_BOX, drawCake } from "./cake.mjs";
import { drawRoom } from "./room.mjs";
import { STORY } from "./story.mjs";

const site = new URL("../../site/", import.meta.url);
const out = new URL("assets/art/", site);
const logo = readFileSync(new URL("assets/brand/logo.svg", site), "utf8");

/** The menu's slugs, which are also the drawings' names. */
const CAKES = [
  "red-velvet-rose",
  "mango-cream",
  "black-forest",
  "triple-chocolate",
  "vanilla-meringue",
  "caramel-popcorn",
  "chocolate-berries",
  "chocolate-meringue",
  "pandan-berries",
  "caramel-walnut",
];

/** Every room the site shows. A page picks the narrow one on a phone and the wide one from 641px. */
const ROOMS = [
  { room: "butter", window: "casement", format: "post" },
  { room: "butter", window: "casement", format: "hero" },
  { room: "blush", window: "fanlight", format: "post" },
  { room: "blush", window: "fanlight", format: "story" },
  { room: "blush", window: "fanlight", format: "hero" },
];

/** @param {string} path @param {string} svg */
function write(path, svg) {
  const file = new URL(path, out);
  mkdirSync(new URL(".", file), { recursive: true });
  writeFileSync(file, svg);
  console.log(`site/assets/art/${path}  ${(svg.length / 1024).toFixed(1)} KB`);
}

const { x, y, width, height } = CAKE_BOX;
const cakeFile = (slug, beside) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}">${drawCake(slug, beside)}</svg>\n`;

rmSync(out, { recursive: true, force: true });
for (const r of ROOMS) write(`room-${r.room}-${r.format}.svg`, drawRoom({ ...r, logo }));
for (const slug of CAKES) {
  write(`cakes/${slug}.svg`, cakeFile(slug, "none"));
  write(`cakes/${slug}-table.svg`, cakeFile(slug, "own"));
}
for (const [name, svg] of Object.entries(STORY)) write(`story/${name}.svg`, `${svg}\n`);
