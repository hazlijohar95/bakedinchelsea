// Writes the site's illustrations to site/assets/art/. Run it after changing a drawing, or a room for a new season:
//
//   node tools/art/build.mjs
//
// Run tools/brand/build.py first if the logo changed, because every room shows the label on its linen.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { HOME_WINDOW } from "../../worker/domain/rooms.js";
import { CAKE_BOX, drawCake, drawCovered, drawPieces } from "./cake.mjs";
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
  "the-vamp",
];

/** Every room the site shows. A page picks the narrow one on a phone and the wide one from 641px. */
const ROOMS = [
  { room: "butter", window: "casement", format: "post" },
  { room: "blush", window: "fanlight", format: "post" },
  // The waitlist's poster shows any of the four day rooms, whichever its cake lives in.
  ...Object.entries(HOME_WINDOW).flatMap(([room, window]) => [
    { room, window, format: "tall" },
    { room, window, format: "hero" },
  ]),
];

/** The rooms on the pages that have a dark design, again after dark: the waitlist's poster and a pop-up's. */
const EVENINGS = ROOMS.filter((r) => r.format !== "post" || r.room === "blush");

/** @param {string} path @param {string} svg */
function write(path, svg) {
  const file = new URL(path, out);
  mkdirSync(new URL(".", file), { recursive: true });
  writeFileSync(file, svg);
  console.log(`site/assets/art/${path}  ${(svg.length / 1024).toFixed(1)} KB`);
}

const { x, y, width, height } = CAKE_BOX;
const file = (drawing) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}">${drawing}</svg>\n`;

rmSync(out, { recursive: true, force: true });
for (const r of ROOMS) write(`room-${r.room}-${r.format}.svg`, drawRoom({ ...r, logo }));
for (const r of EVENINGS) write(`room-${r.room}-${r.format}-evening.svg`, drawRoom({ ...r, logo, time: "evening" }));
for (const slug of CAKES) {
  write(`cakes/${slug}.svg`, file(drawCake(slug)));
  write(`cakes/${slug}-table.svg`, file(drawCake(slug, "own")));
  // In its pieces, for the waitlist page to build.
  write(`pieces/${slug}.svg`, file(drawPieces(slug)));
}
write("cakes/covered.svg", file(drawCovered()));
for (const [name, svg] of Object.entries(STORY)) write(`story/${name}.svg`, `${svg}\n`);
