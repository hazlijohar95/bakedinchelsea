// Writes the emails' pictures to site/assets/email/: each cake on its table for the top, and alone and small for a line
// of an order, in the butter room for whole cakes and the blush room for pop-ups and the waitlist. They are PNGs because
// Gmail strips SVG, drawn at twice the size an email shows them. Run it after changing a cake or a room:
//
//   node tools/art/email.mjs
//
// Needs rsvg-convert and magick on the path (brew install librsvg imagemagick).

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRAWN } from "../../worker/domain/catalog.js";
import { ROOMS } from "../../worker/domain/rooms.js";
import { ART, THUMB } from "../../worker/emails/layout.js";
import { CAKE_BOX, drawCake } from "./cake.mjs";
import { drawRoom } from "./room.mjs";

const site = new URL("../../site/", import.meta.url).pathname;
const out = join(site, "assets/email");
const work = mkdtempSync(join(tmpdir(), "bic-email-art-"));
const logo = readFileSync(join(site, "assets/brand/logo.svg"), "utf8");

mkdirSync(out, { recursive: true });

/** @param {string} name @param {string} drawing @param {number} width @param {number} height  In an email's pixels. */
function write(name, drawing, width, height) {
  const svg = join(work, "art.svg");
  const png = join(work, "art.png");
  const file = join(out, name);
  writeFileSync(svg, drawing);
  execFileSync("rsvg-convert", ["-w", String(width * 2), "-h", String(height * 2), svg, "-o", png]);
  // The drawings are flat colour, so a small palette looks the same at a fraction of the weight.
  const flat = ["-strip", "+dither", "-colors", "96", "-define", "png:compression-level=9"];
  execFileSync("magick", [png, ...flat, `PNG8:${file}`]);
  console.log(`site/assets/email/${name}  ${(statSync(file).size / 1024).toFixed(1)} KB`);
}

const side = CAKE_BOX.height + 36;
const left = CAKE_BOX.x + (CAKE_BOX.width - side) / 2;
const top = CAKE_BOX.y - 18;

for (const { room, window } of [
  { room: "butter", window: "casement" },
  { room: "blush", window: "fanlight" },
]) {
  const wall = drawRoom({ room, window, format: "email", logo });
  for (const slug of DRAWN) {
    // The room and the cake share one set of coordinates, so the cake goes in as it is, over the linen.
    write(`${room}-${slug}.png`, wall.replace(/<\/svg>\s*$/, `${drawCake(slug, "own")}</svg>`), ART.width, ART.height);
    const ground = `<rect x="${left}" y="${top}" width="${side}" height="${side}" fill="${ROOMS[room][0]}"/>`;
    const alone = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${side} ${side}">${ground}${drawCake(slug)}</svg>`;
    write(`${room}-${slug}-small.png`, alone, THUMB, THUMB);
  }
}
rmSync(work, { recursive: true, force: true });
